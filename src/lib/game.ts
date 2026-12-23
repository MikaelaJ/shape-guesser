import { allPlaces, distanceToPlace, scoreFor, scoreScaleFor, type LatLon, type Place } from './geo'

export const ROUNDS = 5

// Seconds per round, and when each clue appears
export const ROUND_SECONDS = 60
export const CLUE_TIMES = [15, 30, 45]

// When the server keeps the clock: a guess may arrive this long after the
// time is up and still count, at full time. The player's page sends its
// pin when its own clock runs out, and the message takes a moment to
// arrive.
export const GRACE_SECONDS = 2

// The faster you guess, the more of the points you keep: all of them
// straight away, half when the time runs out
export const speedFactor = (seconds: number) =>
  1 - (0.5 * Math.min(seconds, ROUND_SECONDS)) / ROUND_SECONDS

// One round's points: how close the guess was, kept in full or partly
// depending on the time. The only place the formula lives, so single
// player and the server always agree on a score.
export function scoreRound(place: Place, guess: LatLon, seconds: number) {
  const { km, nearest } = distanceToPlace(place, guess)
  const score = Math.round(scoreFor(km, scoreScaleFor(place)) * speedFactor(seconds))
  return { km, nearest, score }
}

// Small seeded random number generator (mulberry32), so the daily
// challenge gives everyone the same five places without a backend.
function seededRandom(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hash(text: string) {
  let h = 2166136261
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619)
  return h >>> 0
}

export function todayKey(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function pickPlaces(seed: string | null): Place[] {
  const random = seed ? seededRandom(hash(seed)) : Math.random
  const pool = [...allPlaces]
  // Partial Fisher-Yates shuffle: only the first ROUNDS are needed
  for (let i = 0; i < ROUNDS; i++) {
    const j = i + Math.floor(random() * (pool.length - i))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool.slice(0, ROUNDS)
}

// Emoji summary for sharing, one square per round
export function scoreSquare(score: number) {
  if (score >= 4000) return '🟩'
  if (score >= 2000) return '🟨'
  return '🟥'
}
