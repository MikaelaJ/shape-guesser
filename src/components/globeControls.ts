// Keyboard and pointer controls for the globe, as an attachment:
// <div {@attach globeControls({ … })}>. It adds its listeners when the
// element appears and removes them when it goes.
//
// Everything that changes during the game comes in as a function
// (`active`, the callbacks), never as a value. The attachment is then set
// up once: if it read reactive state while being created, Svelte would
// tear it down and set it up again every time that state changed.

import type { Attachment } from 'svelte/attachments'
import type { LatLon } from '../lib/geo'
import { ZOOM_STEP, clampLat, pickOnGlobe, zoomBy, type View } from '../lib/view'

type Options = {
  // The camera (see View in lib/view.ts)
  view: View
  // Whether keys play and clicks drop pins: only while guessing
  active: () => boolean
  // A click on the globe, or Space at the crosshair
  onPin: (point: LatLon) => void
  // Enter, with the point under the crosshair
  onGuess: (centre: LatLon) => void
  // C
  onClue: () => void
}

const normaliseLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180

export function globeControls({
  view,
  active,
  onPin,
  onGuess,
  onClue,
}: Options): Attachment<HTMLElement> {
  return (element) => {
    // Keyboard play: the crosshair in the middle of the screen is the aim.
    // Arrow keys spin the globe under it, Space drops a pin, Enter guesses.
    function onKeyDown(event: KeyboardEvent) {
      if (!active()) return
      const v = view
      const step = (event.shiftKey ? 15 : 4) * ((v.targetDist - 1) / 2)
      const centre = () => ({ lat: v.targetLat, lon: normaliseLon(v.targetLon) })
      switch (event.key) {
        case 'ArrowLeft':
          v.targetLon -= step
          break
        case 'ArrowRight':
          v.targetLon += step
          break
        case 'ArrowUp':
          v.targetLat = clampLat(v.targetLat + step)
          break
        case 'ArrowDown':
          v.targetLat = clampLat(v.targetLat - step)
          break
        case '+':
        case '=':
          zoomBy(v, 1 / ZOOM_STEP)
          break
        case '-':
          zoomBy(v, ZOOM_STEP)
          break
        case 'c':
        case 'C':
          onClue()
          break
        case ' ':
          onPin(centre())
          break
        case 'Enter':
          onGuess(centre())
          break
        default:
          return
      }
      event.preventDefault()
    }

    // Pointer gestures:
    // - one pointer: drag to spin; a press that barely moves is a click,
    //   which drops a pin where the pointer is
    // - two pointers (touch): pinch to zoom
    // Moves and releases are listened for on the window, so a drag keeps
    // working when the pointer leaves the globe.
    const pointers = new Map<number, { x: number; y: number }>()
    let startX = 0
    let startY = 0
    let pinched = false
    let pinchSpread = 0

    // Distance between the first two touch points, for pinch zoom
    function spread() {
      const [a, b] = [...pointers.values()]
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
    }

    function onPointerDown(event: PointerEvent) {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (pointers.size === 1) {
        startX = event.clientX
        startY = event.clientY
        pinched = false
      } else {
        pinched = true
        pinchSpread = spread()
      }
      view.spin = false
    }

    function onPointerMove(event: PointerEvent) {
      const p = pointers.get(event.pointerId)
      if (!p) return
      const dx = event.clientX - p.x
      const dy = event.clientY - p.y
      p.x = event.clientX
      p.y = event.clientY
      if (pointers.size >= 2) {
        const now = spread()
        if (pinchSpread > 0 && now > 0) zoomBy(view, pinchSpread / now)
        pinchSpread = now
        return
      }
      // Spin speed follows the zoom, so the map moves with the pointer
      const k = 0.2 * ((view.dist - 0.8) / 2.2)
      view.targetLon -= dx * k
      view.targetLat = clampLat(view.targetLat + dy * k)
    }

    function onPointerUp(event: PointerEvent) {
      if (!pointers.delete(event.pointerId)) return
      if (pointers.size > 0) {
        pinchSpread = 0
        return
      }
      if (event.type === 'pointercancel' || pinched) return
      const moved = Math.hypot(event.clientX - startX, event.clientY - startY)
      if (moved > 6 || !active()) return
      const rect = element.getBoundingClientRect()
      const point = pickOnGlobe(
        view,
        event.clientX - rect.left,
        event.clientY - rect.top,
        rect.width,
        rect.height,
      )
      if (point) onPin(point)
    }

    function onWheel(event: WheelEvent) {
      // Trackpads send many small deltas, mouse wheels a few big ones;
      // an exponential keeps both smooth
      zoomBy(view, Math.exp(event.deltaY * 0.0015))
    }

    element.addEventListener('keydown', onKeyDown)
    element.addEventListener('pointerdown', onPointerDown)
    element.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)

    return () => {
      element.removeEventListener('keydown', onKeyDown)
      element.removeEventListener('pointerdown', onPointerDown)
      element.removeEventListener('wheel', onWheel)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  }
}
