// What the Worker gets from wrangler.jsonc: the bindings and variables
interface Env {
  ROOMS: DurableObjectNamespace<import('./room-object').RoomObject>
  ROOM_LIMITER: RateLimit
  // Comma-separated origins allowed to use the rooms
  ALLOWED_ORIGINS: string
}
