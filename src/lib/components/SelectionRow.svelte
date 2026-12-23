<script lang="ts">
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import { placeMarkOf } from '$lib/music/placeMarks.svelte';
  import { music } from '$lib/music/switch.svelte';
  import PlaceMark from './music/PlaceMark.svelte';
  import TickBox from './inputs/TickBox.svelte';
  import type { SongSelection } from './songSelection.svelte';
  import { t } from '$i18n/binding.svelte';

  let { song, selection }: { song: SongStorable; selection: SongSelection } = $props();

  const ticked = $derived(song.id !== null && selection.has(song.id));
  const showPlace = $derived(music.on && music.signedIn);
  const hasConflict = $derived(showPlace && placeMarkOf(song.id)?.kind === 'changed-elsewhere');
</script>

{#snippet place()}
  <span class="song-place-slot">
    <PlaceMark id={song.id} name={song.name} tooltipPosition="right" />
  </span>
{/snippet}

<div class={['song-row', 'selection-row', ticked && 'selection-row-ticked']}>
  {#if hasConflict}
    {@render place()}
  {/if}
  <label class={['selection-row-label', showPlace && 'selection-row-label-with-place']}>
    {#if showPlace && !hasConflict}
      {@render place()}
    {/if}
    <span class="selection-row-name">{song.name}</span>
    <span class="selection-row-box">
      <TickBox
        checked={ticked}
        disabled={song.id === null}
        ariaLabel={t('menu:select_song', { song_name: song.name })}
        onchange={() => {
          if (song.id !== null) selection.toggle(song.id);
        }}
      />
    </span>
  </label>
</div>

<style>
  /* The shape of a page row, so that nothing moves as a Selection starts: the mark's slot first,
     the name where it was, and the checkbox last, in the place of the row's "⋯" button. The page
     rows' padding moves onto the label, so that a press anywhere on the row ticks it. */
  .selection-row {
    padding: 0;
    align-items: stretch;
    -webkit-touch-callout: none;
    user-select: none;
  }

  .selection-row-label {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 0.375rem;
    padding: 0.3125rem 0.3125rem 0.3125rem 0.625rem;
    cursor: pointer;
  }

  /* The label's own gap: the same room before the mark's column as after it (App.css
     `.song-place-slot`). */
  .selection-row-label-with-place {
    padding-inline-start: 0.375rem;
  }

  .selection-row > .song-place-slot {
    margin-inline-start: 0.375rem;
  }

  .song-place-slot + .selection-row-label {
    padding-inline-start: 0;
  }

  /* The margins of a page row's name. */
  .selection-row-name {
    flex: 1;
    min-width: 0;
    word-break: break-word;
    font-size: 1rem;
    line-height: 1.2;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }

  /* The size of a page row's "⋯" button and in its place, at the row's end inside its padding:
     the row is as tall as it was. */
  .selection-row-box {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
  }

  .selection-row-ticked {
    outline: solid 2px var(--accent);
    outline-offset: -2px;
  }
</style>
