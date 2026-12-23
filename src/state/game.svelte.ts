// The single-player game flow: rounds, the clock, clues, guesses and
// results, as reactive state. The rules themselves (scoring, timing,
// picks) are plain functions in src/lib; this class decides when to use
// them, and what to announce and play as it goes.
//
// Create it while a component is being set up (it starts an $effect for
// the round's clock), like Svelte's own reactive classes.
//
// The daily can also be played for the leaderboard. Then each move goes
// to the server too, which keeps the clock and decides the score, and the
// page shows the server's result. If the server is lost, the game goes on
// in the page with its own scores; it just can't go on the board.

import { cluesFor } from '../lib/facts'
import { CLUE_TIMES, ROUNDS, ROUND_SECONDS, pickPlaces, scoreRound, todayKey } from '../lib/game'
import {
  MAX_SCORE,
  angleBetween,
  formatKm,
  formatLatLon,
  geoCentre,
  isState,
  midpoint,
  placeName,
  type LatLon,
  type Place,
} from '../lib/geo'
import type { DailyClient, SubmitOutcome } from '../lib/dailyClient'
import type { Move, MoveAnswer } from '../lib/leaderboard'
import type { Result } from '../lib/result'
import { sounds } from '../lib/sound'
import { MAX_DIST, MIN_DIST, clampLat, type View } from '../lib/view'

export type Phase = 'intro' | 'guessing' | 'reveal' | 'summary'

// One game's connection to the leaderboard server (a DailyClient)
export type RankedServer = Pick<DailyClient, 'start' | 'move' | 'submit' | 'abandon'>

// The leaderboard, when the page has a server to use
export type Leaderboard = {
  // A fresh connection for one game
  connect: () => RankedServer
  // The date of the last daily this browser played for the board, so only
  // the first game of the day counts: a replay already knows the places
  playedOn: () => string | null
  markPlayed: (date: string) => void
}

// Whether this game can go on today's board, and if not, why not
export type BoardStatus =
  | 'none' // random shapes, or no leaderboard
  | 'ranked' // played through the server: can be submitted at the end
  | 'submitted'
  | 'already-played' // not the first daily today
  | 'offline' // the server couldn't be reached
  | 'timer-changed' // the timer was turned on or off during the game

// How long a guess waits for the server before the page scores it itself
// (and the game stops counting for the board)
export const SERVER_WAIT_MS = 8000

type Options = {
  // The camera, moved to frame each answer (see View in lib/view.ts)
  view: View
  timerOn: () => boolean
  // Plays a sound effect, if sound is on
  play: (sound: () => void) => void
  announce: (message: string) => void
  leaderboard?: Leaderboard | null
}

const roundPrompt = (n: number) =>
  `Round ${n} of ${ROUNDS}. Where is this shape? It's a country or a US state. Find it on the globe.`

export class Game {
  phase = $state<Phase>('intro')
  daily = $state(true)
  // $state.raw: these hold GeoJSON places, which must not be deep proxies.
  // They're replaced, never changed in place.
  rounds = $state.raw<Place[]>([])
  results = $state.raw<Result[]>([])
  pin = $state.raw<LatLon | null>(null)
  round = $state(0)
  // Seconds into the round
  elapsed = $state(0)
  // The date of this game's places (the daily's date)
  date = $state(todayKey())
  boardStatus = $state<BoardStatus>('none')
  // Waiting for the server's score for a guess
  checking = $state(false)
  // Whether the timer was on when the game started: which board (timed or
  // untimed) it belongs to, and whether the server's clock runs
  boardTimed = $state(true)

  total = $derived(this.results.reduce((sum, r) => sum + r.score, 0))
  current = $derived(this.rounds[this.round] as Place | undefined)
  lastResult = $derived(this.results.at(-1))
  clues = $derived(this.current ? cluesFor(this.current) : [])
  cluesShown = $derived(CLUE_TIMES.filter((at) => this.elapsed >= at).length)
  reveal = $derived(
    this.phase === 'reveal' && this.lastResult
      ? {
          guess: this.lastResult.guess,
          nearest: this.lastResult.nearest,
          country: this.lastResult.country,
        }
      : null,
  )

  #view: View
  #timerOn: () => boolean
  #play: (sound: () => void) => void
  #announce: (message: string) => void
  #leaderboard: Leaderboard | null
  #server: RankedServer | null = null
  // Counts games, so an answer that arrives after a new game has started
  // is ignored
  #gameNumber = 0

  // On the timed daily for the board, the server keeps the clock and it
  // can't see the tab, so the page's clock follows it (see AGENTS.md §8)
  serverClock = $derived(this.boardStatus === 'ranked' && this.boardTimed)

  constructor({ view, timerOn, play, announce, leaderboard = null }: Options) {
    this.#view = view
    this.#timerOn = timerOn
    this.#play = play
    this.#announce = announce
    this.#leaderboard = leaderboard

    // The timer ticks only while guessing with the timer on, and not while
    // the tab is hidden. A long gap between ticks (a sleeping laptop)
    // counts as a quarter of a second, so nobody loses a round to it.
    // Following the server's clock, it counts real time, hidden or not.
    $effect(() => {
      if (this.phase !== 'guessing' || !this.#timerOn() || this.checking) return
      void this.round // a fresh interval for every round
      const serverClock = this.serverClock
      const clock = () => (serverClock ? Date.now() : performance.now())
      let last = clock()
      const timer = setInterval(() => {
        const now = clock()
        const delta = (serverClock ? now - last : Math.min(now - last, 250)) / 1000
        last = now
        if (serverClock || !document.hidden) this.#advanceClock(this.elapsed + delta)
      }, 100)
      return () => clearInterval(timer)
    })

    // The server fixed timed or untimed when the game started. Turning the
    // timer on or off still works (WCAG 2.2.1), but then the page's clock
    // and the server's disagree, so the game stops counting for the board.
    $effect(() => {
      const timer = this.#timerOn()
      if (this.boardStatus === 'ranked' && this.phase !== 'summary' && timer !== this.boardTimed)
        this.#unrank('timer-changed')
    })
  }

  start(daily: boolean) {
    this.#server?.abandon()
    this.#server = null
    this.#gameNumber += 1
    this.checking = false
    this.boardStatus = 'none'
    this.date = todayKey()
    this.boardTimed = this.#timerOn()
    if (daily && this.#leaderboard) this.#connect(this.#leaderboard)
    this.daily = daily
    this.rounds = pickPlaces(daily ? this.date : null)
    this.round = 0
    this.results = []
    this.pin = null
    this.elapsed = 0
    this.phase = 'guessing'
    this.#view.spin = false
    this.#view.targetDist = 3
    this.#announce(roundPrompt(1))
  }

  // Pins and guesses only count while guessing. The UI only offers them
  // then, but Game shouldn't rely on that: a second guess in the reveal
  // would add another result for the same round.
  placePin(point: LatLon) {
    if (this.phase !== 'guessing' || this.checking) return
    this.pin = point
    this.#play(sounds.pin)
    this.#announce(
      `Pin placed at ${formatLatLon(point)}. Press Enter or the Guess button to guess.`,
    )
  }

  guess(point: LatLon | null = this.pin) {
    if (this.phase !== 'guessing' || !point || !this.current || this.checking) return
    const place = this.current
    const seconds = this.elapsed
    const { km, nearest, score } = scoreRound(place, point, seconds)
    const ours = { country: place, guess: point, nearest, km, seconds, score }
    this.pin = point
    if (!this.#server) {
      this.#showResult(ours)
      return
    }

    // For the board, the server's score is the one that counts. The clock
    // stops while waiting, which is usually a fraction of a second.
    this.checking = true
    const game = this.#gameNumber
    const round = this.round
    void this.#send({ type: 'guess', round, pin: point }).then((answer) => {
      if (game !== this.#gameNumber) return
      this.checking = false
      const theirs = answer?.type === 'result' ? answer.result : null
      // Its clock says the time ran out before the guess arrived
      if (theirs && theirs.km === null) this.#showTimeUp(place)
      else if (theirs)
        this.#showResult({
          ...ours,
          seconds: theirs.seconds,
          score: theirs.score,
          km: theirs.km ?? km,
        })
      // Lost the server: our own score, and no board
      else this.#showResult(ours)
    })
  }

  async submit(name: string): Promise<SubmitOutcome> {
    if (this.boardStatus !== 'ranked' || !this.#server) return { ok: false, error: 'cannot-submit' }
    const outcome = await this.#server.submit(name)
    if (outcome.ok) this.boardStatus = 'submitted'
    return outcome
  }

  #showResult({ country: place, guess: point, nearest, km, seconds, score }: Result) {
    if (!point || !nearest || km === null) return
    this.results = [...this.results, { country: place, guess: point, nearest, km, seconds, score }]
    this.phase = 'reveal'

    // Fly the camera out to see both the guess and the answer
    const view = this.#view
    const centre = midpoint(point, nearest)
    view.targetLat = clampLat(centre.lat)
    view.targetLon = centre.lon
    const base = isState(place) ? 1.6 : 2.2
    view.targetDist = Math.min(
      Math.max(base + angleBetween(point, nearest) * 1.2, MIN_DIST),
      MAX_DIST,
    )

    this.#play(() => sounds.reveal(score))
    const name = placeName(place)
    this.#announce(
      km === 0
        ? `Spot on, that's inside ${name}! ${Math.round(seconds)} seconds. ${score} points.`
        : `It was ${name}. You were ${formatKm(km)} away, after ${Math.round(seconds)} seconds. ${score} points.`,
    )
  }

  takeClue() {
    if (this.phase !== 'guessing' || this.checking) return
    const nextAt = CLUE_TIMES.find((at) => at > this.elapsed)
    if (nextAt === undefined) return
    const round = this.round
    this.#advanceClock(nextAt)
    void this.#send({ type: 'clue', round, upTo: nextAt })
  }

  next() {
    if (this.round + 1 >= ROUNDS) {
      this.phase = 'summary'
      this.#view.spin = true
      this.#view.targetDist = 3
      this.#play(sounds.finish)
      this.#announce(`Game over. You scored ${this.total} out of ${ROUNDS * MAX_SCORE} points.`)
      return
    }
    this.round += 1
    this.pin = null
    this.elapsed = 0
    this.phase = 'guessing'
    void this.#send({ type: 'next', round: this.round })
    this.#announce(roundPrompt(this.round + 1))
  }

  // Out of time: a dropped pin counts as the guess, otherwise no points
  #timeUp() {
    if (!this.current) return
    if (this.pin) {
      this.guess(this.pin)
      return
    }
    void this.#send({ type: 'guess', round: this.round, pin: null })
    this.#showTimeUp(this.current)
  }

  #showTimeUp(place: Place) {
    this.results = [
      ...this.results,
      { country: place, guess: null, nearest: null, km: null, seconds: ROUND_SECONDS, score: 0 },
    ]
    this.phase = 'reveal'
    const centre = geoCentre(place)
    this.#view.targetLat = clampLat(centre.lat)
    this.#view.targetLon = centre.lon
    this.#view.targetDist = isState(place) ? 1.6 : 2.2
    this.#play(() => sounds.reveal(0))
    this.#announce(`Time's up! It was ${placeName(place)}. 0 points.`)
  }

  // Moves the round's clock forward, by the timer or by asking for a clue,
  // and gives out clues, the 10 second warning and the time-up as it goes
  #advanceClock(to: number) {
    if (this.phase !== 'guessing' || !this.current) return
    const from = this.elapsed
    const now = Math.min(to, ROUND_SECONDS)
    this.elapsed = now
    CLUE_TIMES.forEach((at, i) => {
      const clue = this.clues[i]
      if (clue && from < at && now >= at) {
        this.#play(sounds.pin)
        this.#announce(`Clue. ${clue.label}: ${clue.value}.`)
      }
    })
    if (!this.#timerOn()) return
    const warnAt = ROUND_SECONDS - 10
    if (from < warnAt && now >= warnAt) this.#announce('10 seconds left.')
    if (now >= ROUND_SECONDS) this.#timeUp()
  }

  // Starts this daily on the server, unless this browser already played
  // today's for the board
  #connect(leaderboard: Leaderboard) {
    if (leaderboard.playedOn() === this.date) {
      this.boardStatus = 'already-played'
      return
    }
    leaderboard.markPlayed(this.date)
    const server = leaderboard.connect()
    this.#server = server
    this.boardStatus = 'ranked'
    const game = this.#gameNumber
    void server.start(this.date, this.boardTimed).then((ok) => {
      if (!ok && game === this.#gameNumber) this.#unrank('offline')
    })
  }

  // Sends a move to the server, if this game is played for the board.
  // No answer in time, or an error, and the game stops counting.
  async #send(move: Move): Promise<MoveAnswer | null> {
    const server = this.#server
    if (!server) return null
    let timeout: ReturnType<typeof setTimeout> | undefined
    const answer = await Promise.race([
      server.move(move),
      new Promise<null>((resolve) => (timeout = setTimeout(() => resolve(null), SERVER_WAIT_MS))),
    ])
    clearTimeout(timeout)
    if (!answer && server === this.#server) this.#unrank('offline')
    return answer
  }

  #unrank(reason: 'offline' | 'timer-changed') {
    if (this.boardStatus !== 'ranked') return
    this.#server?.abandon()
    this.#server = null
    this.boardStatus = reason
    this.#announce(
      reason === 'offline'
        ? 'Lost the connection to the leaderboard. Play on: this game just won’t go on the board.'
        : 'The timer was changed, so this game won’t go on today’s board.',
    )
  }
}
