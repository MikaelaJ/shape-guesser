<script lang="ts">
  import { CLUE_TIMES, ROUNDS, ROUND_SECONDS } from '../lib/game'
  import { MAX_SCORE } from '../lib/geo'
  import { points } from '../lib/result'

  let {
    onPlay,
    board,
  }: {
    onPlay: (daily: boolean) => void
    // What the daily means for the leaderboard, or null without one
    board: 'timed' | 'untimed' | 'played' | null
  } = $props()
</script>

<section class="panel intro" aria-labelledby="intro-title">
  <h1 id="intro-title">Outlinr</h1>
  <p>
    You get a shape: a country or a US state. Find it on the globe and drop a pin. The closer and
    faster you are, the more points: {ROUNDS} rounds, up to
    {points(MAX_SCORE)} points each. Stuck? Clues appear as time goes by.
  </p>
  <div class="actions">
    <button type="button" class="primary" onclick={() => onPlay(true)}>
      Play today’s challenge
    </button>
    <button type="button" onclick={() => onPlay(false)}>Random shapes</button>
  </div>
  {#if board === 'untimed'}
    <p class="board-note">Today’s challenge can go on the untimed leaderboard.</p>
  {:else if board === 'played'}
    <p class="board-note">
      You’ve played today’s challenge. Play it again if you like: only your first game goes on the
      board.
    </p>
  {/if}
  <details class="how">
    <summary>How to play</summary>
    <ul>
      <li>
        <strong>Mouse or touch:</strong> drag to spin, scroll, pinch or use the + and − buttons to zoom,
        click to drop a pin, then press Guess.
      </li>
      <li>
        <strong>Keyboard:</strong> arrow keys spin the globe under the crosshair, + and − zoom, Space
        drops a pin, Enter guesses, C gives a clue.
      </li>
      <li>
        <strong>Time and clues:</strong> each round has {ROUND_SECONDS} seconds. The population comes
        after {CLUE_TIMES[0]} seconds, the part of the world after
        {CLUE_TIMES[1]} and the first letter after {CLUE_TIMES[2]}. Getting a clue early skips the
        clock ahead to it.
      </li>
      <li>
        <strong>Speed bonus:</strong> guess straight away and you keep all your points; at the end of
        the time, half. Turn the timer off at the top to play without a time limit; clues then only come
        when you ask, and still cost the same.
      </li>
      {#if board}
        <!-- Said before the game starts, as AGENTS.md §8 asks: on the
             timed daily the clock doesn't pause in another tab -->
        <li>
          <strong>Leaderboard:</strong> today’s challenge can go on today’s board. With the timer on,
          its clock runs on our server, so it keeps going if you switch tabs. Prefer no clock? Turn the
          timer off for the untimed board.
        </li>
      {/if}
      <li>
        Inside the shape is a perfect score. Outside, distance is measured to its nearest border,
        not its centre.
      </li>
    </ul>
  </details>
</section>

<!-- Outside the panel: small, at the bottom of the screen -->
<p class="sources">
  Population from <a href="https://www.wikidata.org">Wikidata</a>. Borders from
  <a href="https://www.naturalearthdata.com">Natural Earth</a> and the
  <a href="https://www.census.gov">US Census Bureau</a>. All public domain. Music made with Google
  Gemini.
</p>
