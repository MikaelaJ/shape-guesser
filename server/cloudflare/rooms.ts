// The live rooms' routes. Not connected in worker.ts until the game has
// a UI for rooms, so nothing unused is reachable once deployed. To turn
// them on, call handleRooms from worker.ts for paths under /rooms.
//
//   POST /rooms               → creates a room, answers { code }
//   GET  /rooms/:code/socket  → WebSocket into that room
//
// WebSockets have no CORS: the Origin check in worker.ts is what keeps
// other sites out.

import { isRoomCode, newRoomCode } from './guards'

const SOCKET_PATH = /^\/rooms\/([^/]+)\/socket$/

export async function handleRooms(request: Request, env: Env, ip: string): Promise<Response> {
  const { pathname } = new URL(request.url)
  // One limit per visitor's IP address, for everything that creates or
  // opens something: stops anyone guessing room codes or creating rooms
  // in bulk
  const limited = async () => !(await env.ROOM_LIMITER.limit({ key: ip })).success

  if (pathname === '/rooms') {
    if (request.method !== 'POST') return text('Method not allowed', 405)
    if (await limited()) return text('Too many requests', 429)
    // A new code is almost always free; try a few in case it isn't
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newRoomCode()
      const room = env.ROOMS.get(env.ROOMS.idFromName(code))
      const created = await room.fetch('https://room/create', { method: 'POST' })
      if (created.status === 201) return Response.json({ code }, { status: 201 })
    }
    return text('Could not create a room', 503)
  }

  const socket = SOCKET_PATH.exec(pathname)
  if (socket) {
    const code = socket[1]
    if (!isRoomCode(code)) return text('Not found', 404)
    if (request.headers.get('Upgrade') !== 'websocket') return text('Expected a WebSocket', 426)
    if (await limited()) return text('Too many requests', 429)
    const room = env.ROOMS.get(env.ROOMS.idFromName(code))
    return room.fetch('https://room/socket', request)
  }

  return text('Not found', 404)
}

const text = (body: string, status: number) => new Response(body, { status })
