// Tests for the game flow. A .svelte.test.ts file, so runes work here too.
//
// Game starts an $effect for the clock, so it's created inside
// $effect.root, and flushSync() runs pending effects after a change, the
// way Svelte would before the next frame. The clock itself runs on fake
// timers: advancing them by 30 s takes no real time.

import { flushSync } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubmitOutcome } from '../lib/dailyClient'
import { ROUNDS, ROUND_SECONDS } from '../lib/game'
import type { Move, MoveAnswer } from '../lib/leaderboard'
import type { RoundResult } from '../lib/protocol'
import { MAX_SCORE, placeName } from '../lib/geo'
import { MAX_DIST, MIN_DIST, type View } from '../lib/view'
import { Game, SERVER_WAIT_MS, type Leaderboard, type RankedServer } from './game.svelte'

// On this date the daily challenge starts with Burkina Faso (pinned in
// lib/game.test.ts), so a pin in Ouagadougou is inside round 1
const DAY = new Date(2026, 0, 1, 12)
const OUAGADOUGOU = { lat: 12.37, lon: -1.53 }
const FAR_AWAY = { lat: -45, lon: 170 }

let cleanups: (() => void)[] = []
// Game reads document.hidden to pause the clock in a hidden tab
const page = { hidden: false }

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'],
    now: DAY,
  })
  page.hidden = false
  vi.stubGlobal('document', page)
})

afterEach(() => {
  for (const cleanup of cleanups) cleanup()
  cleanups = []
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setup({ timer = true, leaderboard = null as Leaderboard | null } = {}) {
  const view: View = {
    lat: 20,
    lon: 10,
    dist: 3,
    targetLat: 20,
    targetLon: 10,
    targetDist: 3,
    spin: true,
  }
  const announced: string[] = []
  const play = vi.fn()
  const settings = $state({ timer })
  let game!: Game
  cleanups.push(
    $effect.root(() => {
      game = new Game({
        view,
        timerOn: () => settings.timer,
        play,
        announce: (message) => announced.push(message),
        leaderboard,
      })
    }),
  )
  return {
    game,
    view,
    play,
    settings,
    announced,
    last: () => announced.at(-1),
    startDaily: () => {
      game.start(true)
      flushSync()
    },
    // Lets the round's clock run for this many seconds
    wait: (seconds: number) => {
      vi.advanceTimersByTime(seconds * 1000)
      flushSync()
    },
  }
}

describe('starting', () => {
  it('picks today’s places, starts round 1 and stops the idle spin', () => {
    const { game, view, last, startDaily } = setup()
    startDaily()
    expect(game.phase).toBe('guessing')
    expect(game.rounds).toHaveLength(ROUNDS)
    expect(placeName(game.current!)).toBe('Burkina Faso')
    expect(view.spin).toBe(false)
    expect(last()).toMatch(/^Round 1 of 5\. Where is this shape\?/)
  })

  it('starts fresh when played again', () => {
    const { game, startDaily } = setup()
    startDaily()
    game.guess(OUAGADOUGOU)
    startDaily()
    expect(game.results).toEqual([])
    expect(game.round).toBe(0)
    expect(game.pin).toBeNull()
    expect(game.elapsed).toBe(0)
  })
})

describe('pins and guesses', () => {
  it('announces where a pin was dropped, with a sound', () => {
    const { game, play, last, startDaily } = setup()
    startDaily()
    game.placePin(OUAGADOUGOU)
    expect(game.pin).toEqual(OUAGADOUGOU)
    expect(play).toHaveBeenCalledOnce()
    expect(last()).toBe('Pin placed at 12° N, 2° W. Press Enter or the Guess button to guess.')
  })

  it('does nothing when guessing without a pin', () => {
    const { game, startDaily } = setup()
    startDaily()
    game.guess()
    expect(game.phase).toBe('guessing')
    expect(game.results).toEqual([])
  })

  it('ignores pins and guesses outside a round', () => {
    const { game, play, announced, startDaily } = setup()
    game.placePin(OUAGADOUGOU) // on the intro screen
    game.guess(OUAGADOUGOU)
    expect(game.pin).toBeNull()
    expect(play).not.toHaveBeenCalled()
    expect(announced).toEqual([])

    startDaily()
    game.guess(FAR_AWAY)
    const result = game.lastResult
    game.placePin(OUAGADOUGOU) // during the reveal
    game.guess(OUAGADOUGOU)
    expect(game.results).toHaveLength(1)
    expect(game.lastResult).toBe(result)
    expect(game.pin).toEqual(FAR_AWAY)
  })

  it('scores a guess inside the place as perfect, and says so', () => {
    const { game, last, startDaily } = setup()
    startDaily()
    game.placePin(OUAGADOUGOU)
    game.guess()
    expect(game.phase).toBe('reveal')
    expect(game.lastResult).toMatchObject({ km: 0, score: MAX_SCORE, seconds: 0 })
    expect(last()).toBe("Spot on, that's inside Burkina Faso! 0 seconds. 5000 points.")
  })

  it('announces the distance for a miss', () => {
    const { game, last, startDaily } = setup()
    startDaily()
    game.guess(FAR_AWAY)
    expect(last()).toMatch(
      /^It was Burkina Faso\. You were [\d,]+ km away, after 0 seconds\. \d+ points\.$/,
    )
  })

  it('flies the camera out to frame the guess and the answer', () => {
    const { game, view, startDaily } = setup()
    startDaily()
    game.guess(FAR_AWAY)
    expect(view.targetDist).toBeGreaterThanOrEqual(MIN_DIST)
    expect(view.targetDist).toBeLessThanOrEqual(MAX_DIST)
    expect(view.targetLat).toBeGreaterThanOrEqual(-90)
    expect(view.targetLat).toBeLessThanOrEqual(90)
  })
})

describe('the clock', () => {
  it('counts down while guessing and lowers the speed bonus', () => {
    const { game, startDaily, wait } = setup()
    startDaily()
    wait(ROUND_SECONDS / 2)
    expect(game.elapsed).toBeCloseTo(ROUND_SECONDS / 2)
    game.guess(OUAGADOUGOU)
    expect(game.lastResult?.score).toBe(3750) // 5000 × 75 %
  })

  it('warns once at 10 seconds left', () => {
    const { announced, startDaily, wait } = setup()
    startDaily()
    wait(ROUND_SECONDS - 5)
    expect(announced.filter((m) => m === '10 seconds left.')).toHaveLength(1)
  })

  it('gives 0 when time runs out without a pin', () => {
    const { game, last, startDaily, wait } = setup()
    startDaily()
    wait(ROUND_SECONDS + 1)
    expect(game.phase).toBe('reveal')
    expect(game.lastResult).toMatchObject({ guess: null, km: null, score: 0 })
    expect(last()).toBe("Time's up! It was Burkina Faso. 0 points.")
  })

  it('counts a dropped pin as the guess when time runs out', () => {
    const { game, startDaily, wait } = setup()
    startDaily()
    game.placePin(OUAGADOUGOU)
    wait(ROUND_SECONDS + 1)
    expect(game.lastResult).toMatchObject({ km: 0, seconds: ROUND_SECONDS, score: 2500 })
  })

  it('pauses while the tab is hidden', () => {
    const { game, startDaily, wait } = setup()
    startDaily()
    page.hidden = true
    wait(20)
    expect(game.elapsed).toBe(0)
    page.hidden = false
    wait(5)
    expect(game.elapsed).toBeCloseTo(5)
  })

  it('stops when the timer is turned off mid-round', () => {
    const { game, settings, startDaily, wait } = setup()
    startDaily()
    wait(5)
    settings.timer = false
    flushSync()
    wait(ROUND_SECONDS * 2)
    expect(game.elapsed).toBeCloseTo(5)
    expect(game.phase).toBe('guessing')
  })

  it('stops between rounds', () => {
    const { game, startDaily, wait } = setup()
    startDaily()
    game.guess(OUAGADOUGOU)
    flushSync()
    wait(ROUND_SECONDS * 2)
    expect(game.phase).toBe('reveal')
    expect(game.elapsed).toBe(0)
  })
})

describe('clues', () => {
  it('skips the clock ahead to the next clue and announces it', () => {
    const { game, last, startDaily } = setup()
    startDaily()
    game.takeClue()
    expect(game.elapsed).toBe(15)
    expect(game.cluesShown).toBe(1)
    expect(last()).toMatch(/^Clue\. Population: /)
    game.guess(OUAGADOUGOU)
    expect(game.lastResult?.score).toBe(4375) // 5000 × 87.5 %
  })

  it('costs the same with the timer off, and never runs out', () => {
    const { game, startDaily, wait } = setup({ timer: false })
    startDaily()
    wait(ROUND_SECONDS * 2)
    expect(game.elapsed).toBe(0)
    game.takeClue()
    game.takeClue()
    game.takeClue()
    expect(game.elapsed).toBe(45)
    expect(game.cluesShown).toBe(3)
    game.takeClue() // no more clues: nothing happens
    expect(game.elapsed).toBe(45)
    expect(game.phase).toBe('guessing')
  })
})

describe('a whole game', () => {
  it(`plays ${ROUNDS} rounds, then shows and announces the total`, () => {
    const { game, view, last, startDaily } = setup()
    startDaily()
    for (let round = 1; round <= ROUNDS; round++) {
      expect(game.round).toBe(round - 1)
      game.guess(FAR_AWAY)
      game.next()
      flushSync()
      if (round < ROUNDS) expect(last()).toMatch(new RegExp(`^Round ${round + 1} of 5\\.`))
    }
    expect(game.phase).toBe('summary')
    expect(game.results).toHaveLength(ROUNDS)
    expect(last()).toBe(`Game over. You scored ${game.total} out of ${ROUNDS * MAX_SCORE} points.`)
    expect(view.spin).toBe(true)
  })
})

// A fake leaderboard server. It scores every guess 1234 points in 7
// seconds, so a test can tell the server's score from the page's own.
// `answer` decides how it answers: normally, not at all, or as if offline.
function fakeLeaderboard({ playedOn = null as string | null } = {}) {
  const moves: Move[] = []
  const state = {
    playedOn,
    answer: 'normally' as 'normally' | 'never' | 'offline',
    result: { guess: OUAGADOUGOU, km: 0, seconds: 7, score: 1234 } as RoundResult,
  }
  const reply = <T>(value: T): Promise<T | null> =>
    state.answer === 'never'
      ? new Promise(() => {})
      : Promise.resolve(state.answer === 'offline' ? null : value)
  const server = {
    start: vi.fn(async () => state.answer !== 'offline'),
    move: vi.fn((move: Move) => {
      moves.push(move)
      const answer: MoveAnswer =
        move.type === 'guess'
          ? { type: 'result', round: move.round, result: state.result }
          : move.type === 'clue'
            ? { type: 'clock', elapsed: move.upTo }
            : { type: 'round', round: move.round }
      return reply(answer)
    }),
    submit: vi.fn(async (): Promise<SubmitOutcome> => ({
      ok: true,
      answer: { rank: 1, board: { date: '2026-01-01', timed: true, top: [], count: 1 } },
    })),
    abandon: vi.fn(),
  } satisfies RankedServer
  const leaderboard: Leaderboard = {
    connect: vi.fn(() => server),
    playedOn: () => state.playedOn,
    markPlayed: (date) => {
      state.playedOn = date
    },
  }
  return { leaderboard, server, moves, state }
}

// Lets the fake server's promises resolve, then runs pending effects
async function settle() {
  await vi.advanceTimersByTimeAsync(0)
  flushSync()
}

describe('playing the daily for the board', () => {
  it('starts the game on the server, timed as the page is, and remembers the day', () => {
    const { leaderboard, server, state } = fakeLeaderboard()
    const { game, startDaily } = setup({ leaderboard })
    startDaily()
    expect(server.start).toHaveBeenCalledWith('2026-01-01', true)
    expect(game.boardStatus).toBe('ranked')
    expect(state.playedOn).toBe('2026-01-01')
  })

  it('shows the server’s score, not its own', async () => {
    const { leaderboard } = fakeLeaderboard()
    const { game, startDaily, last } = setup({ leaderboard })
    startDaily()
    game.guess(OUAGADOUGOU)
    expect(game.checking).toBe(true)
    expect(game.phase).toBe('guessing')
    await settle()
    expect(game.checking).toBe(false)
    expect(game.phase).toBe('reveal')
    expect(game.lastResult).toMatchObject({ score: 1234, seconds: 7, km: 0 })
    expect(last()).toMatch(/1234 points/)
  })

  it('ignores pins, clues and guesses while waiting for the server', async () => {
    const { leaderboard, moves } = fakeLeaderboard()
    const { game, startDaily } = setup({ leaderboard })
    startDaily()
    game.guess(OUAGADOUGOU)
    game.placePin(FAR_AWAY)
    game.takeClue()
    game.guess(FAR_AWAY)
    await settle()
    expect(moves).toEqual([{ type: 'guess', round: 0, pin: OUAGADOUGOU }])
    expect(game.results).toHaveLength(1)
  })

  it('sends clues and the next round, naming the round', async () => {
    const { leaderboard, moves } = fakeLeaderboard()
    const { game, startDaily } = setup({ leaderboard })
    startDaily()
    game.takeClue()
    game.guess(OUAGADOUGOU)
    await settle()
    game.next()
    expect(moves).toEqual([
      { type: 'clue', round: 0, upTo: 15 },
      { type: 'guess', round: 0, pin: OUAGADOUGOU },
      { type: 'next', round: 1 },
    ])
  })

  it('tells the server when the time ran out without a pin', () => {
    const { leaderboard, moves } = fakeLeaderboard()
    const { startDaily, wait } = setup({ leaderboard })
    startDaily()
    wait(ROUND_SECONDS + 1)
    expect(moves).toEqual([{ type: 'guess', round: 0, pin: null }])
  })

  it('shows time’s up when the server’s clock ran out before the guess arrived', async () => {
    const { leaderboard, state } = fakeLeaderboard()
    const { game, startDaily } = setup({ leaderboard })
    startDaily()
    state.result = { guess: null, km: null, seconds: ROUND_SECONDS, score: 0 }
    game.guess(OUAGADOUGOU)
    await settle()
    expect(game.lastResult).toMatchObject({ guess: null, score: 0 })
  })

  it('keeps counting in a hidden tab on the timed daily, as the server does', () => {
    const { leaderboard } = fakeLeaderboard()
    const { game, startDaily, wait } = setup({ leaderboard })
    startDaily()
    page.hidden = true
    wait(20)
    expect(game.elapsed).toBeCloseTo(20, 0)
  })

  it('submits the score at the end', async () => {
    const { leaderboard, server } = fakeLeaderboard()
    const { game, startDaily } = setup({ leaderboard })
    startDaily()
    for (let round = 0; round < ROUNDS; round++) {
      game.guess(FAR_AWAY)
      await settle()
      game.next()
    }
    expect((await game.submit('Ada')).ok).toBe(true)
    expect(server.submit).toHaveBeenCalledWith('Ada')
    expect(game.boardStatus).toBe('submitted')
    expect((await game.submit('Ada')).ok).toBe(false)
  })
})

describe('when the daily can’t go on the board', () => {
  it('doesn’t count a second daily on the same day', () => {
    const { leaderboard } = fakeLeaderboard({ playedOn: '2026-01-01' })
    const { game, startDaily } = setup({ leaderboard })
    startDaily()
    expect(game.boardStatus).toBe('already-played')
    expect(leaderboard.connect).not.toHaveBeenCalled()
  })

  it('never uses the server for random shapes', () => {
    const { leaderboard } = fakeLeaderboard()
    const { game } = setup({ leaderboard })
    game.start(false)
    expect(game.boardStatus).toBe('none')
    expect(leaderboard.connect).not.toHaveBeenCalled()
  })

  it('plays on with its own score when the server is lost', async () => {
    const { leaderboard, server, state } = fakeLeaderboard()
    const { game, startDaily, last } = setup({ leaderboard })
    startDaily()
    state.answer = 'offline'
    game.guess(OUAGADOUGOU)
    await settle()
    expect(game.boardStatus).toBe('offline')
    expect(game.lastResult?.score).toBe(5000)
    expect(server.abandon).toHaveBeenCalled()
    expect(last()).toMatch(/Spot on/)
  })

  it('stops waiting for a server that doesn’t answer', async () => {
    const { leaderboard, state } = fakeLeaderboard()
    const { game, startDaily } = setup({ leaderboard })
    startDaily()
    state.answer = 'never'
    game.guess(OUAGADOUGOU)
    await vi.advanceTimersByTimeAsync(SERVER_WAIT_MS)
    flushSync()
    expect(game.phase).toBe('reveal')
    expect(game.boardStatus).toBe('offline')
    expect(game.lastResult?.score).toBe(5000)
  })

  it('drops off the board when the server can’t start the game', async () => {
    const { leaderboard, state } = fakeLeaderboard()
    state.answer = 'offline'
    const { game, startDaily } = setup({ leaderboard })
    startDaily()
    await settle()
    expect(game.boardStatus).toBe('offline')
  })

  it('drops off the board when the timer is changed, and pauses again in a hidden tab', () => {
    const { leaderboard } = fakeLeaderboard()
    const { game, startDaily, settings, wait, last } = setup({ leaderboard })
    startDaily()
    settings.timer = false
    flushSync()
    expect(game.boardStatus).toBe('timer-changed')
    expect(last()).toMatch(/won’t go on today’s board/)
    settings.timer = true
    flushSync()
    page.hidden = true
    wait(20)
    expect(game.elapsed).toBe(0)
  })

  it('ignores an answer that arrives after a new game has started', async () => {
    const { leaderboard } = fakeLeaderboard()
    const { game, startDaily } = setup({ leaderboard })
    startDaily()
    game.guess(OUAGADOUGOU)
    game.start(false)
    await settle()
    expect(game.results).toEqual([])
    expect(game.phase).toBe('guessing')
  })
})
