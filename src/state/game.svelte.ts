// The single-player game flow: rounds, the clock, clues, guesses and
// results, as reactive state. The rules themselves (scoring, timing,
// picks) are plain functions in src/lib; this class decides when to use
// them, and what to announce and play as it goes.
//
// Create it while a component is being set up (it starts an $effect for
// the round's clock), like Svelte's own reactive classes.

import { cluesFor } from '../lib/facts'
import { CLUE_TIMES, ROUNDS, ROUND_SECONDS, pickPlaces, speedFactor, todayKey } from '../lib/game'
import {
  MAX_SCORE,
  angleBetween,
  distanceToPlace,
  formatKm,
  formatLatLon,
  geoCentre,
  isState,
  midpoint,
  placeName,
  scoreFor,
  scoreScaleFor,
  type LatLon,
  type Place,
} from '../lib/geo'
import type { Result } from '../lib/result'
import { sounds } from '../lib/sound'
import { MAX_DIST, MIN_DIST, clampLat, type View } from '../lib/view'

export type Phase = 'intro' | 'guessing' | 'reveal' | 'summary'

type Options = {
  // The camera, moved to frame each answer (see View in lib/view.ts)
  view: View
  timerOn: () => boolean
  // Plays a sound effect, if sound is on
  play: (sound: () => void) => void
  announce: (message: string) => void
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

  constructor({ view, timerOn, play, announce }: Options) {
    this.#view = view
    this.#timerOn = timerOn
    this.#play = play
    this.#announce = announce

    // The timer ticks only while guessing with the timer on, and not while
    // the tab is hidden. A long gap between ticks (a sleeping laptop)
    // counts as a quarter of a second, so nobody loses a round to it.
    $effect(() => {
      if (this.phase !== 'guessing' || !this.#timerOn()) return
      void this.round // a fresh interval for every round
      let last = performance.now()
      const timer = setInterval(() => {
        const now = performance.now()
        const delta = Math.min(now - last, 250) / 1000
        last = now
        if (!document.hidden) this.#advanceClock(this.elapsed + delta)
      }, 100)
      return () => clearInterval(timer)
    })
  }

  start(daily: boolean) {
    this.daily = daily
    this.rounds = pickPlaces(daily ? todayKey() : null)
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
    if (this.phase !== 'guessing') return
    this.pin = point
    this.#play(sounds.pin)
    this.#announce(
      `Pin placed at ${formatLatLon(point)}. Press Enter or the Guess button to guess.`,
    )
  }

  guess(point: LatLon | null = this.pin) {
    if (this.phase !== 'guessing' || !point || !this.current) return
    const place = this.current
    const seconds = this.elapsed
    const { km, nearest } = distanceToPlace(place, point)
    const score = Math.round(scoreFor(km, scoreScaleFor(place)) * speedFactor(seconds))
    this.pin = point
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
    const nextAt = CLUE_TIMES.find((at) => at > this.elapsed)
    if (nextAt !== undefined) this.#advanceClock(nextAt)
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
    this.#announce(roundPrompt(this.round + 1))
  }

  // Out of time: a dropped pin counts as the guess, otherwise no points
  #timeUp() {
    if (!this.current) return
    if (this.pin) {
      this.guess(this.pin)
      return
    }
    const place = this.current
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
}
