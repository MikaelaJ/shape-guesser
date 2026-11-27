<script lang="ts">
  import { MAX_DIST, MIN_DIST, ZOOM_STEP, zoomBy } from '../lib/view'
  import type { Camera } from '../state/camera.svelte'

  // On-screen zoom buttons, for anyone without a scroll wheel or pinch.
  // Disabled at the zoom limits. view.targetDist is reactive (see
  // state/camera.svelte.ts), so they update however the zoom changed.
  let { view }: { view: Camera } = $props()
</script>

<div class="zoom" role="group" aria-label="Zoom">
  <button
    type="button"
    aria-label="Zoom in"
    disabled={view.targetDist <= MIN_DIST + 0.001}
    onclick={() => zoomBy(view, 1 / ZOOM_STEP)}
  >
    <span aria-hidden="true">+</span>
  </button>
  <button
    type="button"
    aria-label="Zoom out"
    disabled={view.targetDist >= MAX_DIST - 0.001}
    onclick={() => zoomBy(view, ZOOM_STEP)}
  >
    <span aria-hidden="true">−</span>
  </button>
</div>
