<svelte:options css="injected" />

<script lang="ts">
  /**
   * A Published Song's sheet on its page (the interface study, the addition A1), drawn by the
   * Sheet Visualizer's own frames with the person's own settings of that page: its first rows, and
   * "Show the whole sheet". The song is the one the page read, never kept.
   */
  import { MediaQuery } from 'svelte/reactivity';
  import { game } from '$game';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { settingsService } from '$core/Services/SettingsService';
  import { TempoChunk, VisualSong } from '$core/Songs/VisualSong';
  import type { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import type { RecordedSong } from '$core/Songs/RecordedSong';
  import SheetFrame2 from '../../pages/SheetVisualizer/SheetFrame2.svelte';
  import { t } from '$i18n/binding.svelte';

  /** How many rows of frames show before the whole sheet is asked for. */
  const FIRST_ROWS = 2;
  /** Upright, a row holds this many frames, each wide enough to read. */
  const UPRIGHT_FRAMES = 3;
  const upright = new MediaQuery('screen and (orientation: portrait)');

  let { song }: { song: RecordedSong | ComposedSong } = $props();

  const settings = settingsService.getSheetVisualizerSettings();
  const framesPerRow = settings.framesPerRow.value;
  const keyboardLayout = settings.noteNameType.value;
  const dotColor = $derived(ThemeProvider.layer('primary', 0.2).toString());
  const rowColors = $derived.by(() => {
    if (!settings.multiColorRows.value) return ['var(--accent)', 'var(--accent)', 'var(--accent)'];
    const base = ThemeProvider.get('accent');
    return [base.hue(90).toString(), base.toString(), base.hue(-30).toString()];
  });

  /** The song's frames, as the Sheet Visualizer reads it: as recorded when it cannot otherwise. */
  const sheet = $derived.by(() => {
    const flatten = settings.mergeEmptySpaces.value;
    try {
      return VisualSong.from(song, flatten);
    } catch {
      try {
        return VisualSong.from(song.toRecordedSong(), flatten);
      } catch (error) {
        console.error('library: the sheet was not drawn', error);
        return null;
      }
    }
  });

  let whole = $state(false);
  /**
   * The frames that fill the first rows, cut by what is drawn: each chunk draws one frame for each
   * of its columns, so a long stretch at one tempo is cut where the rows end.
   */
  const first = $derived.by(() => {
    if (sheet === null) return { chunks: [], more: false };
    const room = (upright.current ? UPRIGHT_FRAMES : framesPerRow) * FIRST_ROWS;
    const chunks: TempoChunk[] = [];
    let frames = 0;
    for (const [at, chunk] of sheet.chunks.entries()) {
      const left = room - frames;
      if (chunk.columns.length > left) {
        if (left > 0) chunks.push(new TempoChunk(chunk.tempoChanger, chunk.columns.slice(0, left)));
        return { chunks, more: true };
      }
      chunks.push(chunk);
      frames += chunk.columns.length;
      if (frames === room) {
        const rest = sheet.chunks.slice(at + 1);
        return { chunks, more: rest.some((next) => next.columns.length > 0) };
      }
    }
    return { chunks, more: false };
  });
  const shown = $derived(sheet === null ? [] : whole ? sheet.chunks : first.chunks);
  const more = $derived(first.more);
</script>

<section class="song-sheet" aria-labelledby="song-sheet-title">
  <h2 id="song-sheet-title" class="song-section-title">{t('library_song:sheet')}</h2>
  {#if sheet === null}
    <div class="song-sheet-none">{t('library_song:sheet_not_shown')}</div>
  {:else}
    <div
      class="song-sheet-frames"
      style="--frames-per-row:{framesPerRow};--sheet-cols:{game.notes
        .perRow};--sheet-dot-color:{dotColor};--sheet-row-color-0:{rowColors[0]};--sheet-row-color-1:{rowColors[1]};--sheet-row-color-2:{rowColors[2]}"
    >
      {#each shown as chunk, index (index)}
        <SheetFrame2 {chunk} rows={3} {keyboardLayout} />
      {/each}
    </div>
    {#if more}
      <div class="song-sheet-more">
        <button class="song-sheet-toggle" aria-expanded={whole} onclick={() => (whole = !whole)}>
          {whole ? t('library_song:show_less_sheet') : t('library_song:show_whole_sheet')}
        </button>
      </div>
    {/if}
  {/if}
</section>

<style>
  .song-sheet {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  /* The Sheet Visualizer's own grid (src/routes/sheet-visualizer): the person's frames a row. */
  .song-sheet-frames {
    display: grid;
    grid-template-columns: repeat(var(--frames-per-row, 5), 1fr);
    justify-items: center;
    row-gap: 0.2rem;
    width: 100%;
  }

  .song-sheet-none {
    font-size: 0.9rem;
  }

  .song-sheet-more {
    display: flex;
    justify-content: center;
  }

  .song-sheet-toggle {
    padding: 0.4rem 0.8rem;
    border: none;
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.9rem;
    cursor: pointer;
  }

  .song-sheet-toggle:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .song-sheet-toggle:hover {
      filter: brightness(1.1);
    }
  }

  /* Upright, three frames a row: each wide enough to read, and two rows fit on the screen. */
  @media screen and (orientation: portrait) {
    .song-sheet-frames {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .song-sheet-frames :global(.frame-note-s) {
      font-size: 0.7rem;
    }
  }
</style>
