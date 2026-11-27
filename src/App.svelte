<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity'
  import Globe from './components/Globe.svelte'
  import { globeControls } from './components/globeControls'
  import IntroPanel from './components/IntroPanel.svelte'
  import RevealPanel from './components/RevealPanel.svelte'
  import RoundPanel from './components/RoundPanel.svelte'
  import SummaryPanel from './components/SummaryPanel.svelte'
  import TopBar from './components/TopBar.svelte'
  import ZoomButtons from './components/ZoomButtons.svelte'
  import { ROUNDS } from './lib/game'
  import { music } from './lib/music'
  import type { View } from './lib/view'
  import { Announcer } from './state/announcer.svelte'
  import { Game } from './state/game.svelte'
  import { StoredBoolean } from './state/settings.svelte'

  // App wires the pieces together: settings, music, the camera, focus, and
  // which panel is showing. The game flow is in state/game.svelte.ts, the
  // globe's controls in components/globeControls.ts.

  const reducedMotion = new MediaQuery('prefers-reduced-motion: reduce')
  const soundOn = new StoredBoolean('shape-guesser:sound', true)
  const timerOn = new StoredBoolean('shape-guesser:timer', true)
  const musicOn = new StoredBoolean('shape-guesser:music', true)
  // Music never starts by itself on page load, only once the player has
  // pressed Play or the Music button
  let musicStarted = $state(false)
  $effect(() => {
    const update = () =>
      musicOn.current && musicStarted && !document.hidden
        ? music.play()
        : music.pause(document.hidden)
    update()
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  })

  // The camera. A plain object, not $state: it changes every frame, and
  // the globe reads it in its animation loop (see View in lib/view.ts).
  const view: View = {
    lat: 20,
    lon: 10,
    dist: 3,
    targetLat: 20,
    targetLon: 10,
    targetDist: 3,
    spin: true,
  }

  function play(sound: () => void) {
    if (!soundOn.current) return
    try {
      sound()
    } catch {
      // No audio available - the game works fine without it
    }
  }

  const announcer = new Announcer()
  const game = new Game({
    view,
    timerOn: () => timerOn.current,
    play,
    announce: announcer.say,
  })

  function start(daily: boolean) {
    musicStarted = true
    game.start(daily)
  }

  let globe = $state<HTMLDivElement>()

  // Focus moves to where the player acts next: the globe at the start of
  // each round. (The reveal and summary panels focus their own button and
  // heading when they appear.)
  $effect(() => {
    void game.round // rerun for every new round, not only when the phase changes
    if (game.phase === 'guessing') globe?.focus()
  })
</script>

<div class="app">
  <TopBar {timerOn} {musicOn} {soundOn} onMusicPressed={() => (musicStarted = true)} />

  <!-- role="application" tells screen readers to pass the arrow keys
       through to the game (keyboard play), instead of using them to read
       the page. Svelte's check doesn't count it as interactive, but here it
       is: it takes focus, keys and pointer gestures (from globeControls).
       See AGENTS.md §8. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={globe}
    class="globe"
    tabindex={game.phase === 'guessing' ? 0 : -1}
    role="application"
    aria-label="Globe"
    aria-describedby="globe-help"
    {@attach globeControls({
      view,
      active: () => game.phase === 'guessing',
      onPin: (point) => game.placePin(point),
      onGuess: (centre) => game.guess(game.pin ?? centre),
      onClue: () => game.takeClue(),
    })}
  >
    <Globe
      {view}
      reducedMotion={reducedMotion.current}
      pin={game.phase === 'guessing' || game.phase === 'reveal' ? game.pin : null}
      reveal={game.reveal}
    />
    {#if game.phase === 'guessing'}
      <div class="crosshair" aria-hidden="true"></div>
    {/if}
  </div>

  <ZoomButtons {view} />
  <p id="globe-help" class="sr-only">
    Arrow keys spin the globe under the crosshair in the middle, hold Shift for bigger steps. Plus
    and minus zoom. Space drops a pin, Enter guesses, C gives a clue.
  </p>

  {#if game.phase === 'intro'}
    <IntroPanel onPlay={start} />
  {/if}

  {#if game.phase === 'guessing' && game.current}
    <RoundPanel {game} place={game.current} timerOn={timerOn.current} />
  {/if}

  {#if game.phase === 'reveal' && game.lastResult}
    <RevealPanel
      result={game.lastResult}
      isLast={game.round + 1 >= ROUNDS}
      reducedMotion={reducedMotion.current}
      onNext={() => game.next()}
    />
  {/if}

  {#if game.phase === 'summary'}
    <SummaryPanel
      results={game.results}
      daily={game.daily}
      reducedMotion={reducedMotion.current}
      onPlay={start}
      announce={announcer.say}
    />
  {/if}

  <p class="sr-only" aria-live="polite">{announcer.message}</p>
</div>
