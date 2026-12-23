// What the Worker gets from wrangler.jsonc: the bindings and variables
interface Env {
  // The daily leaderboard's database
  DB: D1Database
  // Per IP address: starting games, submitting and reading boards
  DAILY_LIMITER: RateLimit
  // Per IP address: moves in a game
  MOVE_LIMITER: RateLimit
  // A secret (`wrangler secret put IP_SALT`, or .dev.vars locally), mixed
  // into IP hashes so they can't be reversed. See hashIp in guards.ts.
  IP_SALT?: string
  // Live rooms, built but not connected yet (see rooms.ts)
  ROOMS: DurableObjectNamespace<import('./room-object').RoomObject>
  ROOM_LIMITER: RateLimit
  // Comma-separated origins allowed to use the server
  ALLOWED_ORIGINS: string
}
