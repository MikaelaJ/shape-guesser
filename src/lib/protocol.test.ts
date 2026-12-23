import { describe, expect, it } from 'vitest'
import {
  MAX_MESSAGE_LENGTH,
  MAX_NAME_LENGTH,
  PROTOCOL_VERSION,
  cleanName,
  nameProblem,
  parseClientMessage,
} from './protocol'

const raw = (value: unknown) => JSON.stringify(value)

describe('parseClientMessage', () => {
  it('reads every kind of message', () => {
    expect(
      parseClientMessage(raw({ type: 'join', name: 'Ada', version: PROTOCOL_VERSION })),
    ).toEqual({ type: 'join', name: 'Ada', version: PROTOCOL_VERSION })
    expect(parseClientMessage(raw({ type: 'start', settings: { timer: false } }))).toEqual({
      type: 'start',
      settings: { timer: false },
    })
    expect(parseClientMessage(raw({ type: 'guess', lat: 12.5, lon: -1.5 }))).toEqual({
      type: 'guess',
      lat: 12.5,
      lon: -1.5,
    })
    expect(parseClientMessage(raw({ type: 'clue' }))).toEqual({ type: 'clue' })
    expect(parseClientMessage(raw({ type: 'ready' }))).toEqual({ type: 'ready' })
    const token = crypto.randomUUID()
    expect(parseClientMessage(raw({ type: 'rejoin', token, version: PROTOCOL_VERSION }))).toEqual({
      type: 'rejoin',
      token,
      version: PROTOCOL_VERSION,
    })
    expect(parseClientMessage(raw({ type: 'skip', playerId: 'abc-123' }))).toEqual({
      type: 'skip',
      playerId: 'abc-123',
    })
  })

  it('drops fields it doesn’t know', () => {
    expect(parseClientMessage(raw({ type: 'clue', score: 5000 }))).toEqual({ type: 'clue' })
    expect(
      parseClientMessage(raw({ type: 'guess', lat: 1, lon: 2, seconds: 0, score: 5000 })),
    ).toEqual({ type: 'guess', lat: 1, lon: 2 })
    expect(
      parseClientMessage(raw({ type: 'start', settings: { timer: true, rounds: 999 } })),
    ).toEqual({ type: 'start', settings: { timer: true } })
  })

  it('refuses anything that isn’t a valid message', () => {
    const bad: unknown[] = [
      null,
      42,
      new ArrayBuffer(8),
      'not json',
      raw(null),
      raw([]),
      raw('join'),
      raw({}),
      raw({ type: 'cheat' }),
      raw({ type: 'join', name: 'Ada' }), // no version
      raw({ type: 'join', name: '   ', version: 1 }),
      raw({ type: 'join', name: 42, version: 1 }),
      raw({ type: 'start' }),
      raw({ type: 'start', settings: { timer: 'yes' } }),
      raw({ type: 'guess', lat: 91, lon: 0 }),
      raw({ type: 'guess', lat: 0, lon: -180.1 }),
      raw({ type: 'guess', lat: '1', lon: 0 }),
      raw({ type: 'guess', lat: 0 }),
      '{"type":"guess","lat":1e999,"lon":0}', // Infinity
      raw({ type: 'rejoin', token: 'abc' }), // no version
      raw({ type: 'rejoin', token: '', version: 1 }),
      raw({ type: 'rejoin', token: 42, version: 1 }),
      raw({ type: 'rejoin', token: 'x'.repeat(65), version: 1 }),
      raw({ type: 'skip' }),
      raw({ type: 'skip', playerId: { id: 'ada' } }),
      raw({ type: 'skip', playerId: '__proto__' }),
    ]
    for (const data of bad) expect(parseClientMessage(data), String(data)).toBeNull()
  })

  it('refuses messages that are too long', () => {
    const long = raw({ type: 'clue', padding: 'x'.repeat(MAX_MESSAGE_LENGTH) })
    expect(parseClientMessage(long)).toBeNull()
  })
})

describe('cleanName', () => {
  it('trims and collapses whitespace', () => {
    expect(cleanName('  Ada \n  Lovelace ')).toBe('Ada Lovelace')
  })

  it('removes control and invisible formatting characters', () => {
    // A right-to-left override could make a name read as someone else's
    expect(cleanName('Ada‮ecalevol')).toBe('Adaecalevol')
    expect(cleanName('A\u0000d​a')).toBe('Ada')
  })

  it('keeps letters from any language and emoji', () => {
    expect(cleanName('Åsa 🌍')).toBe('Åsa 🌍')
  })

  it(`cuts names to ${MAX_NAME_LENGTH} characters`, () => {
    expect([...cleanName('🌍'.repeat(30))]).toHaveLength(MAX_NAME_LENGTH)
  })
})

describe('cleanName, against names meant to look wrong', () => {
  it('removes letters that draw as blank space', () => {
    expect(cleanName('\u3164\u3164')).toBe('') // Hangul filler
    expect(cleanName('\u2800Ada\u2800')).toBe('Ada') // blank Braille cell
  })

  it('keeps at most 3 accent marks in a row ("Zalgo" text draws over other rows)', () => {
    const zalgo = 'Z' + '\u0336\u0353\u0330\u0347\u0359\u0308'.repeat(3)
    expect([...cleanName(zalgo)]).toHaveLength(4)
  })

  it('keeps real accents and scripts as they are', () => {
    for (const name of ['Nguyễn Văn An', 'नमस्ते', 'สวัสดี', 'Zoë', 'Åsa 🌍'])
      expect(cleanName(name), name).toBe(name.normalize('NFC'))
  })

  it('keeps the joiner inside an emoji like 👨‍👩‍👧, but not a stray one', () => {
    expect(cleanName('Ada 👨\u200d👩\u200d👧')).toBe('Ada 👨\u200d👩\u200d👧')
    expect(cleanName('\u200dAda\u200d\u200d')).toBe('Ada')
  })
})

describe('nameProblem', () => {
  it('accepts ordinary names, near misses included', () => {
    for (const name of ['Ada', 'Mod Squad', 'Modric', 'Ada.Lovelace', 'node.js fan', '42'])
      expect(nameProblem(name), name).toBeNull()
  })

  it('needs at least one letter or number', () => {
    expect(nameProblem('')).toBe('empty')
    for (const name of ['.....', '🌍🔥', '\ufdfd'])
      expect(nameProblem(name), name).toBe('no-letters')
  })

  it('refuses web addresses', () => {
    for (const name of ['https://x.io', 'www.example', 'visit evil.com', 'shop.ONLINE'])
      expect(nameProblem(name), name).toBe('link')
  })

  it('refuses names that could pass for the game speaking', () => {
    for (const name of ['Admin', 'OUTLINR', 'mod', 'O.f.f.i.c.i.a.l'])
      expect(nameProblem(name), name).toBe('reserved')
  })
})
