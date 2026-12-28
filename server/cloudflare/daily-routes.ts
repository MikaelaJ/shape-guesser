// The daily leaderboard's routes: the thin layer between HTTP, the D1
// database and the rules in server/daily.ts.
//
//   POST /daily/games                    → starts a game, answers { id }
//   POST /daily/games/:id/moves          → a clue, guess or next round
//   POST /daily/games/:id/submit         → puts the score on the board
//   GET  /daily/boards/:date/timed       → a day's board (or /untimed)
//
// Errors are JSON too, { error: code }, so the page can tell them apart.

import {
  BOARD_SIZE,
  MAX_SCORES_PER_CONNECTION,
  isDateKey,
  isGameId,
  lastClosedDate,
  parseMove,
  parseStart,
  parseSubmit,
  type Board,
  type StartAnswer,
  type SubmitAnswer,
} from '../../src/lib/leaderboard'
import { canSubmit, handleMove, reviewRounds, startDaily, totalOf, type DailyState } from '../daily'
import { hashIp, readJson } from './guards'

const GAME_PATH = /^\/daily\/games\/([^/]+)\/(moves|submit)$/
const BOARD_PATH = /^\/daily\/boards\/([^/]+)\/(timed|untimed)$/

// Unfinished and discarded games are deleted after this long: longer
// than any date stays open (about 50 hours, see isPlayableDate)
const GAME_TTL_MS = 3 * 24 * 60 * 60 * 1000

const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(body, { status, headers })
const fail = (status: number, error: string) => json({ error }, status)

export async function handleDaily(request: Request, env: Env, ip: string): Promise<Response> {
  const { pathname } = new URL(request.url)
  const { method } = request
  const limited = async (limiter: RateLimit) => !(await limiter.limit({ key: ip })).success

  if (pathname === '/daily/games') {
    if (method !== 'POST') return fail(405, 'method-not-allowed')
    if (await limited(env.DAILY_LIMITER)) return fail(429, 'too-many-requests')
    const start = parseStart(await readJson(request))
    if (!start) return fail(400, 'bad-request')
    const now = Date.now()
    const started = startDaily(start, now)
    if ('error' in started) return fail(400, started.error)
    const id = crypto.randomUUID()
    await env.DB.prepare('INSERT INTO games (id, state, created_at) VALUES (?, ?, ?)')
      .bind(id, JSON.stringify(started.state), now)
      .run()
    return json({ id } satisfies StartAnswer, 201)
  }

  const game = GAME_PATH.exec(pathname)
  if (game) {
    const [, id, action] = game
    if (!isGameId(id)) return fail(404, 'not-found')
    if (method !== 'POST') return fail(405, 'method-not-allowed')
    if (await limited(env.MOVE_LIMITER)) return fail(429, 'too-many-requests')
    const body = await readJson(request)
    return action === 'moves' ? move(env.DB, id, body) : submit(env, id, body, ip)
  }

  const board = BOARD_PATH.exec(pathname)
  if (board) {
    const [, date, kind] = board
    if (!isDateKey(date)) return fail(404, 'not-found')
    if (method !== 'GET') return fail(405, 'method-not-allowed')
    if (await limited(env.DAILY_LIMITER)) return fail(429, 'too-many-requests')
    // A board a few seconds old is fine, and spares the database when
    // many people look at once
    return json(await loadBoard(env.DB, date, kind === 'timed'), 200, {
      'Cache-Control': 'public, max-age=30',
    })
  }

  return fail(404, 'not-found')
}

async function move(db: D1Database, id: string, body: unknown) {
  const m = parseMove(body)
  if (!m) return fail(400, 'bad-request')
  // Load, apply the rules, save only if nobody saved in between. If
  // someone did (a retry racing the original), start again from the
  // newer state: the rules then see the move as already done.
  for (let attempt = 0; attempt < 3; attempt++) {
    const game = await loadGame(db, id)
    if (!game) return fail(404, 'not-found')
    const update = handleMove(game.state, m, Date.now())
    if ('error' in update) return fail(409, update.error)
    if (await saveGame(db, id, update.state, game.version)) return json(update.answer)
  }
  return fail(503, 'busy')
}

async function submit(env: Env, id: string, body: unknown, ip: string) {
  const request = parseSubmit(body)
  if (!request) return fail(400, 'bad-request')
  if (!env.IP_SALT) {
    // Without the salt the IP hashes could be reversed: refuse, don't
    // store something weaker
    console.error('IP_SALT is not set: run `wrangler secret put IP_SALT`')
    return fail(500, 'not-configured')
  }

  const game = await loadGame(env.DB, id)
  if (!game) return fail(404, 'not-found')
  if (!canSubmit(game.state)) return fail(409, 'cannot-submit')
  const { date, timed } = game.state
  const now = Date.now()
  if (date <= lastClosedDate(now)) return fail(409, 'board-closed')

  const ipHash = await hashIp(ip, date, env.IP_SALT)
  const already = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM scores WHERE date = ? AND ip_hash = ?',
  )
    .bind(date, ipHash)
    .first<{ n: number }>()
  if ((already?.n ?? 0) >= MAX_SCORES_PER_CONNECTION) return fail(429, 'too-many-scores')

  const score = totalOf(game.state)
  try {
    // One transaction: the game is marked submitted and the score added,
    // or neither. UNIQUE (game_id) stops a second submit that raced this
    // one past canSubmit.
    await env.DB.batch([
      env.DB.prepare('UPDATE games SET state = ?, version = version + 1 WHERE id = ?').bind(
        JSON.stringify({ ...game.state, submitted: true } satisfies DailyState),
        id,
      ),
      env.DB.prepare(
        `INSERT INTO scores
           (game_id, date, timed, name, score, created_at, ip_hash, rounds, game_seconds)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        date,
        timed ? 1 : 0,
        request.name,
        score,
        now,
        ipHash,
        // For reviewing the score by hand (see "The server" in README.md)
        JSON.stringify(reviewRounds(game.state)),
        Math.round((now - game.createdAt) / 1000),
      ),
    ])
  } catch (error) {
    if (String(error).includes('UNIQUE')) return fail(409, 'cannot-submit')
    throw error
  }

  // Ties share a place, like on any scoreboard
  const better = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM scores WHERE date = ? AND timed = ? AND score > ?',
  )
    .bind(date, timed ? 1 : 0, score)
    .first<{ n: number }>()
  const answer: SubmitAnswer = {
    rank: (better?.n ?? 0) + 1,
    board: await loadBoard(env.DB, date, timed),
  }
  return json(answer, 201)
}

async function loadGame(db: D1Database, id: string) {
  const row = await db
    .prepare('SELECT state, version, created_at FROM games WHERE id = ?')
    .bind(id)
    .first<{ state: string; version: number; created_at: number }>()
  return row
    ? {
        state: JSON.parse(row.state) as DailyState,
        version: row.version,
        createdAt: row.created_at,
      }
    : null
}

// Saves only if the game is still at `version`, i.e. nobody saved it since
// it was loaded. Without this, two requests at once could each load the
// same state and the second save would quietly undo the first.
async function saveGame(db: D1Database, id: string, state: DailyState, version: number) {
  const result = await db
    .prepare('UPDATE games SET state = ?, version = version + 1 WHERE id = ? AND version = ?')
    .bind(JSON.stringify(state), id, version)
    .run()
  return result.meta.changes === 1
}

async function loadBoard(db: D1Database, date: string, timed: boolean): Promise<Board> {
  const kind = timed ? 1 : 0
  const [top, count] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT name, score, RANK() OVER (ORDER BY score DESC) AS rank
         FROM scores WHERE date = ? AND timed = ?
         ORDER BY score DESC, created_at ASC LIMIT ?`,
      )
      .bind(date, kind, BOARD_SIZE),
    db.prepare('SELECT COUNT(*) AS n FROM scores WHERE date = ? AND timed = ?').bind(date, kind),
  ])
  return {
    date,
    timed,
    top: top.results.map((row) => ({
      rank: Number(row.rank),
      name: String(row.name),
      score: Number(row.score),
    })),
    count: Number(count.results[0]?.n ?? 0),
  }
}

// Run once a day by the Cron Trigger in wrangler.jsonc
export async function cleanUp(db: D1Database, now: number) {
  await db.batch([
    db.prepare('DELETE FROM games WHERE created_at < ?').bind(now - GAME_TTL_MS),
    // The per-connection count is only needed while a board is open
    db
      .prepare('UPDATE scores SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND date <= ?')
      .bind(lastClosedDate(now)),
  ])
}
