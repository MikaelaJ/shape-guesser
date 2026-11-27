import type { View } from '../lib/view'

// The camera (see View in lib/view.ts). Mostly plain fields on purpose:
// lat, lon and dist change every frame, and only the globe's animation
// loop reads them, so making them reactive would only cost time.
//
// targetDist is the one exception: it only changes when someone zooms,
// and the zoom buttons need to know when it reaches a limit to disable
// themselves. As $state, they update the moment it changes, from any
// source (buttons, wheel, pinch, keys, or the game framing an answer).
export class Camera implements View {
  lat = 20
  lon = 10
  dist = 3
  targetLat = 20
  targetLon = 10
  targetDist = $state(3)
  spin = true
}
