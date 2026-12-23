import { describe, expect, it } from 'vitest'
import {
  isGameId,
  isPlayableDate,
  lastClosedDate,
  parseMove,
  parseStart,
  parseSubmit,
} from './leaderboard'

const HOUR = 60 * 60 * 1000

describe('isPlayableDate', () => {
  const midnightUtc = Date.UTC(2026, 5, 15) // 15 June, 00:00 UTC

  it('opens a date when it starts in the furthest east (UTC+14)', () => {
    expect(isPlayableDate('2026-06-15', midnightUtc - 14 * HOUR)).toBe(true)
    expect(isPlayableDate('2026-06-15', midnightUtc - 14 * HOUR - 1)).toBe(false)
  })

  it('closes it when it ends in the furthest west (UTC−12)', () => {
    expect(isPlayableDate('2026-06-15', midnightUtc + 36 * HOUR - 1)).toBe(true)
    expect(isPlayableDate('2026-06-15', midnightUtc + 36 * HOUR)).toBe(false)
  })

  it('refuses anything that isn’t a real date', () => {
    for (const bad of ['2026-02-30', '2026-6-15', '15/06/2026', '', '2026-06-15T00:00'])
      expect(isPlayableDate(bad, midnightUtc), bad).toBe(false)
  })
})

describe('lastClosedDate', () => {
  it('is the date whose board has just closed everywhere', () => {
    const closes = Date.UTC(2026, 5, 15) + 36 * HOUR // 15 June ends at UTC−12
    expect(lastClosedDate(closes - 1)).toBe('2026-06-14')
    expect(lastClosedDate(closes)).toBe('2026-06-15')
    // Agrees with isPlayableDate on both sides of the moment
    expect(isPlayableDate('2026-06-15', closes - 1)).toBe(true)
    expect(isPlayableDate('2026-06-15', closes)).toBe(false)
  })
})

describe('isGameId', () => {
  it('takes a UUID and nothing else', () => {
    expect(isGameId(crypto.randomUUID())).toBe(true)
    for (const bad of ['', 'abc', '../boards', crypto.randomUUID().toUpperCase()])
      expect(isGameId(bad), bad).toBe(false)
  })
})

describe('parseStart', () => {
  it('reads a start and drops unknown fields', () => {
    expect(parseStart({ date: '2026-06-15', timed: true, version: 1, score: 25000 })).toEqual({
      date: '2026-06-15',
      timed: true,
      version: 1,
    })
  })

  it('refuses anything else', () => {
    for (const bad of [
      null,
      [],
      {},
      { date: 1, timed: true, version: 1 },
      { date: 'x', timed: 'yes', version: 1 },
    ])
      expect(parseStart(bad)).toBeNull()
  })
})

describe('parseMove', () => {
  it('reads every kind of move', () => {
    expect(parseMove({ type: 'clue', round: 0, upTo: 30 })).toEqual({
      type: 'clue',
      round: 0,
      upTo: 30,
    })
    expect(parseMove({ type: 'guess', round: 4, pin: { lat: 1, lon: 2, km: 0 } })).toEqual({
      type: 'guess',
      round: 4,
      pin: { lat: 1, lon: 2 },
    })
    expect(parseMove({ type: 'guess', round: 1, pin: null })).toEqual({
      type: 'guess',
      round: 1,
      pin: null,
    })
    expect(parseMove({ type: 'next', round: 2 })).toEqual({ type: 'next', round: 2 })
  })

  it('refuses anything else', () => {
    const bad: unknown[] = [
      null,
      { type: 'next' },
      { type: 'next', round: 5 },
      { type: 'next', round: -1 },
      { type: 'next', round: 1.5 },
      { type: 'clue', round: 0, upTo: 59 },
      { type: 'guess', round: 0 },
      { type: 'guess', round: 0, pin: { lat: 91, lon: 0 } },
      { type: 'guess', round: 0, pin: [1, 2] },
      { type: 'score', round: 0 },
    ]
    for (const move of bad) expect(parseMove(move), JSON.stringify(move)).toBeNull()
  })
})

describe('parseSubmit', () => {
  it('cleans the name, and refuses an empty one', () => {
    expect(parseSubmit({ name: '  Ada‮ ' })).toEqual({ name: 'Ada' })
    expect(parseSubmit({ name: '   ' })).toBeNull()
    expect(parseSubmit({ name: 42 })).toBeNull()
    // The server refuses what the page should have caught
    expect(parseSubmit({ name: 'visit evil.com' })).toBeNull()
    expect(parseSubmit({ name: 'Admin' })).toBeNull()
    expect(parseSubmit({ name: '\u3164\u3164' })).toBeNull()
  })
})
