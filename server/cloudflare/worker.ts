// The Worker in front of Outlinr's server. It checks every request, then
// hands it on:
//
//   /daily/…  → the daily leaderboard (daily-routes.ts, with D1)
//
// The live rooms (rooms.ts, with a Durable Object per room) are built but
// not connected yet.
//
// The game page is on another site (mikaelajohansson.com), so every call
// is a cross-origin request and needs CORS headers.

import { cleanUp, handleDaily } from './daily-routes'
import { isAllowedOrigin } from './guards'

// Wrangler needs the Durable Object class exported, even while no route
// uses it, because wrangler.jsonc declares it
export { RoomObject } from './room-object'

export default {
  async fetch(request, env): Promise<Response> {
    const origin = request.headers.get('Origin')
    if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS))
      return new Response('Forbidden', { status: 403 })
    const cors = corsHeaders(origin)
    // The browser asks first before sending JSON to another site
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })

    const { pathname } = new URL(request.url)
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    const response = pathname.startsWith('/daily/')
      ? await handleDaily(request, env, ip)
      : Response.json({ error: 'not-found' }, { status: 404 })
    return withHeaders(response, cors)
  },

  // The daily clean-up, at the time set in wrangler.jsonc
  async scheduled(_controller, env) {
    await cleanUp(env.DB, Date.now())
  },
} satisfies ExportedHandler<Env>

function corsHeaders(origin: string | null): Record<string, string> {
  // Only ever echoes an origin that already passed isAllowedOrigin
  return origin
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      }
    : {}
}

function withHeaders(response: Response, headers: Record<string, string>) {
  const copy = new Response(response.body, response)
  for (const [name, value] of Object.entries(headers)) copy.headers.set(name, value)
  return copy
}
