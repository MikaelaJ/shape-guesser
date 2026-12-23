import { describe, expect, it } from 'vitest'
import { GRACE_SECONDS, ROUNDS, ROUND_SECONDS } from '../src/lib/game'
import { MAX_PLAYERS, PROTOCOL_VERSION, type ServerMessage } from '../src/lib/protocol'
import { createRoom, handle, isJoined, type RoomEvent, type Update } from './room'

// The daily challenge for this date starts with Burkina Faso (see the
// pinned test in game.test.ts), so a pin in Ouagadougou is inside round 1
const SEED = '2026-01-01'
const OUAGADOUGOU = { lat: 12.37, lon: -1.53 }
const FAR_AWAY = { lat: -45, lon: 170 }

// A room and a fake clock. Each call runs one event and keeps the result.
function setup() {
  let state = createRoom()
  let now = 1_000_000
  let last: Update
  let tokens = 0

  const run = (event: RoomEvent) => {
    last = handle(state, event, { now, newSeed: () => SEED, newToken: () => `token-${++tokens}` })
    state = last.state
    return last
  }
  const say = (from: string, msg: unknown) =>
    run({ kind: 'message', from, data: JSON.stringify(msg) })

  return {
    get state() {
      return state
    },
    run,
    say,
    join: (id: string, name = id) => say(id, { type: 'join', name, version: PROTOCOL_VERSION }),
    start: (from = 'ada', timer = true) => say(from, { type: 'start', settings: { timer } }),
    guess: (from: string, at = OUAGADOUGOU) => say(from, { type: 'guess', ...at }),
    leave: (from: string) => run({ kind: 'disconnect', from }),
    rejoin: (from: string, token: string) =>
      say(from, { type: 'rejoin', token, version: PROTOCOL_VERSION }),
    wait: (seconds: number) => {
      now += seconds * 1000
    },
    // Lets time pass until the room asked to be woken, then wakes it
    alarm: () => {
      if (last.wakeAt === null) throw new Error('No alarm asked for')
      now = Math.max(now, last.wakeAt)
      return run({ kind: 'alarm' })
    },
  }
}

const messages = (update: Update, to: string) =>
  update.send.filter((o) => o.to === to || o.to === 'all').map((o) => o.msg)
const ofType = <T extends ServerMessage['type']>(update: Update, to: string, type: T) =>
  messages(update, to).filter((m): m is Extract<ServerMessage, { type: T }> => m.type === type)

describe('joining', () => {
  it('makes the first player the host and tells everyone who is here', () => {
    const room = setup()
    room.join('ada', 'Ada')
    const update = room.join('bo', 'Bo')
    expect(room.state.hostId).toBe('ada')
    expect(ofType(update, 'bo', 'welcome')[0]).toMatchObject({ you: 'bo', phase: 'lobby' })
    expect(ofType(update, 'ada', 'players')[0].players.map((p) => p.name)).toEqual(['Ada', 'Bo'])
  })

  it('gives each player a rejoin token, and nobody else sees it', () => {
    const room = setup()
    const ada = room.join('ada')
    const bo = room.join('bo')
    expect(ofType(ada, 'ada', 'welcome')[0].token).toBe('token-1')
    expect(ofType(bo, 'bo', 'welcome')[0].token).toBe('token-2')
    const shared = [...ada.send, ...bo.send].filter((o) => o.to !== 'ada' && o.to !== 'bo')
    expect(JSON.stringify(shared)).not.toMatch(/token/)
    expect(JSON.stringify(messages(bo, 'ada'))).not.toMatch(/token-2/)
  })

  it('cleans the name', () => {
    const room = setup()
    room.join('ada', '  Ada‮  ')
    expect(room.state.players[0].name).toBe('Ada')
  })

  it(`turns away player ${MAX_PLAYERS + 1}`, () => {
    const room = setup()
    for (let i = 0; i < MAX_PLAYERS; i++) room.join(`p${i}`)
    const update = room.join('late')
    expect(ofType(update, 'late', 'error')[0].code).toBe('room-full')
    expect(update.close).toEqual(['late'])
    expect(room.state.players).toHaveLength(MAX_PLAYERS)
  })

  it('turns away joins once the game has started', () => {
    const room = setup()
    room.join('ada')
    room.start()
    const update = room.join('bo')
    expect(ofType(update, 'bo', 'error')[0].code).toBe('already-started')
    expect(update.close).toEqual(['bo'])
  })

  it('turns away an old page, which could score a different place', () => {
    const room = setup()
    const update = room.say('ada', { type: 'join', name: 'Ada', version: PROTOCOL_VERSION - 1 })
    expect(ofType(update, 'ada', 'error')[0].code).toBe('update-needed')
    expect(room.state.players).toHaveLength(0)
  })

  it('answers a broken message with an error and changes nothing', () => {
    const room = setup()
    room.join('ada')
    const before = room.state
    const update = room.run({ kind: 'message', from: 'ada', data: '{"type":"guess","lat":"x"}' })
    expect(ofType(update, 'ada', 'error')[0].code).toBe('bad-message')
    expect(update.state).toEqual(before)
  })

  it('ignores everything but a join from someone who hasn’t joined', () => {
    const room = setup()
    room.join('ada')
    const update = room.say('mallory', { type: 'start', settings: { timer: true } })
    expect(update.send).toEqual([])
    expect(room.state.phase).toBe('lobby')
  })
})

describe('starting', () => {
  it('only lets the host start', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start('bo')
    expect(room.state.phase).toBe('lobby')
    const update = room.start('ada')
    expect(room.state.phase).toBe('guessing')
    expect(ofType(update, 'bo', 'roundStarted')[0]).toEqual({
      type: 'roundStarted',
      seed: SEED,
      round: 0,
      settings: { timer: true },
    })
  })

  it('passes the host on when the host leaves', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.run({ kind: 'disconnect', from: 'ada' })
    expect(room.state.hostId).toBe('bo')
    expect(room.state.players.map((p) => p.id)).toEqual(['bo'])
  })
})

describe('guessing', () => {
  it('scores on the server, from the pin and the server’s clock', () => {
    const room = setup()
    room.join('ada')
    room.start()
    room.wait(ROUND_SECONDS / 2)
    const update = room.guess('ada')
    // Inside the place, half the time gone: 5000 × 75 %
    expect(ofType(update, 'ada', 'yourResult')[0].result).toMatchObject({ km: 0, score: 3750 })
  })

  it('keeps pins secret from the others until the round ends', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    const update = room.guess('ada')
    expect(messages(update, 'bo')).toEqual([{ type: 'guessed', playerId: 'ada' }])
    expect(room.state.phase).toBe('guessing')
  })

  it('ends the round when everyone has guessed, with everyone’s results', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    room.guess('ada')
    const update = room.guess('bo', FAR_AWAY)
    const ended = ofType(update, 'ada', 'roundEnded')[0]
    expect(ended.results.ada.score).toBe(5000)
    expect(ended.results.bo.score).toBeLessThan(100)
    expect(ended.players.find((p) => p.id === 'ada')?.total).toBe(5000)
    expect(room.state.phase).toBe('reveal')
  })

  it('counts only the first guess', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    room.guess('ada', FAR_AWAY)
    const update = room.guess('ada')
    expect(update.send).toEqual([])
    expect(room.state.results[0].ada.km).toBeGreaterThan(0)
  })

  it('moves the player’s clock to the next clue, like in single player', () => {
    const room = setup()
    room.join('ada')
    room.start()
    const update = room.say('ada', { type: 'clue' })
    expect(ofType(update, 'ada', 'clock')[0].elapsed).toBe(15)
    // 15 seconds gone: 5000 × 87.5 %
    expect(ofType(room.guess('ada'), 'ada', 'yourResult')[0].result.score).toBe(4375)
  })

  it('with the timer off, only clues cost time', () => {
    const room = setup()
    room.join('ada')
    room.start('ada', false)
    room.wait(10 * ROUND_SECONDS)
    expect(room.state.phase).toBe('guessing')
    expect(ofType(room.guess('ada'), 'ada', 'yourResult')[0].result.score).toBe(5000)
  })
})

describe('running out of time', () => {
  it('asks to be woken when time is up, then gives 0 to whoever hasn’t guessed', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    const started = room.start()
    expect(started.wakeAt).toBe(room.state.roundStartedAt + (ROUND_SECONDS + GRACE_SECONDS) * 1000)
    room.guess('ada')
    const update = room.alarm()
    expect(ofType(update, 'ada', 'roundEnded')[0].results.bo).toEqual({
      guess: null,
      km: null,
      seconds: ROUND_SECONDS,
      score: 0,
    })
    expect(update.wakeAt).toBeNull()
  })

  it('still counts a guess that arrives just after the time, at full time', () => {
    const room = setup()
    room.join('ada')
    room.start()
    room.wait(ROUND_SECONDS + GRACE_SECONDS / 2)
    expect(ofType(room.guess('ada'), 'ada', 'yourResult')[0].result.score).toBe(2500)
  })

  it('doesn’t count a guess after the grace time, even if the alarm was late', () => {
    const room = setup()
    room.join('ada')
    room.start()
    room.wait(ROUND_SECONDS + GRACE_SECONDS + 1)
    room.guess('ada')
    expect(room.state.results[0].ada.score).toBe(0)
  })

  it('wakes earlier for a player whose clues moved their clock on', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    const started = room.start()
    const update = room.say('bo', { type: 'clue' })
    expect(update.wakeAt).toBe(started.wakeAt! - 15_000)
  })
})

describe('leaving mid-game', () => {
  it('doesn’t keep the others waiting', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    room.guess('ada')
    const update = room.run({ kind: 'disconnect', from: 'bo' })
    expect(ofType(update, 'ada', 'roundEnded')[0].results.bo.score).toBe(0)
    // Still listed, with their points so far
    expect(room.state.players.find((p) => p.id === 'bo')?.connected).toBe(false)
  })
})

describe('rejoining', () => {
  // Ada and Bo in round 1; Bo's connection drops
  function midRound() {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    room.leave('bo')
    return room
  }

  it('puts the player back in their seat, with their id and points', () => {
    const room = midRound()
    room.wait(20)
    const update = room.rejoin('bo-2', 'token-2')
    expect(ofType(update, 'bo-2', 'welcome')[0]).toMatchObject({ you: 'bo', phase: 'guessing' })
    expect(room.state.players.find((p) => p.id === 'bo')?.connected).toBe(true)
    expect(isJoined(room.state, 'bo-2')).toBe(true)
    // The others see Bo back, but never Bo's token
    expect(ofType(update, 'ada', 'players')[0].players.every((p) => p.connected)).toBe(true)
    expect(JSON.stringify(messages(update, 'ada'))).not.toMatch(/token-2/)
  })

  it('catches up with the round, on the same clock as before', () => {
    const room = midRound()
    room.wait(20)
    const update = room.rejoin('bo-2', 'token-2')
    expect(messages(update, 'bo-2').map((m) => m.type)).toEqual([
      'welcome',
      'roundStarted',
      'clock',
      'players',
    ])
    expect(ofType(update, 'bo-2', 'clock')[0].elapsed).toBe(20)
    // A guess on the new connection counts for Bo
    expect(ofType(room.guess('bo-2'), 'bo-2', 'yourResult')[0].result.seconds).toBe(20)
    expect(room.state.results[0].bo).toBeDefined()
  })

  it('gives back your own result if you had already guessed', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    room.guess('bo')
    room.leave('bo')
    const update = room.rejoin('bo-2', 'token-2')
    expect(ofType(update, 'bo-2', 'yourResult')[0].result.score).toBe(5000)
    expect(ofType(update, 'bo-2', 'clock')).toEqual([])
  })

  it('shows the result of a round that ended while you were gone', () => {
    const room = midRound()
    room.guess('ada')
    const update = room.rejoin('bo-2', 'token-2')
    expect(ofType(update, 'bo-2', 'roundEnded')[0].results.bo.score).toBe(0)
    // And the next round waits for Bo to be ready
    room.say('ada', { type: 'ready' })
    expect(room.state.phase).toBe('reveal')
  })

  it('gives 0 straight away if your time ran out while you were gone', () => {
    const room = midRound()
    room.guess('ada')
    // Bo isn't waited for, so the round has ended; play on into round 2
    room.say('ada', { type: 'ready' })
    room.leave('ada') // and Ada drops too, so nobody is waiting
    room.wait(ROUND_SECONDS + GRACE_SECONDS + 1)
    room.rejoin('bo-2', 'token-2')
    expect(room.state.results[1].bo.score).toBe(0)
  })

  it('keeps the round going for a lone player whose connection drops', () => {
    const room = setup()
    room.join('ada')
    room.start('ada', false)
    room.leave('ada')
    expect(room.state.phase).toBe('guessing')
    room.rejoin('ada-2', 'token-1')
    expect(ofType(room.guess('ada-2'), 'ada-2', 'yourResult')[0].result.score).toBe(5000)
  })

  it('refuses a token that doesn’t match a seat, without closing, so the page can join instead', () => {
    const room = midRound()
    const update = room.rejoin('eve', 'token-1x')
    expect(ofType(update, 'eve', 'error')[0].code).toBe('cannot-rejoin')
    expect(update.close).toEqual([])
    expect(isJoined(room.state, 'eve')).toBe(false)
  })

  it('has no seats to come back to outside a game', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.leave('bo')
    expect(ofType(room.rejoin('bo-2', 'token-2'), 'bo-2', 'error')[0].code).toBe('cannot-rejoin')
    // But joining again works
    expect(ofType(room.join('bo-2', 'Bo'), 'bo-2', 'welcome')).toHaveLength(1)
  })

  it('lets the newest connection win, and closes the old one', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    // Bo's old connection never closed (a phone that dropped off the network)
    const update = room.rejoin('bo-2', 'token-2')
    expect(ofType(update, 'bo', 'error')[0].code).toBe('replaced')
    expect(update.close).toEqual(['bo'])
    expect(isJoined(room.state, 'bo')).toBe(false)
    // The old connection can't play any more, and its late close changes nothing
    expect(room.guess('bo').send).toEqual([])
    room.leave('bo')
    expect(room.state.players.find((p) => p.id === 'bo')?.connected).toBe(true)
  })

  it('makes a returning player host if nobody else is', () => {
    const room = setup()
    room.join('ada')
    room.start()
    room.leave('ada')
    expect(room.state.hostId).toBeNull()
    room.rejoin('ada-2', 'token-1')
    expect(room.state.hostId).toBe('ada')
  })
})

describe('skipping', () => {
  it('lets the host stop waiting for a guess, which scores 0', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start('ada', false)
    room.guess('ada')
    const update = room.say('ada', { type: 'skip', playerId: 'bo' })
    expect(ofType(update, 'ada', 'roundEnded')[0].results.bo.score).toBe(0)
  })

  it('lets the host stop waiting for someone to be ready', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    room.guess('ada')
    room.guess('bo')
    room.say('ada', { type: 'ready' })
    room.say('ada', { type: 'skip', playerId: 'bo' })
    expect(room.state.phase).toBe('guessing')
    expect(room.state.round).toBe(1)
  })

  it('is for the host only', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start('ada', false)
    room.guess('bo')
    room.say('bo', { type: 'skip', playerId: 'ada' })
    expect(room.state.results[0].ada).toBeUndefined()
    expect(room.state.phase).toBe('guessing')
  })
})

describe('a whole game', () => {
  it(`plays ${ROUNDS} rounds, waits for everyone to be ready, then finishes`, () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    for (let round = 0; round < ROUNDS; round++) {
      expect(room.state.round).toBe(round)
      room.guess('ada', FAR_AWAY)
      room.guess('bo', FAR_AWAY)
      room.say('ada', { type: 'ready' })
      expect(room.state.phase).toBe('reveal') // still waiting for Bo
      room.say('bo', { type: 'ready' })
    }
    expect(room.state.phase).toBe('finished')
  })

  it('lets the host play again with whoever is still here', () => {
    const room = setup()
    room.join('ada')
    room.join('bo')
    room.start()
    room.run({ kind: 'disconnect', from: 'bo' })
    for (let round = 0; round < ROUNDS; round++) {
      room.guess('ada')
      room.say('ada', { type: 'ready' })
    }
    expect(room.state.players.find((p) => p.id === 'ada')?.total).toBeGreaterThan(0)
    room.start()
    expect(room.state.players.map((p) => [p.id, p.total])).toEqual([['ada', 0]])
    expect(room.state.round).toBe(0)
  })
})

describe('the state', () => {
  it('is plain JSON, so an adapter can save and load it', () => {
    const room = setup()
    room.join('ada')
    room.start()
    room.say('ada', { type: 'clue' })
    room.guess('ada')
    expect(JSON.parse(JSON.stringify(room.state))).toEqual(room.state)
  })

  it('is never changed in place', () => {
    const room = setup()
    room.join('ada')
    const before = room.state
    const copy = structuredClone(before)
    room.start()
    expect(before).toEqual(copy)
  })
})
