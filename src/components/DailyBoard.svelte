<script lang="ts">
  import { fetchBoard } from '../lib/dailyClient'
  import type { Board } from '../lib/leaderboard'
  import { MAX_NAME_LENGTH, cleanName, nameProblem, type NameProblem } from '../lib/protocol'
  import { points } from '../lib/result'
  import type { Game } from '../state/game.svelte'
  import { readText, writeText } from '../state/settings.svelte'

  // The end of a daily: add the score to today's board or not, then the
  // board itself. Shown inside the summary.
  let {
    game,
    serverUrl,
    announce,
  }: { game: Game; serverUrl: string; announce: (message: string) => void } = $props()

  const NAME_KEY = 'shape-guesser:name'

  // Remembered from the last time, so a regular doesn't type it every day
  // (localStorage is untrusted: only a name that passes the checks is used)
  let name = $state(
    readText(NAME_KEY, (value) => cleanName(value) === value && !nameProblem(value)) ?? '',
  )
  let sending = $state(false)
  let declined = $state(false)
  let error = $state('')
  // What's wrong with the name, shown next to the field
  let nameError = $state('')
  let board = $state.raw<Board | null>(null)
  let loadingBoard = $state(false)
  // Your entry, once submitted, to mark it on the board
  let mine = $state.raw<{ rank: number; name: string; score: number } | null>(null)

  const boardName = $derived(game.boardTimed ? 'timed' : 'untimed')

  // Why this game can't go on the board, in words
  const notCounted: Partial<Record<Game['boardStatus'], string>> = {
    'already-played': 'Only your first daily game each day goes on the board.',
    offline: 'The leaderboard couldn’t be reached, so this game can’t go on the board.',
    'timer-changed': 'The timer was changed during the game, so it can’t go on the board.',
  }

  const nameErrors: Record<NameProblem, string> = {
    empty: 'Please type a name.',
    'no-letters': 'Use at least one letter or number.',
    link: 'Names can’t contain web addresses.',
    reserved: 'That name is reserved. Please choose another.',
    // Doesn't repeat the word or say which one: that would help get round it
    offensive: 'Please choose another name.',
  }

  const errors: Record<string, string> = {
    'too-many-scores': 'This connection has already added 5 scores today.',
    'board-closed': 'Today’s board has closed.',
    'cannot-submit': 'This game can’t be added to the board.',
    'bad-request': 'Please choose another name.',
    offline: 'The leaderboard couldn’t be reached. Try again in a moment.',
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    const cleaned = cleanName(name)
    const problem = nameProblem(cleaned)
    if (problem) {
      // Focus stays in the field, which now describes the problem too
      nameError = nameErrors[problem]
      announce(nameError)
      return
    }
    sending = true
    error = ''
    nameError = ''
    const outcome = await game.submit(cleaned)
    sending = false
    if (!outcome.ok) {
      error = errors[outcome.error] ?? 'Something went wrong. Try again in a moment.'
      announce(error)
      return
    }
    writeText(NAME_KEY, cleaned)
    const { rank, board: latest } = outcome.answer
    mine = { rank, name: cleaned, score: game.total }
    board = latest
    announce(`Added. You’re number ${rank} of ${latest.count} on today’s ${boardName} board.`)
  }

  async function showBoard() {
    loadingBoard = true
    error = ''
    board = await fetchBoard(serverUrl, game.date, game.boardTimed)
    loadingBoard = false
    if (!board) {
      error = errors.offline
      announce(error)
    }
  }

  const isMine = (entry: { rank: number; name: string; score: number }) =>
    mine !== null &&
    entry.rank === mine.rank &&
    entry.name === mine.name &&
    entry.score === mine.score
</script>

<section class="daily-board" aria-labelledby="board-title">
  {#if board}
    <!-- Focus moves here once the board appears -->
    <h3 id="board-title" tabindex="-1" {@attach (heading) => heading.focus()}>
      Today’s {boardName} board
    </h3>
    {#if mine}
      <p class="place">You’re #{mine.rank} of {board.count}.</p>
    {/if}
    {#if board.top.length}
      <ol class="board">
        {#each board.top as entry, i (i)}
          <li class={{ mine: isMine(entry) }}>
            <span class="rank">{entry.rank}</span>
            <!-- bdi: a right-to-left name can't reorder the rank and points -->
            <bdi class="who">
              {entry.name}{#if isMine(entry)}<span class="sr-only"> (you)</span>{/if}
            </bdi>
            <span class="pts">{points(entry.score)}</span>
          </li>
        {/each}
      </ol>
      {#if board.count > board.top.length}
        <p class="more">and {points(board.count - board.top.length)} more</p>
      {/if}
    {:else}
      <p>No scores yet today. Be the first!</p>
    {/if}
  {:else if game.boardStatus === 'ranked' && !declined}
    <h3 id="board-title">Add your score to today’s board?</h3>
    <form onsubmit={submit}>
      <label for="board-name">Your name on the board</label>
      <p id="board-name-help" class="help">Everyone can see it. No account needed.</p>
      <input
        id="board-name"
        bind:value={name}
        maxlength={MAX_NAME_LENGTH}
        autocomplete="nickname"
        aria-describedby={nameError ? 'board-name-error board-name-help' : 'board-name-help'}
        aria-invalid={nameError ? 'true' : undefined}
        oninput={() => (nameError = '')}
        required
      />
      {#if nameError}
        <p id="board-name-error" class="error name-error">{nameError}</p>
      {/if}
      <div class="actions">
        <button type="submit" class="primary" disabled={sending}>
          {sending ? 'Adding…' : 'Add my score'}
        </button>
        <button type="button" disabled={sending} onclick={() => (declined = true)}>
          No thanks
        </button>
      </div>
    </form>
  {:else}
    <h3 id="board-title" class="sr-only">Today’s board</h3>
    {#if declined}
      <p>Not added.</p>
    {:else if notCounted[game.boardStatus]}
      <p>{notCounted[game.boardStatus]}</p>
    {/if}
    <!-- After "No thanks" the form is gone, so focus moves here instead
         of being lost -->
    <button
      type="button"
      disabled={loadingBoard}
      onclick={showBoard}
      {@attach (button) => {
        if (declined) button.focus()
      }}
    >
      {loadingBoard ? 'Loading…' : 'See today’s board'}
    </button>
  {/if}
  {#if error}
    <p class="error">{error}</p>
  {/if}
</section>
