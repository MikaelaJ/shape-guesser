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

  // On phones the buttons are behind "Menu", in a dropdown. On wider
  // screens the dropdown's contents are always shown and this does nothing.
  let menuOpen = $state(false)
  let menu: HTMLDivElement
  let menuButton: HTMLButtonElement

  function closeMenu() {
    menuOpen = false
    menuButton.focus()
  }
</script>

<!-- Escape closes the dropdown while focus is in it. A tap outside closes
     it too, without moving focus. -->
<svelte:window
  onkeydown={(event) => {
    if (menuOpen && event.key === 'Escape' && menu.contains(document.activeElement)) closeMenu()
  }}
  onpointerdown={(event) => {
    if (menuOpen && !menu.contains(event.target as Node)) menuOpen = false
  }}
/>

<header class="topbar">
  <p class="brand">
    Outlinr
    <span class="byline">
      by <a href={PORTFOLIO_URL}>Mikaela Johansson</a>
    </span>
  </p>
  <div class="menu" bind:this={menu}>
    <button
      type="button"
      class="chip-button menu-button"
      aria-expanded={menuOpen}
      aria-controls="settings"
      bind:this={menuButton}
      onclick={() => (menuOpen = !menuOpen)}
    >
      Menu
    </button>
    <div id="settings" class={{ settings: true, open: menuOpen }}>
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
  </div>
</header>
