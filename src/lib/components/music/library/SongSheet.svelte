<svelte:options css="injected" />

<script lang="ts">
  /**
   * A Published Song's sheet on its page (the interface study, the addition A1), drawn by the
   * Sheet Visualizer's own frames with the person's own settings of that page, in a panel as wide
   * as the page: its first rows fading out, with "Show the whole sheet" on the panel's foot, half
   * out of it, which opens the whole sheet in a box of its own height, the same pill (now "Show
   * less of the sheet") in the same place. The box is the whole panel, its title the first thing in it, so
   * the title scrolls away and the frames have the panel's height; wherever the sheet scrolls, its
   * end is padded past the fade and the pill, so its last row can come out from under them. The
   * song is the one the page read, never kept.
   *
   * Drawn for scrolling: the panel is `glass-plain` (a backdrop blur behind a box that scrolls is
   * drawn again on every scrolled frame), the fade is a layer laid over the sheet rather than a
   * mask on it, and every frame is drawn at its own size, not only near the screen, so a fast
   * scroll neither meets blank frames nor moves rows as their sizes become known.
   *
   * A ▶ on the heading, left of the cog, listens to the song (the page's own Listen, the same
   * listen), and pauses and resumes it as that button does.
   *
   * While this song is the one listened to (`listen.key`), the sheet follows it as the Player's
   * sheet card follows a run (ADR-0010, SheetFollow): the frame being heard is marked, a rest's
   * too (with the person's Playhead setting on, only a frame with notes: through a rest, the last one
   * heard), and the row the listen is in is centred inside the panel, never by scrolling the page.
   * Paused, the mark stays; ended or another song's listen, the sheet is back at its start. Closed
   * (the mini player's cross), the mark goes and the sheet stays where it was, until it is folded or
   * opened, or another listen begins.
   *
   * With no song yet (null: its file is read in the browser, after the page is drawn), the panel
   * is drawn with its heading and settings, and its first rows of empty frames pulse as a skeleton,
   * out of reach: the page keeps its place from the first paint, prerendered included, and nothing
   * under it moves when the sheet comes.
   */
  import { onMount, tick, untrack } from 'svelte';
  import { browser } from '$app/env';
  import { MediaQuery } from 'svelte/reactivity';
  import { game } from '$game';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { settingsService } from '$core/Services/SettingsService';
  import { TempoChunk, TempoChunkColumn, VisualSong, sheetTimeline } from '$core/Songs/VisualSong';
  import {
    SheetFollow,
    sheetGridOf,
    type SheetGrid,
  } from '../../pages/SheetVisualizer/sheetFollow.svelte';
  import SheetPlayhead from '../../pages/SheetVisualizer/SheetPlayhead.svelte';
  import { RowScroll } from '../../pages/SheetVisualizer/rowScroll';
  import { listenStore, type ListenRequest } from '$stores/ListenStore.svelte';
  import ListenButton from '../ListenButton.svelte';
  import type { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import type { RecordedSong } from '$core/Songs/RecordedSong';
  import SheetFrame2 from '../../pages/SheetVisualizer/SheetFrame2.svelte';
  import SectionHeading from './SectionHeading.svelte';
  import FloatingDropdown from '../../utility/FloatingDropdown.svelte';
  import Switch from '../../inputs/Switch.svelte';
  import AppSelect from '../../inputs/AppSelect.svelte';
  import SettingsInput from '$cmp/settings/SettingsInput.svelte';
  import IconGear from '~icons/fa6-solid/gear';
  import FoldPill from '$cmp/inputs/FoldPill.svelte';
  import type {
    SettingUpdate,
    SettingUpdateKey,
    SettingsPropriety,
  } from '$core/types/SettingsPropriety';
  import { t, tNoteNameType } from '$i18n/binding.svelte';

  /** How many rows of frames show before the whole sheet is asked for, the last fading out. */
  const FIRST_ROWS = 3;
  /** Upright, a row holds this many frames, each wide enough to read. */
  const UPRIGHT_FRAMES = 3;
  const upright = new MediaQuery('screen and (orientation: portrait)');
  const reducedMotion = new MediaQuery('(prefers-reduced-motion: reduce)');
  /** A phone held sideways: the whole sheet takes most of the screen's height (the styles). */
  const sidewaysPhone = new MediaQuery(
    'screen and (orientation: landscape) and (max-height: 600px)'
  );

  let {
    song,
    listen: listenRequest,
    listenDisabled = false,
  }: {
    /** Null while the song's file is being read: the panel holds its place, unseen. */
    song: RecordedSong | ComposedSong | null;
    /** What the page's Listen plays: the heading's ▶ plays it too, and its listen is followed. */
    listen: ListenRequest;
    /** The song cannot come (offline, its file not here): ▶ is off, a listen already on still pauses. */
    listenDisabled?: boolean;
  } = $props();
  const listenKey = $derived(listenRequest.key);

  // The person's own settings live in the browser; the server draws the placeholder with the
  // defaults. They are the Sheet Visualizer's, changed here from the cog on the sheet's heading
  // (and so on that page too) as there from its Settings panel.
  let settings = $state(
    browser
      ? settingsService.getSheetVisualizerSettings()
      : settingsService.getDefaultSheetVisualizerSettings()
  );
  const DEFAULT_FRAMES_PER_ROW =
    settingsService.getDefaultSheetVisualizerSettings().framesPerRow.value;
  const framesPerRow = $derived(settings.framesPerRow.value);
  const keyboardLayout = $derived(settings.noteNameType.value);
  /** The person's Playhead setting: a line moves along the frames as the song is listened to. */
  const playheadOn = $derived(settings.playhead.value);

  function changeSetting({ key, data }: SettingUpdate) {
    settings = { ...settings, [key]: { ...settings[key as keyof typeof settings], ...data } };
    settingsService.updateSheetVisualizerSettings(settings);
  }

  /** The settings, in the order the Sheet Visualizer lists them, for the cog's menu. */
  const settingEntries = $derived(
    Object.entries(settings) as [SettingUpdateKey, SettingsPropriety][]
  );

  //read by the frames only while multiColorRows is on; off, they colour their notes by layer
  const rowColors = $derived.by(() => {
    const base = ThemeProvider.get('accent');
    return [base.hue(90).toString(), base.toString(), base.hue(-30).toString()];
  });

  /** The song's frames, as the Sheet Visualizer reads it: as recorded when it cannot otherwise. */
  const waiting = $derived(song === null);
  const sheet = $derived.by(() => {
    if (song === null) return null;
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

  /** The frames as drawn, with when each begins; followed while this song is listened to. */
  const follow = new SheetFollow(
    () => sheetTimeline(sheet?.chunks ?? []),
    () => listenKey,
    () => playheadOn
  );
  const listen = $derived(follow.listen);
  /**
   * The listen was closed while the sheet followed it: the sheet keeps the place it followed to,
   * rather than jumping back to its start under the person. Set before the frames are drawn again,
   * so the sheet never shows its first rows for a frame.
   */
  let kept = $state(false);
  let wasFollowed = false;
  $effect.pre(() => {
    const now = listen;
    const closed = listenStore.current === null;
    untrack(() => {
      if (now !== null) kept = false;
      else if (wasFollowed && closed) kept = true;
      else if (!closed) kept = false;
      wasFollowed = now !== null;
    });
  });
  /** Laid out as while followed: the whole sheet in the box, at the first rows' height when folded. */
  const followed = $derived(listen !== null || kept);
  /**
   * While the song is read: the first rows, of empty frames. As many as the server drew until the
   * page is mounted, so that hydration meets the same frames; the person's own count after.
   */
  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
  const placeholder = $derived([
    new TempoChunk(
      0,
      Array.from(
        { length: (mounted ? perRow : DEFAULT_FRAMES_PER_ROW) * FIRST_ROWS },
        () => new TempoChunkColumn([])
      )
    ),
  ]);
  /** Followed, the first rows hold the whole sheet behind their fade, for it to scroll through. */
  const shown = $derived(
    sheet === null ? (waiting ? placeholder : []) : whole || followed ? sheet.chunks : first.chunks
  );

  /** The frame being heard, in drawing order; -1 when the song is not followed. */
  const heardFrame = $derived(follow.frame);

  let panel: HTMLElement | undefined = $state();
  let view: HTMLDivElement | undefined = $state();
  let frames: HTMLDivElement | undefined = $state();
  let viewWidth = $state(0);

  follow.markIn(
    (frame) => frames?.children[frame] ?? null,
    () => shown
  );

  /**
   * Measured while the song is followed: where the rows begin in the box, under its title; a
   * frame's height, off the first one; and the rows' gap.
   */
  let rows = $state.raw<{
    readonly start: number;
    readonly height: number;
    readonly gap: number;
  } | null>(null);
  /** The frames' grid as the playhead (SheetPlayhead) is moved over it, measured with the rows. */
  let playheadGrid = $state.raw<SheetGrid | null>(null);
  $effect(() => {
    void viewWidth;
    void shown;
    const columns = perRow;
    const withPlayhead = playheadOn;
    if (!followed || frames === undefined) {
      rows = null;
      playheadGrid = null;
      return;
    }
    const grid = frames;
    untrack(() => {
      const frame = grid.firstElementChild;
      if (frame === null) return;
      const height = frame.getBoundingClientRect().height;
      const gap = Number.parseFloat(getComputedStyle(grid).rowGap) || 0;
      if (height > 0) rows = { start: grid.offsetTop, height, gap };
      playheadGrid = withPlayhead ? sheetGridOf(frame, columns, gap) : null;
    });
  });
  let playhead = $state<HTMLDivElement>();
  follow.playheadIn(
    () => playhead,
    () => playheadGrid
  );
  const gridStyle = $derived(
    `--frames-per-row:${framesPerRow};--sheet-cols:${game.notes.perRow};` +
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
   * clear of the pill); the start when nothing is heard. Only the box scrolls, never the page, in a
   * short glide (RowScroll).
   */
  const rowScroll = new RowScroll();
  $effect(() => () => rowScroll.stop());
  const heardRow = $derived(heardFrame < 0 ? -1 : Math.floor(heardFrame / perRow));
  $effect(() => {
    const row = heardRow;
    const metrics = rows;
    void shown;
    void cutHeight;
    const box = view;
    if (box === undefined) return;
    untrack(() => {
      // Closed where it stood: nothing to follow, and the sheet stays.
      if (row < 0 && kept) return;
      let top = 0;
      if (row >= 0 && metrics !== null) {
        const center = metrics.start + row * (metrics.height + metrics.gap) + metrics.height / 2;
        top = Math.max(
          0,
          Math.min(center - box.clientHeight / 2, box.scrollHeight - box.clientHeight)
        );
      }
      if (Math.abs(box.scrollTop - top) < 1) return;
      rowScroll.to(box, top, metrics === null ? box.clientHeight : metrics.height + metrics.gap);
    });
  });

  /**
   * Shows the whole sheet, or less of it. On a phone held sideways the page then scrolls so the
   * panel's foot, and the pill on it, is at the screen's bottom: the whole sheet fills the screen
   * above the pill, and the pill stays under the thumb.
   */
  async function toggleWhole() {
    whole = !whole;
    if (!whole) kept = false;
    if (!sidewaysPhone.current) return;
    await tick();
    panel?.scrollIntoView({
      block: 'end',
      behavior: reducedMotion.current ? 'instant' : 'smooth',
    });
  }
</script>

<section
  class={[
    'song-sheet',
    'glass-plain',
    {
      'song-sheet-cut': cut,
      'song-sheet-whole': more && whole,
      'song-sheet-pilled': more,
      'song-sheet-followed': followed,
      'song-sheet-drawn': sheet !== null || waiting,
      'song-sheet-waiting': waiting,
    },
  ]}
  aria-labelledby="song-sheet-title"
  aria-busy={waiting ? 'true' : undefined}
  bind:this={panel}
>
  {#snippet heading()}
    <SectionHeading
      id="song-sheet-title"
      title={t('library_song:sheet')}
      class="song-sheet-heading"
    >
      {#snippet aside()}
        <!-- Listen, the square button as the cog beside it is. -->
        <ListenButton song={listenRequest} disabled={listenDisabled} />
        <!-- The Sheet Visualizer's settings, in a dropdown drawn as a Settings panel is. -->
        <FloatingDropdown
          surface="library.sheet-settings"
          Icon={IconGear}
          class="song-sheet-settings"
          tooltip={t('menu:settings_menu')}
          offset={2}
        >
          <!-- Its own rows, in the menu's colours: a label and its control, nothing of a Settings
               panel's paper, cards or section titles. -->
          <div class="sheet-settings">
            {#each settingEntries as [key, setting] (key)}
              <div class="sheet-setting">
                <span class="sheet-setting-label">{t(`settings:props.${setting.name}`)}</span>
                {#if setting.type === 'select'}
                  <AppSelect
                    class="sheet-setting-select"
                    label={t(`settings:props.${setting.name}`)}
                    surface="library.sheet-setting"
                    value={setting.value}
                    options={setting.options.map((option) => ({
                      value: option,
                      label: tNoteNameType(option),
                    }))}
                    onChange={(value) => changeSetting({ key, data: { ...setting, value } })}
                  />
                {:else if setting.type === 'checkbox'}
                  <Switch
                    checked={setting.value}
                    onchange={(value) => changeSetting({ key, data: { ...setting, value } })}
                  />
                {:else if setting.type === 'number'}
                  <!-- The Settings panel's own number field: a "-", the value to type, a "+". -->
                  <div class="sheet-setting-control">
                    <SettingsInput
                      data={setting}
                      objectKey={key}
                      value={setting.value}
                      onChange={(value) =>
                        changeSetting({ key, data: { ...setting, value: Number(value) } })}
                      onComplete={changeSetting}
                    />
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        </FloatingDropdown>
      {/snippet}
    </SectionHeading>
  {/snippet}
  {#if sheet === null && !waiting}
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
      <div
        class="song-sheet-frames"
        bind:this={frames}
        style={gridStyle}
        aria-hidden={waiting ? 'true' : undefined}
        inert={waiting}
      >
        {#each shown as chunk, index (index)}
          <SheetFrame2
            {chunk}
            rows={3}
            {keyboardLayout}
            colorByRow={settings.multiColorRows.value}
          />
        {/each}
        {#if playheadOn}
          <SheetPlayhead bind:element={playhead} />
        {/if}
      </div>
    </div>
    {#if more}
      <div class="song-sheet-fade"></div>
      <div class="song-sheet-more">
        <FoldPill class="song-sheet-toggle" expanded={whole} onclick={() => void toggleWhole()}>
          {whole ? t('library_song:show_less_sheet') : t('library_song:show_whole_sheet')}
        </FoldPill>
      </div>
    {/if}
  {/if}
</section>

<style>
  /* THE COG'S MENU: the App's dropdown as it is, holding a few rows of its own - a label and its
     control (the App's select, switch and number field), split by faint lines in the menu's own text
     colour. */
  .sheet-settings {
    display: flex;
    flex-direction: column;
    width: min(19rem, calc(100vw - 2rem));
    padding: 0.1rem 0.25rem;
    font-size: 0.85rem;
  }

  .sheet-setting {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-height: 2.25rem;
    padding: 0.25rem 0 0.25rem 0.25rem;
  }

  .sheet-setting + .sheet-setting {
    border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  }

  .sheet-setting-label {
    min-width: 0;
  }

  .sheet-setting-control {
    flex-shrink: 0;
    width: 8rem;
  }

  .sheet-setting-control :global(.settings-input) {
    width: 100%;
  }

  /* AppSelect draws the select, so it is reached through its class. */
  .sheet-setting :global(.app-select.sheet-setting-select) {
    flex-shrink: 0;
    width: 8rem;
  }

  /* Until the song is read, its empty frames pulse as a skeleton. */
  .song-sheet-waiting .song-sheet-frames {
    animation: song-sheet-skeleton-pulse 1.4s ease-in-out infinite;
  }

  @keyframes song-sheet-skeleton-pulse {
    50% {
      opacity: 0.45;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .song-sheet-waiting .song-sheet-frames {
      animation: none;
    }
  }

  .song-sheet {
    --song-sheet-top: 1.25rem;
    --song-sheet-inline: 1.5rem;
    --song-sheet-foot: 1.5rem;
    --song-sheet-gap: 0.875rem;
    /* The pill's height, half of it out past the panel's foot, and the band the fade covers
       while the sheet scrolls. */
    --song-sheet-pill: 2rem;
    --fold-pill-height: var(--song-sheet-pill);
    --song-sheet-band: 2rem;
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

  /* The Sheet Visualizer's own grid (src/routes/sheet-visualizer): the person's frames a row.
     Positioned for the playhead (SheetPlayhead), which is put at its top left. */
  .song-sheet-frames {
    position: relative;
    display: grid;
    grid-template-columns: repeat(var(--frames-per-row, 5), minmax(0, 1fr));
    justify-items: center;
    row-gap: 0.2rem;
    width: 100%;
  }

  /* Its frames sit in the panel as its inner tiles do, with the edge the frames with notes have;
     the one heard is marked by SheetFrame2. A rest's frame is a bare dot on the panel, as on the
     Sheet Visualizer, so the playhead is seen through it (the owner, 2026-12-09),
     except the empty frames drawn while the song is read, which are its skeleton's tiles. All of
     them drawn (SheetFrame2 skips none; the Sheet Visualizer skips its own, in blocks): a sheet
     here is short enough, and a fast scroll meets no blank frames. */
  .song-sheet-frames {
    --sheet-frame-fill: var(--inner-tile);
    /* the dots worked out for a tile of this fill, to read off it on every theme (ThemeVars) */
    --sheet-dot-color: var(--sheet-dot);
  }

  .song-sheet-waiting .song-sheet-frames {
    --sheet-rest-fill: var(--inner-tile);
    --sheet-rest-edge: var(--primary-layer-20);
  }

  /* The box the sheet scrolls in while it is followed, the title first in it: positioned, for the
     rows' offsets. Scrolled by the compositor: its fill is the see-through glass, which keeps
     Chrome from doing so by itself on a screen of standard density, and then every frame in
     sight, dots and all, was painted again on every scrolled frame. */
  .song-sheet-view {
    position: relative;
    overflow: hidden;
    will-change: scroll-position, transform;
    padding: var(--song-sheet-top) var(--song-sheet-inline) var(--song-sheet-foot);
    border-radius: inherit;
  }

  .song-sheet-view :global(.section-heading.song-sheet-heading) {
    margin-bottom: var(--song-sheet-gap);
  }

  /* A sheet that can be opened whole keeps its scrollbar's room from the start: opening it brings
     the scrollbar, and without the room kept every frame narrowed and the rows jumped. The room
     and not an always-shown bar (overflow: scroll), which would draw an empty track on the folded
     sheet with classic scrollbars; overlay scrollbars take no room either way. */
  .song-sheet-pilled .song-sheet-view {
    scrollbar-gutter: stable;
  }

  /* The whole sheet: a box of its own height, which the person scrolls too. */
  .song-sheet-whole .song-sheet-view {
    max-height: min(40rem, 70vh);
    overflow-y: auto;
  }

  /* A phone held sideways has little height: the whole sheet takes most of it (toggleWhole
     scrolls the page to show it), a little left above it for the page. */
  @media screen and (orientation: landscape) and (max-height: 600px) {
    .song-sheet-whole .song-sheet-view {
      max-height: 90vh;
      max-height: 90dvh;
    }

    .song-sheet {
      scroll-margin-bottom: calc(var(--song-sheet-pill) / 2 + 0.25rem);
    }
  }

  /* With the pill, the panel keeps room under it for the pill's lower half. */
  .song-sheet-pilled {
    margin-bottom: calc(var(--song-sheet-pill) / 2);
  }

  /* Folded or whole, the sheet reaches the panel's foot, the pill on it over its fade. */
  .song-sheet-cut .song-sheet-view,
  .song-sheet-whole .song-sheet-view {
    padding-bottom: 0;
  }

  /* Wherever it scrolls, the sheet's end clears the fade and the pill. */
  .song-sheet-whole .song-sheet-frames,
  .song-sheet-cut.song-sheet-followed .song-sheet-frames {
    padding-bottom: var(--song-sheet-band);
  }

  /* Laid over the sheet, never a mask on it, which would draw the scrolled sheet again on every
     frame; it ends in the panel's own fill at its foot, where the pill's upper half covers it.
     Its top edge always fades too, in a thin band inside the panel's top padding, so the title at
     rest is left clear and the rows scrolled up fade out instead of being cut. */
  .song-sheet-fade {
    --song-sheet-top-fade: linear-gradient(
      to bottom,
      rgba(var(--primary-rgb), 0.95),
      transparent 0.625rem
    );
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background-image:
      var(--song-sheet-top-fade),
      linear-gradient(
        to bottom,
        transparent calc(100% - var(--song-sheet-band)),
        rgba(var(--primary-rgb), 0.92)
      );
    pointer-events: none;
  }

  /* The first rows, when the sheet stands still: the last one fades out toward the panel's foot. */
  .song-sheet-cut:not(.song-sheet-followed) .song-sheet-fade {
    background-image:
      var(--song-sheet-top-fade),
      linear-gradient(
        to bottom,
        transparent calc(100% - var(--song-sheet-band) - 2rem),
        rgba(var(--primary-rgb), 0.92)
      );
  }

  .song-sheet-none {
    font-size: 0.9375rem;
  }

  .song-sheet-more {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    transform: translateY(50%);
    justify-content: center;
    pointer-events: none;
  }

  @media only screen and (max-width: 920px) {
    .song-sheet {
      --song-sheet-top: 0.875rem;
      --song-sheet-inline: 1rem;
      --song-sheet-foot: 1rem;
      --song-sheet-gap: 0.625rem;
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
