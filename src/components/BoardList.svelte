<script lang="ts">
  import type { Board, BoardEntry } from '../lib/leaderboard'
  import { points } from '../lib/result'

  // One day's board as a list: on the start screen (TopScores) and at the
  // end of a daily (DailyBoard), which marks your own entry
  let { board, isMine = () => false }: { board: Board; isMine?: (entry: BoardEntry) => boolean } =
    $props()
</script>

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
    <p class="board-more">and {points(board.count - board.top.length)} more</p>
  {/if}
{:else}
  <p>No scores yet today. Be the first!</p>
{/if}
