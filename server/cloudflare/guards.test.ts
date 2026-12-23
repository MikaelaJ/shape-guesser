import { describe, expect, it } from 'vitest'
import {
  MessageLimit,
  ROOM_CODE_LENGTH,
  hashIp,
  isAllowedOrigin,
  isRoomCode,
  newRoomCode,
  readJson,
} from './guards'

describe('room codes', () => {
  it('makes codes that pass the check, with no look-alike characters', () => {
    for (let i = 0; i < 200; i++) {
      const code = newRoomCode()
      expect(code).toHaveLength(ROOM_CODE_LENGTH)
      expect(isRoomCode(code)).toBe(true)
      expect(code).not.toMatch(/[01OIL]/)
    }
  })

  it('skips bytes that would make some letters more likely', () => {
    // 240 and up are skipped; 0 and 29 are the first and last letter
    const bytes = [255, 240, 0, 29, 0, 29, 0, 29]
    const random = (array: Uint8Array) => {
      array.set(bytes.slice(0, array.length))
      return array
    }
    expect(newRoomCode(random as typeof crypto.getRandomValues)).toBe('A8A8A8')
  })

  it('refuses anything that isn’t a code', () => {
    for (const bad of ['', 'abcdef', 'ABCDE', 'ABCDEFG', 'ABCDE0', 'ABC/EF', '../../x'])
      expect(isRoomCode(bad), bad).toBe(false)
  })
})

describe('isAllowedOrigin', () => {
  const allowed = 'https://mikaelajohansson.com, http://localhost:5173'

  it('lets the game’s own pages in', () => {
    expect(isAllowedOrigin('https://mikaelajohansson.com', allowed)).toBe(true)
    expect(isAllowedOrigin('http://localhost:5173', allowed)).toBe(true)
  })

  it('turns away other sites, including look-alikes', () => {
    for (const origin of [
      'https://evil.example',
      'https://mikaelajohansson.com.evil.example',
      'http://mikaelajohansson.com',
      'null',
    ])
      expect(isAllowedOrigin(origin, allowed), origin).toBe(false)
  })

  it('lets requests without an Origin through: they don’t come from a browser page', () => {
    expect(isAllowedOrigin(null, allowed)).toBe(true)
  })
})

describe('MessageLimit', () => {
  it('allows up to the limit per window, then refuses until the next window', () => {
    const limit = new MessageLimit(3, 1000)
    expect([0, 10, 20, 30].map((t) => limit.allow(t))).toEqual([true, true, true, false])
    expect(limit.allow(999)).toBe(false)
    expect(limit.allow(1000)).toBe(true)
  })
})

describe('hashIp', () => {
  it('gives the same hash for the same address, date and salt', async () => {
    const hash = await hashIp('203.0.113.7', '2026-06-15', 'salt')
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await hashIp('203.0.113.7', '2026-06-15', 'salt')).toBe(hash)
  })

  it('gives a different hash on another day, or with another salt', async () => {
    const hash = await hashIp('203.0.113.7', '2026-06-15', 'salt')
    expect(await hashIp('203.0.113.7', '2026-06-16', 'salt')).not.toBe(hash)
    expect(await hashIp('203.0.113.7', '2026-06-15', 'pepper')).not.toBe(hash)
    expect(hash).not.toContain('203')
  })
})

describe('readJson', () => {
  const post = (body: string, headers: Record<string, string> = {}) =>
    new Request('https://example.test/', { method: 'POST', body, headers })

  it('reads a small JSON body', async () => {
    expect(await readJson(post('{"name":"Ada"}'))).toEqual({ name: 'Ada' })
  })

  it('refuses a body that is too big or isn’t JSON', async () => {
    expect(await readJson(post(JSON.stringify({ name: 'x'.repeat(2000) })))).toBeNull()
    expect(await readJson(post('{}', { 'Content-Length': '999999' }))).toBeNull()
    expect(await readJson(post('not json'))).toBeNull()
  })
})
