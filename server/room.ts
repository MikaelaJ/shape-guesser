// The rules of a multiplayer room, as a state machine: the current state
// and one event in, the new state and the messages to send out.
//
// No sockets, timers, storage or platform code. An adapter (a Cloudflare
// Durable Object, later maybe a Colyseus room) owns those and calls
// handle() for every event. Two rules keep this portable:
// - The state is plain JSON, so an adapter can save it after every event
//   and load it again (a Durable Object forgets its memory when it
//   hibernates).
// - Time comes in as `now`, and timers go out as `wakeAt`. The room never
//   reads a clock or starts a timer itself.
//
// The server decides the score. A player sends only where they guessed;
// the time is the server's, and distance and points come from the same
// geo.ts and game.ts code as single player.
//
// Connections and players are not the same thing. A player's id is the
// connection they first joined on, but a dropped connection (a reload, a
// phone that locked) can come back on a new one with the player's secret
// token, and take its seat again.

import { CLUE_TIMES, ROUNDS, ROUND_SECONDS, pickPlaces, speedFactor } from '../src/lib/game'
import { distanceToPlace, scoreFor, scoreScaleFor } from '../src/lib/geo'
import {
  MAX_PLAYERS,
  PROTOCOL_VERSION,
  parseClientMessage,
  type ErrorCode,
  type Phase,
  type PlayerInfo,
  type RoundResult,
  type ServerMessage,
  type Settings,
} from '../src/lib/protocol'

// A guess may arrive this long after the time is up and still count, at
// full time: the player's page sends its pin when its own clock runs out,
// and the message takes a moment to arrive.
export const GRACE_SECONDS = 2

// The server-only part of a player, never sent to anyone else
export type Seat = {
  // Proves a rejoin is this player. Sent only to them, in their welcome.
  token: string
  // Their connection now, or null while they're gone
  connection: string | null
}

export type RoomState = {
  phase: Phase
  hostId: string | null
  players: PlayerInfo[]
  // By player id
  seats: Record<string, Seat>
  settings: Settings
  seed: string | null
  round: number
  // Server time in ms when this round started
  roundStartedAt: number
  // Seconds each player has skipped ahead this round by taking clues
  skipped: Record<string, number>
  // One entry per round played so far, keyed by player id
  results: Record<string, RoundResult>[]
  // Players who are done looking at this round's result
  ready: string[]
}

export type RoomEvent =
  // `from` is the connection's id, given by the adapter. It becomes the
  // player's id once they've joined. `data` is the raw WebSocket message.
  | { kind: 'message'; from: string; data: unknown }
  | { kind: 'disconnect'; from: string }
  // The time asked for in `wakeAt` has come
  | { kind: 'alarm' }

export type Context = {
  // Server time in ms
  now: number
  // A fresh, unpredictable seed for a new game
  newSeed: () => string
  // A fresh, unguessable rejoin token
  newToken: () => string
}

// `to: 'all'` means every player who has joined, never a connection that
// hasn't: game messages (the seed, everyone's pins) are only for players.
// Adapters must keep to that.
// Otherwise `to` is a connection id.
export type Outgoing = { to: 'all' | string; msg: ServerMessage }

export type Update = {
  state: RoomState
  send: Outgoing[]
  // Connections to close after sending, e.g. a join to a full room
  close: string[]
  // When to call handle() with an alarm, in server ms, or null for never
  wakeAt: number | null
}

export function createRoom(): RoomState {
  return {
    phase: 'lobby',
    hostId: null,
    players: [],
    seats: {},
    settings: { timer: true },
    seed: null,
    round: 0,
    roundStartedAt: 0,
    skipped: {},
    results: [],
    ready: [],
  }
}

export function handle(previous: RoomState, event: RoomEvent, ctx: Context): Update {
  // Work on a copy, so the caller's state is never changed. structuredClone
  // also fails loudly if something that isn't plain data got in.
  const state = structuredClone(previous)
  const send: Outgoing[] = []
  const close: string[] = []
  const broadcast = (msg: ServerMessage) => send.push({ to: 'all', msg })
  const reply = (to: string, msg: ServerMessage) => send.push({ to, msg })
  const reject = (to: string, code: ErrorCode) => {
    reply(to, { type: 'error', code })
    close.push(to)
  }

  const player = (id: string) => state.players.find((p) => p.id === id)
  // The player on this connection, if it has joined
  const playerOn = (connection: string) =>
    state.players.find((p) => state.seats[p.id]?.connection === connection)
  const removePlayers = (gone: (p: PlayerInfo) => boolean) => {
    for (const p of state.players.filter(gone)) delete state.seats[p.id]
    state.players = state.players.filter((p) => !gone(p))
  }
  const connected = () => state.players.filter((p) => p.connected)
  const thisRound = () => state.results[state.round]
  const players = () => ({ hostId: state.hostId, players: state.players })

  // Seconds into the round on this player's clock: the real time since
  // the round started (with the timer on) plus what clues skipped. The
  // same clock as single player, where a clue moves the clock forward.
  const elapsed = (id: string) =>
    (state.settings.timer ? (ctx.now - state.roundStartedAt) / 1000 : 0) + (state.skipped[id] ?? 0)

  const startRound = () => {
    state.phase = 'guessing'
    state.roundStartedAt = ctx.now
    state.skipped = {}
    state.ready = []
    state.results.push({})
    broadcast({
      type: 'roundStarted',
      seed: state.seed!,
      round: state.round,
      settings: state.settings,
    })
  }

  const record = (id: string, result: RoundResult) => {
    thisRound()[id] = result
    const p = player(id)
    if (p) p.total += result.score
  }

  const timedOut: RoundResult = { guess: null, km: null, seconds: ROUND_SECONDS, score: 0 }

  // With the timer on, anyone whose time (plus grace) is up and who
  // hasn't guessed gets 0. Checked on every event, not only on alarms,
  // so a late alarm can't let a round run long.
  const checkTimeouts = () => {
    if (state.phase !== 'guessing' || !state.settings.timer) return
    for (const p of connected())
      if (!thisRound()[p.id] && elapsed(p.id) >= ROUND_SECONDS + GRACE_SECONDS)
        record(p.id, timedOut)
  }

  // The round ends when everyone still here has a result. Anyone who
  // left without guessing gets 0. With nobody here at all, the room waits
  // instead: a lone player whose phone locked can rejoin the same round.
  const endRoundIfDone = () => {
    if (state.phase !== 'guessing' || !connected().length) return
    if (connected().some((p) => !thisRound()[p.id])) return
    for (const p of state.players) if (!thisRound()[p.id]) record(p.id, timedOut)
    state.phase = 'reveal'
    broadcast({
      type: 'roundEnded',
      round: state.round,
      results: thisRound(),
      players: state.players,
    })
  }

  // The next round starts when everyone still here is ready, so nobody
  // is rushed off a result they're still reading.
  const nextIfAllReady = () => {
    if (state.phase !== 'reveal' || !connected().length) return
    if (connected().some((p) => !state.ready.includes(p.id))) return
    if (state.round + 1 >= ROUNDS) {
      state.phase = 'finished'
      broadcast({ type: 'finished', players: state.players })
      return
    }
    state.round += 1
    startRound()
  }

  checkTimeouts()

  if (event.kind === 'disconnect') {
    // Nothing if this connection never joined, or its seat was already
    // taken over by a rejoin
    const p = playerOn(event.from)
    if (p) {
      // Outside a game there's nothing to come back to: the seat goes. In
      // a game it waits, with its points, for a rejoin.
      if (state.phase === 'lobby' || state.phase === 'finished') removePlayers((q) => q === p)
      else {
        p.connected = false
        state.seats[p.id].connection = null
      }
      if (state.hostId === p.id) state.hostId = connected()[0]?.id ?? null
      broadcast({ type: 'players', ...players() })
    }
  } else if (event.kind === 'message') {
    const { from } = event
    const msg = parseClientMessage(event.data)
    const me = playerOn(from)

    if (!msg) {
      reply(from, { type: 'error', code: 'bad-message' })
    } else if (msg.type === 'join') {
      if (me) reply(from, { type: 'error', code: 'already-joined' })
      else if (msg.version !== PROTOCOL_VERSION) reject(from, 'update-needed')
      else if (state.phase !== 'lobby' && state.phase !== 'finished')
        reject(from, 'already-started')
      else if (connected().length >= MAX_PLAYERS) reject(from, 'room-full')
      else {
        const token = ctx.newToken()
        state.players.push({ id: from, name: msg.name, connected: true, total: 0 })
        state.seats[from] = { token, connection: from }
        state.hostId ??= from
        reply(from, { type: 'welcome', you: from, token, phase: state.phase, ...players() })
        broadcast({ type: 'players', ...players() })
      }
    } else if (msg.type === 'rejoin') {
      const p = state.players.find((q) => state.seats[q.id].token === msg.token)
      if (me) reply(from, { type: 'error', code: 'already-joined' })
      else if (msg.version !== PROTOCOL_VERSION) reject(from, 'update-needed')
      else if (!p) reply(from, { type: 'error', code: 'cannot-rejoin' })
      else {
        // The old connection may still look open (a phone that dropped
        // off without closing it). The newest one wins.
        const seat = state.seats[p.id]
        if (seat.connection !== null) reject(seat.connection, 'replaced')
        seat.connection = from
        p.connected = true
        state.hostId ??= p.id
        reply(from, {
          type: 'welcome',
          you: p.id,
          token: seat.token,
          ...players(),
          phase: state.phase,
        })
        // Catch up with the round, using the same messages as live play
        if (state.phase === 'guessing' || state.phase === 'reveal')
          reply(from, {
            type: 'roundStarted',
            seed: state.seed!,
            round: state.round,
            settings: state.settings,
          })
        const mine = thisRound()?.[p.id]
        if (state.phase === 'guessing' && mine)
          reply(from, { type: 'yourResult', round: state.round, result: mine })
        else if (state.phase === 'guessing')
          reply(from, { type: 'clock', elapsed: Math.min(elapsed(p.id), ROUND_SECONDS) })
        if (state.phase === 'reveal')
          reply(from, {
            type: 'roundEnded',
            round: state.round,
            results: thisRound(),
            players: state.players,
          })
        broadcast({ type: 'players', ...players() })
      }
    } else if (!me) {
      // Anything else needs a join first. Ignored rather than answered:
      // it can't be a race, so it's a broken or hostile client.
    } else if (msg.type === 'start') {
      // Only the host starts, from the lobby or to play again
      if (me.id === state.hostId && (state.phase === 'lobby' || state.phase === 'finished')) {
        removePlayers((p) => !p.connected)
        for (const p of state.players) p.total = 0
        state.settings = msg.settings
        state.seed = ctx.newSeed()
        state.round = 0
        state.results = []
        startRound()
      }
    } else if (msg.type === 'clue') {
      // Moves this player's clock to the next clue, like in single player.
      // The page shows the clue itself: it already knows the place.
      if (state.phase === 'guessing' && !thisRound()[me.id]) {
        const now = elapsed(me.id)
        const nextAt = CLUE_TIMES.find((at) => at > now)
        if (nextAt !== undefined) {
          state.skipped[me.id] = (state.skipped[me.id] ?? 0) + nextAt - now
          reply(from, { type: 'clock', elapsed: nextAt })
        }
      }
    } else if (msg.type === 'guess') {
      // Out of phase or a second guess: ignored, as it can be an honest
      // race (the round ended while the message was on its way)
      if (state.phase === 'guessing' && !thisRound()[me.id]) {
        const place = pickPlaces(state.seed)[state.round]
        const guess = { lat: msg.lat, lon: msg.lon }
        const seconds = Math.min(elapsed(me.id), ROUND_SECONDS)
        const { km } = distanceToPlace(place, guess)
        const score = Math.round(scoreFor(km, scoreScaleFor(place)) * speedFactor(seconds))
        const result = { guess, km, seconds, score }
        record(me.id, result)
        reply(from, { type: 'yourResult', round: state.round, result })
        broadcast({ type: 'guessed', playerId: me.id })
      }
    } else if (msg.type === 'ready') {
      if (state.phase === 'reveal' && !state.ready.includes(me.id)) state.ready.push(me.id)
    } else if (msg.type === 'skip') {
      // For someone still connected who has stopped playing: a player who
      // left isn't waited for anyway
      const p = player(msg.playerId)
      if (me.id === state.hostId && p) {
        if (state.phase === 'guessing' && !thisRound()[p.id]) {
          record(p.id, timedOut)
          broadcast({ type: 'guessed', playerId: p.id })
        } else if (state.phase === 'reveal' && !state.ready.includes(p.id)) state.ready.push(p.id)
      }
    }
  }

  // Someone leaving, rejoining late or timing out can be what everyone
  // was waiting for
  checkTimeouts()
  endRoundIfDone()
  nextIfAllReady()

  return { state, send, close, wakeAt: nextWake(state) }
}

// Whether a connection belongs to a player. Adapters send `to: 'all'`
// messages only to these.
export function isJoined(state: RoomState, connection: string) {
  return Object.values(state.seats).some((seat) => seat.connection === connection)
}

// The earliest moment someone's time runs out, so the adapter can wake
// the room to end their round
function nextWake(state: RoomState): number | null {
  if (state.phase !== 'guessing' || !state.settings.timer) return null
  const round = state.results[state.round]
  const deadlines = state.players
    .filter((p) => p.connected && !round[p.id])
    .map(
      (p) =>
        state.roundStartedAt + (ROUND_SECONDS + GRACE_SECONDS - (state.skipped[p.id] ?? 0)) * 1000,
    )
  return deadlines.length ? Math.min(...deadlines) : null
}
