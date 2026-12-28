<script lang="ts">
  import { fetchBoard } from '../lib/dailyClient'
  import { todayKey } from '../lib/game'
  import type { Board } from '../lib/leaderboard'
  import BoardList from './BoardList.svelte'

  // "Top scores" in the header: today's boards, open at any time, without
  // having to play first
  let {
    serverUrl,
    timerOn,
    announce,
  }: { serverUrl: string; timerOn: boolean; announce: (message: string) => void } = $props()

  let open = $state(false)
  // Which board: the one a game started now would go on, chosen each
  // time the panel opens
  let timed = $state(true)
  let board = $state.raw<Board | null>(null)
  let loading = $state(false)
  let error = $state('')
  let toggleButton: HTMLButtonElement
  // Only the latest request may show its board: switching boards quickly
  // could otherwise let a slow, older answer replace the newer one
  let latest = 0

  async function load() {
    const request = ++latest
    loading = true
    error = ''
    const answer = await fetchBoard(serverUrl, todayKey(), timed)
    if (request !== latest || !open) return
    loading = false
    board = answer
    if (!answer) {
      error = 'The leaderboard couldn’t be reached. Try again in a moment.'
      announce(error)
      return
    }
    const kind = timed ? 'timed' : 'untimed'
    announce(
      answer.count
        ? `Today’s ${kind} board: ${answer.count} ${answer.count === 1 ? 'score' : 'scores'}.`
        : `No scores yet on today’s ${kind} board.`,
    )
  }

  function toggle() {
    if (open) return close()
    open = true
    timed = timerOn
    board = null
    load()
  }

  // Focus goes back to the button that opened it, so it isn't lost
  function close() {
    open = false
    latest++
    toggleButton.focus()
  }

  function escapeCloses(element: HTMLDivElement) {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!open || event.key !== 'Escape') return
      event.stopPropagation()
      close()
    }
    element.addEventListener('keydown', onKeyDown)
    return () => element.removeEventListener('keydown', onKeyDown)
  }

  function show(kind: boolean) {
    if (kind === timed && board) return
    timed = kind
    board = null
    load()
  }
</script>

<!-- Escape closes it while focus is in it (the button or the panel), so it
     never takes focus from the globe. Listened for on this element, not
     the window: it then comes before the phone menu's own Escape (in
     TopBar), and stops there, so one Escape closes one thing. An
     attachment, since Svelte's check doesn't expect a key handler on a
     div, though Escape-to-close on a container is the usual pattern. -->
<div class="top-scores-menu" {@attach escapeCloses}>
  <button
    type="button"
    class="chip-button"
    aria-expanded={open}
    aria-controls="top-scores"
    bind:this={toggleButton}
    onclick={toggle}
  >
    Top scores
  </button>

  {#if open}
    <section
      id="top-scores"
      class="panel daily-board top-scores"
      aria-labelledby="top-scores-title"
    >
      <h2 id="top-scores-title">Today’s top scores</h2>
      <div class="board-kinds" role="group" aria-label="Which board">
        <button type="button" aria-pressed={timed} onclick={() => show(true)}>Timed</button>
        <button type="button" aria-pressed={!timed} onclick={() => show(false)}>Untimed</button>
      </div>
      {#if board}
        <BoardList {board} />
      {:else if loading}
        <p>Loading…</p>
      {/if}
      {#if error}
        <p class="error">{error}</p>
      {/if}
      <div class="actions">
        {#if error}
          <button type="button" onclick={load}>Try again</button>
        {/if}
        <button type="button" onclick={close}>Close</button>
      </div>
    </section>
  {/if}
</div>
