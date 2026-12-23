// Small checks at the edge of the room server: room codes, which pages may
// connect, and how fast a connection may send. Plain functions, so they're
// tested in Node like the room itself.

// Room codes are typed by people, so no letters that look alike (0/O,
// 1/I/L). 30 characters, 6 long: about 730 million codes. Guessing one
// isn't practical as long as the Worker limits how fast anyone can try
// (see the rate limit in wrangler.jsonc), and a guessed code only lets
// you join a lobby, not see anything.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ2345678'
export const ROOM_CODE_LENGTH = 6
const ROOM_CODE = new RegExp(`^[${ALPHABET}]{${ROOM_CODE_LENGTH}}$`)

export function newRoomCode(random = crypto.getRandomValues.bind(crypto)) {
  // Rejection sampling: 256 isn't a multiple of 30, so bytes from 240 up
  // are skipped. Otherwise the first 16 letters would come up more often.
  const limit = 256 - (256 % ALPHABET.length)
  let code = ''
  while (code.length < ROOM_CODE_LENGTH) {
    for (const byte of random(new Uint8Array(16))) {
      if (byte < limit && code.length < ROOM_CODE_LENGTH) code += ALPHABET[byte % ALPHABET.length]
    }
  }
  return code
}

export const isRoomCode = (code: string) => ROOM_CODE.test(code)

// Browsers send an Origin header with every WebSocket and cross-site
// request, and a page can't fake it. Checking it stops other websites
// from opening rooms or connecting their visitors to our rooms ("cross-
// site WebSocket hijacking"). Requests with no Origin come from scripts
// or tools, which could send any Origin they like anyway, so refusing
// them would protect nothing.
export function isAllowedOrigin(origin: string | null, allowed: string) {
  if (origin === null) return true
  return allowed
    .split(',')
    .map((o) => o.trim())
    .includes(origin)
}

// A fixed window per connection: at most `max` messages per `windowMs`.
// A real player sends a handful per round (join, clues, a guess, ready),
// so the limit is generous; it's there to stop a client flooding the room.
export class MessageLimit {
  #max: number
  #windowMs: number
  #windowStart = 0
  #count = 0

  constructor(max = 20, windowMs = 10_000) {
    this.#max = max
    this.#windowMs = windowMs
  }

  // Counts one message at time `now`; false means over the limit
  allow(now: number) {
    if (now - this.#windowStart >= this.#windowMs) {
      this.#windowStart = now
      this.#count = 0
    }
    this.#count += 1
    return this.#count <= this.#max
  }
}

// An IP address is personal data, so the server never stores one. To count
// scores per connection it keeps this instead: a SHA-256 hash of the
// address mixed with the date and a secret salt. Without the salt there
// are few enough IPv4 addresses to try every one; without the date, the
// same connection could be followed from day to day. The hash is also
// deleted once the day's board has closed.
export async function hashIp(ip: string, date: string, salt: string) {
  const data = new TextEncoder().encode(`${salt}\n${date}\n${ip}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// Reads a small JSON body, or null if it's too big or isn't JSON. Every
// request the game sends is well under a kilobyte.
export async function readJson(request: Request, maxBytes = 1024): Promise<unknown> {
  const length = Number(request.headers.get('Content-Length') ?? 0)
  if (length > maxBytes) return null
  const text = await request.text()
  if (text.length > maxBytes) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
