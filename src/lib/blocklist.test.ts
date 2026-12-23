import { describe, expect, it } from 'vitest'
import { isOffensive } from './blocklist'
import { nameProblem } from './protocol'

describe('isOffensive', () => {
  it('catches listed words, in English and Swedish', () => {
    for (const name of ['fuck', 'Ada the bitch', 'shit', 'kuk', 'Din fitta'])
      expect(isOffensive(name), name).toBe(true)
  })

  it('sees through the usual disguises', () => {
    for (const name of [
      'FUUUCK',
      'f.u.c.k',
      'f u c k',
      'fück',
      'sh1t',
      'a$$',
      'Big 455',
      'fuckface',
    ])
      expect(isOffensive(name), name).toBe(true)
  })

  it('leaves innocent words that contain a listed one', () => {
    for (const name of [
      'Scunthorpe',
      'Dickens',
      'Hancock',
      'Grape fan',
      'Nazir',
      'Kukkonen',
      'Shiitake',
      'Assassin',
      'Classic',
      'Horace',
      'Sepp Blatter',
      'Spice',
      'Snigger',
    ])
      expect(isOffensive(name), name).toBe(false)
  })

  it('doesn’t take a country for a slur', () => {
    // Repeated letters are matched, not removed, so a slur with a double
    // letter doesn't become Niger
    for (const name of ['Niger', 'Nigeria fan', 'Mongolia'])
      expect(isOffensive(name), name).toBe(false)
  })

  it('is part of the name check for the board', () => {
    expect(nameProblem('f.u.c.k')).toBe('offensive')
    expect(nameProblem('Scunthorpe')).toBeNull()
  })
})
