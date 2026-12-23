// One multiplayer room, as a Cloudflare Durable Object: the thin adapter
// between Cloudflare and server/room.ts, which holds all the rules.
//
// This file only does what the rules can't: WebSockets, storage and the
// alarm. Every event becomes a handle() call, and the result is applied
// the same way each time: save the state, send the messages, close what
// should close, set the alarm.
//
// WebSockets use the Hibernation API: Cloudflare may take the object out
// of memory between messages while keeping the sockets open, and only
// wakes it for the next event. That costs nothing while players are
// thinking, but anything kept only in memory can be lost at any moment,
// so the room's state is saved after every event and loaded on waking.

import { DurableObject } from 'cloudflare:workers'
import { MAX_PLAYERS } from '../../src/lib/protocol'
import { createRoom, handle, isJoined, type RoomEvent, type RoomState, type Update } from '../room'
import { MessageLimit } from './guards'

// An empty room is deleted after this long, so abandoned rooms don't
// stay in storage forever and their codes can be used again
const EMPTY_ROOM_TTL_MS = 60 * 60 * 1000

// Sockets allowed before anyone has joined. Joining is capped at
// MAX_PLAYERS by the room; this stops anyone opening sockets without
// joining to use up the room.
const MAX_SOCKETS = MAX_PLAYERS * 2

type Stored = {
  room: RoomState
  // When the room's rules asked to be woken (null for never)
  wakeAt: number | null
  // When to delete the room if it's still empty (null while in use)
  expiresAt: number | null
}

export class RoomObject extends DurableObject<Env> {
  // A copy of what's stored, loaded once when the object starts (also
  // after hibernation). null until the room has been created.
  #stored: Stored | null = null
  // Per connection, in memory only: losing it to hibernation just resets
  // the count, which is fine
  #limits = new Map<string, MessageLimit>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Nothing else runs until the stored room has loaded
    ctx.blockConcurrencyWhile(async () => {
      this.#stored = (await ctx.storage.get<Stored>('room')) ?? null
    })
  }

  // Called by the Worker: /create once, then /socket for each player
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)

    if (pathname === '/create') {
      if (this.#stored) return new Response('Code taken', { status: 409 })
      await this.#save({
        room: createRoom(),
        wakeAt: null,
        expiresAt: Date.now() + EMPTY_ROOM_TTL_MS,
      })
      return new Response(null, { status: 201 })
    }

    if (pathname === '/socket') {
      if (!this.#stored) return new Response('No such room', { status: 404 })
      if (this.ctx.getWebSockets().length >= MAX_SOCKETS)
        return new Response('Room is busy', { status: 503 })
      const { 0: client, 1: server } = new WebSocketPair()
      // The connection's id in room.ts. Kept as a tag, which survives
      // hibernation, so the socket can be found by it later.
      this.ctx.acceptWebSocket(server, [crypto.randomUUID()])
      return new Response(null, { status: 101, webSocket: client })
    }

    return new Response('Not found', { status: 404 })
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const id = this.#idOf(ws)
    let limit = this.#limits.get(id)
    if (!limit) this.#limits.set(id, (limit = new MessageLimit()))
    if (!limit.allow(Date.now())) {
      ws.close(1008, 'Too many messages')
      await this.#run({ kind: 'disconnect', from: id })
      return
    }
    await this.#run({ kind: 'message', from: id, data })
  }

  async webSocketClose(ws: WebSocket, code: number) {
    // Finish the closing handshake; it may already be closed
    try {
      ws.close(code === 1005 ? 1000 : code, 'Bye')
    } catch {
      // Already closed
    }
    await this.#leave(ws)
  }

  async webSocketError(ws: WebSocket) {
    await this.#leave(ws)
  }

  async alarm() {
    const stored = this.#stored
    if (!stored) return
    const now = Date.now()
    if (stored.expiresAt !== null && now >= stored.expiresAt) {
      // Empty for long enough: delete everything, which frees the code
      await this.ctx.storage.deleteAll()
      this.#stored = null
      return
    }
    if (stored.wakeAt !== null && now >= stored.wakeAt) await this.#run({ kind: 'alarm' })
    else await this.#scheduleAlarm()
  }

  async #leave(ws: WebSocket) {
    const id = this.#idOf(ws)
    this.#limits.delete(id)
    await this.#run({ kind: 'disconnect', from: id })
  }

  // One event through the room's rules, and the result applied
  async #run(event: RoomEvent) {
    if (!this.#stored) return
    const update = handle(this.#stored.room, event, {
      now: Date.now(),
      newSeed: () => crypto.randomUUID(),
      newToken: () => crypto.randomUUID(),
    })
    // Saved before anything is sent. Cloudflare also holds outgoing
    // messages until the write is confirmed, so nobody ever sees a
    // result the room could then forget.
    await this.#save({
      room: update.state,
      wakeAt: update.wakeAt,
      expiresAt: this.#openSockets(event).length ? null : Date.now() + EMPTY_ROOM_TTL_MS,
    })
    this.#send(update)
  }

  #send({ send, close }: Update) {
    const room = this.#stored?.room
    if (!room) return
    // 'all' means everyone who has joined, not sockets that haven't (yet)
    const joined = this.ctx.getWebSockets().filter((ws) => isJoined(room, this.#idOf(ws)))
    for (const { to, msg } of send) {
      const text = JSON.stringify(msg)
      for (const ws of to === 'all' ? joined : this.ctx.getWebSockets(to)) {
        try {
          ws.send(text)
        } catch {
          // Closing as we send: its close event will tidy up
        }
      }
    }
    for (const id of close) for (const ws of this.ctx.getWebSockets(id)) ws.close(1000, 'Closed')
  }

  // Sockets still open after this event (a socket that just left is
  // still listed until its handler returns)
  #openSockets(event: RoomEvent) {
    const leaving = event.kind === 'disconnect' ? event.from : null
    return this.ctx.getWebSockets().filter((ws) => this.#idOf(ws) !== leaving)
  }

  async #save(stored: Stored) {
    this.#stored = stored
    await this.ctx.storage.put('room', stored)
    await this.#scheduleAlarm()
  }

  // A Durable Object has one alarm, so it's set to whichever comes first:
  // the room's own timer or deleting the empty room
  async #scheduleAlarm() {
    const times = [this.#stored?.wakeAt, this.#stored?.expiresAt].filter(
      (t): t is number => typeof t === 'number',
    )
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times))
    else await this.ctx.storage.deleteAlarm()
  }

  #idOf(ws: WebSocket) {
    return this.ctx.getTags(ws)[0]
  }
}
