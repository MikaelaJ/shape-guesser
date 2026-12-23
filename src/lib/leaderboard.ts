// The daily leaderboard's requests and answers, shared by the game page
// and the server. Plain TypeScript with no platform code, like
// protocol.ts for the live rooms.
//
// The daily is played through the server so the score can be trusted:
// the page sends each pin as it's dropped, the server keeps the clock
// and decides the points, and only a game the server scored can go on
// the board.
//
// Every request is untrusted: the parse functions are the only way one
// gets in, and they rebuild it from known fields only.

import { CLUE_TIMES, ROUNDS } from './game'
import type { LatLon } from './geo'
import { cleanName, type RoundResult } from './protocol'

// How many names a board shows
export const BOARD_SIZE = 20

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

export type BoardEntry = { rank: number; name: string; score: number }

export type Board = {
  date: string
  timed: boolean
  top: BoardEntry[]
  // How many scores the board has in all
  count: number
}

export type MoveAnswer =
  | { type: 'clock'; elapsed: number }
  | { type: 'result'; round: number; result: RoundResult }
  | { type: 'round'; round: number }

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/

// Whether `date` (YYYY-MM-DD) is today somewhere on Earth at `now`.
// Time zones run from UTC−12 to UTC+14, so a date is open for about 50
// hours: from its midnight in the furthest east to its end in the
// furthest west. Anything else is refused, so nobody plays tomorrow's
// daily early or adds to a board that has closed.
export function isPlayableDate(date: string, now: number) {
  const match = DATE.exec(date)
  if (!match) return false
  const [, y, m, d] = match.map(Number)
  const start = Date.UTC(y, m - 1, d)
  // Rejects dates that don't exist, like 2026-02-30
  if (new Date(start).toISOString().slice(0, 10) !== date) return false
  const HOUR = 60 * 60 * 1000
  return now >= start - 14 * HOUR && now < start + 24 * HOUR + 12 * HOUR
}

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
  return name ? { name } : null
}
