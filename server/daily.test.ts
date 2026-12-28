import { describe, expect, it } from 'vitest'
import { GRACE_SECONDS, ROUNDS, ROUND_SECONDS } from '../src/lib/game'
import type { LatLon } from '../src/lib/geo'
import type { Move, MoveAnswer } from '../src/lib/leaderboard'
import { PROTOCOL_VERSION } from '../src/lib/protocol'
import { canSubmit, handleMove, reviewRounds, startDaily, totalOf, type DailyState } from './daily'

// The daily for this date starts with Burkina Faso (pinned in game.test.ts)
const DATE = '2026-01-01'
const NOON = Date.UTC(2026, 0, 1, 12)
const OUAGADOUGOU = { lat: 12.37, lon: -1.53 }
const FAR_AWAY = { lat: -45, lon: 170 }

// A game and a fake clock. Each move keeps the new state and returns the answer.
function setup(timed = true) {
  let now = NOON
  const started = startDaily({ date: DATE, timed, version: PROTOCOL_VERSION }, now)
  if (!('state' in started)) throw new Error(started.error)
  let state: DailyState = started.state

  const move = (m: Move): MoveAnswer => {
    const update = handleMove(state, m, now)
    if ('error' in update) throw new Error(update.error)
    state = update.state
    return update.answer
  }
  const tryMove = (m: Move) => handleMove(state, m, now)
  const guess = (round: number, pin: LatLon | null = OUAGADOUGOU) => {
    const answer = move({ type: 'guess', round, pin })
    if (answer.type !== 'result') throw new Error(answer.type)
    return answer.result
  }

  return {
    get state() {
      return state
    },
    move,
    tryMove,
    guess,
    wait: (seconds: number) => {
      now += seconds * 1000
    },
  }
}

describe('starting', () => {
  it('refuses an old page, which could score different places', () => {
    expect(startDaily({ date: DATE, timed: true, version: PROTOCOL_VERSION - 1 }, NOON)).toEqual({
      error: 'update-needed',
    })
  })

  it('refuses a date that isn’t today anywhere', () => {
    expect(
      startDaily({ date: '2026-01-03', timed: true, version: PROTOCOL_VERSION }, NOON),
    ).toEqual({
      error: 'bad-date',
    })
  })
})

describe('scoring', () => {
  it('scores on the server’s clock', () => {
    const game = setup()
    game.wait(ROUND_SECONDS / 2)
    // Inside the place, half the time gone: 5000 × 75 %
    expect(game.guess(0)).toMatchObject({ km: 0, seconds: 30, score: 3750 })
    expect(game.state.phase).toBe('reveal')
  })

  it('doesn’t count the time spent looking at the result', () => {
    const game = setup()
    game.guess(0)
    game.wait(600)
    game.move({ type: 'next', round: 1 })
    game.wait(10)
    expect(game.guess(1, FAR_AWAY).seconds).toBe(10)
  })

  it('moves the clock to the clue, like in single player', () => {
    const game = setup()
    game.wait(5)
    expect(game.move({ type: 'clue', round: 0, upTo: 15 })).toEqual({ type: 'clock', elapsed: 15 })
    // 15 seconds gone: 5000 × 87.5 %
    expect(game.guess(0).score).toBe(4375)
  })

  it('never moves the clock back with a clue', () => {
    const game = setup()
    game.wait(20)
    expect(game.move({ type: 'clue', round: 0, upTo: 15 })).toEqual({ type: 'clock', elapsed: 20 })
  })

  it('with the timer off, only clues cost time', () => {
    const game = setup(false)
    game.wait(10 * ROUND_SECONDS)
    expect(game.guess(0).score).toBe(5000)
  })

  it('still counts a guess just after the time, at full time', () => {
    const game = setup()
    game.wait(ROUND_SECONDS + GRACE_SECONDS / 2)
    expect(game.guess(0)).toMatchObject({ seconds: ROUND_SECONDS, score: 2500 })
  })

  it('gives 0 for a guess after the grace time', () => {
    const game = setup()
    game.wait(ROUND_SECONDS + GRACE_SECONDS + 1)
    expect(game.guess(0)).toEqual({ guess: null, km: null, seconds: ROUND_SECONDS, score: 0 })
  })

  it('gives 0 when the time ran out without a pin', () => {
    const game = setup()
    game.wait(ROUND_SECONDS)
    expect(game.guess(0, null).score).toBe(0)
  })
})

describe('retries', () => {
  // A request can arrive twice on a bad connection: the page tries again
  // when the first answer never came back
  it('answers a second guess with the first result, and counts it once', () => {
    const game = setup()
    const first = game.guess(0)
    game.wait(5)
    expect(game.guess(0, FAR_AWAY)).toEqual(first)
    expect(game.state.results).toHaveLength(1)
  })

  it('moves to the next round once', () => {
    const game = setup()
    game.guess(0)
    game.move({ type: 'next', round: 1 })
    game.wait(5)
    expect(game.move({ type: 'next', round: 1 })).toEqual({ type: 'round', round: 1 })
    // The round's clock didn't restart
    expect(game.guess(1).seconds).toBe(5)
  })

  it('moves the clock once for the same clue', () => {
    const game = setup()
    game.move({ type: 'clue', round: 0, upTo: 15 })
    expect(game.move({ type: 'clue', round: 0, upTo: 15 })).toEqual({ type: 'clock', elapsed: 15 })
  })
})

describe('moves out of order', () => {
  it('refuses guessing a round that hasn’t started', () => {
    const game = setup()
    expect(game.tryMove({ type: 'guess', round: 1, pin: OUAGADOUGOU })).toEqual({
      error: 'out-of-order',
    })
  })

  it('refuses skipping a round', () => {
    const game = setup()
    expect(game.tryMove({ type: 'next', round: 1 })).toEqual({ error: 'out-of-order' })
    game.guess(0)
    expect(game.tryMove({ type: 'next', round: 2 })).toEqual({ error: 'out-of-order' })
  })

  it('refuses a clue after guessing', () => {
    const game = setup()
    game.guess(0)
    expect(game.tryMove({ type: 'clue', round: 0, upTo: 15 })).toEqual({ error: 'out-of-order' })
  })

  it('never changes the state it was given', () => {
    const game = setup()
    const before = game.state
    const copy = structuredClone(before)
    game.guess(0)
    expect(before).toEqual(copy)
  })
})

describe('a whole game', () => {
  it(`plays ${ROUNDS} rounds, then can be submitted`, () => {
    const game = setup()
    for (let round = 0; round < ROUNDS; round++) {
      if (round > 0) game.move({ type: 'next', round })
      expect(canSubmit(game.state)).toBe(false)
      game.guess(round, FAR_AWAY)
    }
    expect(game.state.phase).toBe('finished')
    expect(canSubmit(game.state)).toBe(true)
    expect(totalOf(game.state)).toBe(game.state.results.reduce((s, r) => s + r.score, 0))
    expect(canSubmit({ ...game.state, submitted: true })).toBe(false)
  })

  it('keeps a state that is plain JSON', () => {
    const game = setup()
    game.move({ type: 'clue', round: 0, upTo: 15 })
    game.guess(0)
    expect(JSON.parse(JSON.stringify(game.state))).toEqual(game.state)
  })

  it('keeps each round for review, rounded and without the pins', () => {
    const state = {
      results: [
        { guess: { lat: 1, lon: 2 }, km: 0, seconds: 3.14159, score: 4968 },
        { guess: { lat: 3, lon: 4 }, km: 812.6, seconds: 12.06, score: 3100 },
        { guess: null, km: null, seconds: 30, score: 0 },
      ],
    } as DailyState
    expect(reviewRounds(state)).toEqual([
      { seconds: 3.1, km: 0, score: 4968 },
      { seconds: 12.1, km: 813, score: 3100 },
      { seconds: 30, km: null, score: 0 },
    ])
  })
})
