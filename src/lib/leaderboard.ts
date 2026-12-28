// The daily leaderboard's requests and answers, shared by the game page
// and the server. Plain TypeScript with no platform code, like
// protocol.ts for the live rooms.
//
// The daily is played through the server so a score can't be made up:
// the page sends each pin as it's dropped, the server keeps the clock
// and decides the points, and only a game the server scored can go on
// the board. A script that plays perfectly still can; that's handled by
// reviewing the board (see "The server" in README.md).
//
// Every request is untrusted: the parse functions are the only way one
// gets in, and they rebuild it from known fields only.

import { CLUE_TIMES, ROUNDS } from './game'
import type { LatLon } from './geo'
import { cleanName, nameProblem, type RoundResult } from './protocol'

// How many names a board shows
export const BOARD_SIZE = 20

// Scores one internet connection can add to a day's board. More than one,
// so a family or a classroom sharing a connection can all take part.
export const MAX_SCORES_PER_CONNECTION = 5

// Starts a daily game. `date` is the player's own date (todayKey), so
// the daily changes at their midnight, not the server's.
export type StartRequest = { date: string; timed: boolean; version: number }

// One step of the game. Each carries the round it's for, so a request
// sent twice (a retry on a bad connection) counts only once.
export type Move =
  // A clue: your clock moves forward to `upTo`, one of CLUE_TIMES
  | { type: 'clue'; round: number; upTo: number }
  // Your guess. No pin means your time ran out before you dropped one.
  | { type: 'guess'; round: number; pin: LatLon | null }
  // Done looking at the result: start round `round`
  | { type: 'next'; round: number }

export type SubmitRequest = { name: string }

// The game's id is also its key: only the page that started the game
// has it, so only that page can play it and submit its score
export type StartAnswer = { id: string }

export type BoardEntry = { rank: number; name: string; score: number }

export type Board = {
  date: string
  timed: boolean
  top: BoardEntry[]
  // How many scores the board has in all
  count: number
}

// Your place on the board, and the board itself
export type SubmitAnswer = { rank: number; board: Board }

export type MoveAnswer =
  | { type: 'clock'; elapsed: number }
  | { type: 'result'; round: number; result: RoundResult }
  | { type: 'round'; round: number }

const DATE = /^\d{4}-\d{2}-\d{2}$/

// A real date written YYYY-MM-DD, like todayKey makes. Rejects dates that
// don't exist, like 2026-02-30, which Date would quietly move to March.
export function isDateKey(date: string) {
  if (!DATE.test(date)) return false
  const time = Date.parse(date)
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === date
}

// Whether `date` (YYYY-MM-DD) is today somewhere on Earth at `now`.
// Time zones run from UTC−12 to UTC+14, so a date is open for about 50
// hours: from its midnight in the furthest east to its end in the
// furthest west. Anything else is refused, so nobody plays tomorrow's
// daily early or adds to a board that has closed.
export function isPlayableDate(date: string, now: number) {
  if (!isDateKey(date)) return false
  const start = Date.parse(date)
  const HOUR = 60 * 60 * 1000
  return now >= start - 14 * HOUR && now < start + 24 * HOUR + 12 * HOUR
}

// The last date whose board has closed everywhere (see isPlayableDate):
// it and every date before it take no more scores
export function lastClosedDate(now: number) {
  return new Date(now - 36 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const isGameId = (id: string) => UUID.test(id)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNumberIn = (value: unknown, limit: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit

const isRound = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < ROUNDS

export function parseStart(value: unknown): StartRequest | null {
  if (!isRecord(value)) return null
  const { date, timed, version } = value
  if (typeof date !== 'string' || typeof timed !== 'boolean' || !Number.isInteger(version))
    return null
  return { date, timed, version: version as number }
}

export function parseMove(value: unknown): Move | null {
  if (!isRecord(value) || !isRound(value.round)) return null
  const { round } = value
  switch (value.type) {
    case 'clue':
      return typeof value.upTo === 'number' && CLUE_TIMES.includes(value.upTo)
        ? { type: 'clue', round, upTo: value.upTo }
        : null
    case 'guess': {
      const { pin } = value
      if (pin === null) return { type: 'guess', round, pin: null }
      if (!isRecord(pin) || !isNumberIn(pin.lat, 90) || !isNumberIn(pin.lon, 180)) return null
      return { type: 'guess', round, pin: { lat: pin.lat, lon: pin.lon } }
    }
    case 'next':
      return { type: 'next', round }
    default:
      return null
  }
}

export function parseSubmit(value: unknown): SubmitRequest | null {
  if (!isRecord(value) || typeof value.name !== 'string') return null
  const name = cleanName(value.name)
  // The page checks first and says why (see DailyBoard.svelte); this is
  // the server refusing whatever got past it
  return nameProblem(name) ? null : { name }
}
