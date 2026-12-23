// Talks to the daily leaderboard server (server/cloudflare/daily-routes.ts)
// for one game. Plain TypeScript with fetch, so it's tested without a
// browser or a server.
//
// The game never waits on this to keep going: if the server is slow or
// gone, the game is played on in the page and just can't go on the board.
// So every call answers null (or an error code) instead of throwing.

import type {
  Board,
  Move,
  MoveAnswer,
  StartAnswer,
  StartRequest,
  SubmitAnswer,
} from './leaderboard'
import { PROTOCOL_VERSION } from './protocol'

export type SubmitOutcome =
  | { ok: true; answer: SubmitAnswer }
  // `error` is the server's code (e.g. 'too-many-scores'), or 'offline'
  // when it couldn't be reached
  | { ok: false; error: string }

type Options = {
  baseUrl: string
  fetch?: typeof fetch
  // Waits before each retry after a failed request
  retryDelays?: number[]
  // How long one request may take
  timeoutMs?: number
}

type Reply = { status: number; data: unknown } | null

export class DailyClient {
  #baseUrl: string
  #fetch: typeof fetch
  #retryDelays: number[]
  #timeoutMs: number
  #id: string | null = null
  // Requests go one at a time, in the order they were made, so the server
  // sees the moves in the order they happened
  #queue: Promise<unknown> = Promise.resolve()
  #broken = false

  constructor({ baseUrl, fetch: f = fetch, retryDelays = [300, 1000], timeoutMs = 5000 }: Options) {
    this.#baseUrl = baseUrl.replace(/\/$/, '')
    // Called on its own (not as this.#fetch(...)), so it keeps working
    // when it's the browser's own fetch, which needs `window` as `this`
    this.#fetch = (input, init) => f(input, init)
    this.#retryDelays = retryDelays
    this.#timeoutMs = timeoutMs
  }

  // True once the game can't go on the board any more: a request failed,
  // or the game gave up on the server
  get broken() {
    return this.#broken
  }

  // Stops sending this game's moves. Anything still queued answers null.
  abandon() {
    this.#broken = true
  }

  start(date: string, timed: boolean): Promise<boolean> {
    return this.#enqueue(async () => {
      const body: StartRequest = { date, timed, version: PROTOCOL_VERSION }
      const reply = await this.#send('POST', '/daily/games', body)
      if (reply?.status !== 201) return false
      this.#id = (reply.data as StartAnswer).id
      return true
    }, false)
  }

  move(move: Move): Promise<MoveAnswer | null> {
    return this.#enqueue(async () => {
      const reply = await this.#send('POST', `/daily/games/${this.#id}/moves`, move)
      return reply?.status === 200 ? (reply.data as MoveAnswer) : null
    }, null)
  }

  // Submitting doesn't count as breaking the game: if it fails, the
  // player can try again
  async submit(name: string): Promise<SubmitOutcome> {
    await this.#queue
    if (this.#broken || !this.#id) return { ok: false, error: 'cannot-submit' }
    const reply = await this.#send('POST', `/daily/games/${this.#id}/submit`, { name })
    if (!reply) return { ok: false, error: 'offline' }
    if (reply.status === 201) return { ok: true, answer: reply.data as SubmitAnswer }
    return { ok: false, error: errorCode(reply.data) }
  }

  // Runs `task` after everything before it. A failure breaks the game, and
  // once broken, nothing more is sent.
  #enqueue<T>(task: () => Promise<T | false | null>, failed: T): Promise<T> {
    const run = this.#queue.then(async () => {
      if (this.#broken) return failed
      const result = await task()
      if (result === null || result === false) {
        this.#broken = true
        return failed
      }
      return result as T
    })
    this.#queue = run
    return run
  }

  #send(method: string, path: string, body?: unknown) {
    return request(this.#fetch, this.#baseUrl + path, method, body, {
      retryDelays: this.#retryDelays,
      timeoutMs: this.#timeoutMs,
    })
  }
}

// One day's board, or null if the server couldn't be reached
export async function fetchBoard(
  baseUrl: string,
  date: string,
  timed: boolean,
  f: typeof fetch = fetch,
): Promise<Board | null> {
  const url = `${baseUrl.replace(/\/$/, '')}/daily/boards/${date}/${timed ? 'timed' : 'untimed'}`
  const reply = await request((input, init) => f(input, init), url, 'GET', undefined, {
    retryDelays: [500],
    timeoutMs: 5000,
  })
  return reply?.status === 200 ? (reply.data as Board) : null
}

const errorCode = (data: unknown) =>
  typeof data === 'object' &&
  data !== null &&
  typeof (data as { error?: unknown }).error === 'string'
    ? (data as { error: string }).error
    : 'unknown'

// One request, tried again after a network error or a server error (5xx).
// Safe to repeat: every move names its round, so the server counts it
// once (see Move in leaderboard.ts). Other answers (4xx) are final.
async function request(
  f: typeof fetch,
  url: string,
  method: string,
  body: unknown,
  { retryDelays, timeoutMs }: { retryDelays: number[]; timeoutMs: number },
): Promise<Reply> {
  for (let attempt = 0; ; attempt++) {
    let reply: Reply = null
    try {
      const response = await f(url, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
      reply = { status: response.status, data: await response.json().catch(() => null) }
    } catch {
      // Offline, refused or timed out: try again below
    }
    if (reply && reply.status < 500) return reply
    if (attempt >= retryDelays.length) return null
    await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]))
  }
}
