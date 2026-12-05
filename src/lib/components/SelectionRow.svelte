<script lang="ts">
  /**
   * A song's row while its Songs Panel is selecting (CONTEXT.md, "Selection"): the song's name and
   * a checkbox, the whole row ticking and unticking it. It keeps the shape of a page row, so that
   * nothing moves as a Selection starts: signed in, the mark of where the song is kept stays first,
   * in its slot; the name stays where it was; and the checkbox stands last, where the row's "⋯"
   * button was. The mark may be a button of its own, so it sits beside the label, not inside it.
   */
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import { music } from '$lib/music/switch.svelte';
  import PlaceMark from './music/PlaceMark.svelte';
  import TickBox from './inputs/TickBox.svelte';
  import type { SongSelection } from './songSelection.svelte';
  import { t } from '$i18n/binding.svelte';

  let { song, selection }: { song: SongStorable; selection: SongSelection } = $props();

  const ticked = $derived(song.id !== null && selection.has(song.id));
</script>

<div class={['song-row', 'selection-row', ticked && 'selection-row-ticked']}>
  {#if music.on && music.signedIn}
    <span class="selection-row-mark">
      <PlaceMark id={song.id} name={song.name} />
    </span>
  {/if}
  <label class="selection-row-label">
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

  /* As wide as the slot the page rows keep for the mark, after the row's own padding. */
  .selection-row-mark {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.8rem;
    margin-left: 0.625rem;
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

  .selection-row-mark + .selection-row-label {
    padding-left: 0.375rem;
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
