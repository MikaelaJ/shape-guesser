import { describe, expect, it } from 'vitest'
import type { LatLon } from './geo'
import {
  arcPoints,
  clampLat,
  lonDelta,
  MAX_DIST,
  MIN_DIST,
  pickOnGlobe,
  toLatLon,
  toVector,
  ZOOM_STEP,
  zoomBy,
  type View,
} from './view'

const stockholm = { lat: 59.33, lon: 18.07 }
const copenhagen = { lat: 55.676, lon: 12.568 }
const seattle = { lat: 47.61, lon: -122.33 }

const viewAt = (lat: number, lon: number, dist: number): View => ({
  lat,
  lon,
  dist,
  targetLat: lat,
  targetLon: lon,
  targetDist: dist,
  spin: true,
})

describe('pickOnGlobe', () => {
  const width = 800
  const height = 600

  // The keyboard crosshair sits in the middle, so this is what Space pins
  it('picks the point the camera looks at in the middle of the screen', () => {
    const hit = pickOnGlobe(viewAt(59.33, 18.07, 3), width / 2, height / 2, width, height)
    expect(hit?.lat).toBeCloseTo(59.33)
    expect(hit?.lon).toBeCloseTo(18.07)
  })

  it('picks further north above the middle and further east to the right', () => {
    const view = viewAt(0, 0, 3)
    const above = pickOnGlobe(view, width / 2, height / 2 - 100, width, height)
    const right = pickOnGlobe(view, width / 2 + 100, height / 2, width, height)
    expect(above!.lat).toBeGreaterThan(0)
    expect(above!.lon).toBeCloseTo(0)
    expect(right!.lon).toBeGreaterThan(0)
    expect(right!.lat).toBeCloseTo(0)
  })

  it('returns null when the pointer is off the globe', () => {
    expect(pickOnGlobe(viewAt(0, 0, MAX_DIST), 0, 0, width, height)).toBeNull()
  })
})

describe('zoomBy', () => {
  it('multiplies the height above the surface', () => {
    const view = viewAt(0, 0, 3)
    zoomBy(view, 1 / ZOOM_STEP)
    expect(view.targetDist).toBeCloseTo(1 + 2 / ZOOM_STEP)
  })

  it('stops at the zoom limits', () => {
    const view = viewAt(0, 0, 3)
    for (let i = 0; i < 50; i++) zoomBy(view, 1 / ZOOM_STEP)
    expect(view.targetDist).toBeCloseTo(MIN_DIST)
    for (let i = 0; i < 50; i++) zoomBy(view, ZOOM_STEP)
    expect(view.targetDist).toBeCloseTo(MAX_DIST)
  })

  it('stops the idle spin', () => {
    const view = viewAt(0, 0, 3)
    zoomBy(view, ZOOM_STEP)
    expect(view.spin).toBe(false)
  })
})

describe('clampLat', () => {
  it('keeps the camera away from the poles', () => {
    expect(clampLat(95)).toBe(80)
    expect(clampLat(-95)).toBe(-80)
    expect(clampLat(45)).toBe(45)
  })
})

describe('lonDelta', () => {
  it('goes the short way round across the date line', () => {
    expect(lonDelta(170, -170)).toBe(20)
    expect(lonDelta(-170, 170)).toBe(-20)
  })

  it('handles plain differences and spins of more than a full turn', () => {
    expect(lonDelta(10, 40)).toBe(30)
    expect(lonDelta(0, 720 + 15)).toBe(15)
  })
})

describe('toVector and toLatLon', () => {
  // The axes have to match how three.js wraps the texture on the sphere
  it('puts longitude 0 on +X and the north pole on +Y', () => {
    const v = toVector({ lat: 0, lon: 0 })
    expect([v.x, v.y, v.z]).toEqual([1, 0, -0])
    expect(toVector({ lat: 90, lon: 0 }).y).toBeCloseTo(1)
    expect(toVector({ lat: 0, lon: 90 }).z).toBeCloseTo(-1)
  })

  it('scales by the radius', () => {
    expect(toVector(stockholm, 3).length()).toBeCloseTo(3)
  })

  it('converts back to the same latitude and longitude', () => {
    for (const p of [stockholm, seattle, { lat: -33.9, lon: 151.2 }, { lat: 0, lon: -179 }]) {
      const back = toLatLon(toVector(p, 2.5))
      expect(back.lat).toBeCloseTo(p.lat)
      expect(back.lon).toBeCloseTo(p.lon)
    }
  })
})

describe('arcPoints', () => {
  it('starts and ends just above the two places', () => {
    const points = arcPoints(stockholm, seattle, 32)
    expect(points).toHaveLength(33)
    expect(points[0].distanceTo(toVector(stockholm, 1.003))).toBeCloseTo(0)
    expect(points[32].distanceTo(toVector(seattle, 1.003))).toBeCloseTo(0)
  })

  it('arcs higher for longer distances', () => {
    const peak = (to: LatLon) => Math.max(...arcPoints(stockholm, to).map((p) => p.length()))
    expect(peak(seattle)).toBeGreaterThan(peak(copenhagen))
  })
})
