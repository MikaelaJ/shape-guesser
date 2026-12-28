<script lang="ts">
  import { PORTFOLIO_URL } from '../lib/result'
  import type { StoredBoolean } from '../state/settings.svelte'
  import TopScores from './TopScores.svelte'

  let {
    timerOn,
    musicOn,
    soundOn,
    onMusicPressed,
    serverUrl,
    announce,
  }: {
    timerOn: StoredBoolean
    musicOn: StoredBoolean
    soundOn: StoredBoolean
    // Pressing Music counts as the player asking for music, so it may
    // start (see the music effect in App.svelte)
    onMusicPressed: () => void
    // The leaderboard server, or '' without one
    serverUrl: string
    announce: (message: string) => void
  } = $props()
</script>

<header class="topbar">
  <p class="brand">
    Outlinr
    <span class="byline">
      by <a href={PORTFOLIO_URL}>Mikaela Johansson</a>
    </span>
  </p>
  <div class="settings">
    {#if serverUrl}
      <TopScores {serverUrl} timerOn={timerOn.current} {announce} />
    {/if}
    <!-- A time limit you can't turn off fails WCAG 2.2.1, and not
         everyone can find a place in 60 seconds -->
    <button
      type="button"
      class="chip-button"
      aria-pressed={timerOn.current}
      onclick={() => (timerOn.current = !timerOn.current)}
    >
      Timer {timerOn.current ? 'on' : 'off'}
    </button>
    <!-- Music that plays for more than 3 seconds needs a way to stop
         it (WCAG 1.4.2), separate from the sound effects -->
    <button
      type="button"
      class="chip-button"
      aria-pressed={musicOn.current}
      onclick={() => {
        musicOn.current = !musicOn.current
        onMusicPressed()
      }}
    >
      Music {musicOn.current ? 'on' : 'off'}
    </button>
    <button
      type="button"
      class="chip-button"
      aria-pressed={soundOn.current}
      onclick={() => (soundOn.current = !soundOn.current)}
    >
      Sound {soundOn.current ? 'on' : 'off'}
    </button>
  </div>
</header>
