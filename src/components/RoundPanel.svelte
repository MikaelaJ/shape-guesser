<script lang="ts">
  import { ROUNDS, ROUND_SECONDS, speedFactor } from '../lib/game'
  import type { Place } from '../lib/geo'
  import { percent, points } from '../lib/result'
  import type { Game } from '../state/game.svelte'
  import Silhouette from './Silhouette.svelte'

  // The round in progress: the shape, the clock, the clues and the Guess
  // button. Reads the game's state and calls its actions.
  let { game, place, timerOn }: { game: Game; place: Place; timerOn: boolean } = $props()
</script>

<section class="panel round" aria-label="Round {game.round + 1} of {ROUNDS}">
  <p class="eyebrow">
    Round {game.round + 1} / {ROUNDS} · {points(game.total)} points
  </p>
  <Silhouette country={place} />
  <p class="prompt">Where is this?</p>
  {#if timerOn}
    <div class="clock" aria-hidden="true">
      <div class="clock-fill" style:width="{(1 - game.elapsed / ROUND_SECONDS) * 100}%"></div>
    </div>
  {/if}
  <p class="speed">
    <!-- {' '} is needed: Svelte trims a plain space at the end of an {#if}
         block, which would give "5 s left ·Speed bonus" -->
    <!-- eslint-disable-next-line svelte/no-useless-mustaches -->
    {#if timerOn}{Math.ceil(ROUND_SECONDS - game.elapsed)} s left ·{' '}{/if}Speed bonus
    {percent(speedFactor(game.elapsed))}
  </p>
  {#if game.cluesShown > 0}
    <dl class="clues">
      {#each game.clues.slice(0, game.cluesShown) as clue (clue.label)}
        <div>
          <dt>{clue.label}</dt>
          <dd>{clue.value}</dd>
        </div>
      {/each}
    </dl>
  {/if}
  {#if game.cluesShown < game.clues.length}
    <button type="button" class="chip-button clue-button" onclick={() => game.takeClue()}>
      Get a clue
    </button>
  {/if}
</section>
<div class="guess-bar">
  <button
    type="button"
    class="primary"
    disabled={!game.pin || game.checking}
    onclick={() => game.guess()}
  >
    {game.checking ? 'Checking…' : game.pin ? 'Guess' : 'Drop a pin on the globe'}
  </button>
</div>
