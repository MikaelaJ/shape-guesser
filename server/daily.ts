// The rules of one daily-challenge game played through the server, so its
// score can go on the leaderboard. Like room.ts: the state and one move
// in, the new state and an answer out. No platform code, no clock (time
// comes in as `now`) and the state is plain JSON, so the Worker can keep
// it in a database row between requests.
//
// The server keeps each round's clock from when the round started, and
// scores the pin with the same scoreRound as single player. The page
// shows the server's result, so the two never disagree.

import { GRACE_SECONDS, ROUNDS, ROUND_SECONDS, pickPlaces, scoreRound } from '../src/lib/game'
import type { Move, MoveAnswer, StartRequest } from '../src/lib/leaderboard'
import { isPlayableDate } from '../src/lib/leaderboard'
import { PROTOCOL_VERSION, type RoundResult } from '../src/lib/protocol'

export type DailyState = {
  // The player's date: which daily, and which board it can go on
  date: string
  timed: boolean
  // 'finished' once the last round has a result
  phase: 'guessing' | 'reveal' | 'finished'
  round: number
  // Server time in ms when this round started
  roundStartedAt: number
  // Seconds this round's clues moved the clock forward
  skipped: number
  // One per round played so far
  results: RoundResult[]
  submitted: boolean
}

export type StartError = 'update-needed' | 'bad-date'

// A move that doesn't fit where the game is, e.g. a guess for a round
// that hasn't started. A page in step with the server never sends one.
export type MoveError = 'out-of-order'

export function startDaily(
  request: StartRequest,
  now: number,
): { state: DailyState } | { error: StartError } {
  // An old page could pick different places than the server scores
  if (request.version !== PROTOCOL_VERSION) return { error: 'update-needed' }
  if (!isPlayableDate(request.date, now)) return { error: 'bad-date' }
  return {
    state: {
      date: request.date,
      timed: request.timed,
      phase: 'guessing',
      round: 0,
      roundStartedAt: now,
      skipped: 0,
      results: [],
      submitted: false,
    },
  }
}

const timedOut: RoundResult = { guess: null, km: null, seconds: ROUND_SECONDS, score: 0 }

export function handleMove(
  previous: DailyState,
  move: Move,
  now: number,
): { state: DailyState; answer: MoveAnswer } | { error: MoveError } {
  const state = structuredClone(previous)
  const outOfOrder = { error: 'out-of-order' } as const

  // Seconds into the round on the server's clock: the real time with the
  // timer on, plus what clues skipped. With the timer off, only clues
  // cost time, as in single player.
  const real = state.timed ? (now - state.roundStartedAt) / 1000 : 0
  const guessing = state.phase === 'guessing' && move.round === state.round

  switch (move.type) {
    case 'clue': {
      if (!guessing) return outOfOrder
      // Moves the clock to at least `upTo`, never back. Sent twice, it
      // changes nothing the second time.
      state.skipped = Math.max(state.skipped, move.upTo - real)
      return { state, answer: { type: 'clock', elapsed: real + state.skipped } }
    }

    case 'guess': {
      // Already guessed: the same result again, so a retry is harmless
      const earlier = state.results[move.round]
      if (earlier) return { state, answer: { type: 'result', round: move.round, result: earlier } }
      if (!guessing) return outOfOrder

      const elapsed = real + state.skipped
      const late = state.timed && elapsed >= ROUND_SECONDS + GRACE_SECONDS
      let result = timedOut
      if (move.pin && !late) {
        const seconds = Math.min(elapsed, ROUND_SECONDS)
        const place = pickPlaces(state.date)[state.round]
        const { km, score } = scoreRound(place, move.pin, seconds)
        result = { guess: move.pin, km, seconds, score }
      }
      state.results.push(result)
      state.phase = state.round + 1 >= ROUNDS ? 'finished' : 'reveal'
      return { state, answer: { type: 'result', round: move.round, result } }
    }

    case 'next': {
      // Already there: a retry
      if (move.round <= state.round && !(move.round === state.round && state.phase === 'reveal'))
        return { state, answer: { type: 'round', round: state.round } }
      if (state.phase !== 'reveal' || move.round !== state.round + 1) return outOfOrder
      state.round = move.round
      state.phase = 'guessing'
      state.roundStartedAt = now
      state.skipped = 0
      return { state, answer: { type: 'round', round: state.round } }
    }
  }
}

export const totalOf = (state: DailyState) => state.results.reduce((sum, r) => sum + r.score, 0)

// Only a game the server scored all the way through, and only once
export const canSubmit = (state: DailyState) => state.phase === 'finished' && !state.submitted

// One round as kept with a score, for reviewing it by hand
// (migrations/0002_score_review.sql). Rounded, since it's for reading:
// tenths of a second, whole kilometres. No pins: they aren't needed to
// spot a script, so they aren't kept.
export type ReviewRound = { seconds: number; km: number | null; score: number }

export const reviewRounds = (state: DailyState): ReviewRound[] =>
  state.results.map(({ seconds, km, score }) => ({
    seconds: Math.round(seconds * 10) / 10,
    km: km === null ? null : Math.round(km),
    score,
  }))
