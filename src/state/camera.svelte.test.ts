import { flushSync } from 'svelte'
import { expect, it } from 'vitest'
import { MIN_DIST, zoomBy } from '../lib/view'
import { Camera } from './camera.svelte'

it('makes only the zoom level reactive', () => {
  const camera = new Camera()
  let runs = 0
  const cleanup = $effect.root(() => {
    $effect(() => {
      void camera.targetDist
      void camera.dist
      void camera.lat
      runs++
    })
  })
  flushSync()
  expect(runs).toBe(1)

  // Zooming, from anywhere, reaches whatever depends on it
  zoomBy(camera, 0.5)
  flushSync()
  expect(runs).toBe(2)

  // The fields the frame loop changes every frame don't trigger anything
  camera.dist = 2
  camera.lat = 45
  flushSync()
  expect(runs).toBe(2)

  zoomBy(camera, 0.001)
  expect(camera.targetDist).toBe(MIN_DIST)
  cleanup()
})
