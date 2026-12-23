import { describe, expect, it } from 'vitest'
import { DailyClient, fetchBoard } from './dailyClient'
import { PROTOCOL_VERSION } from './protocol'

const ID = '0b9d3c51-8c5e-4a8e-9a37-0c1f5b0c8d11'

// A fake server: answers each request from a list, in order, and keeps
// what was sent. An answer can be a status and body, or 'down' to fail
// like a network error.
function fakeServer(...answers: ({ status: number; body?: unknown } | 'down')[]) {
  const sent: { method: string; path: string; body: unknown }[] = []
  const fetch = (async (url: string, init?: RequestInit) => {
    sent.push({
      method: init?.method ?? 'GET',
      path: new URL(url).pathname,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    })
    const answer = answers.shift()
    if (!answer || answer === 'down') throw new TypeError('Failed to fetch')
    return Response.json(answer.body ?? {}, { status: answer.status })
  }) as typeof globalThis.fetch
  const client = new DailyClient({ baseUrl: 'https://api.test/', fetch, retryDelays: [0, 0] })
  return { client, sent, fetch }
}

const started = { status: 201, body: { id: ID } }

describe('DailyClient', () => {
  it('starts a game, then sends its moves to that game', async () => {
    const { client, sent } = fakeServer(started, { status: 200, body: { type: 'round', round: 1 } })
    expect(await client.start('2026-06-15', true)).toBe(true)
    expect(await client.move({ type: 'next', round: 1 })).toEqual({ type: 'round', round: 1 })
    expect(sent).toEqual([
      {
        method: 'POST',
        path: '/daily/games',
        body: { date: '2026-06-15', timed: true, version: PROTOCOL_VERSION },
      },
      { method: 'POST', path: `/daily/games/${ID}/moves`, body: { type: 'next', round: 1 } },
    ])
  })

  it('sends moves in the order they were made, even before the game has started', async () => {
    const { client, sent } = fakeServer(
      started,
      { status: 200, body: { type: 'clock', elapsed: 15 } },
      { status: 200, body: { type: 'round', round: 1 } },
    )
    // Not awaited one by one: all three are made at once
    const answers = await Promise.all([
      client.start('2026-06-15', true),
      client.move({ type: 'clue', round: 0, upTo: 15 }),
      client.move({ type: 'next', round: 1 }),
    ])
    expect(answers[1]).toEqual({ type: 'clock', elapsed: 15 })
    expect(sent.map((s) => s.path)).toEqual([
      '/daily/games',
      `/daily/games/${ID}/moves`,
      `/daily/games/${ID}/moves`,
    ])
    expect(sent[1].body).toEqual({ type: 'clue', round: 0, upTo: 15 })
  })

  it('tries again after a network or server error', async () => {
    const { client, sent } = fakeServer('down', { status: 503 }, started)
    expect(await client.start('2026-06-15', true)).toBe(true)
    expect(sent).toHaveLength(3)
    expect(client.broken).toBe(false)
  })

  it('gives up after the retries, and sends nothing more for this game', async () => {
    const { client, sent } = fakeServer(started, 'down', 'down', 'down')
    await client.start('2026-06-15', true)
    expect(await client.move({ type: 'next', round: 1 })).toBeNull()
    expect(client.broken).toBe(true)
    expect(await client.move({ type: 'next', round: 2 })).toBeNull()
    expect(sent).toHaveLength(4) // the start and three tries, then nothing
  })

  it('doesn’t retry an answer that won’t change, like a move out of order', async () => {
    const { client, sent } = fakeServer(started, { status: 409, body: { error: 'out-of-order' } })
    await client.start('2026-06-15', true)
    expect(await client.move({ type: 'next', round: 3 })).toBeNull()
    expect(sent).toHaveLength(2)
    expect(client.broken).toBe(true)
  })

  it('sends nothing once the game has given up on the server', async () => {
    const { client, sent } = fakeServer(started)
    await client.start('2026-06-15', true)
    client.abandon()
    expect(await client.move({ type: 'next', round: 1 })).toBeNull()
    expect(sent).toHaveLength(1)
  })

  describe('submit', () => {
    const answer = { rank: 3, board: { date: '2026-06-15', timed: true, top: [], count: 3 } }

    it('submits the name and answers with the place on the board', async () => {
      const { client, sent } = fakeServer(started, { status: 201, body: answer })
      await client.start('2026-06-15', true)
      expect(await client.submit('Ada')).toEqual({ ok: true, answer })
      expect(sent[1]).toEqual({
        method: 'POST',
        path: `/daily/games/${ID}/submit`,
        body: { name: 'Ada' },
      })
    })

    it('passes on the server’s reason for refusing', async () => {
      const { client } = fakeServer(started, { status: 429, body: { error: 'too-many-scores' } })
      await client.start('2026-06-15', true)
      expect(await client.submit('Ada')).toEqual({ ok: false, error: 'too-many-scores' })
    })

    it('says when it’s offline, and can be tried again', async () => {
      const { client } = fakeServer(started, 'down', 'down', 'down', { status: 201, body: answer })
      await client.start('2026-06-15', true)
      expect(await client.submit('Ada')).toEqual({ ok: false, error: 'offline' })
      expect(client.broken).toBe(false)
      expect(await client.submit('Ada')).toEqual({ ok: true, answer })
    })

    it('refuses a game that lost the server, without asking it', async () => {
      const { client, sent } = fakeServer('down', 'down', 'down')
      await client.start('2026-06-15', true)
      expect(await client.submit('Ada')).toEqual({ ok: false, error: 'cannot-submit' })
      expect(sent).toHaveLength(3)
    })
  })
})

describe('fetchBoard', () => {
  it('fetches the timed or untimed board for a date', async () => {
    const board = { date: '2026-06-15', timed: false, top: [], count: 0 }
    const { fetch, sent } = fakeServer({ status: 200, body: board })
    expect(await fetchBoard('https://api.test', '2026-06-15', false, fetch)).toEqual(board)
    expect(sent[0].path).toBe('/daily/boards/2026-06-15/untimed')
  })

  it('answers null when the server can’t be reached', async () => {
    const { fetch } = fakeServer('down', 'down')
    expect(await fetchBoard('https://api.test', '2026-06-15', true, fetch)).toBeNull()
  })
})
