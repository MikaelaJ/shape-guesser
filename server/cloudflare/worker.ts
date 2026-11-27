// The Worker in front of the rooms. It checks every request, then hands
// it to the right room's Durable Object:
//
//   POST /rooms               → creates a room, answers { code }
//   GET  /rooms/:code/socket  → WebSocket into that room
//
// The game page is on another site (mikaelajohansson.com), so creating a
// room is a cross-origin request and needs CORS headers. WebSockets have
// no CORS: the Origin check is what keeps other sites out.

import { isAllowedOrigin, isRoomCode, newRoomCode } from './guards'

export { RoomObject } from './room-object'

const SOCKET_PATH = /^\/rooms\/([^/]+)\/socket$/

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)
    const origin = request.headers.get('Origin')
    if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS)) return text('Forbidden', 403)

    // One limit per visitor's IP address, for everything that creates or
    // opens something: stops anyone guessing room codes or creating rooms
    // in bulk
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    const limited = async () => !(await env.ROOM_LIMITER.limit({ key: ip })).success

    if (url.pathname === '/rooms') {
      const cors = corsHeaders(origin)
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
      if (request.method !== 'POST') return text('Method not allowed', 405, cors)
      if (await limited()) return text('Too many requests', 429, cors)

      // A new code is almost always free; try a few in case it isn't
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newRoomCode()
        const room = env.ROOMS.get(env.ROOMS.idFromName(code))
        const created = await room.fetch('https://room/create', { method: 'POST' })
        if (created.status === 201) return Response.json({ code }, { status: 201, headers: cors })
      }
      return text('Could not create a room', 503, cors)
    }

    const socket = SOCKET_PATH.exec(url.pathname)
    if (socket) {
      const code = socket[1]
      if (!isRoomCode(code)) return text('Not found', 404)
      if (request.headers.get('Upgrade') !== 'websocket') return text('Expected a WebSocket', 426)
      if (await limited()) return text('Too many requests', 429)
      const room = env.ROOMS.get(env.ROOMS.idFromName(code))
      return room.fetch('https://room/socket', request)
    }

    return text('Not found', 404)
  },
} satisfies ExportedHandler<Env>

function corsHeaders(origin: string | null): HeadersInit {
  // Only ever echoes an origin that already passed isAllowedOrigin
  return origin
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        Vary: 'Origin',
      }
    : {}
}

function text(body: string, status: number, headers?: HeadersInit) {
  return new Response(body, { status, headers })
}
