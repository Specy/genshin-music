<svelte:options css="injected" />

<script lang="ts">
  /**
   * A Published Song's sheet on its page (the interface study, the addition A1), drawn by the
   * Sheet Visualizer's own frames with the person's own settings of that page, in a panel as wide
   * as the page: its first rows fading out, with "Show the whole sheet" over the fade, which opens
   * the whole sheet in a box of its own height, the same pill (now "Show less of the sheet")
   * floating over the same fade. The box is the whole panel, its title the first thing in it, so
   * the title scrolls away and the frames have the panel's height; wherever the sheet scrolls, its
   * end is padded past the fade and the pill, so its last row can come out from under them. The
   * song is the one the page read, never kept.
   *
   * Drawn for scrolling: the panel is `glass-plain` (a backdrop blur behind a box that scrolls is
   * drawn again on every scrolled frame), the fade is a layer laid over the sheet rather than a
   * mask on it, and every frame is drawn at its own size, not only near the screen, so a fast
   * scroll neither meets blank frames nor moves rows as their sizes become known.
   *
   * While this song is the one listened to (`listenKey`), the sheet follows it as the Player's
   * sheet card follows a run (ADR-0010): the frame being heard is marked as the Player marks its
   * current one, and its row is centred inside the panel, never by scrolling the page. Paused,
   * the mark stays; stopped, ended or another song's listen, the sheet is back at its start.
   */
  import { untrack } from 'svelte';
  import { MediaQuery, createSubscriber } from 'svelte/reactivity';
  import { game } from '$game';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { settingsService } from '$core/Services/SettingsService';
  import { listenStore } from '$stores/ListenStore.svelte';
  import { TempoChunk, VisualSong } from '$core/Songs/VisualSong';
  import type { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import type { RecordedSong } from '$core/Songs/RecordedSong';
  import SheetFrame2 from '../../pages/SheetVisualizer/SheetFrame2.svelte';
  import SectionHeading from './SectionHeading.svelte';
  import { t } from '$i18n/binding.svelte';

  /** How many rows of frames show before the whole sheet is asked for, the last fading out. */
  const FIRST_ROWS = 3;
  /** Upright, a row holds this many frames, each wide enough to read. */
  const UPRIGHT_FRAMES = 3;
  const upright = new MediaQuery('screen and (orientation: portrait)');
  const reducedMotion = new MediaQuery('(prefers-reduced-motion: reduce)');

  let {
    song,
    listenKey,
  }: {
    song: RecordedSong | ComposedSong;
    /** The key the page's Listen gives this song (ListenRequest.key): its listen is followed. */
    listenKey: string;
  } = $props();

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
  const perRow = $derived(upright.current ? UPRIGHT_FRAMES : framesPerRow);
  /**
   * The frames that fill the first rows, cut by what is drawn: each chunk draws one frame for each
   * of its columns, so a long stretch at one tempo is cut where the rows end.
   */
  const first = $derived.by(() => {
    if (sheet === null) return { chunks: [], more: false };
    const room = perRow * FIRST_ROWS;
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
  const more = $derived(first.more);
  const cut = $derived(more && !whole);

  /**
   * This song's listen, once it has begun: `playing`, or `paused` where it stands. Null while it
   * loads, once it ended (the store leaves it paused at its start), and for another song's.
   */
  const listen = $derived.by(() => {
    const current = listenStore.current;
    if (current === null || current.key !== listenKey) return null;
    if (current.phase === 'playing') return 'playing';
    return current.phase === 'paused' && current.positionS > 0 ? 'paused' : null;
  });
  /** Followed, the first rows hold the whole sheet behind their fade, for it to scroll through. */
  const shown = $derived(
    sheet === null ? [] : whole || listen !== null ? sheet.chunks : first.chunks
  );

  /** The frames that hold notes, in drawing order, with when each begins: what is heard. */
  const heard = $derived.by(() => {
    const frames: number[] = [];
    const starts: number[] = [];
    let index = 0;
    for (const chunk of sheet?.chunks ?? []) {
      for (const column of chunk.columns) {
        if (column.notes.length > 0 && column.startMs !== null) {
          frames.push(index);
          starts.push(column.startMs);
        }
        index++;
      }
    }
    return { frames, starts };
  });

  /**
   * The Player's rule for its sheet's current frame (PlayerControlsStore's `sounded`): the frame
   * holding the last note heard, kept until the next one is heard to begin; before the first
   * note, the first frame. -1 when no frame holds a note.
   */
  function frameAt(ms: number): number {
    const { frames, starts } = heard;
    if (frames.length === 0) return -1;
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= ms) low = middle;
      else high = middle - 1;
    }
    return frames[low];
  }

  /**
   * The audio clock as a reactive read: it ticks each animation frame while something reads it,
   * that is while the song plays, and stops with the last reader.
   */
  const everyFrame = createSubscriber((update) => {
    let next = requestAnimationFrame(function tick() {
      update();
      next = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(next);
  });

  /**
   * The frame being heard, in drawing order; -1 when the song is not followed. Playing, it is read
   * off the audio clock each animation frame; paused, off where the listen stands, which a seek
   * moves. A frame that has not changed is the same number, and nothing below runs again.
   */
  const heardFrame = $derived.by(() => {
    if (listen === null) return -1;
    if (listen === 'paused') return frameAt((listenStore.current?.positionS ?? 0) * 1000);
    everyFrame();
    return frameAt(listenStore.positionNow() * 1000);
  });

  let view: HTMLDivElement | undefined = $state();
  let frames: HTMLDivElement | undefined = $state();
  let viewWidth = $state(0);

  /**
   * The mark, as an attribute on the frame's own cell: SheetFrame2 draws a chunk's columns as
   * bare cells of this grid, so the cell at the frame's index is the frame, and the frames are
   * neither drawn again nor told anything when the mark moves.
   */
  let marked: Element | null = null;
  $effect(() => {
    void shown;
    const next = heardFrame < 0 ? null : (frames?.children[heardFrame] ?? null);
    if (next === marked) return;
    marked?.removeAttribute('data-heard');
    next?.setAttribute('data-heard', '');
    marked = next;
  });

  /**
   * Measured while the song is followed: where the rows begin in the box, under its title; a
   * frame's height, off the first one; and the rows' gap.
   */
  let rows = $state.raw<{
    readonly start: number;
    readonly height: number;
    readonly gap: number;
  } | null>(null);
  $effect(() => {
    void viewWidth;
    void shown;
    if (listen === null || frames === undefined) {
      rows = null;
      return;
    }
    const grid = frames;
    untrack(() => {
      const frame = grid.firstElementChild;
      if (frame === null) return;
      const height = frame.getBoundingClientRect().height;
      const gap = Number.parseFloat(getComputedStyle(grid).rowGap) || 0;
      if (height > 0) rows = { start: grid.offsetTop, height, gap };
    });
  });
  const gridStyle = $derived(
    `--frames-per-row:${framesPerRow};--sheet-cols:${game.notes.perRow};--sheet-dot-color:${dotColor};` +
      `--sheet-row-color-0:${rowColors[0]};--sheet-row-color-1:${rowColors[1]};--sheet-row-color-2:${rowColors[2]}`
  );
  /** Followed in the first rows, their box keeps its title and the first rows' height. */
  const cutHeight = $derived(
    cut && rows !== null
      ? rows.start + FIRST_ROWS * rows.height + (FIRST_ROWS - 1) * rows.gap
      : null
  );

  /**
   * The heard frame's row centred in the box when the row changes, as the Player centres its
   * current frame (PlayerSheetCard's centeredScrollTop: the row's centre at the box's, clamped to
   * the scroll range, which the padding at the sheet's end lengthens, so the last rows come up
   * clear of the pill); the start when nothing is heard. Only the box scrolls, never the page.
   */
  const heardRow = $derived(heardFrame < 0 ? -1 : Math.floor(heardFrame / perRow));
  $effect(() => {
    const row = heardRow;
    const metrics = rows;
    void shown;
    void cutHeight;
    const box = view;
    if (box === undefined) return;
    untrack(() => {
      let top = 0;
      if (row >= 0 && metrics !== null) {
        const center = metrics.start + row * (metrics.height + metrics.gap) + metrics.height / 2;
        top = Math.max(
          0,
          Math.min(center - box.clientHeight / 2, box.scrollHeight - box.clientHeight)
        );
      }
      if (Math.abs(box.scrollTop - top) < 1) return;
      box.scrollTo({ top, behavior: reducedMotion.current ? 'instant' : 'smooth' });
    });
  });
</script>

<section
  class={[
    'song-sheet',
    'glass-plain',
    {
      'song-sheet-cut': cut,
      'song-sheet-whole': more && whole,
      'song-sheet-followed': listen !== null,
      'song-sheet-drawn': sheet !== null,
    },
  ]}
  aria-labelledby="song-sheet-title"
>
  {#snippet heading()}
    <SectionHeading
      id="song-sheet-title"
      title={t('library_song:sheet')}
      class="song-sheet-heading"
    />
  {/snippet}
  {#if sheet === null}
    {@render heading()}
    <div class="song-sheet-none">{t('library_song:sheet_not_shown')}</div>
  {:else}
    <div
      class="song-sheet-view"
      bind:this={view}
      bind:clientWidth={viewWidth}
      style={cutHeight === null ? undefined : `height:${cutHeight}px`}
    >
      {@render heading()}
      <div class="song-sheet-frames" bind:this={frames} style={gridStyle}>
        {#each shown as chunk, index (index)}
          <SheetFrame2 {chunk} rows={3} {keyboardLayout} />
        {/each}
      </div>
    </div>
    {#if more}
      <div class="song-sheet-fade"></div>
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
    --song-sheet-top: 1.25rem;
    --song-sheet-inline: 1.5rem;
    --song-sheet-foot: 1.5rem;
    --song-sheet-gap: 0.875rem;
    /* The pill's distance from the panel's foot, and the band the fade covers: the pill and a
       little above it. */
    --song-sheet-pill-bottom: 0.625rem;
    --song-sheet-band: calc(var(--song-sheet-pill-bottom) + 2.75rem);
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--song-sheet-gap);
    padding: var(--song-sheet-top) var(--song-sheet-inline) var(--song-sheet-foot);
    border-radius: var(--radius-panel);
  }

  /* Drawn, the sheet's box is the whole panel, which keeps its padding inside the box. */
  .song-sheet-drawn {
    padding: 0;
  }

  /* The Sheet Visualizer's own grid (src/routes/sheet-visualizer): the person's frames a row. */
  .song-sheet-frames {
    display: grid;
    grid-template-columns: repeat(var(--frames-per-row, 5), minmax(0, 1fr));
    justify-items: center;
    row-gap: 0.2rem;
    width: 100%;
  }

  /* Its frames sit in the panel as its inner tiles do; the one heard is marked as the Player's.
     All of them drawn: the frames are cheap, and drawn only near the screen they came in blank,
     and at a guessed height, under a fast scroll. */
  .song-sheet-frames :global(.frame-outer-background) {
    content-visibility: visible;
  }

  .song-sheet-frames :global(.frame-outer) {
    border-color: var(--inner-tile);
    background-color: var(--inner-tile);
  }

  .song-sheet-frames :global([data-heard] .frame-outer) {
    border-color: var(--accent);
  }

  /* The box the sheet scrolls in while it is followed, the title first in it: positioned, for the
     rows' offsets. */
  .song-sheet-view {
    position: relative;
    overflow: hidden;
    padding: var(--song-sheet-top) var(--song-sheet-inline) var(--song-sheet-foot);
    border-radius: inherit;
  }

  .song-sheet-view :global(.section-heading.song-sheet-heading) {
    margin-bottom: var(--song-sheet-gap);
  }

  /* The whole sheet: a box of its own height, which the person scrolls too. */
  .song-sheet-whole .song-sheet-view {
    max-height: min(40rem, 70vh);
    overflow-y: auto;
  }

  /* Folded or whole, the sheet reaches the panel's foot, the pill floating over its fade. */
  .song-sheet-cut .song-sheet-view,
  .song-sheet-whole .song-sheet-view {
    padding-bottom: 0;
  }

  /* Wherever it scrolls, the sheet's end clears the fade and the pill. */
  .song-sheet-whole .song-sheet-frames,
  .song-sheet-cut.song-sheet-followed .song-sheet-frames {
    padding-bottom: calc(var(--song-sheet-band) + 0.5rem);
  }

  /* Laid over the sheet, never a mask on it, which would draw the scrolled sheet again on every
     frame; it ends in the panel's own fill, a little thicker, to hide the frames under the pill. */
  .song-sheet-fade {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background-image: linear-gradient(
      to bottom,
      transparent calc(100% - var(--song-sheet-band)),
      rgba(var(--primary-rgb), 0.92) calc(100% - var(--song-sheet-pill-bottom) - 1rem)
    );
    pointer-events: none;
  }

  /* The first rows, when the sheet stands still: the last one fades out toward the panel's foot. */
  .song-sheet-cut:not(.song-sheet-followed) .song-sheet-fade {
    background-image: linear-gradient(
      to bottom,
      transparent calc(100% - var(--song-sheet-band) - 2.5rem),
      rgba(var(--primary-rgb), 0.92) calc(100% - var(--song-sheet-pill-bottom) - 1rem)
    );
  }

  .song-sheet-none {
    font-size: 0.9375rem;
  }

  .song-sheet-more {
    position: absolute;
    right: 0;
    bottom: var(--song-sheet-pill-bottom);
    left: 0;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }

  /* Drawn small, to leave the sheet its room; pressed a finger's height, past its edges. */
  .song-sheet-toggle {
    position: relative;
    min-height: 2rem;
    padding: 0 1rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 28%, transparent);
    border-radius: 999px;
    background-color: var(--floating-bar);
    box-shadow: 0 0.5rem 1rem -0.375rem rgba(0, 0, 0, 0.75);
    color: var(--primary-text);
    font: inherit;
    font-size: 0.875rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
    pointer-events: auto;
  }

  .song-sheet-toggle::after {
    content: '';
    position: absolute;
    inset: -0.375rem 0;
  }

  .song-sheet-toggle:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .song-sheet-toggle:hover {
      filter: brightness(1.15);
    }
  }

  @media only screen and (max-width: 920px) {
    .song-sheet {
      --song-sheet-top: 0.875rem;
      --song-sheet-inline: 1rem;
      --song-sheet-foot: 1rem;
      --song-sheet-gap: 0.625rem;
      --song-sheet-pill-bottom: 0.5rem;
      border-radius: 0.875rem;
    }

    /* The panel's title at the phone panels' size, also held sideways. */
    .song-sheet :global(.section-heading.song-sheet-heading) {
      --section-heading-size: 1.25rem;
    }
  }

  /* Upright, three frames a row: each wide enough to read, and the first rows fit on the screen. */
  @media screen and (orientation: portrait) {
    .song-sheet-frames {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .song-sheet-frames :global(.frame-note-s) {
      font-size: 0.7rem;
    }
  }
</style>
