// Shared settings for the globe: colours, the camera model and picking.
// Plain TypeScript, so it can be tested without a browser.
import { geoDistance, geoInterpolate } from 'd3-geo'
import { PerspectiveCamera, Raycaster, Sphere, Vector2, Vector3 } from 'three'
import type { LatLon } from './geo'

export const colors = {
  ocean: '#3b1c31',
  land: '#efe6da',
  border: '#3b1c31',
  accent: '#f0627a',
  answer: '#ffffff',
  glow: '#f0627a',
}

const toRad = Math.PI / 180

// Latitude/longitude <-> a point on the globe. The axes match how three.js
// wraps an equirectangular texture around a SphereGeometry: longitude 0 is
// +X, the north pole is +Y.
export function toVector({ lat, lon }: LatLon, radius = 1) {
  const la = lat * toRad
  const lo = lon * toRad
  return new Vector3(
    radius * Math.cos(la) * Math.cos(lo),
    radius * Math.sin(la),
    -radius * Math.cos(la) * Math.sin(lo),
  )
}

export function toLatLon(v: Vector3): LatLon {
  const n = v.clone().normalize()
  return { lat: Math.asin(n.y) / toRad, lon: Math.atan2(-n.z, n.x) / toRad }
}

// Points along the great circle between two places, lifted off the surface
// into an arc. Longer distances arc higher.
export function arcPoints(from: LatLon, to: LatLon, segments = 64) {
  const interpolate = geoInterpolate([from.lon, from.lat], [to.lon, to.lat])
  const angle = geoDistance([from.lon, from.lat], [to.lon, to.lat])
  const height = 0.02 + 0.25 * Math.min(angle / Math.PI, 1)
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments
    const [lon, lat] = interpolate(t)
    return toVector({ lat, lon }, 1.003 + height * Math.sin(Math.PI * t))
  })
}

// The camera orbits the globe; the globe itself never rotates, so a point
// clicked on its surface converts straight to latitude/longitude.
// `lat/lon/dist` is where the camera is now, `target*` where it's heading.
// It's mutable and mostly not reactive on purpose: it changes every frame,
// and the globe reads it in its animation loop anyway. The game's camera
// is a Camera (state/camera.svelte.ts), where only targetDist is $state.
export type View = {
  lat: number
  lon: number
  dist: number
  targetLat: number
  targetLon: number
  targetDist: number
  spin: boolean
}

// Camera distance from the globe's centre (the globe's radius is 1).
// At 1.25 about 1 200 km fits across the screen: close enough to aim at
// the smallest countries in the game, before the map gets blurry.
export const MIN_DIST = 1.25
export const MAX_DIST = 4

// Zoom by a factor of the distance to the surface rather than a fixed
// amount, so each step feels the same far out and close in.
// factor < 1 zooms in, > 1 zooms out. Zooming also stops the idle spin.
export const ZOOM_STEP = 1.35
export function zoomBy(view: View, factor: number) {
  view.spin = false
  const height = (view.targetDist - 1) * factor
  view.targetDist = 1 + Math.min(MAX_DIST - 1, Math.max(MIN_DIST - 1, height))
}
export const clampLat = (lat: number) => Math.max(-80, Math.min(80, lat))

export const FOV = 40

// Which point on the globe is under the pointer? The camera is fully
// described by the view, so this is just geometry: a ray from the camera
// through the pointer, intersected with the unit sphere. Returns null when
// the pointer is off the globe.
const raycaster = new Raycaster()
const globe = new Sphere(new Vector3(0, 0, 0), 1)
export function pickOnGlobe(view: View, x: number, y: number, width: number, height: number) {
  const camera = new PerspectiveCamera(FOV, width / height, 0.1, 100)
  camera.position.copy(toVector({ lat: view.lat, lon: view.lon }, view.dist))
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  // Pointer position as -1..1 from the centre, with y pointing up
  raycaster.setFromCamera(new Vector2((x / width) * 2 - 1, -(y / height) * 2 + 1), camera)
  const hit = raycaster.ray.intersectSphere(globe, new Vector3())
  return hit ? (toLatLon(hit) as LatLon) : null
}

// Shortest way round: going from 170° to -170° should be 20°, not 340°
export function lonDelta(from: number, to: number) {
  return ((((to - from) % 360) + 540) % 360) - 180
}
