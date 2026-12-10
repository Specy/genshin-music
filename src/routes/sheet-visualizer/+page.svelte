<script lang="ts">
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import { onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import type { Attachment } from 'svelte/attachments';
  import { MediaQuery } from 'svelte/reactivity';
  import { game } from '$game';
  import { ThemeProvider as theme } from '$core/theme/ThemeProvider.svelte';
  import { isComposedOrRecorded } from '$core/utils/Utilities';
  import { songService } from '$core/Services/SongService';
  import { VisualSong, sheetTimeline, type TempoChunk } from '$core/Songs/VisualSong';
  import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import { RecordedSong } from '$core/Songs/RecordedSong';
  import type { SerializedSong } from '$core/Songs/Song.svelte';
  import type { NoteNameType } from '$lib/games/types';
  import { emit } from '$lib/telemetry';
  import { noteNamesWord } from '$cmp/pages/Player/playerTelemetry';
  import { logger } from '$stores/LoggerStore.svelte';
  import { listenStore, type ListenRequest } from '$stores/ListenStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { settingsService } from '$core/Services/SettingsService';
  import type { SettingUpdate } from '$core/types/SettingsPropriety';
  import { t, tInstrument, tNoteNameType } from '$i18n/binding.svelte';
  import { noteNamePreview } from '$cmp/settings/noteNamePreview';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import SheetVisualizerMenu from '$cmp/pages/SheetVisualizer/SheetVisualizerMenu.svelte';
  import SheetFrame2 from '$cmp/pages/SheetVisualizer/SheetFrame2.svelte';
  import {
    SheetFollow,
    sheetGridOf,
    type SheetGrid,
  } from '$cmp/pages/SheetVisualizer/sheetFollow.svelte';
  import SheetPlayhead from '$cmp/pages/SheetVisualizer/SheetPlayhead.svelte';
  import { RowScroll } from '$cmp/pages/SheetVisualizer/rowScroll';
  import { glideToTop } from '$cmp/pages/SheetVisualizer/glideToTop';
  import MiniPlayer from '$cmp/music/MiniPlayer.svelte';
  import {
    MINI_PLAYER_TOOLTIP,
    type MiniPlayerSection,
    type SectionEdge,
  } from '$cmp/music/miniPlayerParts.svelte';
  import AppSelect from '$cmp/inputs/AppSelect.svelte';
  import PlayerFramePopover from '$cmp/pages/Player/PlayerFramePopover.svelte';
  import Tooltip from '$cmp/utility/Tooltip.svelte';
  import { hasTooltip } from '$cmp/utility/tooltip';
  import { inkScale, type Ink } from '$cmp/utility/inkFit';
  import { SheetVisualizerSettings } from '$core/BaseSettings';
  import type { ListenShape } from '$lib/music/listen/playback';
  import IconMusic from '~icons/fa6-solid/music';
  import IconPrint from '~icons/fa6-solid/print';
  import IconLayers from '~icons/fa6-solid/layer-group';
  import IconSquare from '~icons/fa6-regular/square';
  import IconSquareCheck from '~icons/fa6-regular/square-check';
  import Separator from '$cmp/Separator.svelte';
  import IconRestart from '~icons/lucide/rotate-ccw';
  import IconLoop from '~icons/lucide/repeat';

  let sheet = $state<VisualSong | null>(null);
  let currentSong = $state<SerializedSong | null>(null);
  let songAsText = $state('');
  let ref = $state<HTMLDivElement>();
  // The page's settings, on the app's standard channel: defaults at module load, the persisted
  // ones in onMount (localStorage is not readable during prerender), and every edit written back
  // through handleSettingChange. The values below are read off this rather than held
  // separately, so there is one source for each.
  let settings = $state(settingsService.getDefaultSheetVisualizerSettings());
  // The menu's state, bound: it opens on its song list, and "Select song" opens it there again.
  let menuOpen = $state(true);
  let menuPage = $state('Songs');

  function openSongList() {
    menuPage = 'Songs';
    menuOpen = true;
  }

  const keyboardLayout = $derived(settings.noteNameType.value);
  // THE TEXT UNDER THE SHEET is written in the frames' own note names, except when the frames show
  // none ("No Text"): a text of no names is empty, so it is written in ABC then, and the sheet is
  // still there to copy as text.
  const textLayout: NoteNameType = $derived(keyboardLayout === 'No Text' ? 'ABC' : keyboardLayout);
  const flattenSpaces = $derived(settings.mergeEmptySpaces.value);
  const multiColor = $derived(settings.multiColorRows.value);
  const framesPerRow = $derived(settings.framesPerRow.value);
  /** The person's Playhead setting: a line moves along the frames as the song is listened to. */
  const playheadOn = $derived(settings.playhead.value);

  /**
   * HOW MANY FRAMES A ROW HOLDS. `framesPerRow` is a count, and a count is the wrong unit once the
   * row it divides is a phone held upright (~361px): the default 7 lands each frame at ~50px, where
   * the dot grid inside it is a smudge and the note names overlap each other. Upright, a frame
   * keeps the user's count but never goes under 6rem, which is where a 7-column grid still reads
   * and a note name still fits its dot, and three fit across a 360px phone once the page and the
   * panel give up their padding (the portrait rules below); as many of those as the row has room
   * for (at least one), so the setting still does something upright (fewer frames per row = bigger
   * ones) and only its top end is clamped away. Counted here rather than by the stylesheet (an auto-fit track list,
   * before): the blocks below hold whole rows, so the page has to know how long a row is.
   */
  const upright = new MediaQuery('screen and (orientation: portrait)');
  let sheetWidth = $state(0);
  let remPx = $state(16);
  const columns = $derived.by(() => {
    if (!upright.current || sheetWidth <= 0) return framesPerRow;
    const narrowest = 6 * remPx;
    if (sheetWidth / framesPerRow >= narrowest) return framesPerRow;
    return Math.max(1, Math.min(framesPerRow, Math.floor(sheetWidth / narrowest)));
  });

  /**
   * THE FRAMES IN BLOCKS OF WHOLE ROWS, each block drawn or skipped as one (content-visibility):
   * the browser keeps track of every skipped box on every frame it draws, and a long song is
   * thousands of frames (2,737 for one measured), which cost ~4ms each time the page was drawn
   * while it played. A block is BLOCK_ROWS rows, so a few dozen boxes are tracked instead. A
   * chunk whose columns straddle two blocks is drawn in two parts (SheetFrame2's from/to).
   */
  const BLOCK_ROWS = 8;
  interface BlockPart {
    readonly chunk: TempoChunk;
    /** The chunk's place in the sheet, which with `from` names the part. */
    readonly index: number;
    readonly from: number;
    readonly to: number;
    /** Where the part's first frame stands in the whole sheet's drawing order. */
    readonly offset: number;
  }
  interface Block {
    readonly rows: number;
    readonly parts: readonly BlockPart[];
  }
  const blockFrames = $derived(columns * BLOCK_ROWS);
  const blocks = $derived.by((): Block[] => {
    if (sheet === null) return [];
    const room = blockFrames;
    const out: Block[] = [];
    let parts: BlockPart[] = [];
    let held = 0;
    let offset = 0;
    sheet.chunks.forEach((chunk, index) => {
      const total = chunk.columns.length;
      let from = 0;
      while (from < total) {
        const to = Math.min(total, from + room - held);
        parts.push({ chunk, index, from, to, offset });
        offset += to - from;
        held += to - from;
        from = to;
        if (held === room) {
          out.push({ rows: BLOCK_ROWS, parts });
          parts = [];
          held = 0;
        }
      }
    });
    if (held > 0) out.push({ rows: Math.ceil(held / columns), parts });
    return out;
  });

  /** The cell drawn for frame `frame` (its place in drawing order), if it is drawn. */
  function cellAt(frame: number): Element | null {
    const room = blockFrames;
    return ref?.children[Math.floor(frame / room)]?.children[frame % room] ?? null;
  }

  //read by the frames only while multiColor is on; off, they colour their notes by layer
  const rowColors = $derived.by(() => {
    const base = theme.get('accent');
    return [base.hue(90).toString(), base.toString(), base.hue(-30).toString()];
  });

  onMount(() => {
    settings = settingsService.getSheetVisualizerSettings();
    setPageVisited('sheetVisualizer');
    // the App's scale (appScale.ts) is set on the home page, so it holds while this page is open
    remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  });

  function handleSettingChange({ key, data }: SettingUpdate) {
    // REFUSED RATHER THAN CLAMPED, and only upward: the frames are laid out by a CSS grid, so how
    // wide each one ends up is a measurement rather than something a threshold can express. This
    // is the guard the old +/- buttons carried - asking for more frames does nothing once the ones
    // on screen are already under 50px - kept here because it is the only place that can see them.
    // Upright the page holds its own floor (6rem a frame, `columns`), so the measurement below
    // never falls that far there and this guard simply never fires; that floor is what stops the
    // frames shrinking instead.
    if (key === 'framesPerRow' && ref) {
      const requested = data.value as number;
      const frame = cellAt(0)?.firstElementChild ?? undefined;
      const width = frame?.getBoundingClientRect().width ?? Infinity;
      if (requested > framesPerRow && width < 50) return;
    }
    countOptionChange(key, data.value);
    settings = { ...settings, [key]: { ...settings[key as keyof typeof settings], ...data } };
    settingsService.updateSheetVisualizerSettings(settings);
  }

  /** The words the page's options are counted as (sheet.option.changed). */
  const OPTION_WORDS: Record<string, string> = {
    mergeEmptySpaces: 'merge-empty',
    multiColorRows: 'row-colors',
    framesPerRow: 'frames-per-row',
    listenSpeed: 'listen-speed',
  };

  /** Counts an option changed to another value: its word, and the value it took. */
  function countOptionChange(key: string, value: unknown) {
    if (settings[key as keyof typeof settings]?.value === value) return;
    if (key === 'noteNameType') {
      const detail = noteNamesWord(String(value));
      emit('sheet.note-names.changed', detail === undefined ? undefined : { detail });
      return;
    }
    const detail = OPTION_WORDS[key];
    if (detail === undefined) return;
    const number = typeof value === 'boolean' ? Number(value) : value;
    emit('sheet.option.changed', {
      detail,
      ...(typeof number === 'number' && Number.isFinite(number) && { value: number }),
    });
  }

  function printSheet() {
    emit('sheet.printed');
    window.print();
  }

  /**
   * THE SONG'S LAYERS, as the layer picker lists them: those with notes, by their track index,
   * with the name the Composer gives one (its own, `alias`) and its instrument.
   */
  interface SongLayer {
    readonly index: number;
    readonly alias: string;
    readonly instrument: string;
  }
  let songLayers = $state.raw<readonly SongLayer[]>([]);
  /** How long the song is, in seconds, to its last note's end: the bottom bar's before a listen. */
  let songLengthS = $state(0);

  function layersOf(song: RecordedSong | ComposedSong): SongLayer[] {
    const used = song.instruments.map(() => false);
    if (song instanceof RecordedSong) for (const note of song.notes) used[note.trackIndex] = true;
    else
      for (const column of song.columns)
        for (const note of column.notes) used[note.trackIndex] = true;
    return song.instruments.flatMap((data, index) =>
      used[index] ? [{ index, alias: data.alias, instrument: data.name }] : []
    );
  }

  function lengthOf(song: RecordedSong | ComposedSong): number {
    const recorded = song instanceof RecordedSong ? song : song.toRecordedSong(0);
    return recorded.notes.reduce((end, note) => Math.max(end, note.time + note.duration), 0) / 1000;
  }

  function loadSong(song: SerializedSong, layout: NoteNameType, layers: readonly number[] | null) {
    try {
      const temp = songService.parseSong(song);
      const isValid = isComposedOrRecorded(temp);
      if (!isValid)
        return logger.error(
          t('toast:sheet_not_shown'),
          t('sheet_visualizer:invalid_song_to_visualize')
        );
      const parsed = temp as RecordedSong | ComposedSong;
      songLayers = layersOf(parsed);
      songLengthS = lengthOf(parsed);
      const shown = layers === null ? undefined : new Set(layers);
      try {
        const vs = VisualSong.from(temp, flattenSpaces, shown);
        sheet = vs;
        songAsText = vs.toText(layout);
      } catch (e) {
        console.error(e);
        logger.error(
          t('toast:sheet_not_shown'),
          t('sheet_visualizer:error_converting_to_visual_song_try_convert_in_recorded')
        );
        try {
          const vs = VisualSong.from(parsed.toRecordedSong(), flattenSpaces, shown);
          sheet = vs;
          songAsText = vs.toText(layout);
        } catch (e) {
          console.error(e);
          logger.error(t('toast:sheet_not_shown'));
          sheet = null;
          songAsText = '';
        }
      }
    } catch (e) {
      console.error(e);
      logger.error(t('toast:sheet_not_shown'));
    }
    emit('sheet.visualized');
  }

  $effect(() => {
    if (currentSong) loadSong(currentSong, textLayout, shownLayers);
  });

  /**
   * THE LAYERS PICKED, by song, kept while the page is open (the owner's choice, 2026-12-08): a
   * song opened again comes back with its pick, a new one with every layer. The sheet, its text,
   * its paper and Listen are of those layers only; the first of them is the first hand
   * (VisualSong.from).
   */
  let layerPicks = $state.raw<Readonly<Record<string, readonly number[]>>>({});
  const songKey = $derived(currentSong === null ? null : (currentSong.id ?? currentSong.name));
  /** The layers shown; null for every one. */
  const shownLayers = $derived(songKey === null ? null : (layerPicks[songKey] ?? null));
  /** The picker's own option for every layer at once, ticked while all are shown. */
  const ALL_LAYERS = -1;
  const firstShown = $derived(shownLayers === null ? 0 : Math.min(...shownLayers));
  const layerOptions = $derived([
    { value: ALL_LAYERS, label: t('sheet_visualizer:all_layers') },
    ...songLayers.map((layer) => ({
      value: layer.index,
      label: layer.alias || tInstrument(layer.instrument),
      detail: layer.alias ? tInstrument(layer.instrument) : undefined,
      // as the sheet draws it: the first layer shown is the first hand, the rest the other
      swatch:
        layer.index === Math.max(firstShown, songLayers[0]?.index ?? 0)
          ? 'var(--layer-main)'
          : 'var(--layer-other)',
    })),
  ]);
  const layerPicksShown = $derived(
    shownLayers === null ? [ALL_LAYERS, ...songLayers.map((layer) => layer.index)] : shownLayers
  );
  const layerSummary = $derived(
    shownLayers === null
      ? t('sheet_visualizer:all_layers')
      : t('sheet_visualizer:layers_some', {
          shown: shownLayers.length,
          total: songLayers.length,
        })
  );

  /**
   * The picker's ticks: every layer, those ticked, or none, "All layers" unticked while every one
   * is shown clearing them all to pick a few from.
   */
  function pickLayers(values: number[]) {
    if (songKey === null) return;
    const every = songLayers.map((layer) => layer.index);
    const wasAll = shownLayers === null;
    const ticksAll = values.includes(ALL_LAYERS);
    const next =
      wasAll && !ticksAll
        ? []
        : ticksAll && !wasAll
          ? every
          : values.filter((value) => value !== ALL_LAYERS);
    const shown = next.length === every.length ? null : next;
    const others = Object.fromEntries(
      Object.entries(layerPicks).filter(([key]) => key !== songKey)
    );
    layerPicks = shown === null ? others : { ...others, [songKey]: shown };
    emit('sheet.layers.changed', { value: next.length });
  }

  /** The note names, picked on the sheet's toolbar as in the settings, of which they are one. */
  const noteNameOptions = $derived(
    settings.noteNameType.options.map((option) => ({
      value: option,
      label: tNoteNameType(option),
      preview: noteNamePreview(option, 'C'),
    }))
  );
  function pickNoteNames(value: NoteNameType) {
    handleSettingChange({ key: 'noteNameType', data: { ...settings.noteNameType, value } });
  }

  /**
   * Why the sheet has no note to draw, where it has none: the song has none (`song`), or the
   * layers picked have none (`layers`), as when "All layers" was unticked to pick a few. The panel
   * says so in place of the empty frames.
   */
  const sheetEmpty = $derived.by((): 'song' | 'layers' | null => {
    if (sheet === null) return null;
    if (sheet.chunks.some((chunk) => chunk.columns.some((column) => column.notes.length > 0)))
      return null;
    return songLayers.length === 0 ? 'song' : 'layers';
  });

  /** The sheet's frames that have a time in the song, with when each begins (sheetTimeline). */
  const timeline = $derived(sheetTimeline(sheet?.chunks ?? []));
  /** How many frames the sheet draws, timed or not. */
  const frameCount = $derived(
    sheet?.chunks.reduce((count, chunk) => count + chunk.columns.length, 0) ?? 0
  );

  /**
   * When frame `frame` (in drawing order) begins, in ms into the song: its own start, or that of
   * the first frame after it with one; null when no frame from it on has one.
   */
  function startMsOf(frame: number): number | null {
    const { frames, starts } = timeline;
    let low = 0;
    let high = frames.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (frames[middle] < frame) low = middle + 1;
      else high = middle;
    }
    return low < starts.length ? starts[low] : null;
  }

  /**
   * THE SECTION, as the Player calls it: the part of the song Listen plays, from its first frame
   * to its last (in drawing order), picked on the sheet (a frame's menu) or on the mini player's
   * bar, its handles. Kept by TIME, from where it begins to where the frame after it begins (null:
   * the song's end), and found again on the frames drawn: the frames change with the layers shown
   * and with empty spaces merged or not, and the section stays where it was in the song. Another
   * song starts with the whole song. Null while it is the whole song.
   */
  interface Section {
    readonly first: number;
    readonly last: number;
  }
  let picked = $state.raw<{
    readonly song: SerializedSong;
    readonly fromMs: number;
    readonly toMs: number | null;
  } | null>(null);
  /** How far a frame may begin from a time kept and still be the frame of it, in ms. */
  const SECTION_EDGE_MS = 1;
  const section = $derived.by((): Section | null => {
    if (picked === null || picked.song !== currentSong || frameCount === 0) return null;
    const { frames } = timeline;
    if (frames.length === 0) return null;
    // the first: the frame begun at the section's start (the first frame before any begins)
    const begun = timedAfterMs(picked.fromMs + SECTION_EDGE_MS) - 1;
    const first = begun <= 0 ? 0 : frames[begun];
    // the last: the frame before the first one that begins at its end, or the sheet's last
    const after =
      picked.toMs === null ? frames.length : timedAfterMs(picked.toMs - SECTION_EDGE_MS);
    const last = after >= frames.length ? frameCount - 1 : Math.max(first, frames[after] - 1);
    return first === 0 && last === frameCount - 1 ? null : { first, last };
  });

  /** The first of the timed frames (timeline.frames) that begins at or after `ms`; their count for none. */
  function timedAfterMs(ms: number): number {
    const { starts } = timeline;
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (starts[middle] < ms) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  /** The section, or the whole song where none is picked. */
  const sectionOrWhole = $derived(section ?? { first: 0, last: Math.max(0, frameCount - 1) });

  /** Picks the section from frame `first` to frame `last`, kept on the sheet and in order. */
  function pickSection(first: number, last: number) {
    if (currentSong === null || frameCount === 0) return;
    const from = Math.max(0, Math.min(first, frameCount - 1));
    const to = Math.max(from, Math.min(last, frameCount - 1));
    const fromMs = from === 0 ? 0 : (startMsOf(from) ?? 0);
    const toMs = to === frameCount - 1 ? null : startMsOf(to + 1);
    picked = fromMs === 0 && toMs === null ? null : { song: currentSong, fromMs, toMs };
  }

  /** Whether Listen plays the section again each time it ends (the mini player's Loop). */
  let loop = $state(false);
  const listenSpeed = $derived(settings.listenSpeed.value);
  /** How Listen plays the song: at the speed picked, the section, looped or not. */
  const listenShape = $derived.by((): ListenShape => {
    const fromMs = section === null ? 0 : (startMsOf(section.first) ?? 0);
    const toMs = section === null ? null : startMsOf(section.last + 1);
    return {
      speed: listenSpeed,
      fromS: fromMs / 1000,
      toS: toMs === null ? null : toMs / 1000,
      loop,
      layers: shownLayers,
    };
  });

  /**
   * LISTENING TO THE SHEET, as a song of the Song Library is listened to on its page: Listen by
   * the title, the mini player at the page's foot, and the sheet following the listen
   * (SheetFollow), the frame heard marked, a rest's too (with the Playhead setting on, only a
   * frame with notes, the line going on through rests). The song is the App's own, so it plays
   * with the music switch off (ListenRequest.local). Another song opened stops it. It plays as
   * `listenShape` says, which the effect below tells the listen again whenever it changes.
   */
  const listenRequest = $derived.by((): ListenRequest | null => {
    if (currentSong === null) return null;
    const song = $state.snapshot(currentSong) as SerializedSong;
    return {
      key: `sheet-visualizer:${song.id ?? song.name}`,
      name: song.name,
      author: null,
      local: true,
      song: () => Promise.resolve(song),
      shape: () => listenShape,
      lengthS: songLengthS > 0 ? songLengthS : undefined,
    };
  });
  const listenKey = $derived(listenRequest?.key ?? null);
  $effect(() => {
    const key = listenKey;
    if (key === null) return;
    return () => {
      if (untrack(() => listenStore.current?.key) === key) listenStore.stop();
    };
  });

  /**
   * A handle of the mini player's section being dragged: the sheet shows the section as it goes,
   * and the listen is told it once the handle is let go, as the Player's slider restarts its run
   * only once it is let go.
   */
  let draggingEdge = $state(false);
  $effect(() => {
    const key = listenKey;
    const shape = listenShape;
    if (key === null || draggingEdge) return;
    untrack(() => listenStore.reshape(key, shape));
  });

  /** The speed picked beside Listen, kept as the setting it is. */
  const SPEEDS = SheetVisualizerSettings.data.listenSpeed.options;
  function pickSpeed(speed: number) {
    handleSettingChange({ key: 'listenSpeed', data: { ...settings.listenSpeed, value: speed } });
  }

  /** The first of the timed frames (timeline.frames) after frame `frame`; their count for none. */
  function timedAfter(frame: number): number {
    const { frames } = timeline;
    let low = 0;
    let high = frames.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (frames[middle] <= frame) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /** Of the timed frames `low` to `high` (high >= low), the one whose start is nearest `ms`. */
  function nearestTimed(ms: number, low: number, high: number): number {
    const { starts } = timeline;
    let lo = low;
    let hi = high;
    while (lo < hi) {
      const middle = (lo + hi) >> 1;
      if (starts[middle] < ms) lo = middle + 1;
      else hi = middle;
    }
    return lo > low && Math.abs(starts[lo - 1] - ms) <= Math.abs(starts[lo] - ms) ? lo - 1 : lo;
  }

  /**
   * A handle of the mini player's bar dragged to `seconds`: that end of the section put on the
   * frame boundary nearest it, never past the other end, so that the section keeps a frame at least.
   */
  function moveEdge(edge: SectionEdge, seconds: number, done: boolean) {
    const { frames, starts } = timeline;
    draggingEdge = !done;
    if (frames.length > 0) {
      const ms = seconds * 1000;
      const { first, last } = sectionOrWhole;
      if (edge === 'from') {
        // a timed frame up to the section's last; the first of them stands for the sheet's start
        const nearest = nearestTimed(ms, 0, Math.max(0, timedAfter(last) - 1));
        pickSection(nearest === 0 ? 0 : frames[nearest], last);
      } else {
        // a boundary is a timed frame's start, the section ending on the frame before it, or the
        // end of the song's sound (the bar's end), the section ending on the sheet's last frame
        const after = timedAfter(first);
        if (after >= frames.length) {
          pickSection(first, frameCount - 1);
        } else {
          const nearest = nearestTimed(ms, after, frames.length - 1);
          const endMs = (listenStore.current?.durationS ?? 0) * 1000;
          const toEnd = Math.abs(endMs - ms) < Math.abs(starts[nearest] - ms);
          pickSection(first, toEnd ? frameCount - 1 : frames[nearest] - 1);
        }
      }
    }
    if (done) emit('sheet.section.set', { detail: 'slider' });
  }

  /** A handle of the mini player's bar moved one frame by its arrow keys. */
  function stepEdge(edge: SectionEdge, direction: 1 | -1) {
    const { first, last } = sectionOrWhole;
    if (edge === 'from') pickSection(Math.min(last, Math.max(0, first + direction)), last);
    else pickSection(first, Math.max(first, last + direction));
  }

  const miniSection = $derived.by((): MiniPlayerSection | undefined => {
    if (listenKey === null) return undefined;
    return {
      key: listenKey,
      fromS: listenShape.fromS,
      toS: listenShape.toS,
      move: moveEdge,
      step: stepEdge,
    };
  });

  /** The mini player's restart: the section again from its start, playing. */
  function restart() {
    if (listenRequest === null) return;
    emit('sheet.listen.restarted');
    listenStore.restart(listenRequest);
  }

  function toggleLoop() {
    loop = !loop;
    emit('sheet.loop.toggled', { detail: loop ? 'on' : 'off' });
  }

  /**
   * THE MINI PLAYER'S OWN ICONS drawn at the weight of its cross (lucide's x at 1.375rem), by
   * their ink (inkFit.ts): measured off lucide's paths with their 2px stroke, in 24ths.
   */
  const CROSS_SIDE_REM = 1.375 * (14 / 24);
  const RESTART_INK: Ink = [20 / 24, 20 / 24];
  const LOOP_INK: Ink = [20 / 24, 22 / 24];

  /**
   * A FRAME'S MENU, as the Player's sheet has one (PlayerFramePopover): the section starts or
   * ends at it, or Listen goes to it. Each frame is a button, and one handler on the sheet answers
   * them all, by where the frame pressed stands: its block and its place in it.
   */
  let pickedFrame = $state.raw<{
    readonly frame: number;
    readonly element: HTMLElement;
    /** The blocks it was pressed in: a sheet drawn again has other cells, and its menu is closed. */
    readonly blocks: readonly Block[];
  } | null>(null);
  const framePopover = $derived(pickedFrame?.blocks === blocks ? pickedFrame : null);
  const frameClicks: Attachment<HTMLElement> = (element) =>
    on(element, 'click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const cell = target?.closest('.frame-button');
      const block = cell?.parentElement;
      if (!(cell instanceof HTMLElement) || !block || block.parentElement !== element) return;
      const frame =
        Array.prototype.indexOf.call(element.children, block) * blockFrames +
        Array.prototype.indexOf.call(block.children, cell);
      pickedFrame =
        framePopover?.frame === frame && framePopover.element === cell
          ? null
          : { frame, element: cell, blocks };
    });

  function sectionFromFrame(apply: (frame: number) => void) {
    const frame = framePopover?.frame;
    pickedFrame = null;
    if (frame === undefined) return;
    apply(frame);
    emit('sheet.section.set', { detail: 'sheet' });
  }

  function goToFrame() {
    const frame = framePopover?.frame;
    pickedFrame = null;
    if (frame === undefined || listenRequest === null) return;
    const startMs = startMsOf(frame);
    if (startMs === null) return;
    emit('sheet.frame.jumped');
    listenStore.goTo(listenRequest, startMs / 1000);
  }

  const follow = new SheetFollow(
    () => timeline,
    () => listenKey,
    () => playheadOn
  );
  follow.markIn(cellAt, () => blocks);

  /**
   * THE PLAYHEAD under the frames (SheetPlayhead), while the Playhead setting is on, moved by the follow
   * over the frames as they are laid out: the blocks' rows are all one grid, so the first frame's
   * cell is measured, when the sheet is laid out again while a listen is followed, never as the
   * song plays.
   */
  let playhead = $state<HTMLDivElement>();
  let playheadGrid = $state.raw<SheetGrid | null>(null);
  $effect(() => {
    void sheetWidth;
    void blocks;
    void remPx;
    const perRow = columns;
    const wrapper = ref;
    if (!playheadOn || follow.listen === null || wrapper === undefined) return;
    untrack(() => {
      const gap = Number.parseFloat(getComputedStyle(wrapper).rowGap) || 0;
      playheadGrid = sheetGridOf(cellAt(0), perRow, gap);
    });
  });
  follow.playheadIn(
    () => playhead,
    () => playheadGrid
  );

  /**
   * The heard frame's row centred on the screen when the row changes, as the Player centres its
   * current frame: the sheet is the page here, so the page scrolls, in a short glide (RowScroll).
   * A row is told by counting (`columns` frames a row), so nothing is measured while the song plays
   * but the heard frame, once its row changes.
   */
  const rowScroll = new RowScroll();
  $effect(() => () => rowScroll.stop());
  let followedRow: number | null = null;
  $effect(() => {
    const frame = follow.frame;
    const perRow = columns;
    void blocks;
    untrack(() => {
      const cell = frame < 0 ? null : cellAt(frame);
      if (!(cell instanceof HTMLElement)) {
        followedRow = null;
        return;
      }
      const row = Math.floor(frame / perRow);
      if (row === followedRow) return;
      followedRow = row;
      const box = cell.getBoundingClientRect();
      const top = window.scrollY + box.top + box.height / 2 - window.innerHeight / 2;
      rowScroll.to(null, top, box.height);
    });
  });

  const pageTitle = $derived(
    currentSong
      ? documentTitle(`${currentSong.name} - ${t('home:sheet_visualizer_name')}`)
      : documentTitle(t('home:sheet_visualizer_title', { APP_NAME: game.display.name }))
  );
</script>

<DefaultPage excludeMenu={true} class={['page-no-print', 'sheet-page']}>
  {#snippet menu()}
    <SheetVisualizerMenu
      bind:open={menuOpen}
      bind:selectedPage={menuPage}
      class="no-print"
      onSongLoaded={(song) => {
        // the new sheet is read from its first row: the page glides up to it from where it was
        glideToTop();
        currentSong = song;
      }}
      {currentSong}
      {settings}
      onSettingsUpdate={handleSettingChange}
    />
  {/snippet}
  <PageMetadata
    image={SHARE_IMAGES.sheetVisualizer}
    text={pageTitle}
    description="Learn a sheet in a visual way, convert the song into text format or print it as pdf"
  />
  <div style="display:flex;align-items:center;flex-direction:column">
    <h1 class="onprint" style="color:black">
      {game.i18n.interpolation.APP_NAME} Music Nightly
    </h1>
    <h2 class="onprint" style="color:black">
      {currentSong ? currentSong?.name : ''}
    </h2>
    <div style="width:100%" class="noprint">
      <div class="sheet-header">
        <h2 class="sheet-title text-ellipsis">
          {currentSong ? currentSong.name : t('sheet_visualizer:no_song_selected')}
        </h2>
        <!-- The 0.4rem that used to be an inline margin-left is the .sheet-header gap now:
             identical spacing between the two while they sit side by side, and nothing inline
             for the portrait rule (which stacks them) to have to fight with !important. -->
        <!-- THE PAGE'S OWN CONTROLS, about the song as a document (the owner's layout B,
             2026-12-08): what is drawn is chosen on the sheet's toolbar below it, and what is heard
             in the bar at the page's foot. -->
        <div class="sheet-actions">
          {#if currentSong && listenRequest}
            <AppButton onclick={printSheet} style="min-width:fit-content">
              {#snippet icon()}<IconPrint />{/snippet}
              {t('sheet_visualizer:print_as_pdf')}
            </AppButton>
          {/if}
          <!-- Opens the menu on its song list, as the page opens. -->
          <AppButton onclick={openSongList} style="min-width:fit-content">
            {#snippet icon()}<IconMusic />{/snippet}
            {t('common:select_song')}
          </AppButton>
        </div>
      </div>
      {#if currentSong === null}
        <div style="color:var(--background-text)">
          {t('sheet_visualizer:sheet_visualizer_instructions')}
        </div>
      {/if}
    </div>
    <!-- THE SHEET ON A PANEL, under the frames and their text only, in the Song Library sheet's
         glass. Only once there is a sheet; printing strips it away (the print block below). -->
    <div class={['sheet-panel', sheet !== null && 'sheet-panel-shown']}>
      {#if sheet !== null}
        <!-- What the sheet draws: its layers (where the song has more than one) and its note
             names, the setting of the same name. On the screen only: `noprint`, whose `!important`
             outweighs the toolbar's own `display` (`no-print` did not, and both pickers printed). -->
        <div class="sheet-toolbar noprint">
          <!-- Also where the layers picked are what leaves the sheet empty, so the way out is there. -->
          {#if songLayers.length > 1 || sheetEmpty === 'layers'}
            <AppSelect
              class={['sheet-toolbar-select', 'sheet-layers-select']}
              label={t('sheet_visualizer:layers')}
              surface="sheet.layers"
              options={layerOptions}
              picks={layerPicksShown}
              onPicks={pickLayers}
              summary={layerSummary}
              glyph={IconLayers}
              fitContent
            />
          {/if}
          <AppSelect
            class="sheet-toolbar-select"
            label={t('settings:props.sheet_visualizer_note_name_type')}
            surface="sheet.note-names"
            value={keyboardLayout}
            options={noteNameOptions}
            onChange={pickNoteNames}
            previewInTrigger
            fitContent
          />
        </div>
        <!-- ON PAPER, IN THE PICKERS' PLACE: every layer with notes, by its instrument and, where it
             has one, its own name in brackets, ticked where the sheet draws it, so whoever reads
             the paper knows which layers it holds and which it leaves out (user, 2026-12-10). The
             note names need no line: the frames show them. -->
        {#if songLayers.length > 0}
          <div class="sheet-print-layers">
            <span class="sheet-print-layers-title">{t('sheet_visualizer:layers')}</span>
            <ul>
              {#each songLayers as layer (layer.index)}
                {@const drawn = shownLayers === null || shownLayers.includes(layer.index)}
                <li class={{ 'sheet-print-layer-left-out': !drawn }}>
                  {#if drawn}
                    <IconSquareCheck aria-hidden="true" />
                  {:else}
                    <IconSquare aria-hidden="true" />
                  {/if}
                  <span class="sheet-print-layer-name">{tInstrument(layer.instrument)}</span>
                  {#if layer.alias}
                    <span>({layer.alias})</span>
                  {/if}
                </li>
              {/each}
            </ul>
          </div>
        {/if}
        <!-- Between the song's choices and the sheet they shape, in the text box's edge colour; on
             paper, between the layers and the sheet. -->
        <Separator background="var(--secondary)" height="1px" verticalMargin="0" />
      {/if}
      <!-- A sheet with no notes says why in place of its frames, which would be empty rests. -->
      {#if sheetEmpty !== null}
        <p class="sheet-empty no-print" role="status">
          {#if sheetEmpty === 'layers'}
            <IconLayers aria-hidden="true" />
            {t('sheet_visualizer:empty_layers')}
          {:else}
            <IconMusic aria-hidden="true" />
            {t('sheet_visualizer:empty_song')}
          {/if}
        </p>
      {/if}
      <!-- The counts ride in as custom properties: `--sheet-columns` for the screen's blocks, and
           `--frames-per-row` for paper, where the blocks give way to one grid of the user's count. -->
      <div
        class="visualizer-frame-wrapper"
        style="--frames-per-row:{framesPerRow};--sheet-columns:{columns};--sheet-cols:{game.notes
          .perRow};--sheet-row-color-0:{rowColors[0]};--sheet-row-color-1:{rowColors[1]};--sheet-row-color-2:{rowColors[2]}"
        bind:this={ref}
        bind:clientWidth={sheetWidth}
        {@attach frameClicks}
      >
        {#each sheetEmpty === null ? blocks : [] as block, b (b)}
          <div class="sheet-block" style="--block-rows:{block.rows}">
            {#each block.parts as part (`${part.index}:${part.from}`)}
              <SheetFrame2
                chunk={part.chunk}
                from={part.from}
                to={part.to}
                offset={part.offset}
                {section}
                frameLabel={t('player:sheet_frame_options')}
                rows={3}
                {keyboardLayout}
                colorByRow={multiColor}
              />
            {/each}
          </div>
        {/each}
        {#if playheadOn}
          <SheetPlayhead bind:element={playhead} />
        {/if}
      </div>
      {#if sheetEmpty === null && songAsText.trim().length > 0}
        <pre class="text-notation-wrapper">{songAsText}</pre>
      {/if}
    </div>
  </div>
  <div class="no-print">
    <MiniPlayer actions={miniActions} section={miniSection} standby={listenRequest ?? undefined} />
  </div>
</DefaultPage>

{#if framePopover !== null}
  {@const frame = framePopover.frame}
  {@const inSection = frame >= sectionOrWhole.first && frame <= sectionOrWhole.last}
  <PlayerFramePopover
    anchor={framePopover.element}
    isSectionStart={frame === sectionOrWhole.first}
    isSectionEnd={frame === sectionOrWhole.last}
    canRemoveSectionStart={section !== null && section.first > 0}
    canRemoveSectionEnd={section !== null && section.last < frameCount - 1}
    canGoTo={inSection && startMsOf(frame) !== null}
    onSectionStart={() =>
      sectionFromFrame((at) =>
        pickSection(at, at > sectionOrWhole.last ? frameCount - 1 : sectionOrWhole.last)
      )}
    onSectionEnd={() =>
      sectionFromFrame((at) =>
        pickSection(at < sectionOrWhole.first ? 0 : sectionOrWhole.first, at)
      )}
    onRemoveSectionStart={() => sectionFromFrame(() => pickSection(0, sectionOrWhole.last))}
    onRemoveSectionEnd={() =>
      sectionFromFrame(() => pickSection(sectionOrWhole.first, frameCount - 1))}
    onGoTo={goToFrame}
    onClose={() => (pickedFrame = null)}
  />
{/if}

<!-- The bar's buttons of this page: how fast it plays (the setting of the same name), the section
     again from its start, and Loop. -->
{#snippet miniActions(key: string)}
  {#if key === listenKey}
    <div class={[hasTooltip(true), 'sheet-speed']}>
      <AppSelect
        variant="compact"
        fitContent
        style="flex:1;height:100%"
        label={t('settings:props.sheet_visualizer_listen_speed')}
        surface="sheet.speed"
        value={listenSpeed}
        options={SPEEDS.map((speed) => ({ value: speed, label: `${speed}×` }))}
        onChange={pickSpeed}
      />
      <Tooltip position="top" style={MINI_PLAYER_TOOLTIP}
        >{t('settings:props.sheet_visualizer_listen_speed')}</Tooltip
      >
    </div>
    <button
      type="button"
      class={['sheet-mini-button', hasTooltip(true)]}
      aria-label={t('shortcuts:props.restart')}
      onclick={restart}
    >
      <IconRestart
        style="height:{(CROSS_SIDE_REM * inkScale(RESTART_INK)).toFixed(3)}rem;width:auto"
      />
      <Tooltip position="top" style={MINI_PLAYER_TOOLTIP}>{t('shortcuts:props.restart')}</Tooltip>
    </button>
    <button
      type="button"
      class={['sheet-mini-button', hasTooltip(true), loop && 'sheet-mini-button-on']}
      aria-label={t('player:loop')}
      aria-pressed={loop}
      onclick={toggleLoop}
    >
      <IconLoop style="height:{(CROSS_SIDE_REM * inkScale(LOOP_INK)).toFixed(3)}rem;width:auto" />
      <Tooltip position="top" style={MINI_PLAYER_TOOLTIP}
        >{t('sheet_visualizer:loop_description')}</Tooltip
      >
    </button>
  {/if}
{/snippet}

<style>
  /* :global() is required for .page-no-print/.no-print - both are applied via a class prop
       forwarded into CHILD components' own elements (DefaultPage's outer div, and two layers
       deeper, SheetVisualizerMenu -> MenuSidebar's outer div), not elements this file's own
       template renders directly. The portrait block further down needs it for the same reason on
       two more selectors (AppButton's <button>, SheetFrame2's note squares), each descended from
       a wrapper this file does author so the reach stays inside this page. Everything else here
       targets elements from this file's own template and keeps normal Svelte scoping. */
  .sheet-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.4rem;
  }

  /* The title gives up its room before the buttons do: they stay on one row beside it, the
     title cut short. Portrait stacks the two and lets the buttons wrap. */
  .sheet-title {
    min-width: 0;
    margin-top: 0.8rem;
  }

  .sheet-actions {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.4rem;
  }

  /* The speed in the bar at the page's foot, as tall as the bar's buttons and just wide enough for
     its longest, "0.75×" (41px measured), the select filling it. :global() because the snippet is
     drawn inside MiniPlayer. */
  :global(.sheet-speed) {
    position: relative;
    display: flex;
    flex-shrink: 0;
    width: 2.75rem;
    height: var(--mini-player-button, 2.5rem);
  }

  /* What the sheet draws, on the panel's top edge: its layers and its note names. Each select as
     wide as its words, from a floor that keeps the two the same size side by side. */
  .sheet-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .sheet-toolbar :global(.sheet-toolbar-select) {
    min-width: 9rem;
    min-height: 2rem;
  }

  /* The layers on paper, in the toolbar's place: shown by the print block below only. */
  .sheet-print-layers {
    display: none;
  }

  /* Its list is as wide as it: room for a layer's name, its tick box and its colour on one line. */
  .sheet-toolbar :global(.sheet-layers-select) {
    min-width: 12.5rem;
  }

  /* The mini player's own buttons (MiniPlayer sizes them, and grows their targets): on the speed's
     surface beside them (AppSelect's compact), Loop in the accent while it is on. :global() because
     the snippet is drawn inside MiniPlayer. */
  :global(.sheet-mini-button) {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    padding: 0;
    border: none;
    border-radius: var(--control-radius);
    background-color: var(--primary);
    color: var(--primary-text);
    box-shadow: var(--bevel);
    cursor: pointer;
  }

  :global(.sheet-mini-button.sheet-mini-button-on) {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  :global(.sheet-mini-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    :global(.sheet-mini-button:not(.sheet-mini-button-on):hover) {
      background-color: var(--primary-layer-10);
    }

    :global(.sheet-mini-button.sheet-mini-button-on:hover) {
      filter: brightness(1.12);
    }
  }

  /* Under the sheet only, and only once there is one, in the Song Library sheet's fill (App.css's
     `--glass-fill`, as its `glass-plain` panel), so the two sheets sit on the same surface. */
  .sheet-panel {
    width: 100%;
    margin-top: 1rem;
  }

  .sheet-panel-shown {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1rem;
    border-radius: var(--radius-panel);
    background-color: var(--glass-fill);
    color: var(--primary-text);
    box-shadow:
      var(--bevel),
      0 0.625rem 1.375rem -1rem rgba(0, 0, 0, 0.7);
  }

  /* What a sheet with no notes says in place of its frames, its icon before it, quiet and centred. */
  .sheet-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    margin: 0;
    padding: 1.5rem 0.5rem;
    color: var(--text-quiet);
    font-weight: 500;
    line-height: 1.35;
    text-align: center;
  }

  .sheet-empty :global(svg) {
    flex-shrink: 0;
    color: var(--icon-color);
  }

  /* `--sheet-frame-ratio` is SheetFrame2's shape, set here because a block's height counts it;
     `cqi` below is this box's width.
     THE FRAMES AS THE PANEL'S INNER TILES, as the Song Library sheet draws them: SheetFrame2 fills
     a frame with `--primary`, and the panel under it is `--primary` too (the glass, 70% of it), so
     left alone a frame had no edge to be seen by. `--inner-tile` is the primary darkened. A rest's
     frame stays a bare dot on the panel (no `--sheet-rest-fill`), which the playhead is seen
     through. On paper SheetFrame2's own print rule draws the frames white with a black border
     whatever this says.
     Positioned for the playhead (SheetPlayhead), which is put at its top left. */
  .visualizer-frame-wrapper {
    --sheet-frame-ratio: 1.5;
    --sheet-frame-fill: var(--inner-tile);
    /* the dots worked out for a tile of this fill, to read off it on every theme (ThemeVars) */
    --sheet-dot-color: var(--sheet-dot);
    --sheet-row-gap: 0.2rem;
    position: relative;
    width: 100%;
    display: flex;
    flex-direction: column;
    row-gap: var(--sheet-row-gap);
    container-type: inline-size;
  }

  /* A BLOCK OF WHOLE ROWS, drawn only near the screen. Its height is worked out from its width, the
     frames' shape and its row count rather than read off its frames, so it is the same drawn or
     skipped: a block coming into sight while the sheet follows a song does not change the page's
     height. When it did (each frame skipped at a guessed 5rem), every row drawn shrank the page,
     and the page-tall background behind it (ReadingBackground) was painted again whole each time,
     several times a second. */
  .sheet-block {
    display: grid;
    grid-template-columns: repeat(var(--sheet-columns, 5), minmax(0, 1fr));
    justify-items: center;
    row-gap: var(--sheet-row-gap);
    height: calc(
      var(--block-rows) * 100cqi / var(--sheet-columns, 5) / var(--sheet-frame-ratio) +
        (var(--block-rows) - 1) * var(--sheet-row-gap)
    );
    content-visibility: auto;
  }

  .text-notation-wrapper {
    background-color: var(--primary);
    color: var(--primary-text);
    border-radius: 0.5rem;
    border: solid 1px var(--secondary);
    padding: 1rem;
    width: 100%;
    white-space: pre-wrap;
    -webkit-user-select: text;
    user-select: text;
    cursor: text;
    margin: 0;
  }

  /* PORTRAIT. A phone held upright is roughly a third as wide as the layout this page was drawn
     for, and the sheet is the page - so the frames are what the rules below are about. Keyed on
     orientation to match the shared shell (which puts the menu on the bottom edge here), not on a
     width: a landscape phone is narrow too but keeps the wide layout. */
  @media screen and (orientation: portrait) {
    /* Title and print button stop competing for one line: the song name gets the full width and
       wraps instead of being cut to "new-format-com...", and the button drops under it. Left
       aligned rather than stretched - printing is a side errand, not the page's main action - and
       grown to a 2.75rem thumb target, since at its natural size it is only 32px tall. */
    .sheet-header {
      flex-direction: column;
      align-items: flex-start;
    }

    .sheet-actions {
      flex-wrap: wrap;
    }

    .sheet-title {
      white-space: normal;
      overflow: visible;
      overflow-wrap: anywhere;
    }

    /* :global() because the element is AppButton's own <button>, not one this file renders. */
    .sheet-header :global(.app-button) {
      min-height: 2.75rem;
      padding-inline: 1.4rem;
    }

    /* The sheet takes the width the panel's padding held: the frames are the panel's tiles and
       need no frame of their own. */
    .sheet-panel-shown {
      padding: 0.75rem 0.5rem;
      gap: 0.75rem;
    }

    /* The note names are sized for a desktop frame; the portrait ones are wider than that, and
       the text is what a phone reads the sheet by. :global() for the same reason as above - the
       element belongs to SheetFrame2. */
    .visualizer-frame-wrapper :global(.frame-note-s) {
      font-size: 0.7rem;
    }

    /* The text notation wraps on spaces, so it normally fits; a single unbroken run of notes
       longer than the viewport would not, and it scrolls inside its own box rather than taking
       the page sideways with it. */
    .text-notation-wrapper {
      overflow-x: auto;
    }
  }

  /* A PHONE ON ITS SIDE has height for little more than the header and two rows of frames, so the
     sheet starts right under its controls: the title drops its heading margins (the buttons beside
     it set the row's height) and the panel comes up to half its gap. */
  @media screen and (orientation: landscape) and (max-height: 30rem) {
    .sheet-title {
      margin-block: 0;
    }

    .sheet-panel {
      margin-top: 0.5rem;
    }
  }

  /* On a phone held upright the page's side gutters are half App.css's 0.875rem, so the sheet,
     which is what the page is for, has the room for a third frame across. `.default-page` is
     DefaultPage's own element, so :global(); the two classes outrank App.css's one. The mini
     player is held to the same gutters, through its own variable. */
  @media only screen and (max-width: 920px) and (orientation: portrait) {
    :global(.default-page.sheet-page) {
      --mini-player-gutter: 0.5rem;
      padding-left: 0.5rem;
      padding-right: 0.5rem;
    }
  }

  @media print {
    :global(.page-no-print) {
      padding: 1rem;
    }
    :global(.no-print) {
      display: none;
    }
    .text-notation-wrapper {
      background-color: transparent;
      color: black;
    }
    /* "Layers", then each layer on one line that wraps, a ticked box by each the sheet draws, an
       empty one and grey by each it leaves out; boxes and words centred on one another (user,
       2026-12-10), each a line as tall as its words so the centres are the words' own. */
    .sheet-print-layers {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.3rem 1rem;
      color: black;
      font-size: 0.95rem;
      line-height: 1.2;
    }
    .sheet-print-layers-title {
      font-weight: 700;
    }
    /* its layers stand in the title's own line, centred as it is */
    .sheet-print-layers ul {
      display: contents;
    }
    .sheet-print-layers li {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
    }
    .sheet-print-layers li :global(svg) {
      flex-shrink: 0;
      width: 0.9em;
      height: 0.9em;
    }
    .sheet-print-layer-name {
      font-weight: 700;
    }
    .sheet-print-layer-left-out {
      color: #6b6b6b;
    }
    /* the panel is the screen's: on paper the sheet stands alone */
    .sheet-panel {
      background: none !important;
      box-shadow: none !important;
      padding: 0 !important;
    }
    /* On paper every frame is drawn, in one grid of the user's count, whatever the screen's
       blocks held: a block's rows are the screen's, which a page of paper is not. */
    .visualizer-frame-wrapper {
      display: grid;
      grid-template-columns: repeat(var(--frames-per-row, 5), minmax(0, 1fr));
      justify-items: center;
    }
    .sheet-block {
      display: contents;
    }
  }
</style>
