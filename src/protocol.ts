// The messages between the game and a multiplayer room server, as JSON.
// Plain TypeScript with no platform code, so the same protocol works
// behind a Cloudflare Durable Object or a Colyseus room.
//
// Everything a server receives is untrusted: parseClientMessage is the
// only way a message gets in, and it rebuilds it from known fields only.

import type { LatLon } from './geo'

// Bump when the game or the protocol changes in a way that would make an
// old page and a new server disagree, e.g. a change to pickPlaces: the
// server would score a different place than the player sees.
export const PROTOCOL_VERSION = 1

export const MAX_PLAYERS = 8
export const MAX_NAME_LENGTH = 20
// Longest message the server reads, in characters. The biggest valid one
// is a join with a 20-character name, well under this.
export const MAX_MESSAGE_LENGTH = 512

export type Settings = { timer: boolean }

export type ClientMessage =
  | { type: 'join'; name: string; version: number }
  | { type: 'start'; settings: Settings }
  | { type: 'clue' }
  | { type: 'guess'; lat: number; lon: number }
  | { type: 'ready' }

export type PlayerInfo = { id: string; name: string; connected: boolean; total: number }

// One player's round. guess and km are null when the time ran out first.
export type RoundResult = {
  guess: LatLon | null
  km: number | null
  seconds: number
  score: number
}

export type ErrorCode =
  | 'bad-message'
  | 'room-full'
  | 'already-started'
  | 'already-joined'
  | 'update-needed'

export type ServerMessage =
  | { type: 'welcome'; you: string; phase: Phase; hostId: string | null; players: PlayerInfo[] }
  | { type: 'players'; hostId: string | null; players: PlayerInfo[] }
  // The seed gives the five places through pickPlaces, the same on both sides
  | { type: 'roundStarted'; seed: string; round: number; settings: Settings }
  // After a clue: your round clock, in seconds, has moved forward to this
  | { type: 'clock'; elapsed: number }
  // Someone has guessed. Their pin stays secret until the round ends, so
  // nobody can copy it.
  | { type: 'guessed'; playerId: string }
  // Your own result, straight away, like in single player
  | { type: 'yourResult'; round: number; result: RoundResult }
  | {
      type: 'roundEnded'
      round: number
      results: Record<string, RoundResult>
      players: PlayerInfo[]
    }
  | { type: 'finished'; players: PlayerInfo[] }
  | { type: 'error'; code: ErrorCode }

export type Phase = 'lobby' | 'guessing' | 'reveal' | 'finished'

// A display name: no control or invisible formatting characters (which
// include the bidi overrides that can make a name look like another),
// whitespace collapsed, at most MAX_NAME_LENGTH characters. Empty means
// not allowed.
export function cleanName(name: string) {
  const cleaned = name
    .normalize('NFC')
    .replace(/\p{C}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  return [...cleaned].slice(0, MAX_NAME_LENGTH).join('').trim()
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNumberIn = (value: unknown, limit: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit

// Turns raw WebSocket data into a message, or null if it isn't one.
// Unknown fields are dropped rather than passed along.
export function parseClientMessage(data: unknown): ClientMessage | null {
  if (typeof data !== 'string' || data.length > MAX_MESSAGE_LENGTH) return null
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    return null
  }
  if (!isRecord(value)) return null

  switch (value.type) {
    case 'join': {
      if (typeof value.name !== 'string' || !Number.isInteger(value.version)) return null
      const name = cleanName(value.name)
      return name ? { type: 'join', name, version: value.version as number } : null
    }
    case 'start': {
      const { settings } = value
      if (!isRecord(settings) || typeof settings.timer !== 'boolean') return null
      return { type: 'start', settings: { timer: settings.timer } }
    }
    case 'guess': {
      const { lat, lon } = value
      if (!isNumberIn(lat, 90) || !isNumberIn(lon, 180)) return null
      return { type: 'guess', lat, lon }
    }
    case 'clue':
    case 'ready':
      return { type: value.type }
    default:
      return null
  }
}
