<script module lang="ts">
  /**
   * WHAT THE KEYBOARD IS HANDED WHEN NO BUTTON IS HELD - while the lowered sheet is cleared (spec
   * §4, see `noteStatesCleared`) and on every column that simply holds nothing (`heldButtons`):
   * ONE Set for the life of the module, so every column advance that holds nothing hands the keys
   * the same reference and no key's `held` prop can change. A fresh empty Set per advance would
   * clear the marks just as well and make every key re-ask, which is the cost both exist to avoid.
   *
   * A plain Set and not a SvelteSet, like every other module-level constant here: it is never
   * written and nothing may observe it change.
   */
  const NO_HELD_BUTTONS: ReadonlySet<number> = new Set<number>();
  /**
   * InstrumentControls' "used in the selected column" marks when the column has no note: one Set,
   * for the reason NO_HELD_BUTTONS is one (see `usedLayersInSelectedColumn`). Never written.
   */
  const NO_USED_LAYERS: ReadonlySet<number> = new Set<number>();
  /**
   * The canvas' cut band while no cut is pending (`cutColumnIndexes`): ONE array, for the reason
   * NO_HELD_BUTTONS is one Set - the renderer compares the band by identity and repaints its whole
   * window when it moves, so an empty band must stay the same empty array. Never written.
   */
  const NO_CUT_COLUMNS: number[] = [];
</script>

<script lang="ts">
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { game } from '$game';
  import { APP_NAME } from '$core/legacyConfig';
  import type { Pitch } from '$lib/games/types';
  import { t } from '$i18n/binding.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import PlaceMark from '$cmp/music/PlaceMark.svelte';
  import MidiParser from './MidiParser/MidiParser.svelte';
  import ComposerTools from './ComposerTools.svelte';
  import ComposerKeyboard from './ComposerKeyboard.svelte';
  import ComposerTempoChangers from './ComposerTempoChangers.svelte';
  import ComposerDurationPopover from './ComposerDurationPopover.svelte';
  import ComposerCanvas from './ComposerCanvas.svelte';
  import ComposerMenu from './ComposerMenu.svelte';
  import { ComposerInstrumentSynchronizer } from './ComposerInstrumentSynchronizer';
  import { InstrumentPickSession } from './instrumentPickSession';
  import CanvasTool from './CanvasTool.svelte';
  import InstrumentControls from './InstrumentControls.svelte';
  import { composerCanvasCssSize } from './composerCanvasGeometry';
  import { selectionAfterLayerMove } from './layerDrag';
  import IconUndo from '~icons/lucide/undo-2';
  import IconRedo from '~icons/lucide/redo-2';
  import { Instrument, type ObservableNote } from '$lib/audio/Instrument.svelte';
  import { ComposerTransport, TRANSPORT_START_MARGIN_S } from '$lib/audio/ComposerTransport';
  import {
    exportSongAudio as exportAudio,
    type AudioExportFormat,
    type AudioExportStage,
  } from '$lib/audio/exportSongAudio';
  import { emit, eventWord, span } from '$lib/telemetry';
  import { changedInstrumentNames, composerUsage, layerSwitchEvents } from './composerUsage';
  import { dropCarriedNote, endDragNote, toggleRightPress } from './carryEdits';
  import type { ComposerRightPressCallbacks } from './ComposerRenderer';
  import { midiImportUsage } from './MidiParser/midiImportUsage';
  import { homeStore } from '$stores/HomeStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { clearPendingMidiImport, consumePendingMidiImport } from '$stores/PendingMidiImportStore';
  import { claimComposerImports } from '$stores/ComposerImportRoute';
  import {
    ComposedSong,
    type ClipboardTrack,
    type ComposedSongHistory,
    type CutSource,
  } from '$core/Songs/ComposedSong.svelte';
  import { RecordedSong } from '$core/Songs/RecordedSong';
  import { VsrgSong } from '$core/Songs/VsrgSong.svelte';
  import type { SerializedSong } from '$core/Songs/Song.svelte';
  import { serializeForDownload } from '$core/Songs/legacySheetExport';
  import { NoteLayer } from '$core/Songs/Layer';
  import {
    isTrackAudible,
    type ColumnNote,
    type InstrumentData,
    type NoteColumn,
  } from '$core/Songs/SongClasses';
  import type { SettingUpdate, SettingVolumeUpdate } from '$core/types/SettingsPropriety';
  import type { ComposerSettingsDataType } from '$core/BaseSettings';
  import { MIDIProvider, type MIDIEvent } from '$lib/providers/MIDIProvider';
  import { KeyboardProvider } from '$lib/providers/KeyboardProvider';
  import type { KeyboardNumber } from '$lib/providers/KeyboardProvider/KeyboardTypes';
  import { AudioProvider } from '$lib/providers/AudioProvider';
  import { settingsService } from '$core/Services/SettingsService';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { savedForm, stampSaved } from '$lib/music/lastEditor';
  import { songService } from '$core/Services/SongService';
  import { fileService } from '$core/Services/FileService';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { askSongName } from '$lib/music/songPlaces.svelte';
  import { saySongNotSaved } from '$cmp/songNotSaved';
  import { EditorSession, addressNaming, writtenAsBegun } from '$lib/music/editorSession.svelte';
  import { mustPickFirst, pickFirst } from '$lib/music/songGuard';
  import { music } from '$lib/music/switch.svelte';
  import type { ChosenPlace } from '$lib/sync/engine';
  import type { OpenedVersion } from '$lib/sync/rules';
  import {
    createKeyboardListener,
    createReleaseGuard,
    createShortcutListener,
    type ShortcutListener,
  } from '$stores/KeybindsStore.svelte';
  import { numberToButton } from '$core/Songs/noteIds';
  //THE PRO VIEW'S TAP DISPATCH, as a pure decision (spec §7) - what a tap on a cell does, given what
  //this component looks up about that cell. The lookups and the mutation stay here; the rule does
  //not, so it is testable without a canvas.
  import {
    COMPOSER_LONG_PRESS_MS,
    proCellAction,
    type ComposerPopoverAnchor,
    type ScreenRect,
  } from './composerInput';
  import { HeldButtonsReader, longestSpansByTrack, NumberSetMemo } from './heldButtons';
  import { extendColumnRange } from './toolsRange';
  import {
    HeldNoteRegistry,
    holderToken,
    midiHolderToken,
    type HeldSource,
  } from '$lib/audio/HeldNoteRegistry';
  import { spanForHeldMs } from '$core/Songs/sustainQuantize';
  import { navigationGuard, registerLeaveHandler } from '$stores/navigationGuard.svelte';
  import { clamp, formatMs, songLengthAt, songLengthPrefix } from '$core/utils/Utilities';
  import { closesOnBack } from '$cmp/shell/closesOnBack.svelte';

  let {
    songId = null,
    showMidi = false,
    inPreview = false,
    previewHeight = 0,
    previewWidth = 0,
  }: {
    songId?: string | null;
    showMidi?: boolean;
    inPreview?: boolean;
    /**
     * /theme's preview card, measured by that page in px. The Pro View fills the frame the composer
     * is laid out in - the window on this route, the card there - and nothing inside this component
     * can measure a box it does not own, so the page states it (composerCanvasGeometry's
     * `frameHeight`). 0 off the preview, and 0 until the first measurement lands.
     */
    previewHeight?: number;
    /** ...and its width, which the preview's canvas fills (composerCanvasGeometry's `frameWidth`). */
    previewWidth?: number;
  } = $props();

  let settings: ComposerSettingsDataType = $state(settingsService.getDefaultComposerSettings());
  let layers: Instrument[] = $state([new Instrument(game.instruments.list[1])]); //TODO not sure if this is the best idea
  //it doesnt change the instrument because it is the same as the one in the base song
  let song: ComposedSong = $state(
    new ComposedSong('Untitled', [
      game.instruments.list[0],
      game.instruments.list[0],
      game.instruments.list[0],
    ])
  );
  // One-time seed, not reactive: later bpm/pitch edits flow through handleSettingChange's
  // songSetting branch instead, which calls these same two methods.
  //
  // THE SONG IS THE SINGLE SOURCE OF TRUTH for the Basepoint inside this component, and every
  // read of it below goes through `song.pitch` for that reason. Since ADR-0007 the Basepoint
  // decides what a stored number MEANS, so a settings copy that had drifted from the song would
  // not be a wrong playback rate any more — the keyboard would enter numbers at one Basepoint
  // while the canvas drew them at another. `settings.pitch` survives as the persisted UI copy,
  // written together with the song on every edit and re-seeded FROM it on load and undo.
  // svelte-ignore state_referenced_locally
  song.setBpm(settings.bpm.value);
  // svelte-ignore state_referenced_locally
  song.changeBasepoint('song', settings.pitch.value);
  let layer = $state(0);
  // `$state.raw`, like song.breakpoints/song.instruments: this array is handed to the canvas and
  // the renderer calls `selectedColumns.includes(i)` once per visible column on every draw, so it
  // has to stay a PLAIN array rather than a deep proxy whose every element read is a trap. The
  // rule that comes with it: assign a new array, never push/splice (every write below already
  // does, see selectColumn). AND IT IS ALWAYS EMPTY OR ONE ASCENDING RUN OF CONSECUTIVE COLUMNS -
  // every write is `[]`, `[song.selected]` or extendColumnRange's answer - which is what lets that
  // function read the range's ends instead of walking it on every column the tools see selected.
  let selectedColumns: number[] = $state.raw([]);
  /**
   * THE SONG'S UNDO STEP HISTORY (ADR-0013, CONTEXT.md § Composer Editing). The composer owns no
   * recording of its own any more: the song records a typed delta at each of its own mutation
   * sites, into the container attached here — so "attached" IS "this song is being edited", and
   * attaching a fresh one at every install point is the whole of the clear-on-song-change rule.
   *
   * `$state.raw` and not `$state`: the container is a class holding plain arrays of deltas that
   * carry LIVE references to detached notes and columns (UndoHistory's header — a deep proxy there
   * would poison the graph on re-insertion). Raw still publishes the REPLACEMENT, which is what a
   * song install is; everything inside it publishes through its own single version signal.
   *
   * Attached HERE rather than at `song`'s declaration so the two seed writes above record nothing:
   * a fresh song must not open dirty (the persisted settings arrive later still — see onMount,
   * which re-seeds and then re-attaches).
   */
  // svelte-ignore state_referenced_locally
  let history: ComposedSongHistory = $state.raw(song.attachHistory());
  /**
   * The tools panel's clipboard, and it is COMPOUND for a reason: the copied columns hold ABSOLUTE
   * Note Numbers (ADR-0007), which name the buttons they were copied from only together with the
   * instrument and Basepoint of each SOURCE track — so those are captured with them
   * (`ComposedSong.clipboardTracks`, indexed by source track) and the paste restates the numbers BY
   * BUTTON in the destination's terms, creating any layer the destination lacks as the instrument
   * that was copied. Without them a copy at Basepoint C pasted into a song at F,
   * or a Lyre phrase pasted onto a Vintage-Lyre layer, reproduces different buttons or none, which
   * is the one thing a clipboard may not do.
   *
   * ONE value rather than two parallel `$state`s: the clipboard deliberately outlives the song it
   * was copied from (see loadSong), so a copy that installed columns beside the PREVIOUS copy's
   * terms would silently move every paste after it.
   *
   * `$state.raw`, like selectedColumns: every write below replaces the whole value, and the
   * columns are handed to the model rather than read element-by-element. The rule that comes with
   * it: assign a new object, never mutate this one in place.
   *
   * `cut` IS THE THIRD HALF, set by Cut and by nothing else (CONTEXT.md: Cut): the live notes the
   * next paste moves rather than copies, and the song they live in. It does not change what is
   * pasted - `columns` is the cut's snapshot exactly as it is a copy's - only what the paste takes
   * out first, and it is spent by that paste. Read it through `pendingCut`, never directly.
   */
  type ComposerCut = CutSource & { song: ComposedSong };
  type ComposerClipboard = {
    columns: NoteColumn[];
    tracks: ClipboardTrack[];
    cut: ComposerCut | null;
  };
  /** What `composer.song.saved` says of a save: the menu's Save, or one on the way to something else. */
  type SaveHow = 'button' | 'before';
  let clipboard: ComposerClipboard = $state.raw({ columns: [], tracks: [], cut: null });
  /**
   * THE CUT THE NEXT PASTE MOVES, or null when it would copy. Only a cut made in the song on the
   * canvas qualifies: the clipboard outlives a song change (see loadSong) and its notes would be
   * found nowhere in the new one, so there a cut simply pastes as the copy it also is - which this
   * one comparison says without any install point having to clear it.
   */
  const pendingCut = $derived(clipboard.cut?.song === song ? clipboard.cut : null);
  /**
   * WHERE THE PENDING CUT IS ON THE CANVAS NOW: the indexes of its live columns, for the canvas'
   * cut band. Derived from `song.columns`, which subscribes to the structure version, so the band
   * follows a column added or removed before the paste the way the cut itself does (it follows its
   * notes, never their indexes). A fresh array per structural edit while a cut pends, which the
   * renderer answers with one full repaint of the window; the constant below otherwise, so the
   * identity it compares does not move on edits made with no cut pending.
   */
  const cutColumnIndexes: number[] = $derived.by(() => {
    if (pendingCut === null) return NO_CUT_COLUMNS;
    const cut = new Set(pendingCut.columns);
    const indexes: number[] = [];
    song.columns.forEach((column, index) => {
      if (cut.has(column)) indexes.push(index);
    });
    return indexes;
  });
  let isToolsVisible = $state(false);

  // Back closes the tools the person opened, as their button does, which ends the copy session.
  closesOnBack(
    'composer.tools',
    () => isToolsVisible,
    () => {
      if (isToolsVisible) toggleTools();
    }
  );
  // One-time seed from the prop; later showMidi changes (callers never send any) are not tracked.
  // svelte-ignore state_referenced_locally
  let isMidiVisible = $state(showMidi || false);
  // The save/discard/cancel question is part of opening. Lock after settling existing gestures so
  // physical keys and MIDI cannot create a fresh edit while that asynchronous question is up.
  let midiOpening = $state(false);
  /** The importer's live preview owns the song while its panel is open. */
  const songLocked = $derived(isMidiVisible || midiOpening);
  /**
   * Whether an installed MIDI preview is still unsaved work. It outlives the panel deliberately:
   * closing the importer promotes the preview to an ordinary unsaved working song, and only a real
   * save (or another song replacing it) clears the flag.
   */
  let midiPreviewLoaded = $state(false);
  /**
   * The preview's layers whose track has its settings open in the MIDI importer: the layer list
   * frames them as the importer frames those open rows, without selecting them. Reported by the
   * importer, which empties it as it closes.
   */
  let importerOpenLayers: readonly number[] = $state.raw([]);
  /**
   * WHETHER THE OPEN SONG HAS UNSAVED WORK, and the ONE answer every prompt below reads (CONTEXT.md
   * § Savepoint): the leave guard, the load/create/import questions, the menu's dot, the export
   * question. Derived from the history's Savepoint, so undoing back to the last save makes the song
   * clean again — the retired `changes` counter only ever went up, so a session undone to nothing
   * still asked about changes that no longer existed.
   *
   * `midiPreviewLoaded` rides along because an installed preview is unsaved work the history cannot
   * see: it arrived through loadSong, which attaches a fresh (clean) history, the preview BEING the
   * song.
   */
  const songIsDirty = $derived(history.isDirty || midiPreviewLoaded);
  /**
   * The song open here as sync knows it, while the switch is on (decision 0037 of specy-services):
   * the version it was opened at, which each save says it was made from, so that a save never
   * replaces unseen a version sync took meanwhile; and, with no unsaved work, a newer version that
   * comes is opened in its place. With the switch off the Composer saves as it always did.
   */
  const editing = new EditorSession({
    songId: () => song.id,
    clean: () => !songIsDirty && !songLocked,
    reload: (serialized, opened) => void loadSong(serialized, { opened }),
    // A save went to a new song, which the Composer goes on with: its address names that one, so
    // that a reload opens it rather than the song it was made from.
    moved: (from, to) => {
      const next = addressNaming(new URL(window.location.href), from, to);
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- the page's own address, with only its song changed
      if (next !== null) void goto(next, { shallow: true, replace: true, state: page.state });
    },
    // A save through sync says who last edited the song in the very form it writes (lastEditor.ts)
    stamp: (edited, serialized) =>
      edited instanceof ComposedSong ? stampSaved(edited, serialized) : Promise.resolve(),
  });
  // The file MidiParser parses on mount. Seeded from the pending slot only when this page was
  // opened by a hand-off (?showMidi=true, ComposerImportRoute's navigation): that is the one moment
  // the slot is valid. Later, a file handed over on this page arrives through openImporterWith, and
  // an importer opened by hand starts empty.
  // svelte-ignore state_referenced_locally
  let pendingMidiFile = $state.raw(showMidi ? consumePendingMidiImport() : null);
  // MidiParser reads its file once, at mount: a new one handed over while it is already open is
  // installed by mounting it afresh, which this counter keys.
  let midiParserMount = $state(0);
  // A file handed to THIS composer (openImporterWith) while the importer is still being opened -
  // waiting on the save question. Local, not the pending slot: the slot carries a file across a
  // navigation and is only ever taken at mount, so anything found in it later was abandoned on the
  // way here (a leave the user cancelled) and must not surface in an importer opened by hand.
  let queuedMidiFile: File | null = null;
  // The opening in progress, so a second request while the first is still asking JOINS it instead
  // of being told no - and a file dropped meanwhile lands in the importer that question opens.
  let importerOpening: Promise<boolean> | null = null;
  let isPlaying = $state(false);
  // A context resume can be pending before playback has an audio-clock anchor. Keep that state
  // separate from isPlaying: the canvas must not move until audio has an exact start time, while
  // a second press still needs to cancel the pending request.
  let playbackStarting = $state(false);
  const playbackActive = $derived(isPlaying || playbackStarting);
  let playbackColumnStartMs = $state(0);
  let playbackAnchorGeneration = $state(0);
  /**
   * THE AUTOSAVE CADENCE, and nothing else since ADR-0013: how much editing has happened since the
   * last save, so autosave fires every few edits. It does NOT answer "is the song dirty" any more —
   * that is `songIsDirty` above, which the Savepoint can move backwards. Undo and redo count here
   * as activity, so an undo-heavy session still autosaves what it lands on.
   */
  let changes = $state(0);
  // Opening the importer settles a live sustain before asking what to do with the finished edit.
  // Its normal change accounting still runs, but autosave must not race that explicit question.
  let suppressAutoSave = false;
  /**
   * CONTEXT.md: Pro View. The persisted setting, read once here so every consumer below - the grid
   * modifier, the canvas' `{#key}`, the keyboard's sheet, the tempo changers' placement - is asking
   * the same question.
   *
   * /theme's composer preview IS included (2026-09-18). It was ANDed with `!inPreview`, because the
   * view's canvas is sized to the window and would have overrun the little box the preview lives
   * in - so a user who composes in the Pro View was shown the Compressed one, and the Normal/Pro
   * slider in the preview's OWN menu wrote the persisted setting while the preview under it did not
   * move. What that exclusion stood in for is the frame: the view fills the box it is laid out in,
   * and the preview states that box's height (`previewHeight` above, App.css's
   * `.composer-grid-pro.composer-grid-in-preview`).
   */
  const proView = $derived(Boolean(settings.proView.value));
  /**
   * THE LAYER LIST REACHES THE CANVAS' BOTTOM EDGE (user request 2026-12-08). The list was as tall
   * as its rows, so with a few layers its box stopped short of the canvas beside it and the column
   * ended in a ragged step. The row the canvas stands in is measured (`bind:clientHeight` below)
   * because nothing else knows its height in every mode: the /theme preview's canvas is sized in px
   * by the renderer itself. Until that first measurement lands, composerCanvasCssSize's expression
   * stands in for it - it is the very height `.canvas-wrapper` is given before the canvas exists,
   * so on /composer the list is already the right height in the prerendered page and does not move
   * when the measurement replaces it. In the preview it is null and the list keeps its own height
   * for that first frame.
   *
   * THE NORMAL COMPOSER ONLY (user revision 2026-12-08). In the Pro View the canvas runs to the
   * window's bottom, so the list would fill the whole column; there it stays as tall as its rows,
   * and leaving the variable unset is what does that (the rule's fallback is no minimum at all).
   *
   * THE ONE PLACE THIS TURNS INTO A RULE is `.instruments-button-wrapper`'s `min-height` in
   * InstrumentControls.svelte.
   */
  let canvasRowHeight = $state(0);
  const canvasRowHeightCss = $derived.by(() => {
    if (proView) return undefined;
    if (canvasRowHeight > 0) return `${canvasRowHeight}px`;
    return composerCanvasCssSize({ inPreview: Boolean(inPreview) })?.height;
  });
  /**
   * Whether the Pro View's keyboard sheet is up. EPHEMERAL and never persisted (spec §5): every
   * composer mount starts with it lowered, and it means nothing at all in the Compressed View,
   * where the keyboard is simply the bottom of the page.
   */
  let keyboardRaised = $state(false);
  /**
   * ...and what actually decides the sheet's position, which is not quite the same thing: the
   * OPEN TOOLS PANEL takes the bottom of the window for itself (user addition 2026-08-22), so the
   * sheet goes down while it is open - but `keyboardRaised` itself is never rewritten, and that
   * IS the restore: closing the tools gives the sheet back exactly as it stood.
   */
  const keyboardSheetRaised = $derived(keyboardRaised && !isToolsVisible);
  /**
   * THE LOWERED SHEET'S PLAYBACK CLEAR (spec §4). While the song plays with the Pro View's keyboard
   * sheet down, the keys show NOTHING - every one of them unselected, no held marks - and cost
   * nothing per column: the two derived that paint them (`heldButtons` below and ComposerKeyboard's
   * `cellMarks`) return module constants without reading the column at all, so a column advance
   * stops reaching the keyboard's DOM. Nobody can see that surface, and animating it was the one
   * per-tick cost the Pro View's sheet had left.
   *
   * NOT A FREEZE, and the two exclusions are the whole of the rule: while the song is STOPPED the
   * lowered sheet is still live, so browsing and editing with it down keep updating exactly as they
   * always have; and raising it mid-playback restores the flashes on the next advance.
   */
  const noteStatesCleared = $derived(proView && !keyboardSheetRaised && isPlaying);
  /**
   * THE VIEW LOCK (CONTEXT.md): locked, the canvas stays pinned to the current track's Editable Zone;
   * unlocked, a stage drag pans the frame vertically too and it stays where the hand left it. The
   * fifth CanvasTool toggles this, and it reaches the canvas through the props channel like every
   * other reactive value (ComposerCanvas.svelte's $effect object, per that file's dependency rule) -
   * the renderer both reads it, for the drag, and diffs it, because re-locking is a COMMAND to ease
   * back rather than a description of anything. Ephemeral like the sheet above: every mount starts
   * locked, and nothing about it is persisted or stored in a song.
   *
   * THE CANVAS OPENS IT TOO (2026-08-22): a pinch or a ctrl+wheel on the canvas zooms the rows,
   * which is the user taking the frame - so the renderer reports that through `onViewUnlock` and the
   * padlock follows the gesture. Closing it again is this button's alone, and closing it is what
   * puts the zoom back to the current layer's own fit.
   */
  let viewLocked = $state(true);
  /**
   * WHETHER THE SIDE MENU IS CURRENTLY EATING OUTSIDE CLICKS AS DISMISSALS - ComposerMenu's own
   * clickOutside predicate, reported up through `onPanelOpenChange` rather than re-derived here.
   * Borrowing the menu's condition instead of writing a second one is the point: while it is true a
   * press on the composer is aimed at putting the menu away, and the guard and the menu can never
   * disagree about which presses those are.
   *
   * WHAT IT SUPPRESSES IS THE PRO VIEW CANVAS' TWO CELL GESTURES ONLY (see ComposerCanvas'
   * `overlayDismissesClicks`) - the maintainer's scope, revised the day it shipped: the composer
   * KEYBOARD stays live with the menu open, and so do column selection, seeking, the timeline and
   * scrolling. Only a tap that would write a note onto the canvas under a dismissal is dropped.
   */
  let menuDismissesClicks = $state(false);
  /**
   * THE SAME QUESTION FOR THE LAYER SETTINGS POPUP - InstrumentControls' `isEditing`, reported up
   * through `onSettingsOpenChange`. The popup floats over the canvas and its clickOutside is
   * `active: true` for as long as it is mounted, so "open" and "dismisses outside clicks" are one
   * state there and there is no second predicate to borrow.
   */
  let layerSettingsDismissesClicks = $state(false);
  /**
   * EITHER OVERLAY, which is what the canvas guard actually asks about: whichever of the two a
   * press is aimed at putting away, it is a dismissal and not an edit. Kept as one derived value
   * rather than two props so the canvas never has to know how many overlays there are - adding a
   * third is a third source here and nothing at all down there.
   */
  const overlayDismissesClicks = $derived(menuDismissesClicks || layerSettingsDismissesClicks);
  /**
   * THE LAYER PANEL'S INSTRUMENT PICKS, one audition per panel visit (instrumentPickSession.ts):
   * each pick swaps from the instrument the run started on, replacing the previous pick's Step,
   * so auditioning several instruments one after another cannot accumulate swaps.
   * The visit is the run's outer bound, which is why it resets on every open/close report.
   */
  const instrumentPicks = new InstrumentPickSession();

  /**
   * The roster's instrument names as the layer settings opened, so that their close can tell which
   * instruments were changed (`composer.instrument.changed`): a run of auditioned picks is one
   * change, the one the person kept.
   */
  let instrumentsAtSettingsOpen: string[] | null = null;

  function layerSettingsOpenChanged(open: boolean) {
    layerSettingsDismissesClicks = open;
    instrumentPicks.reset();
    if (open) {
      instrumentsAtSettingsOpen = song.instruments.map((instrument) => instrument.name);
      return;
    }
    const before = instrumentsAtSettingsOpen;
    instrumentsAtSettingsOpen = null;
    for (const name of changedInstrumentNames(before, song.instruments)) {
      emit('composer.instrument.changed', { detail: eventWord(name) });
    }
  }

  let broadcastChannel: BroadcastChannel | null = null;
  let mounted = false;
  let cleanup: (() => void)[] = [];
  const instrumentSynchronizer = new ComposerInstrumentSynchronizer({
    getLayers: () => layers,
    setLayers: (nextLayers) => (layers = nextLayers),
    isMounted: () => mounted,
    onLoadError: () => logger.error(t('toast:instrument_not_loaded')),
    //ADR-0006 resync-on-mutation: an instrument swap replaces the layer that would sound the
    //committed window, and only NOW does the loaded replacement exist to recommit through.
    onSynced: () => resyncPlayback(),
  });

  const currentInstrument = $derived(layers[layer]);
  /**
   * THE TIME READOUT (`song-info`), in two halves so that a column advance costs nothing that grows
   * with the song: the running sums are rebuilt only when the song's content or the tempo changes
   * (`song.columns` subscribes to the structure version and not to `selected`), and the selected
   * column only reads its entry out of them. The values are calculateSongLength's to the last bit -
   * see songLengthPrefix - which walked the whole song on every advance to get them.
   */
  const songLengthSums = $derived(songLengthPrefix(song.columns, settings.bpm.value));
  const songLength = $derived(songLengthAt(songLengthSums, song.selected));
  /**
   * Rebuilt whenever the song graph or the selected column changes; the instrument panel only
   * needs membership checks, not a reactive collection of its own. Through a NumberSetMemo, so a
   * column that uses the same layers as the one before - most of a playback's advances - hands the
   * panel the same Set and none of its rows re-asks (an empty column, NO_USED_LAYERS).
   */
  const usedLayersMemo = new NumberSetMemo(NO_USED_LAYERS);
  const usedLayersInSelectedColumn = $derived.by(() => {
    const used = usedLayersMemo.start();
    for (const note of song.selectedColumn?.notes ?? []) used.add(note.trackIndex);
    return usedLayersMemo.finish();
  });

  // No refreshSong() any more (2026-08-06 reactive-model plan, phase 1). ComposedSong publishes
  // its own changes now: `selected`, `breakpoints`, `instruments`, `name`/`bpm`/`pitch` are
  // signals, and the whole column/note graph rides one structure version that the `columns`
  // getter reads. So a mutation is published by the model method that made it - this component
  // just calls the method. `song` itself is still $state, but it only changes on load/create.

  onMount(() => {
    mounted = true;
    const loadedSettings = settingsService.getComposerSettings();
    const shortcutListener = createShortcutListener(
      'composer',
      'composer_shortcuts',
      handleShortcut,
      //A HELD NOTE KEY IS TRANSPARENT TO THESE COMBOS (user revision 2026-08-22). This surface's
      //note keys ARE the letter row that carries a/d/q/e, so without this every shortcut is dead
      //for as long as a note is held - and a Duration Hold is exactly "a note held while you step
      //the columns" (CONTEXT.md). See heldNoteKeyCodes and KeybindsStore's KeyComboOptions.
      { transparentCodes: heldNoteKeyCodes }
    );
    const shortcutKeyboardListener = createKeyboardListener(
      'composer_shortcuts_keyboard',
      handleKeyboardShortcut,
      { onRelease: handleKeyboardRelease }
    );
    //a key-up that never arrives (alt-tab, tab hidden, iOS bfcache) would leave a looping
    //sustaining voice sounding and its span growing for a key nobody is holding
    cleanup.push(
      shortcutKeyboardListener,
      shortcutListener,
      createReleaseGuard(() => {
        endAllSustainRecordings();
        //...and the stopped song's own held keys, whose clock and Duration Hold are the same kind
        //of thing a missing key-up would strand (see abandonNoteHolds)
        abandonNoteHolds();
      })
    );
    settings = loadedSettings;
    //the persisted settings arrive AFTER the defaults the song was seeded from, so re-seed both
    //song-level values a fresh song carries (see their declaration) — nothing is loaded yet, so
    //there are no notes for the Basepoint to move
    song.setBpm(loadedSettings.bpm.value);
    song.changeBasepoint('song', loadedSettings.pitch.value);
    //...and then a FRESH history over the two Steps that re-seed just recorded: the mount is a song
    //install like any other (ADR-0013), and a composer that opened offering to undo its own seeding
    //- or claiming unsaved changes on an empty song - would be wrong on both counts
    installHistory();
    init(loadedSettings);
    broadcastChannel = window.BroadcastChannel
      ? new BroadcastChannel(APP_NAME + '_composer')
      : null;
    if (broadcastChannel) {
      broadcastChannel.addEventListener('message', (event) => {
        if (!settings.syncTabs.value) return;
        if (!['play', 'stop'].includes(event?.data)) return;
        togglePlay(event.data === 'play');
      });
    }
    // /theme's preview never asks before the page is left - neither the in-app "save changes?"
    // question nor the browser's own leave prompt below (user request 2026-12-05). The preview is a
    // look at the theme, and a question about a song on the way out of the theme page reads as the
    // theme page holding you back.
    if (!inPreview) cleanup.push(registerLeaveHandler(prepareToLeave));
    // Usage telemetry (composerUsage.ts): this visit's counts, sent as it ends. The preview's
    // Composer is no visit, so everything it would count is dropped there.
    if (!inPreview) cleanup.push(composerUsage.watch(), () => midiImportUsage.closed());
    // A file only the MIDI importer can read - picked or dropped anywhere while this page is up -
    // opens the importer here instead of asking to navigate to the page we are already on. The
    // /theme preview leaves the route alone: there, a dropped MIDI asks to open the real composer.
    if (!inPreview) {
      cleanup.push(claimComposerImports({ open: openImporterWith, isOpen: () => isMidiVisible }));
    }
    //A context rebuild resets the audio clock to zero, while this run's columnStartTime and
    //commitTime are absolute times taken from the old one - the transport would park waiting on
    //a boundary the new clock will not reach, with isPlaying stuck true and a play button that
    //does nothing. Everything it committed died with the old context, so stop here, while that
    //context is still open and the retraction can still reach what was queued.
    cleanup.push(
      AudioProvider.onContextTeardown(() => {
        if (playbackActive || transport.isRunning) void togglePlay(false);
      })
    );
    const asksBeforeUnload = !inPreview && window.location.hostname !== 'localhost';
    if (asksBeforeUnload) {
      window.addEventListener('beforeunload', handleUnload);
    }
    return () => {
      mounted = false;
      endAllSustainRecordings();
      //a hold clock left counting into an unmounted composer would open a popover on a song nobody
      //is looking at any more
      abandonNoteHolds();
      AudioProvider.clear();
      layers.forEach((instrument) => instrument.dispose());
      broadcastChannel?.close?.();
      isPlaying = false;
      playbackStarting = false;
      playbackStartGeneration++;
      //not the full stop path (the instruments were just disposed — there is nothing left to
      //cancel or release), but the transport's pending worker-timer wake survives unmount on
      //its own, and anything awaiting the play-run promise needs it settled so its !mounted
      //bail can run
      transport.stop();
      playbackEnded?.resolve();
      playbackEnded = null;
      cleanup.forEach((dispose) => dispose());
      KeyboardProvider.unregisterById('composer');
      //the tempo-changer digits register under their own id — unregistering only 'composer'
      //left one live handler set per mount, and they now share the page with held notes
      KeyboardProvider.unregisterById('composer_keyboard');
      MIDIProvider.removeListener(handleMidi);
      MIDIProvider.removeInputsListener(handleMidiInputsChange);
      if (asksBeforeUnload) {
        window.removeEventListener('beforeunload', handleUnload);
      }
    };
  });

  async function init(loadedSettings: ComposerSettingsDataType) {
    // Mount-time song loading owns only the original seed song object. The importer and song menu
    // are already usable while the initial instrument or IndexedDB request is pending; if either
    // has installed a newer working song, this delayed route load must not replace it afterward.
    const initialSong = song;
    await syncInstruments();
    //the teardown above is synchronous, so an unmount during that await would run BEFORE these
    //registrations and leave both listeners behind — one live set per fast mount/unmount
    if (!mounted) return;
    AudioProvider.setReverb(loadedSettings.reverb.value);
    MIDIProvider.addListener(handleMidi);
    MIDIProvider.addInputsListener(handleMidiInputsChange);
    game.composer.tempoChangers.forEach((tempoChanger, i) => {
      KeyboardProvider.registerNumber(
        (i + 1) as KeyboardNumber,
        () => handleTempoChanger(tempoChanger),
        { id: 'composer_keyboard' }
      );
    });
    try {
      if (!songId) return;
      if (music.on) return await openStoredSong(songId, () => song === initialSong);
      const loadedSong = await songService.getSongById(songId);
      if (!loadedSong || song !== initialSong) return;
      loadSong(loadedSong);
    } catch (e) {
      console.error('Error loading song');
      console.error(e);
    }
  }

  const handleKeyboardShortcut: ShortcutListener<'keyboard'> = ({ shortcut, code, event }) => {
    if (event.repeat) return;
    const shouldEditKeyboard = isPlaying || event.shiftKey;
    if (shouldEditKeyboard) {
      const note = currentInstrument.getNoteFromCode(shortcut.name);
      if (note === null) return;
      //the PHYSICAL key holds the note, not the shortcut name, so a keyboard LAYOUT change
      //mid-hold cannot orphan the release (KeyboardEvent.code is layout-independent). Rebinding
      //the key itself mid-hold still can: the key-up half only fires for keys that are bound.
      if (startSustainRecording(holderToken('keyboard', code), note.numberAt(layerPitch))) return;
      //WHILE PLAYING NOTHING CHANGED (user decision 2026-08-22): a key that records no sustain -
      //a non-sustaining instrument, a covered button - is still an immediate toggle, because
      //playing is performing and a performance has no long press to wait for.
      if (isPlaying) return toggleNoteImmediate(note);
      beginNoteHold(holderToken('keyboard', code), note);
    }
  };

  /**
   * Key-up half of hold-to-sustain, and of the stopped-song press machine below. Deliberately NOT
   * gated on `isPlaying || shiftKey` the way the down half is: that gate can flip while a key is
   * down (playback ends under a held key, shift is let go before the note is), and both halves
   * below no-op for a key that is holding nothing.
   */
  const handleKeyboardRelease: ShortcutListener<'keyboard'> = ({ code }) => {
    endSustainRecording(holderToken('keyboard', code));
    endNoteHold(holderToken('keyboard', code));
  };

  // ── the KEYLESS surfaces' own press machine, WHILE STOPPED (user decisions 2026-08-22) ─────────
  // A physical note key and an incoming MIDI note run the pointer's machine exactly
  // (beginNotePress/endNotePress/openDurationPopover), so all three surfaces are one gesture with
  // three input devices: a missing note is added at the DOWN edge, and holding for
  // COMPOSER_LONG_PRESS_MS opens the duration popover - after which the key is a Duration Hold like
  // any other, and every column the selection moves through grows the span (CONTEXT.md: Duration
  // Hold).
  //
  // WHERE THE REMOVAL LANDS IS THE INSTRUMENT'S TO SAY (user revision 2026-08-27). It waits for the
  // UP edge (short press = remove) only where a hold can become a Duration Hold, which is exactly
  // the instruments that can sustain: deleting the note at the down edge would leave that hold with
  // nothing left to edit. Everywhere else the tap is WHOLE AT THE DOWN EDGE - the delay bought
  // nothing there, since openDurationPopover refuses a non-sustaining instrument outright - and such
  // a press leaves no record behind at all, so the release is a no-op by construction rather than by
  // a branch. Capability from the config (`layers[layer].supportsSustain`, the very flag the popover
  // gates on) and never from which game is loaded.
  //
  // MIDI JOINED IN THE SAME PASS (superseding "MIDI stays an instant toggle"): the zen keyboard now
  // broadcasts real note-down/up over the wire (MIDIProvider.broadcastNoteDown/Up), so genuine hold
  // LENGTHS arrive from a controller and a note-on is no longer a click that happens to have an end.
  //
  // "HOLD" HERE IS THE PRESS THAT IS STILL DOWN and not the VSRG mechanic (CONTEXT.md warns off the
  // word for that reason) - it is what MAY become a Duration Hold, and does once the clock fires.
  //
  // KEYED BY HOLDER TOKEN, the same currency the sustain registry uses (HeldNoteRegistry): `k:KeyD`
  // for a physical key - the PHYSICAL key, so a layout change mid-hold cannot orphan the release -
  // and `m:60:0` for one MIDI note on one preset slot, which is what lets a device hold several
  // notes at once and two slots on one note be two independent holds. Several holders can resolve to
  // the same Note Number, which the id-keyed notePresses map then collapses into the one press it
  // always was.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- input-gesture bookkeeping, never read from the template
  const noteHolds = new Map<string, { id: number; longPress: ReturnType<typeof setTimeout> }>();

  function beginNoteHold(holder: string, note: ObservableNote) {
    //DUPLICATE-DOWN GUARD - an OS auto-repeat stream (belt to createKeyboardListener's own
    //`event.repeat` brace) or a controller re-sending a note-on it never released: either would
    //re-arm the clock below and never let it fire. The same rule HeldNoteRegistry.press applies.
    if (noteHolds.has(holder)) return;
    const id = numberOfNote(note);
    beginNotePress(id);
    noteHolds.set(holder, {
      id,
      //THE SAME CLOCK the on-screen key runs (ComposerNote.startLongPress) and the canvas runs
      //(ComposerRenderer.proLongPressTimeout) - spec §12's one threshold, third and fourth surface.
      //The anchor is resolved when it FIRES rather than now, because where that note is on screen
      //(which key, and whether the Pro View's keyboard sheet is even up) can change meanwhile.
      //
      //THE RECORD OUTLIVES ITS OWN TIMER: the key is still down when this fires, and it is that
      //record which makes the release below end both the press and the Duration Hold. Clearing an
      //already-fired timeout is a no-op, so the release needs no branch for the two cases.
      longPress: setTimeout(
        () => openDurationPopover(id, keylessNoteAnchor(note, id)),
        COMPOSER_LONG_PRESS_MS
      ),
    });
  }

  function endNoteHold(holder: string) {
    const hold = noteHolds.get(holder);
    if (!hold) return;
    noteHolds.delete(holder);
    clearTimeout(hold.longPress);
    endNotePress(hold.id);
  }

  /**
   * An UP edge that will never arrive: alt-tab, the tab going hidden, iOS bfcache, or - for the
   * `'midi'` source - the device itself vanishing mid-hold, which owes us no note-off. The same
   * guards the sustain recordings take, and this ABANDONS rather than releases: an interrupted
   * gesture is not a short press, so it must not delete the note the down edge added. What it does
   * end is the hold clock and any Duration Hold those holders were running, neither of which may
   * outlive a hand (or a cable) that is no longer there.
   */
  function abandonNoteHolds(source?: HeldSource) {
    //`holderToken(source, '')` is that source's own prefix - the tokens' one spelling, rather than a
    //second copy of 'm:' here (see HeldNoteRegistry)
    const prefix = source ? holderToken(source, '') : '';
    for (const [holder, hold] of noteHolds) {
      if (!holder.startsWith(prefix)) continue;
      clearTimeout(hold.longPress);
      if (durationPopover?.id === hold.id) durationPopover.holdActive = false;
      noteHolds.delete(holder);
    }
  }

  /**
   * WHICH PHYSICAL KEYS ARE CURRENTLY HOLDING A NOTE, and therefore step aside when a composer
   * shortcut combo is matched (KeybindsStore's KeyComboOptions, user revision 2026-08-22).
   *
   * BOTH REGISTRIES, because a key holds a note in two different ways depending on the transport:
   * stopped it is a press in `noteHolds` above, playing it is a sustain being recorded. The
   * annoyance it fixes is the same in both - a held letter key used to poison every combo, so
   * `a`/`d` could not step a column while one was down, which is the very thing a Duration Hold
   * wants (CONTEXT.md).
   *
   * Only the `'keyboard'` source: a MIDI or pointer holder is not a key code and could only ever
   * make a combo transparent by accident.
   */
  function heldNoteKeyCodes(): ReadonlySet<string> {
    const prefix = holderToken('keyboard', '');
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local set, rebuilt per keydown
    const codes = new Set<string>();
    for (const holder of noteHolds.keys()) {
      if (holder.startsWith(prefix)) codes.add(holder.slice(prefix.length));
    }
    for (const { holder } of sustainRecordings.entriesOfSource('keyboard')) {
      codes.add(holder.slice(prefix.length));
    }
    return codes;
  }

  /**
   * WHAT A POPOVER OPENED FROM A KEY WITH NO ELEMENT OF ITS OWN IS ANCHORED TO - a physical note key
   * or an incoming MIDI note - in the order the user's eye would look for it:
   *  1. THE ON-SCREEN KEY for that note, when it is actually on screen - the same live element a
   *     pointer hold anchors to (ComposerPopoverAnchor), so the popover stands over the key the
   *     letter on the keycap names. Only when it is VISIBLE: in the Pro View the keyboard is a
   *     bottom sheet that spends most of its life translated off the bottom of the window, and a
   *     popover anchored to it would be placed off-screen too.
   *  2. THE CELL on the Pro View canvas, which is where that note IS when the sheet is down - the
   *     canvas' own rect, the same one a hold on the cell would have produced.
   *  3. FAILING BOTH, the middle of the window. Neither a key nor a MIDI note has a position of its
   *     own to fall back to, and a popover the user cannot see is worse than one that is merely not
   *     pointing at anything.
   */
  function keylessNoteAnchor(note: ObservableNote, id: number): ComposerPopoverAnchor {
    const element = noteElements.get(note);
    if (element) {
      const rect = element.getBoundingClientRect();
      const onScreen = rect.width > 0 && rect.top >= 0 && rect.top <= window.innerHeight;
      if (onScreen) return { element };
    }
    const startColumn =
      song.getSpanCovering(song.selected, layer, id)?.startColumn ?? song.selected;
    const cell = canvasMeasures?.proCellRect(startColumn, id) ?? null;
    if (cell) return { rect: cell };
    return {
      rect: { x: window.innerWidth / 2, y: window.innerHeight * 0.7, width: 0, height: 0 },
    };
  }

  /**
   * The on-screen keyboard's key elements, published by ComposerNote as it mounts and withdrawn as
   * it goes. It exists for one caller - physicalKeyAnchor above - and it is a registry rather than a
   * DOM query because the keys are drawn by the game's Shape (ShapeKeyboard), which owns their
   * markup and their order; a `querySelector` into it would be this file's second, silent opinion
   * about a structure it does not own.
   *
   * Keyed by the NOTE OBJECT, which is the one identity that survives everything that can move
   * underneath it: the Basepoint changes what number a key sounds and an instrument swap replaces
   * the whole list, and in both cases these are the very objects the keyboard was built from.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a DOM-node side table, never read from the template
  const noteElements = new Map<ObservableNote, HTMLElement>();

  function registerNoteElement(note: ObservableNote, element: HTMLElement | null) {
    if (element) noteElements.set(note, element);
    else noteElements.delete(note);
  }

  /** A MIDI device appearing or vanishing mid-hold owes us no note-off — release only ITS notes. */
  function handleMidiInputsChange() {
    for (const { holder } of sustainRecordings.entriesOfSource('midi')) endSustainRecording(holder);
    //...and, while stopped, its press gestures - a clock counting down for a controller that is no
    //longer on the wire, and any Duration Hold it was running (see abandonNoteHolds)
    abandonNoteHolds('midi');
  }

  const handleShortcut: ShortcutListener<'composer'> = ({ shortcut, event }) => {
    const wasPlaying = playbackActive;
    const { name } = shortcut;
    if (name === 'next_column' && !wasPlaying) selectColumn(song.selected + 1);
    if (name === 'previous_column' && !wasPlaying) selectColumn(song.selected - 1);
    if (name === 'remove_column' && !wasPlaying) removeColumns(1, song.selected);
    if (name === 'add_column' && !wasPlaying) addColumns(1, song.selected);
    if (name === 'previous_layer') {
      const previousLayer = layer - 1;
      if (previousLayer >= 0) changeLayer(previousLayer);
    }
    if (name === 'next_layer') {
      const nextLayer = layer + 1;
      if (nextLayer < layers.length) changeLayer(nextLayer);
    }
    //THE KEYBOARD SHEET, and only where there is one: in the Compressed View the keyboard is simply
    //the bottom of the page and this flag reaches no rule at all (see its declaration). The sheet is
    //held up for the length of a recording whatever this says, so a press during one is inert by
    //construction rather than by a guard here.
    //...and not while the tools hold the bottom of the window (keyboardSheetRaised): the flip
    //would change nothing visible now and spring a surprise state on the tools' close instead
    if (name === 'toggle_keyboard' && proView && !isToolsVisible) keyboardRaised = !keyboardRaised;
    //UNDO/REDO (ADR-0013), and they run DURING PLAYBACK like every other edit - no `wasPlaying`
    //guard above them. preventDefault because the browser's own undo stack is still aimed at the
    //last text field this surface wrote into (the bpm box, the song name): without it Ctrl+Z can
    //walk the song AND retype a settings field the user left minutes ago.
    if (name === 'undo') {
      event.preventDefault();
      undo();
    }
    if (name === 'redo') {
      event.preventDefault();
      redo();
    }
    if (name === 'toggle_play') {
      if (event.repeat) return;
      if ((event.target as HTMLElement | null)?.tagName === 'BUTTON') {
        (event.target as HTMLElement | null)?.blur();
      }
      event.preventDefault();
      togglePlay();
      syncTabsPlaying(!wasPlaying);
    }
  };

  /**
   * Tells the other composer tabs to play or stop with this one (the Sync tabs setting). The
   * shortcut used to send the opposite of what this tab did, so stopping here started the others.
   */
  function syncTabsPlaying(playing: boolean) {
    if (settings.syncTabs.value) broadcastChannel?.postMessage?.(playing ? 'play' : 'stop');
  }

  function handleUnload(event: BeforeUnloadEvent) {
    // Leaving was asked about already, through the leave handler (a newer version loaded at a
    // change of page, src/routes/+layout.svelte).
    if (navigationGuard.unloadApproved) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function handleAutoSave() {
    //ADR-0006 resync-on-mutation, at the note-edit funnel: every editing path that changes what
    //playback would sound lands here right after its mutation — click add/remove, popover span
    //edits, column add/remove, tempo changers, sustain-recording note-add and release. For the
    //two sustain-recording paths the future columns are unchanged, so the resync is a harmless
    //no-op recommit — cheap, and simpler than exempting them.
    resyncPlayback();
    countActivity();
  }

  /**
   * The autosave half of the funnel on its own, for the paths that own their resync: undo and redo
   * force a re-anchor (ADR-0006) and would otherwise retract and recommit the same window twice for
   * one walk. It counts EDITING ACTIVITY and not dirtiness (see `changes`) — an undo is activity
   * even though it moves the song back toward the file.
   */
  function countActivity() {
    changes++;
    if (!suppressAutoSave && changes > 5 && autoSaves()) {
      updateSong(song, null);
    }
  }

  /**
   * Whether autosave looks after the open song: the setting is on AND the song is already in the
   * library. One that is not - a new Untitled song, a MIDI preview, a recorded song opened as
   * "- Composed" - can only be saved by naming it, so it is never saved unasked: editing leaves it
   * be, and leaving, loading and exporting ask about it as they would with the setting off, "Don't
   * save" included. Asking for the name straight away instead would leave a cancel nowhere to go
   * but back to the page.
   */
  function autoSaves(): boolean {
    return settings.autosave.value && song.id !== null && song.name !== 'Untitled';
  }

  function handleMidi([eventType, note, velocity]: MIDIEvent) {
    if (!mounted) return;
    //note-off, or the running-status alias for it (note-on at velocity 0). The note itself is
    //not re-resolved: the holder token carries which press this ends, so an instrument swapped
    //mid-hold still releases the note that was actually pressed. (The SLOT still comes from the
    //live preset, so a preset edited mid-hold could still orphan a hold — only reachable from
    //the keybinds page, which unmounts this surface.)
    if (MIDIProvider.isNoteRelease(eventType, velocity)) {
      MIDIProvider.getNotesOfMIDIevent(note).forEach((keyboardNote) => {
        const holder = midiHolderToken(note, keyboardNote.index);
        endSustainRecording(holder);
        //...and the stopped song's UP EDGE (user revision 2026-08-22): on a sustaining instrument
        //the short press that removes a note it found, and the end of a Duration Hold - on a
        //non-sustaining one the down edge already did the whole toggle, so this only clears the
        //hold's clock. One of the two registries is always empty here - a press is either recording
        //or editing - so both are told and each ignores a holder it never had.
        endNoteHold(holder);
      });
      return;
    }
    if (MIDIProvider.isDown(eventType) && velocity !== 0) {
      composerUsage.midiNote();
      const keyboardNotes = MIDIProvider.getNotesOfMIDIevent(note);
      keyboardNotes.forEach((keyboardNote) => {
        //a MIDI preset slot addresses a BUTTON of the current instrument (persisted settings,
        //still Button-keyed by design); a preset can outlive a shorter instrument's note list,
        //so resolve the note object here and hand THAT on - never the raw slot number
        const pressed = currentInstrument.notes[keyboardNote.index];
        if (!pressed) return;
        const holder = midiHolderToken(note, keyboardNote.index);
        if (startSustainRecording(holder, pressed.numberAt(layerPitch))) return;
        //WHILE PLAYING NOTHING CHANGED: a note-on that records no sustain (a non-sustaining
        //instrument, a covered button) is still an immediate toggle, because playing is performing.
        if (isPlaying) return toggleNoteImmediate(pressed);
        //STOPPED, a MIDI key is a PRESS like any other (user revision 2026-08-22): on a sustaining
        //instrument it adds the note it finds missing now and defers the removal to the note-off
        //above, so a hold in between can open the duration popover; on a non-sustaining one the
        //press machine toggles whole at this down edge (see beginNotePress). The zen keyboard
        //broadcasting real note-down/up over the wire is what makes a MIDI note's LENGTH mean
        //something to reach for.
        beginNoteHold(holder, pressed);
      });
      const shortcut = MIDIProvider.settings.shortcuts.find((e) => e.midi === note);
      if (!shortcut) return;
      composerUsage.midiShortcut();
      switch (shortcut.type) {
        case 'toggle_play':
          togglePlay();
          break;
        case 'next_column':
          selectColumn(song.selected + 1);
          break;
        case 'previous_column':
          selectColumn(song.selected - 1);
          break;
        case 'add_column':
          addColumns(1, song.selected);
          break;
        case 'remove_column':
          removeColumns(1, song.selected);
          break;
        case 'change_layer': {
          let nextLayer = layer + 1;
          if (nextLayer >= layers.length) nextLayer = 0;
          changeLayer(nextLayer);
          break;
        }
        //ADR-0013. Reached from a note-on like every shortcut here, so the settle block inside the
        //walk is what stops the press this very event started from writing into the restored graph.
        case 'undo':
          undo();
          break;
        case 'redo':
          redo();
          break;
        default:
          break;
      }
    }
  }

  function updateSettings(override?: ComposerSettingsDataType) {
    settingsService.updateComposerSettings(override !== undefined ? override : settings);
  }

  function handleSettingChange({ data, key }: SettingUpdate) {
    if (songLocked && data.songSetting) return;
    //read BEFORE the write below: a pitch setting that names the Basepoint the song already has is
    //not an edit, and changeBasepoint's own no-op path would publish and record nothing anyway -
    //but the two branches at the bottom of this function still need to know which happened
    const previousPitch = song.pitch;
    const pitchChanged = key === 'pitch' && data.value !== previousPitch;
    // @ts-expect-error SettingUpdateKey spans all 4 settings families; narrower here by design
    settings[key] = { ...settings[key], value: data.value };
    if (data.songSetting) {
      // BY NAME, not through the `song[key] = data.value` this used to be (ADR-0013): a dynamic
      // write is an edit the song cannot record and a reader of either file cannot find. The
      // composer settings carrying the flag are exactly bpm, pitch and reverb, so a FOURTH one
      // needs a method on the song and a branch here - it is otherwise dropped silently.
      // `pitch` is absent on purpose - moving the Basepoint also rewrites the notes, so it is
      // changeBasepoint's single call below rather than a field write here.
      if (key === 'bpm') song.setBpm(data.value as number);
      else if (key === 'reverb') song.setReverb(data.value as boolean);
    }
    if (key === 'reverb') {
      AudioProvider.setReverb(data.value as boolean);
    }
    //ADR-0007: the song's Basepoint is part of every number its notes store, so moving it REWRITES
    //them — every track that follows the song (a track with its own override keeps its effective
    //Basepoint, so its notes must not move). ONE call for both halves: the method writes the field
    //and rewrites the notes, reading the old end off the song itself (ADR-0013).
    //
    //...which makes it a NOTE EDIT, so it rides the note-edit funnel rather than resyncing on its
    //own (ADR-0006). Dirtiness is the song's own Step to record now (ADR-0013) - what the funnel
    //still owes this path is the resync and the autosave cadence.
    if (pitchChanged) {
      song.changeBasepoint('song', data.value as Pitch);
      handleAutoSave();
      emit('composer.pitch.changed', { detail: eventWord(String(data.value)) });
    } else if (key === 'bpm' || key === 'pitch') {
      //ADR-0006 resync-on-mutation: bpm re-times every uncommitted boundary, so it retracts and
      //recommits the window (a pitch key that changed nothing lands here too, and recommitting an
      //unchanged window is the harmless half of the same rule). Reverb is a live node the committed
      //audio already flows through, and per-layer volume (see changeVolume) is a live gain for the
      //same reason — neither changes what should be committed, so neither resyncs.
      resyncPlayback();
    }
    if (key === 'bpm') composerUsage.bpmChanged(Number(data.value));
    if (key === 'proView') emit('composer.proview.toggled', { value: data.value ? 1 : 0 });
    updateSettings();
  }

  function addInstrument() {
    if (songLocked) return;
    if (song.instruments.length >= NoteLayer.MAX_LAYERS)
      return logger.error(
        t('toast:too_many_layers'),
        t('composer:cant_add_more_than_n_layers', { max_layers: NoteLayer.MAX_LAYERS })
      );
    song.addInstrument(game.instruments.list[0]);
    syncInstruments(song);
    emit('composer.layer.added', { value: song.instruments.length });
  }

  /**
   * The layer panel's Delete layer. NO CONFIRM since ADR-0013: the question existed because losing
   * a layer's notes was irreversible, and one Ctrl+Z now brings the roster entry and every note of
   * it back. The `songLocked` and last-layer guards are what remain, and neither is a question.
   */
  function removeInstrument(index: number) {
    if (songLocked) return;
    if (layers.length <= 1) return logger.warn(t('composer:cant_remove_all_layers'));
    song.removeInstrument(index);
    syncInstruments(song);
    layer = Math.max(0, index - 1);
    emit('composer.layer.removed', { value: song.instruments.length });
  }

  /**
   * The layer panel's Merge up / Merge down: fold the selected layer's notes into its neighbour and
   * retire the layer. Its confirm went the way removeInstrument's did (ADR-0013) - the merge is one
   * Undo Step, notes, roster and all.
   */
  function mergeLayer(direction: 1 | -1) {
    if (songLocked) return;
    const target = layer + direction;
    if (target < 0 || target > song.instruments.length - 1) return;
    song.mergeTrackInto(layer, target);
    // BEFORE the funnel below: the roster shrank, so the engine list has to be re-requested for the
    // notes' new track indexes to address the right instruments. Slots whose instrument actually
    // changed settle on the synchronizer's own resync (onSynced), the same second pass an
    // instrument swap made from this panel relies on.
    syncInstruments(song);
    // merging UP moves the selection to the destination above; merging DOWN leaves it where it is,
    // because removing this layer slides the destination down into the index it already sits at
    if (direction === -1) layer = target;
    // the note-edit funnel, as every path that changes what playback would sound: the ADR-0006
    // resync plus the autosave cadence
    handleAutoSave();
    emit('composer.layer.merged', {
      detail: direction === -1 ? 'up' : 'down',
      value: song.instruments.length,
    });
  }

  function editInstrument(instrument: InstrumentData, index: number) {
    if (songLocked) return;
    // setInstrument clones and REPLACES the array entry. That fresh identity is load-bearing:
    // InstrumentControls renders a keyed {#each} over the roster, so an in-place field edit would
    // leave the layer panel showing the old name/colour/visibility. Do not "optimise" it away.
    //
    // ADR-0007: it is also where the two NOTE rewrites live — an instrument swap (button-preserving
    // through nominal correspondence) and a per-layer Basepoint override change (the interval).
    // Both ride the one Step setInstrument records, roster entry and rewritten notes together.
    //
    // THROUGH THE PICK SESSION, which is setInstrument for every edit but a run of instrument picks:
    // a pick that follows another one on this layer undoes it first and swaps from the original.
    const before = song.instruments[index];
    instrumentPicks.apply(song, index, instrument);
    for (const [name, value] of layerSwitchEvents(before, instrument)) emit(name, { value });
    //THE NOTE-EDIT FUNNEL, not a bare resync: everything the popup writes is part of the saved song
    //(name, Basepoint override, volume, mute, alias, icon, visibility), and a swap or an override
    //change rewrites the track's notes as well.
    //It carries the ADR-0006 resync with it: this is where mute and the per-layer pitch override
    //land, and both change what committed audio should contain, synchronously — playSound reads the
    //roster entry just written. A NAME change resyncs a second time from syncInstruments, once the
    //replacement instrument exists.
    handleAutoSave();
    syncInstruments(song);
  }

  /**
   * THE LAYER SETTINGS POPUP'S CONTINUOUS INPUTS (design §5), the second gesture on this surface
   * that spans time rather than one call: its volume slider and alias field emit one
   * `onInstrumentChange` per tick and every one of them is a whole `setInstrument` Step. One drag
   * would land ~125 of them - half the cap, so two drags evict the session's real edits and strand
   * the Savepoint - so the popup brackets the gesture and it collapses into one Step, the same way the
   * Duration Hold's does.
   *
   * The depth check is the composer answering what the container cannot see, exactly as
   * dismissDurationPopover's is: a song install swaps the history out from under an open popup.
   */
  function beginInstrumentEditGroup() {
    history.beginGroup();
  }

  function endInstrumentEditGroup() {
    if (history.groupDepth > 0) history.endGroup();
  }

  function syncInstruments(songToSync: ComposedSong = song) {
    return instrumentSynchronizer.sync(songToSync.instruments);
  }

  function changeVolume(obj: SettingVolumeUpdate) {
    const layerIndex = Number(obj.key.split('layer')[1]) - 1;
    // @ts-expect-error SettingUpdateKey spans all 4 settings families; narrower here by design
    settings[obj.key] = { ...settings[obj.key], volume: obj.value };
    layers[layerIndex].changeVolume(obj.value);
    updateSettings();
  }

  /**
   * Sound one NOTE ID on a track: immediately when `at` is omitted (previews, live entry), or
   * committed at the ABSOLUTE AudioContext time `at` — the engine speaks audio-clock time end
   * to end, never relative delays (ADR-0006). Every caller already holds a number — song
   * notes store them, and the keyboard's note answers `numberAt(pitch)` — so nothing here
   * resolves a Button any more (ADR-0005 §4 / ADR-0007: the engine's public API is
   * number-keyed). A number the track's instrument cannot voice at its Basepoint is STRANDED
   * there and stays silent, which is why the lookup below is still a guard.
   */
  function playSound(
    layer: number,
    number: number,
    at?: number,
    durationMs?: number,
    skipMs?: number
  ) {
    const instrument = layers[layer];
    const instrumentData = song.instruments[layer];
    if (!instrument || !instrumentData) return;
    //one gate for both callers, so a live preview on a layer outside the solo set is as silent as
    //one on a muted layer - the rule belongs to the track, not to the path the sound came from
    if (!isTrackAudible(song.instruments, layer)) return;
    const pitch = instrumentData.pitch || song.pitch;
    if (instrument.getNoteByNumber(number, pitch) === null) return;
    if (durationMs !== undefined && instrument.supportsSustain) {
      //spanned note on a sustaining instrument: hold for its musical length, then release
      instrument.pressNote(number, pitch, { at, durationMs, skipMs });
    } else {
      //on sustaining instruments play() IS the tap (minLength + release inside the
      //Instrument) — previews, span-1 columns and non-sustaining one-shots all land here
      instrument.play(number, pitch, at);
    }
  }

  /**
   * The one sound that IGNORES Mute/Solo: an audition (CONTEXT.md) exists to answer "what is on
   * this track here", and a muted track is exactly the one that question gets asked about — a
   * silent answer would be indistinguishable from an empty column. Everything else playSound
   * guards is kept, in particular the getNoteByNumber null-check: a note stranded outside this
   * instrument's range has nothing to sound and must stay silent here too.
   */
  function playAuditionSound(layer: number, number: number) {
    const instrument = layers[layer];
    const instrumentData = song.instruments[layer];
    if (!instrument || !instrumentData) return;
    const pitch = instrumentData.pitch || song.pitch;
    if (instrument.getNoteByNumber(number, pitch) === null) return;
    instrument.play(number, pitch);
  }

  /**
   * Sound what the given track plays in the column the user is standing on — the layer half of
   * the preview selectColumn gives a browsed column, so that walking the layers is as audible as
   * walking the columns. Taps only: sounding spans at length is playback's business.
   *
   * Silent while the song is playing, for the same reason the column preview is: the transport
   * owns the ear then, and a layer switch mid-playback would fire a chord over it.
   */
  function auditionLayer(layerToAudition: number) {
    if (playbackActive || transport.isRunning) return;
    song.selectedColumn.notes.forEach((note) => {
      if (note.trackIndex !== layerToAudition) return;
      playAuditionSound(note.trackIndex, note.id);
    });
  }

  /**
   * Attack a note and LEAVE IT SOUNDING until releaseNote — the live half of sustain recording.
   * Same guards as playSound, but no durationMs and no `at`: only the no-durationMs press is
   * registered in the instrument's heldVoices, so it is the only one a release can ever reach —
   * and a live press is a held voice sounding NOW, never committed into the future, so there is
   * no scheduled start for its release to race.
   */
  function playHeldSound(layer: number, number: number) {
    const instrument = layers[layer];
    const instrumentData = song.instruments[layer];
    if (!instrument || !instrumentData) return;
    if (!isTrackAudible(song.instruments, layer)) return;
    const pitch = instrumentData.pitch || song.pitch;
    if (instrument.getNoteByNumber(number, pitch) === null) return;
    instrument.pressNote(number, pitch);
  }

  /**
   * Real length in ms of columns [from, to): the song's own boundary grid (ADR-0008), which is
   * the difference of two rounded cumulative onsets rather than a sum of rounded columns. The
   * transport's running sum of consecutive calls therefore telescopes back onto the very times
   * song.toRecordedSong() writes — what plays and what exports cannot drift apart.
   */
  function columnsDurationMs(from: number, to: number): number {
    return song.columnsDurationMs(from, to);
  }

  // ── playback transport (ADR-0006: one clock, two meanings of "ahead") ──────────────────────
  // All playback timing lives on the AudioContext clock. The transport advances the sounding
  // cursor on it and commits column audio ahead on it, and every cancel sweep below reads the
  // SAME clock, so "what is committed" and "what is retractable" can never disagree about now.
  const clock = { now: () => AudioProvider.getAudioContext().currentTime };
  const transport = new ComposerTransport(clock, {
    columnDurationMs: (i) => columnsDurationMs(i, i + 1),
    columnCount: () => song.columns.length,
    // Sound column `index`'s notes, committed at the absolute audio time the transport's grid
    // assigned it. Commits only happen while the transport runs, so "am I playing" is implicit
    // here; a commit is the SONG sounding, never a browse's preview, so spanned notes always
    // carry their real length.
    commitColumn: (index, atAudioTime) => {
      song.columns[index]?.notes.forEach((note) => {
        playSound(
          note.trackIndex,
          note.id,
          atAudioTime,
          note.span > 1 ? columnsDurationMs(index, index + note.span) : undefined
        );
      });
    },
    // The sounding cursor entered `index`: move the selection with it (ignoreAudio — this
    // column's audio was committed up to a horizon ago), then let held sustains re-quantize
    // against the column the playhead has now actually reached.
    onSounding: (index, atAudioTime) => {
      publishPlaybackColumnStart(atAudioTime);
      selectColumn(index, true, false, true);
      advanceSustainRecordings();
    },
    // The audio-true end of the song: the last column has fully elapsed at the ear. The stop
    // path runs with an empty committed window left to cancel, and resolves the play-run
    // promise togglePlay handed out.
    onFinished: () => {
      togglePlay(false);
    },
  });

  /**
   * Retract every committed-but-unstarted event, on every layer, from this instant on. The
   * transport never touches audio (its contract), so each path that abandons the committed
   * window — stop, a jump's re-anchor, resyncPlayback — must run this sweep itself, and FIRST:
   * resync()/anchor() rebuild the window immediately, and anything not cancelled before that
   * would sound twice.
   */
  function resyncAudioCancel() {
    const now = clock.now();
    layers.forEach((instrument) => instrument?.cancelScheduledAfter(now));
  }

  /** Convert one absolute AudioContext timestamp to the renderer's performance.now() domain. */
  function publishPlaybackColumnStart(atAudioTime: number, newAnchor = false) {
    playbackColumnStartMs = performance.now() + (atAudioTime - clock.now()) * 1000;
    if (newAnchor) playbackAnchorGeneration++;
  }

  /**
   * Anchor both audio and visuals on the selected model column. Audio owns the exact timestamp;
   * reading it back avoids even a small second clock.now() skew between transport and renderer.
   */
  function anchorPlayback(index: number, margin = TRANSPORT_START_MARGIN_S): boolean {
    transport.anchor(index, margin);
    const startAt = transport.currentColumnStartTime;
    if (!transport.isRunning || startAt === null) return false;
    publishPlaybackColumnStart(startAt, true);
    pressSpansCoveringStart(startAt);
    return true;
  }

  /**
   * ADR-0006 "resync on mutation": any change to what-should-sound cancels the committed
   * window and recommits it from the sounding column with fresh durations. This is what makes
   * the ~1 s horizon free — in-window audio is never stale, so the window is indistinguishable
   * from a 0 ms one at the ear. No-op while stopped: there is no committed window to rebuild.
   */
  function resyncPlayback(forceReanchor = false) {
    if (!transport.isRunning) return;
    resyncAudioCancel();

    // Some model mutations (delete/restore in particular) move or replace selected behind this
    // component's back. A resync preserves the transport cursor, so reconcile explicitly instead
    // of letting the next sounding callback snap the UI back to the abandoned position.
    if (forceReanchor || song.selected !== transport.soundingColumn) {
      if (!anchorPlayback(song.selected)) void togglePlay(false);
      return;
    }

    // Before the start margin elapses, cancellation retracts both the anchor column and any
    // sustain which began earlier but covers it. Transport.resync() restores its own anchor;
    // Composer owns those external covering spans and must restore them at the identical time.
    const restoreCoveringSpan = transport.isCurrentColumnPending;
    transport.resync();
    if (restoreCoveringSpan && transport.isRunning && transport.isCurrentColumnPending) {
      const startAt = transport.currentColumnStartTime;
      if (startAt !== null) pressSpansCoveringStart(startAt);
    }
  }

  /**
   * WHAT THE CANVAS CAN BE ASKED, once its renderer exists (see ComposerCanvas' onCanvasMeasures):
   * one visible column's width, and where a Pro View cell is on screen. Both are read at the instant
   * a duration popover opens and never held onto.
   *
   * A plain `let` and not `$state`: nothing reactive reads it - the two callers are event handlers -
   * and the value is a pair of closures over a renderer instance, which is exactly the kind of thing
   * a deep proxy has no business wrapping. Null before the dynamic pixi import resolves, in the
   * /theme preview, and after the canvas is torn down; every caller has a fallback for that.
   */
  let canvasMeasures: {
    columnWidth: () => number;
    proCellRect: (column: number, number: number) => ScreenRect | null;
  } | null = null;

  // ── note press state machine (spec 2026-08-03 §2 "Composer duration UX") ─────────
  // pointerdown creates a missing note immediately (the common tap feel); removal of an
  // existing note is deferred to the short-press RELEASE so a long-press can open the
  // duration popover without deleting the note first. Buttons covered by an earlier
  // note's span obey the occupancy rule: no new note, long-press edits the covering one.
  // Since 2026-08-22 a PHYSICAL note key runs the same machine while the song is stopped
  // (handleKeyNoteDown), and a held press that opened the popover is a Duration Hold
  // (CONTEXT.md) for as long as it lasts - see `holdActive` below.
  let durationPopover: {
    startColumn: number;
    trackIndex: number;
    id: number;
    /**
     * WHAT THE POPOVER IS POSITIONED AGAINST — the long-pressed keyboard BUTTON, or, since the Pro
     * View's canvas can open the same popover, the screen RECT of the cell that was held (spec §7).
     * See ComposerPopoverAnchor for why the two are different shapes rather than one nullable element.
     */
    anchor: ComposerPopoverAnchor;
    /** Span when the popover opened — the origin the still-held finger's drag is measured from. */
    spanAtOpen: number;
    /** Horizontal travel worth one column, frozen at open time (see holdDragStepPx). */
    dragStepPx: number;
    /**
     * The column selected when the popover opened — the SECOND origin of a Duration Hold
     * (CONTEXT.md), beside `spanAtOpen`. While the opening press is held, every column the selection
     * moves through is a column of span, from whatever moved it: a canvas scroll (either finger), a
     * wheel, the `<` `>` buttons, a shortcut, a Coast. Frozen here so the contribution stays
     * ABSOLUTE (`song.selected − selectedAtOpen`) rather than accumulated, exactly as the drag's is —
     * scrolling three columns out and three back leaves the span it started at.
     */
    selectedAtOpen: number;
    /**
     * WHETHER THE PRESS THAT OPENED THIS IS STILL DOWN (CONTEXT.md: Duration Hold). It is the whole
     * difference between the two lives of this popover: while it is true a column change EDITS the
     * span and dismisses nothing, and once it is false a column change dismisses as it always did,
     * leaving the slider, the steppers and the box for what the hand could not reach.
     *
     * A layer change dismisses in BOTH states — the note this popover names belongs to a track, and
     * a hold cannot follow it to another one.
     */
    holdActive: boolean;
    /**
     * The opening press's last reported horizontal travel, in px from where it began — 0 for a hold
     * with no pointer at all (a physical note key). Kept because the two contributions above are
     * ADDITIVE and either one can move on its own: when the selection moves under a still finger,
     * the span has to be recomputed from the travel that finger had already reported.
     */
    dragDeltaX: number;
  } | null = $state(null);
  // One press record PER BUTTON, not one for the whole keyboard: on touch two notes can be
  // held at once, and on a SUSTAINING track only the ADD half of the gesture runs at pointerdown -
  // removal and long-press are deferred to the release there (see beginNotePress). A single slot let
  // the second pointerdown overwrite the first finger's record, so neither release recognised its
  // own press and tapping two selected notes together deselected NEITHER (one at a time worked,
  // because each down/up pair completed before the next down).
  // ONLY SUSTAINING TRACKS ENTER ANYTHING HERE: elsewhere the tap has already finished at the down
  // edge, so the map is empty for it and every consumer below reads that emptiness as "nothing to
  // do" - the same answer they already give a release whose press was abandoned.
  // Keyed by Note Id, the same currency the three handlers already speak, so the id equality
  // the release used to test by hand is now the map lookup itself. Two fingers on the SAME
  // button still collapse to one record, which is the same single toggle they produced before.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- pointer-gesture bookkeeping, never read from the template
  const notePresses = new Map<
    number,
    { existedAtPress: boolean; coveringStart: number | null; longPressFired: boolean }
  >();

  /**
   * Drop every in-flight press. A record is only meaningful against the column and layer it
   * was taken in - its deferred removal targets `song.selected` and `layer` as they are at
   * RELEASE - so when either moves under a held finger the press is abandoned rather than
   * applied to whatever is now selected. Same dismissal points as durationPopover - including its
   * one exception, a running Duration Hold, which keeps both (see selectColumn) - and the reason a
   * stale record can never be consumed in a context it was not taken in.
   */
  function abandonNotePresses() {
    notePresses.clear();
  }

  // ── live sustain recording (playing + a sustaining track = the keyboard is an instrument) ──
  // Holding a key while the playhead walks records a DURATION: the note keeps sounding and its
  // span is re-quantized from how long the key has actually been down. Every input feeds the
  // same registry - pointer, PC keyboard, MIDI - because the note being held has nothing to do
  // with which device is holding it, and a release must find its note however it was started.
  type SustainRecording = {
    /** Track the key was pressed on: the selected layer can move under a held key. */
    trackIndex: number;
    startColumn: number;
    /**
     * The note object this hold owns. IDENTITY, not coordinates: undo, paste, a column
     * insert/remove or a song load can leave a DIFFERENT note answering the same
     * (column, track, id) address, and setNoteSpan would lengthen that one just as happily.
     */
    note: ColumnNote;
    /** Attack time - the hold clock the span is quantized against (see spanForHeldMs). */
    pressedAt: number;
    /** Whether this hold ever recorded more than its start column (drives autosave + the release). */
    grew: boolean;
  };
  const sustainRecordings = new HeldNoteRegistry<SustainRecording>();

  /**
   * Start recording a held note, or report that this press is an ordinary tap.
   *
   * Capability comes from the instrument config (`supportsSustain`), never from which game is
   * loaded. A button already covered by an earlier span obeys the occupancy rule, and a note
   * that already carries a duration is left alone - re-quantizing it from this press would
   * SHRINK an authored span back to what the finger has held so far.
   */
  function startSustainRecording(holder: string, id: number): boolean {
    // A locked press is still an audition, but it never enters either recording/edit registry.
    if (songLocked) {
      playAuditionSound(layer, id);
      return true;
    }
    if (!isPlaying) return false;
    if (!layers[layer]?.supportsSustain) return false;
    if (sustainRecordings.isHolding(holder)) return true; //auto-repeat / duplicate note-on
    if (song.getSpanCovering(song.selected, layer, id)) return false;
    const startColumn = song.selected;
    let note = song.selectedColumn.findNote(layer, id);
    if (note === null) {
      song.addNoteAt(startColumn, layer, id);
      composerUsage.noteAdded();
      handleAutoSave();
      note = song.columns[startColumn]?.findNote(layer, id) ?? null;
    }
    if (note === null) return false;
    //A note that already carries a duration records too: the hold can only ever LENGTHEN it
    //(see applySustainSpan), so re-playing an authored note over its own column is harmless,
    //while refusing here would drop the press back onto the editing path - which deletes the
    //note on release. Performing over your own long note must never erase it.
    const pressed = sustainRecordings.press(holder, id, {
      trackIndex: layer,
      startColumn,
      note,
      pressedAt: Date.now(),
      grew: false,
    });
    //null means this holder is already holding, which the guard above already returned for
    if (!pressed) return true;
    //only the first holder attacks: a second key on the same note joins the sounding voice
    if (pressed.isFirstHolderOfId) playHeldSound(layer, id);
    return true;
  }

  /**
   * Re-quantize one recording against the clock. Returns 'stale' when the note it owns is no
   * longer the note at its address, which is the signal to end the recording rather than write.
   */
  function applySustainSpan(
    id: number,
    recording: SustainRecording
  ): 'stale' | 'unchanged' | 'grown' {
    const current = song.columns[recording.startColumn]?.findNote(recording.trackIndex, id);
    if (current !== recording.note) return 'stale';
    //never past the playhead: a sustain cannot be recorded into the future
    const held = spanForHeldMs(
      Date.now() - recording.pressedAt,
      song.selected - recording.startColumn + 1,
      (offset) =>
        columnsDurationMs(recording.startColumn + offset, recording.startColumn + offset + 1)
    );
    //A hold only ever LENGTHENS. The quantized value is re-derived from scratch on every tick,
    //so without this floor anything that moves the playhead BACKWARDS under a held key -
    //a wheel-up, a timeline click, a canvas drag, a MIDI previous_column - would shrink the
    //playhead cap and rewrite the note shorter than what was already performed. It is also what
    //makes re-playing an already-spanned note safe.
    //...and never ask for more than the model would grant: setNoteSpan clamps to maxSpanAt but
    //publishes either way, so an unclamped request past a later same-id note would repaint the
    //canvas and invalidate the renderer's caches on every tick of the hold while changing nothing
    const applied = Math.min(
      Math.max(held, current.span),
      song.maxSpanAt(recording.startColumn, recording.trackIndex, id)
    );
    if (applied === current.span) return 'unchanged';
    song.setNoteSpan(recording.startColumn, recording.trackIndex, id, applied);
    if (current.span > 1) recording.grew = true;
    return 'grown';
  }

  /** The playhead moved: every still-held note re-quantizes against how long it has been down. */
  function advanceSustainRecordings() {
    if (songLocked) return;
    for (const { holder, id, meta } of sustainRecordings.entries()) {
      if (applySustainSpan(id, meta) === 'stale') endSustainRecording(holder);
    }
  }

  /** End one hold: final quantization, then the voice stops if this was its last holder. */
  function endSustainRecording(holder: string) {
    const released = sustainRecordings.release(holder);
    if (!released) return;
    const { id, meta, isLastHolderOfId } = released;
    if (!songLocked) applySustainSpan(id, meta);
    if (isLastHolderOfId) layers[meta.trackIndex]?.releaseNote(id);
    //one save per recorded sustain - the per-tick growth deliberately does not count changes
    if (meta.grew && !songLocked) handleAutoSave();
  }

  function endAllSustainRecordings() {
    for (const { holder } of sustainRecordings.entries()) endSustainRecording(holder);
  }

  /**
   * ABANDON every recording instead of ending it: the voices stop, and no final quantization is
   * written. What abandonNotePresses is to the press machine, this is to the recordings - and undo
   * is why it exists (ADR-0013). A hold that quantized on its way out would land a Step of its own
   * an instant before the walk, so Ctrl+Z would undo the sustain nobody meant to edit rather than
   * the edit the user is looking at. The span already performed stays as it stands.
   */
  function abandonSustainRecordings() {
    for (const { holder } of sustainRecordings.entries()) {
      const released = sustainRecordings.release(holder);
      if (!released) continue;
      if (released.isLastHolderOfId) layers[released.meta.trackIndex]?.releaseNote(released.id);
    }
  }

  // Ends every hold when the ground under it moves. Loading or creating a song replaces `song`,
  // and an instrument edit, swap or removal replaces the Instrument a held voice belongs to —
  // all of those write `song`/`layer`/`layers` directly instead of going through changeLayer,
  // so hooking those call sites one by one would keep missing new ones. The note-identity check
  // in applySustainSpan already refuses the WRITE; this is what releases the voice.
  $effect(() => {
    void song;
    void layers[layer];
    return endAllSustainRecordings;
  });

  /**
   * The DISPLAYED track's effective Basepoint — the composer keyboard draws the selected
   * layer's instrument, so this is the Basepoint every press on it enters at and every note's
   * number is read at. Kept as one derived rather than re-spelled per handler: a keyboard
   * resolving at one Basepoint while the canvas resolves at another is the whole class of bug
   * ADR-0007 makes possible.
   */
  const layerPitch = $derived(song.instruments[layer]?.pitch || song.pitch);

  /** What pressing this key STORES and SOUNDS at the current Basepoint (ADR-0007 §4). */
  function numberOfNote(note: ObservableNote): number {
    return note.numberAt(layerPitch);
  }

  function handleClick(note: ObservableNote, pointerId: number) {
    //the clicked button's Note Number on the current layer's instrument - the one currency the
    //song edits below and the audio engine both speak (ADR-0005/ADR-0007)
    const id = numberOfNote(note);
    //while playing on a sustaining track the press is a PERFORMANCE, not an edit: it sounds
    //its own held attack, records its duration, and never deletes on release
    if (startSustainRecording(holderToken('pointer', pointerId), id)) return;
    //A NON-SUSTAINING TRACK WHILE PLAYING falls through to a press that resolves whole at the down
    //edge, which is the same immediate toggle a physical key already makes there
    //(toggleNoteImmediate, "a performance has no long press to wait for") - the two surfaces agree
    //rather than one of them lagging a release behind the other.
    beginNotePress(id);
  }

  /**
   * THE PRESS HALF of the state machine, in Note Numbers and knowing nothing about what pressed:
   * a pointer on a key (handleClick above) and a PHYSICAL note key (handleKeyNoteDown) are the same
   * gesture on the same surface, and the 2026-08-22 decision to give the physical key a long press
   * of its own is only true if it takes this path rather than a parallel one.
   *
   * The note is SOUNDED and, when it is missing, ADDED here - the common tap feel.
   *
   * WHETHER THE REMOVAL WAITS is the instrument's answer, not this function's (user revision
   * 2026-08-27). Removal is the release's ONLY where a hold can become a Duration Hold - a
   * sustaining instrument - because there the popover must find the note still there to edit.
   * On everything else the tap is whole HERE: the delay protected a popover that
   * openDurationPopover's own `supportsSustain` gate would never open, and it made every deselect
   * feel a press behind. Such a press deliberately stores NO record, which is what makes its release
   * a no-op without endNotePress needing to know any of this.
   */
  function beginNotePress(id: number) {
    if (songLocked) {
      playAuditionSound(layer, id);
      return;
    }
    playSound(layer, id);
    const covering = song.getSpanCovering(song.selected, layer, id);
    if (!layers[layer]?.supportsSustain) {
      //THE OCCUPANCY RULE SURVIVES THE SHORTCUT: a covered button is inert on every surface, and
      //a span CAN be sitting on a non-sustaining track - a swap from a sustaining instrument leaves
      //its authored spans behind. Sound only, exactly as the deferred path resolved it on release.
      if (covering) return;
      const pressed = song.selectedColumn.findNote(layer, id);
      if (pressed === null) {
        song.addNoteAt(song.selected, layer, id);
        composerUsage.noteAdded();
      } else song.removeNoteAt(song.selected, layer, id);
      handleAutoSave();
      return;
    }
    if (covering) {
      notePresses.set(id, {
        existedAtPress: false,
        coveringStart: covering.startColumn,
        longPressFired: false,
      });
      return;
    }
    const existing = song.selectedColumn.findNote(layer, id);
    if (existing === null) {
      song.addNoteAt(song.selected, layer, id);
      composerUsage.noteAdded();
      handleAutoSave();
    }
    notePresses.set(id, {
      existedAtPress: existing !== null,
      coveringStart: null,
      longPressFired: false,
    });
  }

  /**
   * THE RELEASE HALF, and the other end of every rule beginNotePress deferred: a short press on a
   * note that already existed REMOVES it, a covered button toggles nothing, and a press whose hold
   * opened the popover edits nothing at all on the way up.
   *
   * ONLY SUSTAINING INSTRUMENTS EVER DEFER ANYTHING TO IT (user revision 2026-08-27) - elsewhere the
   * down edge finished the tap and left no record, so the `!press` return below is the whole of this
   * function for those surfaces. That is by construction: the rule lives in one place, the press
   * half, and this half stays the same code for every instrument.
   *
   * It is also where a Duration Hold ENDS for the two surfaces that own a press record (a keyboard
   * key and a physical note key) - the canvas has none and reports its own release through
   * handleProCellLongPressEnd. Cleared BEFORE the record is looked up, because it must happen even
   * when there is no record left to consume.
   */
  function endNotePress(id: number) {
    if (durationPopover?.id === id) durationPopover.holdActive = false;
    if (songLocked) {
      notePresses.delete(id);
      return;
    }
    const press = notePresses.get(id);
    //a pointer fires twice per gesture (pointerup then pointerleave): the delete below consumes the
    //record, so the second call misses and does nothing
    if (!press) return;
    notePresses.delete(id);
    if (press.longPressFired) return;
    if (press.coveringStart !== null) return; //occupancy: covered buttons don't toggle
    if (press.existedAtPress) {
      song.removeNoteAt(song.selected, layer, id);
      handleAutoSave();
    }
  }

  /**
   * MIDI note entry, and the physical keyboard's WHILE PLAYING: toggling stays immediate there (the
   * pre-popover behavior), occupancy rule included. A physical key on a STOPPED song goes through
   * the press machine instead (handleKeyNoteDown) - see it for why MIDI does not.
   */
  function toggleNoteImmediate(note: ObservableNote) {
    if (songLocked) {
      playAuditionSound(layer, numberOfNote(note));
      return;
    }
    toggleNoteInColumn(song.selected, numberOfNote(note));
  }

  /**
   * THE NOTE TOGGLE ITSELF, in ONE column of the current layer — the path every immediate entry
   * takes, whichever surface asked for it (spec §7): the physical keyboard and MIDI through
   * `toggleNoteImmediate` above, and a Pro View canvas tap through `handleProCellTap` below.
   *
   * ONE FUNCTION AND NOT TWO, because everything about it has to be the same for both: the preview
   * sound (played BEFORE the occupancy test, so a press on a covered button is still heard, and on
   * REMOVAL too — the keyboard has always previewed the note it is deleting), the occupancy rule, the
   * autosave funnel with its ADR-0006 resync and its autosave cadence, and the fact that nothing here
   * touches `song.selected`. A canvas tap edits the column it landed on and moves the cursor nowhere;
   * the keyboard edits the selected column because that is the column ITS caller passes.
   *
   * A NUMBER RATHER THAN A BUTTON, unlike the spec's sketch of it: the removal half must work for a
   * Stranded Note, whose whole definition is that no button of this instrument voices it (CONTEXT.md:
   * Stranded Note) — a Button-keyed signature could not name one to delete it. `numberOfNote` is
   * where a pressed key becomes this number.
   */
  function toggleNoteInColumn(columnIndex: number, id: number) {
    if (songLocked) return;
    playSound(layer, id);
    if (song.getSpanCovering(columnIndex, layer, id)) return;
    const existing = song.columns[columnIndex]?.findNote(layer, id);
    if (existing === undefined) return;
    if (existing === null) {
      song.addNoteAt(columnIndex, layer, id);
      composerUsage.noteAdded();
    } else {
      song.removeNoteAt(columnIndex, layer, id);
    }
    handleAutoSave();
  }

  /**
   * A SETTLED TAP ON A PRO VIEW CELL (spec §7): the whole of "tap = edit only, never selection".
   *
   * The renderer resolved WHERE (a column and a Note Number, the strip's band and every off-canvas
   * miss already declined there); this looks the cell up against the current layer and lets
   * `proCellAction` say what that means. Other layers' notes are not looked up at all — they never
   * block an add and are never the thing removed.
   *
   * Nothing here records: since ADR-0013 the model does it at the write, so an inert tap - which
   * returns above without calling the toggle at all - leaves the history untouched by construction
   * rather than by a guard placed before a snapshot.
   */
  function handleProCellTap(columnIndex: number, id: number) {
    if (songLocked) return;
    const instrument = song.instruments[layer];
    const action = proCellAction({
      hasOwnNote: song.columns[columnIndex]?.findNote(layer, id) != null,
      covered: song.getSpanCovering(columnIndex, layer, id) !== null,
      button: numberToButton(instrument?.name ?? '', layerPitch, id),
    });
    if (action === 'inert') return;
    toggleNoteInColumn(columnIndex, id);
  }

  /**
   * CONTEXT.md: Carried Note, End Drag - a right press on the canvas, in either view. The canvas
   * resolves what the press is about and calls ONE of these at its release (the song is untouched
   * until then); carryEdits.ts makes the write, as one Undo Step.
   *
   * The sound IGNORES MUTE AND SOLO, unlike a tap edit's (playSound): a right press's own rule, so a
   * muted track still says which pitch a held note is on. Left taps, keys and MIDI keep theirs.
   *
   * A press names the track it was made on, and one that no longer matches the current layer writes
   * nothing - the canvas abandons a carry on a layer switch, and this is the model-side check of it.
   */
  const rightPressHandlers: ComposerRightPressCallbacks = {
    sound: (trackIndex, number) => playAuditionSound(trackIndex, number),
    toggle: (toggle) => {
      if (songLocked || isPlaying || toggle.trackIndex !== layer) return;
      dismissDurationPopover();
      if (!toggleRightPress(song, toggle)) return;
      if (toggle.kind === 'add') composerUsage.noteAdded();
      handleAutoSave();
    },
    drop: (drop) => {
      if (songLocked || isPlaying || drop.trackIndex !== layer) return;
      dismissDurationPopover();
      if (!dropCarriedNote(song, drop)) return;
      if (!drop.origin) composerUsage.noteAdded();
      handleAutoSave();
    },
    endDrag: (edit) => {
      if (songLocked || isPlaying || edit.trackIndex !== layer) return;
      dismissDurationPopover();
      if (endDragNote(song, edit)) handleAutoSave();
    },
  };

  /**
   * A PRO VIEW CELL HELD (spec §7): the composer keyboard's own long press, arriving from the canvas
   * instead of from a key.
   *
   * @returns whether the popover opened, which is what tells the renderer to swallow the release —
   * the canvas' counterpart of ComposerNote's `longPressFired`.
   *
   * Every gate is `handleNoteLongPress`'s, restated in this surface's terms rather than reasoned
   * about again: not while the song plays (holding MEANS recording a sustain then), only on
   * instruments that can sustain, only over a note of YOUR layer — and a hold over a span's tail
   * edits the note that owns the tail, which is the same occupancy rule the keyboard applies through
   * `press.coveringStart`.
   *
   * ONLY over an EXISTING note, and that is a decision re-affirmed rather than an omission (user,
   * 2026-08-22): an add-and-edit hold on empty cells was considered and rejected — a finger that
   * pauses before scrolling must not find it has written a note. Placing stays the tap's job; the
   * hold edits what is already there.
   */
  function handleProCellLongPress(columnIndex: number, id: number, rect: ScreenRect): boolean {
    if (songLocked) return false;
    if (isPlaying) return false;
    if (!layers[layer]?.supportsSustain) return false;
    const startColumn = song.getSpanCovering(columnIndex, layer, id)?.startColumn ?? columnIndex;
    const existing = song.columns[startColumn]?.findNote(layer, id);
    if (!existing) return false;
    beginDurationHold();
    durationPopover = {
      startColumn,
      trackIndex: layer,
      id,
      anchor: { rect },
      spanAtOpen: existing.span,
      //ONE WHOLE CELL of travel per column, which on this surface is the cell the finger is on (see
      //holdDragStepPx: the keyboard now measures in the same canvas columns) — and the finger that
      //opened the popover KEEPS EDITING (USER REVISION, 2026-08-22): the renderer feeds its
      //horizontal travel to dragPopoverSpan, the same absolute origin+delta rule the keyboard's
      //drag-after-hold applies through handleNoteDrag.
      dragStepPx: holdDragStepPx({ rect }),
      selectedAtOpen: song.selected,
      //the finger is still down, and stays the Duration Hold's until the renderer reports its
      //release through handleProCellLongPressEnd (CONTEXT.md: Duration Hold)
      holdActive: true,
      dragDeltaX: 0,
    };
    return true;
  }

  /**
   * CONTEXT.md: Duration Hold — the canvas' finger came up. The popover outlives it; what ends is
   * only the hold's own two rules (a column change edits instead of dismissing, and the selection
   * moves the span).
   *
   * The canvas keeps no press record — its hold is not an entry gesture, it never added a note — so
   * unlike the keyboard's release this is all there is to do.
   */
  function handleProCellLongPressEnd() {
    if (durationPopover) durationPopover.holdActive = false;
  }

  function handleNoteRelease(note: ObservableNote, pointerId: number) {
    //a recording press left no press record behind, so this is its only release path
    endSustainRecording(holderToken('pointer', pointerId));
    endNotePress(numberOfNote(note));
  }

  function handleNoteLongPress(note: ObservableNote, anchor: HTMLElement) {
    openDurationPopover(numberOfNote(note), { element: anchor });
  }

  /**
   * THE HOLD CAME GOOD ON A KEY — a pointer's, or a physical note key's (user decision 2026-08-22),
   * which is why this takes a Note Number and an anchor rather than a button and an element.
   *
   * Every gate is a rule rather than a guard. While the song plays, holding a key MEANS recording a
   * sustain — never "hand-edit this note's duration"; gated on isPlaying rather than on "is this
   * note recording" so it holds at every tempo and for the holds that record nothing (covered
   * buttons, already-spanned notes), and a popover opened mid-playback was useless anyway, since the
   * next tick dismisses it. Durations are only authorable on instruments that can actually sustain.
   * And a hold over a span's TAIL edits the note that owns the tail (`press.coveringStart`), which
   * is the occupancy rule the tap half already obeys.
   */
  function openDurationPopover(id: number, anchor: ComposerPopoverAnchor) {
    if (songLocked) return;
    if (isPlaying) return;
    if (!layers[layer]?.supportsSustain) return;
    const press = notePresses.get(id);
    if (!press) return;
    press.longPressFired = true;
    const startColumn = press.coveringStart ?? song.selected;
    const existing = song.columns[startColumn]?.findNote(layer, id);
    if (!existing) return;
    beginDurationHold();
    durationPopover = {
      startColumn,
      trackIndex: layer,
      id,
      anchor,
      spanAtOpen: existing.span,
      dragStepPx: holdDragStepPx(anchor),
      selectedAtOpen: song.selected,
      //the key is still down by definition — this fires from its own hold clock
      holdActive: true,
      dragDeltaX: 0,
    };
  }

  /**
   * ONE COLUMN OF SPAN PER ONE VISIBLE COLUMN OF TRAVEL (CONTEXT.md: Duration Hold; user revision
   * 2026-08-22), whichever surface the hold began on — the canvas' own column width, taken at open
   * time.
   *
   * It used to be half the pressed KEY's width on the keyboard and half the CELL's on the canvas,
   * which made the same gesture mean two different things on one screen and, on the keyboard, a
   * distance with no relation to the columns the span is counted in. The canvas is where the span
   * can be SEEN growing, so its columns are the unit both surfaces measure in: drag a key one
   * column's width and the tail on the canvas grows by exactly the column under your eye.
   *
   * Measured once and frozen: the canvas cannot resize mid-gesture, and this would otherwise be a
   * layout read on every pointermove. The floor keeps the step usable if the measurement comes back
   * degenerate (no canvas yet, or a hidden/unlaid-out button behind the fallback below).
   */
  function holdDragStepPx(anchor: ComposerPopoverAnchor): number {
    const columnWidth = canvasMeasures?.columnWidth() ?? 0;
    if (columnWidth > 0) return Math.max(8, columnWidth);
    //no canvas to ask (the renderer's dynamic import has not resolved, or this is the /theme
    //preview): the anchor's own width is the nearest thing to a column on screen — and for a Pro
    //View cell it IS one, that rect being exactly one column wide
    const fallback =
      'element' in anchor ? anchor.element.getBoundingClientRect().width : anchor.rect.width;
    return Math.max(8, fallback);
  }

  /**
   * THE DURATION HOLD'S ONE WRITE PATH (CONTEXT.md: Duration Hold): the span the hold asks for,
   * from the two things that can have moved since it opened, and nothing else.
   *
   *     span = spanAtOpen + travel/step + (selected − selectedAtOpen)
   *
   * BOTH TERMS ARE ABSOLUTE and they ADD. Travel is measured from the press origin (right to
   * lengthen, left to shorten) and the selection from the column the popover opened on, so a wander
   * back — of the finger, of the canvas, or of both — restores the span it started at, and neither
   * feeder has to know what the other has done. The clamps are the slider's own.
   *
   * THE SELECTION TERM IS WHAT MAKES A HOLD REACH PAST THE SCREEN. A finger can only travel so far,
   * and a span can be a bar long: scrolling the canvas under the held key — with the other hand, the
   * wheel, the `<` `>` buttons or a shortcut — grows it a column at a time, which is the gesture the
   * glossary entry describes. It applies only while the opening press is HELD; selectColumn stops
   * calling this the moment it is let go.
   *
   * The drag ends with the pointer, but the popover outlives it (spec §2 dismissal rules), so the
   * slider, the steppers and the box are still there for what the hand could not reach.
   *
   * THREE FEEDERS, ONE RULE: the keyboard key's own drag arrives through handleNoteDrag below
   * (which first checks the moving key IS the popover's note), the Pro View canvas hold's drag
   * arrives here directly (USER REVISION, 2026-08-22) — the renderer only reports travel for the
   * press that opened the popover, so it has no second identity to check — and a selection that
   * moved under the hold re-enters through reapplyDurationHold with the travel already reported.
   */
  function dragPopoverSpan(deltaX: number) {
    if (songLocked) return;
    const popover = durationPopover;
    if (!popover) return;
    popover.dragDeltaX = deltaX;
    const span = clamp(
      popover.spanAtOpen +
        Math.round(deltaX / popover.dragStepPx) +
        (song.selected - popover.selectedAtOpen),
      1,
      popoverMaxSpan
    );
    //setNoteSpan publishes unconditionally, and a drag is a stream of pointermoves that mostly
    //land on the span already applied - without this every one of them would repaint the canvas
    //and re-arm the autosave
    if (span === popoverSpan) return;
    setPopoverSpan(span);
  }

  /**
   * The selection moved under a still-held hold: re-ask for the span with the travel the opening
   * press had already reported. Same write path, same no-op skip — the only new thing in the sum is
   * `song.selected`, which the caller has already written.
   */
  function reapplyDurationHold() {
    const popover = durationPopover;
    if (!popover?.holdActive) return;
    dragPopoverSpan(popover.dragDeltaX);
  }

  function handleNoteDrag(note: ObservableNote, deltaX: number) {
    if (!durationPopover || durationPopover.id !== numberOfNote(note)) return;
    dragPopoverSpan(deltaX);
  }

  // The SPAN NUMBER, never the note object. Identity trap: with cloning gone the ColumnNote is a
  // stable object, so a $derived whose value IS the note re-runs on every edit (it reads the
  // tracked columns getter) but returns a === value and never propagates - the popover's slider
  // would freeze at the span it opened with while the song and the canvas tails updated
  // underneath. null doubles as "no such note", which is what the {#if} guard below tests.
  const popoverSpan = $derived.by(() => {
    const popover = durationPopover;
    if (!popover) return null;
    return (
      song.columns[popover.startColumn]?.findNote(popover.trackIndex, popover.id)?.span ?? null
    );
  });
  const popoverMaxSpan = $derived.by(() => {
    const popover = durationPopover;
    if (!popover) return 1;
    return song.maxSpanAt(popover.startColumn, popover.trackIndex, popover.id);
  });

  /**
   * THE NOTE CAN GO AWAY UNDER THE POPOVER - a short press on the same key removes it, a canvas tap
   * toggles it off, a bulk erase takes the column with it - and the `{#if}` below only unmounts the
   * BOX: `durationPopover` would stay set and, with it, the Duration Hold's group would stay open.
   * A group nobody closes never lands its Step, so every later edit would accumulate into it and
   * the next Ctrl+Z would revert all of them at once.
   *
   * So the state follows the note rather than the markup, through the one dismissal path that ends
   * the group (see dismissDurationPopover). The `{#if}` stays as the frame's own guard.
   */
  $effect(() => {
    if (durationPopover && popoverSpan === null) dismissDurationPopover();
  });

  function setPopoverSpan(span: number) {
    if (songLocked || !durationPopover) return;
    song.setNoteSpan(
      durationPopover.startColumn,
      durationPopover.trackIndex,
      durationPopover.id,
      span
    );
    handleAutoSave();
  }

  /**
   * A DURATION HOLD IS ONE UNDO STEP, however many spans it writes (CONTEXT.md: Duration Hold,
   * ADR-0013). The gesture spans TIME rather than one call - the finger's drag, the columns the
   * selection crosses, then the slider and the steppers after the finger is gone - so it is the one
   * thing in the composer that opens an explicit group over the model's own per-call Steps.
   *
   * OPENED WITH THE POPOVER AND CLOSED WITH IT, never with the press: the popover outlives the hold
   * by design, and its later `<`/`>`/wheel/slider edits belong to the same Step as the drag that
   * started it.
   */
  function beginDurationHold() {
    //a hold opening while another popover is still up REPLACES it, and that gesture is over: close
    //its group here or its Step would keep swallowing this hold's edits (groups are reentrant, so
    //an unclosed one simply never lands)
    dismissDurationPopover();
    history.beginGroup();
  }

  /**
   * THE POPOVER'S ONE DISMISSAL PATH - every one of them (column jump, layer change, playback
   * start, an outside press, the close button, the importer's settle, an undo/redo walk) - because
   * each is also the end of the Duration Hold's group. A bare `durationPopover = null` anywhere
   * would leave that group open and the Step unlanded.
   */
  function dismissDurationPopover() {
    if (durationPopover === null) return;
    durationPopover = null;
    //the depth check is the composer answering what the container cannot see (it warns on a group
    //nobody opened, by design): a song install swaps the history out from under an open popover,
    //and the group that popover opened went with the song it belonged to
    if (history.groupDepth > 0) history.endGroup();
  }

  /**
   * THE LONGEST SPAN OF EACH TRACK, which bounds `heldButtons`' walk back from the selected column
   * (heldButtons.ts says why that bound leaves its answer unchanged). A derived of `song.columns`
   * alone: the getter subscribes to the song's structure version, which every edit of the
   * column/note graph bumps - a span lengthened or shortened, a note added, removed, moved or
   * pasted, columns inserted or removed, an undo or redo, a track's instrument, Basepoint or place
   * changed - and a song install replaces `song` itself. So it is recomputed, one pass over the
   * notes, when the content changes and never when only the selection moves; and while the cleared
   * sheet keeps `heldButtons` from reading it, not at all.
   */
  const longestSpanByTrack = $derived(longestSpansByTrack(song.columns));
  /** The walk's working sets and its previous answer, kept between reads (heldButtons.ts). */
  const heldButtonsReader = new HeldButtonsReader(NO_HELD_BUTTONS);
  /**
   * Buttons of the current layer's instrument occupied by a span in the selected column
   * (tails, plus span starts so a long note reads as long).
   *
   * Deliberately BUTTONS, not Note Numbers (ADR-0004/0005/0007): the composer keyboard's rows
   * really are the current instrument's Buttons, and its other per-button side table
   * (`computeButtonCellMarks`) keys by the SAME instrument's Buttons — every track's notes
   * resolved against the keyboard on screen at ITS Basepoint, dropping the numbers it cannot
   * voice. One coordinate space for both side tables, addressed through the Button the Shape
   * hands the snippet; the -1 drop keeps numbers this instrument lacks out of it, here and
   * there alike.
   *
   * IT RE-RUNS ON EVERY COLUMN ADVANCE, so it walks back no farther than the track's longest span
   * (`longestSpanByTrack`) rather than to the song's first column, and it hands back the SAME Set
   * while the held buttons stay the same - NO_HELD_BUTTONS when none is - so an advance that holds
   * what the last one held changes nothing on the keyboard (heldButtons.ts, for both and for why
   * the answer is the one the full walk gave). Nothing downstream writes the Set or relies on a
   * fresh one: the keys only ask it `has`.
   */
  const heldButtons = $derived.by(() => {
    //FIRST, and reading nothing but the gate: a column advance under the clear must not re-enter
    //the scan below at all, and it does not - this derived has no other dependency to invalidate on
    //once it has returned here (see noteStatesCleared).
    if (noteStatesCleared) return NO_HELD_BUTTONS;
    const keyboard = layers[layer];
    if (!keyboard) return heldButtonsReader.none();
    return heldButtonsReader.read({
      columns: song.columns,
      selected: song.selected,
      track: layer,
      longestSpan: longestSpanByTrack.get(layer) ?? 0,
      keyboard,
      //the keyboard IS the selected layer's instrument, so its Basepoint is that track's
      pitch: song.instruments[layer]?.pitch || song.pitch,
    });
  });

  /**
   * The song MENU's rename, which is a rename of a LIBRARY ROW: songService.renameSong writes only
   * the stored song's name, so the new name is on disk before this returns - and it takes none of
   * the open song's unsaved edits with it.
   *
   * WHICH IS WHY THE MIRROR BELOW IS NOT AN UNDO STEP, `song.rename()` notwithstanding (that
   * recorder exists for a name change made as an EDIT; nothing routes to it yet). A Step here would
   * report a song whose name already matches the file as dirty, and one Ctrl+Z would put the old
   * name back in the composer while the library kept the new one - the next save then writing the
   * old name over a rename the user had already committed. A bare mirror leaves both readings
   * right: clean stays clean, dirty stays dirty, and the file and the song agree on the name.
   */
  async function renameSong(newName: string, id: string) {
    if (songLocked && song.id === id) return;
    await songsStore.renameSong(id, newName);
    if (song.id === id && !songLocked) {
      song.name = newName;
    }
  }

  /** `place` is where the prompt that named the song asked to keep it, when it asked. */
  async function addSong(songToAdd: ComposedSong | RecordedSong, place?: ChosenPlace) {
    // An editor's save: the song as it is written says who last edited it and when (lastEditor.ts)
    const id = await songsStore.addSong(songToAdd, place, await savedForm(songToAdd));
    songToAdd.id = id;
    return songToAdd;
  }

  /**
   * THE SAVEPOINT IS SET HERE, at each of the three paths that really write the file (CONTEXT.md §
   * Savepoint): the song is clean exactly while its history sits where markSavepoint left it, so
   * undoing back to a save un-dirties the song and nothing prompts about work that was undone.
   *
   * Each marks where the history stood as the write took the song, not where it stands once the
   * write has ended (writtenAsBegun; a new song is marked just before its write takes it): an edit
   * made while the write is under way stays unsaved, and is asked about on leaving.
   *
   * Marked on the SAVED song's own history rather than this component's field: `songToSave` is the
   * open song at every call site today, and a save of some other song must not clean this one.
   * `changes` is reset with it as the autosave cadence, which is all it still is.
   *
   * `how` is what `composer.song.saved` says of the save (the menu's button, or on the way to
   * something else); null for the autosave cadence, which is not sent. Every write below ends in
   * `written(how)`, the one place that sends it; the retry at the bottom sends its own.
   *
   * It rejects when the device did not take the song; updateSong, which everything calls, says so.
   */
  async function writeSong(songToSave: ComposedSong, how: SaveHow | null): Promise<boolean> {
    //if it is the default song, ask for name and add it
    if (songToSave.name === 'Untitled') {
      const answer = await askSongName(t('question:ask_song_name_cancellable'));
      if (answer === null || !mounted) return false;
      songToSave.name = answer.name;
      changes = 0;
      await writtenAsBegun(songToSave.history, () => addSong(songToSave, answer.place));
      editing.added(songToSave);
      midiPreviewLoaded = false;
      return written(how);
    }
    //with the switch on, the save says which version it was made from (editing, above): it never
    //writes over what anyone wrote meanwhile, and is never dropped. It marks the savepoint itself,
    //at the history's position as the save began, which is what it writes: an edit made while it
    //is under way stays unsaved
    if (editing.tracks(songToSave.id) && (await editing.save(songToSave, songToSave.history))) {
      changes = 0;
      midiPreviewLoaded = false;
      return written(how);
    }
    //if it exists, update it
    const existingSong = await songService.getSongInfo(songToSave.id);
    if (existingSong) {
      songToSave.folderId = existingSong.song.folderId;
      await writtenAsBegun(songToSave.history, async () =>
        songsStore.updateSong(songToSave, await savedForm(songToSave))
      );
      console.log('song saved:', songToSave.name);
      changes = 0;
      midiPreviewLoaded = false;
    } else {
      //if it doesn't exist, add it
      if (songToSave.name.includes('- Composed')) {
        const answer = await askSongName(t('composer:ask_song_name_for_composed_song_version'));
        if (answer === null) return false;
        songToSave.name = answer.name;
        await writtenAsBegun(songToSave.history, () => addSong(songToSave, answer.place));
        editing.added(songToSave);
        changes = 0;
        midiPreviewLoaded = false;
        return written(how);
      }
      console.warn("song doesn't exist");
      songToSave.name = 'Untitled';
      return writeSong(songToSave, 'before');
    }
    return written(how);
  }

  /**
   * Saves the song (writeSong). True once it is stored; false when the person was asked its name
   * and canceled, or when the device did not take it, which is said: the song then stays unsaved,
   * and the autosave tries again after as many edits as it waits for after a save.
   */
  async function updateSong(
    songToSave: ComposedSong,
    how: SaveHow | null = 'before'
  ): Promise<boolean> {
    try {
      return await writeSong(songToSave, how);
    } catch (error) {
      changes = 0;
      saySongNotSaved(songToSave.name, error);
      return false;
    }
  }

  /** Sends `composer.song.saved` for a save made `how` (none for null); true, for updateSong. */
  function written(how: SaveHow | null): true {
    if (how !== null) emit('composer.song.saved', { detail: how });
    return true;
  }

  /** The Save button: saves the song, then sends it to the Account now if it waits (ADR-0025). */
  async function updateThisSong() {
    if (await updateSong(song, 'button')) editing.sendNow(song.id);
  }

  async function askForSongUpdate() {
    return await asyncConfirm(t('question:unsaved_song_save', { song_name: song.name }), true);
  }

  async function createNewSong() {
    // Closing an active import makes its installed preview an ordinary unsaved working song before
    // the create flow decides whether to save or discard it.
    if (isMidiVisible) await changeMidiVisibility(false);
    if (songIsDirty) {
      const promptResult = await askForSongUpdate();
      if (promptResult === null) return;
      if (promptResult) {
        if (!(await updateSong(song))) return;
      }
    }
    const answer = await askSongName(t('question:ask_song_name_cancellable'));
    if (answer === null) return;
    const newSong = new ComposedSong(answer.name, [
      game.instruments.list[0],
      game.instruments.list[0],
      game.instruments.list[0],
    ]);
    //a fresh song starts at the Basepoint (and tempo) the composer is set to, not at the
    //constructor's defaults: the settings panel is still showing those values, and since
    //ADR-0007 a song whose Basepoint disagreed with the panel would draw its notes on
    //different rows from the ones the keyboard entered them at
    newSong.bpm = settings.bpm.value;
    newSong.pitch = settings.pitch.value;
    changes = 0;
    if (!mounted) return;
    let added: ComposedSong;
    try {
      added = (await addSong(newSong, answer.place)) as ComposedSong;
    } catch (error) {
      return saySongNotSaved(newSong.name, error);
    }
    if (!mounted) return;
    //same reason as loadSong's guard: creating replaces the song under a running transport
    if (playbackActive || transport.isRunning) void togglePlay(false);
    song = added;
    editing.added(added);
    layer = 0;
    // The roster above drives the controls, but notes sound through the separate loaded
    // Instrument array. Rebuild it when the song is replaced just as loadSong does; otherwise a
    // newly-created song displays its three default instruments while still playing the previous
    // song's layer instruments until another roster action happens to synchronize them.
    syncInstruments(added);
    // The selection addresses the replaced song, while the clipboard is an editor-level one:
    // preserving it is what allows copy -> new song -> paste.
    selectedColumns = [];
    installHistory(added);
    midiPreviewLoaded = false;
    emit('composer.song.created', { detail: 'blank' });
  }

  /**
   * `opened`: the version a stored song was opened at, read through sync with it (editing).
   * `selectedLayer`: the layer to show once it is in, clamped to its roster. Only the MIDI importer
   * passes one - each edit there rebuilds the preview, and the layer the person was looking at
   * must survive that (it says which, as it knows how the edit moved the layers); every other load
   * starts on the first layer.
   */
  async function loadSong(
    songToLoad: SerializedSong | ComposedSong,
    {
      preview = false,
      opened,
      selectedLayer = 0,
    }: { preview?: boolean; opened?: OpenedVersion; selectedLayer?: number } = {}
  ) {
    //loading replaces the song under a running transport, and the committed window, the
    //sounding position and the play-run promise all belong to the song being replaced — playing
    //the incoming song from a stale index would be an accident, not a behavior. Stop first.
    if (playbackActive || transport.isRunning) void togglePlay(false);
    // From the song chosen to its instruments loaded, ready to edit; the importer's previews are
    // not timed, nor the wait for the person's answer below.
    let timed = preview ? null : span('timing.song.load');
    try {
      let parsed: ComposedSong | null = null;
      if (songToLoad instanceof ComposedSong) {
        //TODO not sure if i should clone the song here
        parsed = songToLoad;
      } else {
        if (RecordedSong.isSerializedType(songToLoad)) {
          const parsedRecorded = RecordedSong.deserialize(songToLoad);
          parsedRecorded.bpm = 400;
          parsed = parsedRecorded.toComposedSong(4);
          parsed.name += ' - Composed';
        }
        if (ComposedSong.isSerializedType(songToLoad)) {
          parsed = ComposedSong.deserialize(songToLoad);
        }
      }
      if (!parsed) return;
      if (!preview && songIsDirty) {
        let confirm = autoSaves();
        if (!confirm) {
          //TODO is there a reason why this was not cancellable before?
          const promptResult = await asyncConfirm(
            t('question:unsaved_song_save', { song_name: song.name }),
            true
          );
          if (promptResult === null) return;
          confirm = promptResult;
        }
        if (confirm && !(await updateSong(song))) return;
        timed = span('timing.song.load');
      }
      if (!mounted) return;
      // The confirmation/save awaits above leave the page interactive (and synced-tab messages
      // remain live). Playback may therefore have restarted since the entry guard. Stop once more
      // immediately before replacing every piece of song-dependent transport state.
      if (playbackActive || transport.isRunning) void togglePlay(false);
      settings.bpm = { ...settings.bpm, value: parsed.bpm };
      settings.pitch = { ...settings.pitch, value: parsed.pitch };
      settings.reverb = { ...settings.reverb, value: parsed.reverb };
      AudioProvider.setReverb(parsed.reverb);
      changes = 0;
      console.log('song loaded');
      layer = Math.max(0, Math.min(selectedLayer, parsed.instruments.length - 1));
      song = parsed;
      editing.hold(opened ?? null, songToLoad instanceof ComposedSong ? null : songToLoad);
      midiPreviewLoaded = preview;
      selectedColumns = [];
      // A HISTORY BELONGS TO ONE SONG (ADR-0013): its deltas hold notes and columns of the song
      // being replaced by reference, so the incoming song gets a fresh one - which is also what
      // makes it clean, and the loaded file IS the saved state.
      installHistory(parsed);
      // the clipboard is deliberately NOT reset: its NoteColumns were cloned by copyColumns(), so
      // they are safe to carry across songs and serve as the tools panel's clipboard — and it
      // carries the Basepoints they were copied at, which is what lets the incoming song restate
      // them rather than paste another song's numbers verbatim (see its declaration). A CUT it
      // holds pastes into the incoming song as a copy: its notes are the song being replaced's,
      // which `pendingCut` sees without anything here clearing it.
      void syncInstruments().then(() => timed?.('composer'));
    } catch (e) {
      console.error(e);
      logger.error(t('toast:song_not_loaded'));
    }
  }

  /** Song-menu loads close the importer explicitly; mount-time loads deliberately do not. */
  async function loadSongFromMenu(songToLoad: SerializedSong) {
    const { id } = songToLoad;
    if (music.on && id !== null) {
      if (mustPickFirst(id) && !(await pickFirst(id, songToLoad.name))) return;
      if (isMidiVisible) await changeMidiVisibility(false);
      return openStoredSong(id, () => true, songToLoad);
    }
    if (isMidiVisible) await changeMidiVisibility(false);
    await loadSong(songToLoad);
  }

  /**
   * Opens the stored song `id` while the switch is on: one changed on another device once the person
   * picked a version (src/lib/music/songGuard.ts), and read with the version it is opened at.
   * `still` says whether it is still wanted once read; `read` is the song as the menu read it, for
   * when sync is not running.
   */
  async function openStoredSong(id: string, still: () => boolean, read?: SerializedSong) {
    if (mustPickFirst(id)) {
      const name = read?.name ?? (await songService.getSongById(id))?.name ?? '';
      if (!(await pickFirst(id, name))) return;
    }
    const opened = await editing.open(id);
    const loaded = opened?.song ?? read ?? (await songService.getSongById(id));
    if (loaded === null || !still() || !mounted) return;
    await loadSong(loaded, { opened: opened?.opened });
  }

  // In both functions the funnel (and its resync) runs BEFORE the selection move, not after.
  // While playing (reachable via the MIDI shortcuts) the move is a jump, and a jump's re-anchor
  // commits the target column's audio a start-margin into the future — still retractable, so a
  // resync arriving AFTER it would cancel that commit and, by resync's own contract, never
  // recommit the sounding column: the jumped-to column would land silent. Resync the mutation
  // first, then jump; the anchor is the last word on the committed window.
  function addColumns(amount = 1, position: number | 'end' = 'end') {
    if (songLocked) return;
    song.addColumns(amount, position);
    handleAutoSave();
    if (amount === 1) selectColumn(song.selected + 1);
  }

  function removeColumns(amount: number, position: number) {
    if (songLocked) return;
    if (song.columns.length < settings.beatMarks.value * 4) return;
    song.removeColumns(amount, position);
    handleAutoSave();
    if (song.columns.length <= song.selected) selectColumn(song.selected - 1);
  }

  /**
   * The promise the play-run in progress returned, with its resolver. CONTRACT: `await
   * togglePlay(true)` resolves when playback ENDS. Playback itself lives in the transport's
   * worker-timer wakes, so nothing here can await it; the contract is kept explicitly: PLAY
   * creates the deferred, and
   * the stop path — reached by manual stop and by the transport's onFinished alike — resolves
   * it. Every other caller ignores the promise.
   */
  let playbackEnded: { promise: Promise<void>; resolve: () => void } | null = null;
  let playbackStartGeneration = 0;

  async function togglePlay(override?: boolean): Promise<void> {
    const newState = typeof override === 'boolean' ? override : !playbackActive;
    if (!newState) {
      playbackStartGeneration++;
      playbackStarting = false;
      isPlaying = false;
      //stopping playback releases voices still held from spanned notes. Live recordings end
      //FIRST, while their voices are still in heldVoices: each gets its normal release tail and
      //its final quantization, instead of the blanket fade below silencing a note whose span
      //would then keep growing for a key nobody can hear.
      endAllSustainRecordings();
      //then retract the committed window BEFORE fading what already sounds: with a ~1 s
      //horizon an uncancelled pause would leak a full second of runaway notes (ADR-0006 —
      //stop needed the cancellation registry anyway, which is why it exists).
      resyncAudioCancel();
      transport.stop();
      //finally fade what is already sounding — a release, not a cancellation: started audio
      //always rings out.
      layers.forEach((layer) => layer?.releaseAllNotes());
      playbackEnded?.resolve();
      playbackEnded = null;
      composerUsage.playStopped();
      return;
    }
    //play while already playing (a duplicate 'play' broadcast from a synced tab): one
    //transport, one run — hand back the run in progress instead of committing its audio twice.
    if (playbackActive) return playbackEnded?.promise ?? Promise.resolve();

    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    playbackEnded = { promise, resolve };
    playbackStarting = true;
    const startGeneration = ++playbackStartGeneration;

    try {
      await AudioProvider.ensureRunning();
    } catch (error) {
      // A rejected resume is a failed play request, not a half-started run. Settle the deferred
      // so export and duplicate-play callers cannot hang, and leave the transport stopped.
      if (startGeneration === playbackStartGeneration) {
        playbackStarting = false;
        isPlaying = false;
        playbackEnded?.resolve();
        playbackEnded = null;
      }
      console.error('Unable to start the audio context for composer playback', error);
      return;
    }

    // stop/unmount/load can win while resume() is pending. Their generation bump and deferred
    // resolution make this completion stale; it must never anchor audio after that decision.
    if (!mounted || startGeneration !== playbackStartGeneration || !playbackStarting)
      return promise;

    //no selectColumn here: the anchor column is already selected, and its notes sound through
    //commitColumn like every other column's — the transport commits it at the anchor time.
    if (!anchorPlayback(song.selected, TRANSPORT_START_MARGIN_S)) {
      //anchor refused (empty song / selection out of range — the transport's contract is to
      //stay STOPPED and fire nothing): nothing sounded and nothing will, so settle this run.
      return togglePlay(false);
    }
    playbackStarting = false;
    isPlaying = true;
    composerUsage.playStarted();
    return promise;
  }

  /**
   * Notes whose span begins BEFORE the playback start column but still covers it
   * (play pressed mid-note): press each at `resumeAt` — the ABSOLUTE audio time the anchor
   * column is committed for, so resumed spans align with its notes by construction (the audio-
   * export offset rides in togglePlay's margin and needs no mirroring here). Each enters its
   * sample at the position the playhead would have reached, releasing where its span really
   * ends. Under the no-overlap invariant the nearest earlier same-(track, id) note is the only
   * possible coverer, so a backward scan marking seen pairs decides every candidate at its
   * first sighting. Only sustaining tracks resume — a one-shot sample's attack happened in the
   * past and cannot be meaningfully re-entered.
   */
  function pressSpansCoveringStart(resumeAt: number) {
    const startColumn = song.selected;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local dedupe set
    const seen = new Set<string>();
    for (let start = startColumn - 1; start >= 0; start--) {
      for (const spanNote of song.columns[start]?.notes ?? []) {
        const key = `${spanNote.trackIndex}:${spanNote.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (start + spanNote.span <= startColumn) continue;
        if (!layers[spanNote.trackIndex]?.supportsSustain) continue;
        //no id -> button -> id round-trip: playSound takes the id and drops it if the
        //track's instrument doesn't offer it (stranded = silent)
        playSound(
          spanNote.trackIndex,
          spanNote.id,
          resumeAt,
          columnsDurationMs(startColumn, start + spanNote.span),
          columnsDurationMs(start, startColumn)
        );
      }
    }
  }

  // Nothing is chained onto this. song.toggleBreakpoint() assigns a new breakpoints array (which
  // is what publishing means for that $state.raw field) and refuses any index validateBreakpoints()
  // would filter, so the toggle itself does not produce one to clean up.
  // Breakpoints going stale because COLUMNS disappeared is a different problem and not this
  // wrapper's to solve: the paths that shrink the live song's column array validate inside
  // ComposedSong - see validateBreakpoints' own docstring for which and why.
  function toggleBreakpoint(override?: number) {
    if (songLocked) return;
    song.toggleBreakpoint(override);
  }

  function handleTempoChanger(changer: (typeof game.composer.tempoChangers)[number]) {
    if (songLocked) return;
    if (selectedColumns.length) {
      song.setTempoChangerAt(selectedColumns, changer);
    } else {
      song.setTempoChangerAt(song.selected, changer);
    }
    handleAutoSave();
  }

  async function prepareToLeave(): Promise<boolean> {
    // A preview load installs a FRESH history (loadSong), so the history alone would call an
    // installed preview clean - `songIsDirty` carries the preview flag for exactly that reason, and
    // route navigation can unmount the composer without ever taking the importer's close path.
    if (!songIsDirty) return true;
    // Looked at again after each save: a save marks only what it wrote, so an edit made while it
    // was under way is still unsaved when it ends, and is saved too; the question comes back only
    // should edits keep coming, or a save nobody asked for fail, so that the page can be left.
    let ask = !autoSaves();
    for (let saves = 0; songIsDirty; saves++) {
      const asked = ask || saves >= 3;
      if (asked) {
        const shouldSave = await asyncConfirm(
          t('question:unsaved_song_save', { song_name: song.name }),
          true
        );
        if (shouldSave === null) return false;
        if (!shouldSave) return true;
      }
      const saved = await updateSong(song);
      if (!saved && asked) return false;
      ask = !saved;
    }
    return true;
  }

  async function changePage(pageName: string) {
    if (pageName === 'Home') return homeStore.open();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see AppLink.svelte's identical resolve(href as any) note; pageName is a general runtime string, not a literal route id
    await goto(resolve(`/${pageName}` as any));
  }

  function selectColumn(
    index: number,
    ignoreAudio = false,
    forceAnchor = false,
    fromTransport = false
  ) {
    if (index < 0 || index > song.columns.length - 1) return;
    const jumped = index !== song.selected;
    //A RUNNING DURATION HOLD OWNS THE COLUMN CHANGE (CONTEXT.md: Duration Hold, user revision
    //2026-08-22): the press that opened the popover is still down, and a column crossed under it is
    //a column of SPAN rather than a dismissal. Both halves are suppressed for exactly as long as
    //that press lasts - the popover stays, and so does the press record it was opened from, whose
    //deferred edit is a no-op anyway once its hold has fired (see endNotePress). A LAYER change
    //still dismisses and still abandons, in either state: see changeLayer.
    //
    //...AND NOT WHILE THE SONG PLAYS. A hold can only be opened while stopped (openDurationPopover's
    //first gate), but playback can START under one - and then the column advances are the
    //TRANSPORT's rather than the hand's, so a hold left running would grow the span by one column
    //per tick for as long as the key stayed down. Playing dismisses, exactly as it always did.
    const holding = durationPopover?.holdActive === true && !isPlaying;
    //moving to another column dismisses the duration popover (spec §2 dismissal rules) and
    //abandons any held press, whose deferred edit was aimed at the column being left - this
    //is also every playback tick, so a note held while the song plays stays as pressed
    if (jumped && !holding) {
      dismissDurationPopover();
      abandonNotePresses();
    }
    song.selected = index;
    //...AFTER the write, which is the whole input the re-ask adds (see reapplyDurationHold)
    if (jumped && holding) reapplyDurationHold();
    if (isToolsVisible && clipboard.columns.length === 0) {
      // the clicked column only ever widens the RANGE, which then replaces the array wholesale
      // rather than being pushed into (see its declaration) - and is left alone, the same array,
      // when the column is already inside it. Read in constant time off its two ends, since this
      // runs on every playback tick while the tools are open (see extendColumnRange).
      selectedColumns = extendColumnRange(selectedColumns, index);
    }
    // Only the transport callback may advance selection without changing its private cursor.
    // Renderer gestures also pass ignoreAudio (they should not preview a tap), but while playing
    // they are USER seeks and must cancel/re-anchor. Conflating those two sources was what made
    // wheel/drag/timeline movements snap back on the next transport wake.
    if (fromTransport) return;
    if (transport.isRunning) {
      // Manual movement while playing. Selection is already written above; anchor generation
      // makes even a +1 seek a discontinuity instead of looking like an ordinary transport tick.
      // Silent renderer releases publish their rounded landing even when it is the same floor
      // last published during the drag. Re-anchor that case too: while the pointer was down the
      // renderer deliberately ignored playback scheduling, so this release is the event which
      // hands visual/audio ownership back to the transport.
      if (jumped || forceAnchor) {
        resyncAudioCancel();
        if (!anchorPlayback(index)) void togglePlay(false);
      }
      return;
    }
    // A stopped renderer drag/coast is silent; a normal browse previews immediately.
    if (ignoreAudio) return;
    //stopped: manual browsing previews the column as immediate taps — no committed time and no
    //durations (sounding spans at length is playback's business, the transport's). Stranded ids
    //stay silent inside playSound, so no -1 guard is needed here any more.
    song.selectedColumn.notes.forEach((note) => {
      playSound(note.trackIndex, note.id);
    });
  }

  function selectColumnFromDirection(direction: number) {
    selectColumn(song.selected + direction);
  }

  function changeLayer(newLayer: number) {
    layer = newLayer;
    dismissDurationPopover();
    //the keys now belong to another instrument: each held note keeps the span it recorded and
    //releases on the track that actually sounded it
    endAllSustainRecordings();
    abandonNotePresses();
    //every entry into this function auditions, including re-pressing the layer already selected
    //(InstrumentControls does not short-circuit that click) - the press IS the request to hear it
    auditionLayer(newLayer);
  }

  function toggleTools() {
    const wasVisible = isToolsVisible;
    isToolsVisible = !wasVisible;
    selectedColumns = wasVisible ? [] : [song.selected];
    // CLOSING THE PANEL ENDS THE COPY SESSION (user revision 2026-08-22). A copy still crosses
    // songs - that is what the clipboard's captured track terms are for, and loadSong still keeps it
    // - but only for as long as the panel stays open; closing discards it, so reopening always
    // starts clean rather than offering a paste from whatever was copied hours ago. Opening
    // discards nothing, there being nothing yet to discard.
    // A CUT GOES WITH IT, and with nothing to undo: its notes only ever leave at a paste
    // (CONTEXT.md: Cut), so one that was never pasted has changed nothing.
    if (wasVisible) clipboard = { columns: [], tracks: [], cut: null };
  }

  function resetSelection() {
    clipboard = { columns: [], tracks: [], cut: null };
    selectedColumns = [song.selected];
  }

  /**
   * A SONG INSTALL (ADR-0013): a fresh history for the song being installed, which is the whole of
   * the clear-on-song-identity-change rule - the previous one holds notes and columns of the song
   * that just left, by reference. Every install point calls it and nothing else does, so "attached"
   * means "this is the song the composer is editing" and a fresh song opens CLEAN (the Savepoint
   * starts at the bottom of an empty history).
   */
  function installHistory(target: ComposedSong = song) {
    history = target.attachHistory();
  }

  /**
   * SETTLE LIVE INPUT before walking the history (design §2.11) - the importer's settle block, for
   * the same reason it takes one before locking: every gesture here can write to the song LATER, at
   * a release or a selection move, and a write aimed at the graph as it was would land on the graph
   * the walk has just restored.
   *
   * ONE DIFFERENCE from the importer's, and it is the whole of what a walk needs beyond it: the
   * presses, holds and recordings are ABANDONED rather than released. An interrupted gesture is not
   * a short press (it must not delete the note its down edge added), and a sustain that quantized
   * on its way out would land a Step of its own an instant before the walk - so Ctrl+Z would undo
   * that instead of what the user is looking at.
   *
   * The popover dismissal ends the Duration Hold's group with it; the loop is the defence against a
   * group nobody closed (the container force-closes an open Step too, but a group left open would
   * swallow the walk's own selection into a Step that never lands).
   */
  function settleLiveInput() {
    dismissDurationPopover();
    abandonNoteHolds();
    abandonNotePresses();
    abandonSustainRecordings();
    while (history.groupDepth > 0) history.endGroup();
  }

  /**
   * UNDO / REDO, the composer's half of ADR-0013: the song applies the Step, this restores
   * everything the song does NOT own.
   *
   * Allowed while the song plays (design §2.11) - it is an edit like any other, and the forced
   * re-anchor below is what makes the transport agree with the graph it now has. Refused while the
   * importer holds the song, like every other write on this surface.
   *
   * THE CURSOR MEMO comes back with the Step and lands through the normal selectColumn path with
   * audio suppressed: undoing jumps you to the column the edit was made at, without sounding it
   * (CONTEXT.md: Undo Step). The three settings mirrors are re-seeded from the song because a Step
   * can carry bpm, the Basepoint or reverb, and `settings` is the persisted UI copy of all three -
   * one of them left behind is a panel disagreeing with the song until the next edit.
   */
  function walkHistory(direction: 'undo' | 'redo') {
    if (songLocked) return;
    settleLiveInput();
    const memo = direction === 'undo' ? song.undo() : song.redo();
    if (!memo) return;
    //THE ACTIVE LAYER IS CURSOR STATE the Step deliberately does not carry (design §2.8) - but the
    //ROSTER it indexes is part of the Step, and an undone `addInstrument` or a redone removal
    //shrinks it under the selection. Left past the end, `currentInstrument` is undefined: a
    //TypeError on the next note key or MIDI note, and any note still entered would land on a
    //trackIndex serialize() drops. Clamped, not restored - which layer was selected stays unsaved.
    layer = Math.min(layer, song.instruments.length - 1);
    selectColumn(memo.selected, true);
    settings.bpm = { ...settings.bpm, value: song.bpm };
    settings.pitch = { ...settings.pitch, value: song.pitch };
    settings.reverb = { ...settings.reverb, value: song.reverb };
    updateSettings();
    //the reverb node is live and outside the song, so it follows the restored value the same way
    //loadSong makes it follow a loaded one
    AudioProvider.setReverb(song.reverb);
    //a Step can add, remove or swap tracks, so the loaded Instrument array is re-requested for the
    //notes' track indexes to address the right instruments again
    syncInstruments();
    //ADR-0006, and FORCED: a Step can move columns out from under the transport's cursor, so the
    //committed window is rebuilt from the selection this walk landed on rather than resynced in
    //place. It is why undo/redo do not ride handleAutoSave, which resyncs unforced.
    resyncPlayback(true);
    //...and it is still editing activity, so an undo-heavy session keeps autosaving (see `changes`)
    countActivity();
  }

  function undo() {
    composerUsage.undone();
    walkHistory('undo');
  }

  function redo() {
    walkHistory('redo');
  }

  // The bulk tools below count changes bare rather than through handleAutoSave, so each carries
  // its own resync — the ADR-0006 rule is the same either way: the resync runs right after the
  // mutation. (copyColumns mutates nothing that sounds; its resync is the uniform rule
  // recommitting an unchanged window, and keeping the sites identical beats special-casing one.)
  function copyColumns(targetLayer: number | 'all') {
    // the copied tracks go in the same assignment as the columns, and they are the SOURCE song's:
    // read them now, because by paste time this component may be showing another song entirely
    clipboard = {
      columns: song.copyColumns(selectedColumns, targetLayer),
      tracks: song.clipboardTracks(),
      cut: null,
    };
    emit('composer.columns.copied', {
      detail: targetLayer === 'all' ? 'all' : 'layer',
      value: clipboard.columns.length,
    });
    changes++;
    resyncPlayback();
    selectedColumns = [];
  }

  /**
   * CUT (CONTEXT.md: Cut): what Copy takes, plus the notes the next paste MOVES. Nothing leaves
   * the song here - the paste takes the cut's notes out in its own Undo Step - so this is Copy's
   * path with the cut beside it, down to the uniform tail, and it is guarded where Copy is not only
   * because the paste it sets up writes.
   */
  function cutColumns(targetLayer: number | 'all') {
    if (songLocked) return;
    // ONE assignment, as in copyColumns: the snapshot, the terms it was written in and the live
    // notes it moves all describe the same moment
    clipboard = {
      columns: song.copyColumns(selectedColumns, targetLayer),
      tracks: song.clipboardTracks(),
      cut: { ...song.cutSource(selectedColumns, targetLayer), song },
    };
    emit('composer.columns.cut', {
      detail: targetLayer === 'all' ? 'all' : 'layer',
      value: clipboard.columns.length,
    });
    changes++;
    resyncPlayback();
    selectedColumns = [];
  }

  function pasteColumns(insert: boolean, targetLayer: number | 'all') {
    if (songLocked) return;
    // a cut from another song is undefined here and pastes as the copy it also is (pendingCut)
    const cut = pendingCut ?? undefined;
    if (targetLayer === 'all') song.pasteColumns(clipboard.columns, insert, clipboard.tracks, cut);
    else if (Number.isFinite(targetLayer))
      song.pasteLayer(clipboard.columns, insert, targetLayer, clipboard.tracks, cut);
    // A CUT MOVES ONCE: from here the clipboard pastes as the copy it also is, so a second paste
    // places the notes again rather than taking out notes that have already left
    if (clipboard.cut !== null) clipboard = { ...clipboard, cut: null };
    syncInstruments();
    changes++;
    resyncPlayback();
    emit(cut ? 'composer.columns.moved' : 'composer.columns.pasted', {
      detail: insert ? 'insert' : 'replace',
      value: clipboard.columns.length,
    });
  }

  function eraseColumns(targetLayer: number | 'all') {
    if (songLocked) return;
    song.eraseColumns(selectedColumns, targetLayer);
    changes++;
    resyncPlayback();
    selectedColumns = [song.selected];
  }

  function moveNotesBy(amount: number, position: number | 'all') {
    if (songLocked) return;
    // ONE UNIT IS ONE ROW OF THE CANVAS IN FRONT OF THE USER (ADR-0015), and this call site is the
    // only place that knows which canvas that is: the Pro View's rows are semitones, the Compressed
    // View's are Song-Grid rows. `proView` already excludes the preview - see its declaration.
    song.moveNotesBy(selectedColumns, amount, position, proView ? 'semitone' : 'row');
    changes++;
    resyncPlayback();
  }

  /**
   * The layer panel's reorder: a row dragged to another place in the list, or the settings popup's
   * up/down arrows (a move to the neighbour). One Undo Step, notes and roster together (ADR-0013).
   *
   * THE SELECTION STAYS ON THE SAME TRACK, wherever the move leaves it: a reorder changes where a
   * layer sits, never which one the keyboard writes to, so it neither selects nor auditions.
   */
  function moveLayer(from: number, to: number, via: 'drag' | 'button') {
    if (songLocked) return;
    const last = song.instruments.length - 1;
    if (from === to || from < 0 || to < 0 || from > last || to > last) return;
    // A note held on a key or a MIDI note is being recorded on a track INDEX, which the move is about
    // to give to another track - so it ends here and keeps the span it has, the way a layer change
    // ends it. A finger can hold a key while another drags a row.
    dismissDurationPopover();
    endAllSustainRecordings();
    abandonNotePresses();
    song.moveTrack(from, to);
    // BEFORE the funnel below, as in mergeLayer: the engine list is re-requested for the notes' new
    // track indexes, and sync() reorders it synchronously, reusing every instrument already loaded
    syncInstruments(song);
    layer = selectionAfterLayerMove(layer, from, to);
    // the note-edit funnel: the ADR-0006 resync plus the autosave cadence
    handleAutoSave();
    emit('composer.layer.moved', { detail: via, value: Math.abs(to - from) });
  }

  function deleteColumns() {
    if (songLocked) return;
    // no validateBreakpoints() chained on: deleteColumns() runs it itself, like the other paths
    // that shrink the column array. It did not use to, and while that was so, this call site was
    // what kept a deleted column's breakpoint out of the saved song
    song.deleteColumns(selectedColumns);
    changes++;
    resyncPlayback(true);
    selectedColumns = [song.selected];
  }

  async function changeMidiVisibility(visible: boolean): Promise<boolean> {
    if (visible) {
      if (isMidiVisible || midiOpening) return isMidiVisible;

      // Settle everything which could write later from a release/pagehide/selection move. A sustain
      // recording is an edit that began before the lock, so it gets its normal final quantization;
      // only its automatic persistence is held back for the explicit question immediately below.
      dismissDurationPopover();
      abandonNoteHolds();
      abandonNotePresses();
      suppressAutoSave = true;
      try {
        endAllSustainRecordings();
      } finally {
        suppressAutoSave = false;
      }

      // Lock while the asynchronous question is visible so a physical key or MIDI event cannot
      // create a new edit after the state the question refers to has been settled.
      midiOpening = true;
      if (songIsDirty) {
        const shouldSave = await askForSongUpdate();
        if (shouldSave === null) {
          midiOpening = false;
          return false;
        }
        if (shouldSave && !(await updateSong(song))) {
          midiOpening = false;
          return false;
        }
      }
      if (!mounted) {
        midiOpening = false;
        return false;
      }

      // Taken only once opening is accepted, so the file a drop queued during the question is the
      // one installed. A cancelled attempt is abandoned by its requester (openImporterWith clears
      // the queue), and the pending slot is emptied here unread: its hand-off was only ever valid at
      // mount, so whatever is in it now was left behind by a navigation that never happened.
      pendingMidiFile = queuedMidiFile;
      queuedMidiFile = null;
      clearPendingMidiImport();
      midiPreviewLoaded = false;
      isMidiVisible = true;
      midiOpening = false;
      emit('composer.song.created', { detail: 'midi' });
      midiImportUsage.opened();
      return true;
    }

    // The live preview remains installed, and `midiPreviewLoaded` deliberately SURVIVES the close:
    // it is what keeps the promoted preview dirty (see songIsDirty), the preview's own history being
    // a fresh, clean one. Only a real save - or another song replacing this one - clears it, so
    // opening and closing the empty panel still turns no untouched song into unsaved work.
    pendingMidiFile = null;
    if (isMidiVisible) midiImportUsage.closed();
    isMidiVisible = false;
    midiOpening = false;
    return true;
  }

  /**
   * Every request to OPEN the importer - its own button and a handed-over file alike - comes through
   * here, so a request made while another is still on the save question joins that one.
   */
  function requestMidiImporter(): Promise<boolean> {
    if (isMidiVisible) return Promise.resolve(true);
    importerOpening ??= changeMidiVisibility(true).finally(() => (importerOpening = null));
    return importerOpening;
  }

  /**
   * Open the MIDI importer with `file` in it - by the same door its own button uses, so a dirty
   * song is still asked about first. Already open, the file replaces the one in it; mid-question, it
   * is queued for the importer that question opens. Resolves to whether the importer took the file;
   * a refused opening drops it, so it cannot turn up later in an importer opened by hand.
   */
  async function openImporterWith(file: File): Promise<boolean> {
    if (isMidiVisible) {
      pendingMidiFile = file;
      midiParserMount++;
      return true;
    }
    queuedMidiFile = file;
    const opened = await requestMidiImporter();
    if (!opened) queuedMidiFile = null;
    return opened;
  }

  async function downloadSong(songToDownload: SerializedSong, as: 'song' | 'midi') {
    try {
      if (songToDownload.id === song.id) {
        if (autoSaves()) {
          await updateSong(song);
          songToDownload = song.serialize();
        } else {
          if (
            await asyncConfirm(
              t('composer:ask_download_of_current_song', { song_name: songToDownload.name })
            )
          ) {
            await updateSong(song);
            songToDownload = song.serialize();
          }
        }
      }
      if (as === 'song') {
        const parsed = songService.parseSong(songToDownload);
        songToDownload.data.appName = APP_NAME;
        const songName = songToDownload.name;
        // The current format, plus the legacy sheet fields where the game's config asks for
        // them (ADR-0007 addendum, see legacySheetExport.ts).
        const { file, droppedNotes } = serializeForDownload(parsed);
        fileService.downloadSong([file], `${songName}.${APP_NAME.toLowerCase()}sheet`);
        logger.success(t('logs:song_downloaded'));
        if (droppedNotes > 0)
          logger.warn(
            t('toast:notes_left_out'),
            t('logs:old_format_export_dropped_notes', { count: droppedNotes })
          );
        emit('composer.song.downloaded');
        emit('composer.export.finished', { detail: 'json' });
      } else if (as === 'midi') {
        emit('composer.export.started', { detail: 'midi' });
        const agrees = await asyncConfirm(t('menu:midi_download_warning'));
        const parsed = songService.parseSong(songToDownload);
        if (parsed instanceof VsrgSong) throw new Error("Can't convert Vsrg to MIDI");
        const midi = parsed.toMidi();
        if (!agrees) {
          emit('composer.export.cancelled', { detail: 'midi' });
          return;
        }
        fileService.downloadMidi(midi);
        logger.success(t('logs:song_downloaded'));
        emit('composer.export.finished', { detail: 'midi' });
      }
    } catch (e) {
      console.error(e);
      logger.error(t('logs:error_downloading_song'));
    }
  }

  /**
   * Offline audio export of one song row. The save-before-export question applies ONLY to the
   * song open here, and only while it is dirty — any other row already IS what is stored. Its
   * shape is prepareToLeave's: autosave saves silently, otherwise the answer decides which
   * version goes out, and a cancel abandons the export rather than picking one.
   */
  async function exportSongAudio(songToExport: SerializedSong) {
    if (songToExport.id === song.id && songIsDirty) {
      if (song.id === null || song.name === 'Untitled') {
        //never stored, so there is no saved version to fall back on and nothing updateSong could
        //write without stopping to ask for a name mid-export: what is on screen is what goes out
        logger.warn(t('toast:song_not_saved_yet'), t('logs:exporting_unsaved_song'));
        return exportAudio(song, song.name, exportStage);
      }
      if (autoSaves()) {
        await updateSong(song);
        return exportAudio(song, song.name, exportStage);
      }
      const shouldSave = await asyncConfirm(
        t('question:unsaved_song_save', { song_name: song.name }),
        true
      );
      if (shouldSave === null) return;
      if (shouldSave) {
        await updateSong(song);
        return exportAudio(song, song.name, exportStage);
      }
    }
    //any other row, a clean open song, or a "no" above: `songToExport` is the version the caller
    //looked up before the question was asked, so a "no" exports what was last saved
    try {
      const parsed = songService.parseSong(songToExport);
      if (parsed instanceof VsrgSong) throw new Error("Can't render a Vsrg song to audio");
      await exportAudio(parsed, parsed.name, exportStage);
    } catch (e) {
      console.error(e);
      logger.error(t('toast:audio_not_exported'));
    }
  }

  /** The audio export's stages as the Composer's usage events (detail = wav or mp3). */
  function exportStage(stage: AudioExportStage, format: AudioExportFormat) {
    emit(`composer.export.${stage}` as const, { detail: format });
  }

  async function exportCurrentSongAudio() {
    //the menu's entry is the open song's own row, so it hands the STORED copy over and the flow
    //above answers it identically to the song list — including which version a "no" exports. A
    //song that has never been stored falls through to that flow's unsaved branch on its own.
    const stored = song.id === null ? null : await songService.getSongById(song.id);
    return exportSongAudio(stored ?? song.serialize());
  }
</script>

{#snippet playIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="18"
    width="18"
    xmlns="http://www.w3.org/2000/svg"
    style="color:var(--icon-color)"
    ><path
      d="M424.4 214.7L72.4 6.6C43.8-10.3 0 6.1 0 47.9V464c0 37.5 40.7 60.1 72.4 41.3l352-208c31.4-18.5 31.5-64.1 0-82.6z"
    /></svg
  >
{/snippet}

{#snippet pauseIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="18"
    width="18"
    xmlns="http://www.w3.org/2000/svg"
    style="color:var(--icon-color)"
    ><path
      d="M144 479H48c-26.5 0-48-21.5-48-48V79c0-26.5 21.5-48 48-48h96c26.5 0 48 21.5 48 48v352c0 26.5-21.5 48-48 48zm304-48V79c0-26.5-21.5-48-48-48h-96c-26.5 0-48 21.5-48 48v352c0 26.5 21.5 48 48 48h96c26.5 0 48-21.5 48-48z"
    /></svg
  >
{/snippet}

{#snippet addColumnIcon()}
  <svg
    width="194.40327mm"
    height="290.853mm"
    viewBox="0 0 194.40327 290.85299"
    xmlns="http://www.w3.org/2000/svg"
    class="tool-icon"
    style="fill:currentcolor"
  >
    <!-- mirrored so the bar is on the LEFT and the sign on the right: |+ and |- read as "after
         this column", which is where the column is added or taken away -->
    <g transform="matrix(-1 0 0 1 194.40327 0)">
      <rect
        width="50.962246"
        height="290.853"
        x="143.44104"
        y="2.4868996e-14"
        rx="15.05095"
        ry="17.061689"
      />
      <path
        d="m 42.968955,90.42652 c -2.198688,0 -3.96875,1.770063 -3.96875,3.96875 v 35.03145 H 3.9687499 C 1.7700625,129.42672 0,131.19678 0,133.39547 v 24.0621 c 0,2.19869 1.7700625,3.96875 3.9687499,3.96875 H 39.000205 v 35.03145 c 0,2.19869 1.770062,3.96875 3.96875,3.96875 h 24.062613 c 2.198687,0 3.968749,-1.77006 3.968749,-3.96875 v -35.03145 h 35.030933 c 2.19869,0 3.96875,-1.77006 3.96875,-3.96875 v -24.0621 c 0,-2.19869 -1.77006,-3.96875 -3.96875,-3.96875 H 71.000317 V 94.39527 c 0,-2.198687 -1.770062,-3.96875 -3.968749,-3.96875 z"
      />
      <rect width="7.8557625" height="1.5711526" x="57.085205" y="139.30885" rx="3.96875" />
    </g>
  </svg>
{/snippet}

{#snippet removeColumnIcon()}
  <svg
    width="194.40327mm"
    height="290.853mm"
    viewBox="0 0 194.40327 290.85299"
    xmlns="http://www.w3.org/2000/svg"
    class="tool-icon"
    style="fill:currentcolor"
  >
    <!-- mirrored so the bar is on the LEFT and the sign on the right: |+ and |- read as "after
         this column", which is where the column is added or taken away -->
    <g transform="matrix(-1 0 0 1 194.40327 0)">
      <rect
        width="50.962246"
        height="290.853"
        x="143.44104"
        y="2.4868996e-14"
        rx="15.05095"
        ry="17.061689"
      />
      <rect width="110.35661" height="35.805271" x="0" y="127.52386" rx="3.96875" />
    </g>
  </svg>
{/snippet}

<!-- THE VIEW LOCK'S TWO STATES (Pro View only), a closed padlock while the frame is pinned to the
     current layer's Editable Zone and an open one while it can be panned. Same 448x512 Font Awesome
     viewBox and the same 16px box as the four tools above it, so the column stays one column. -->
{#snippet lockedViewIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="16"
    width="16"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M400 224h-24v-72C376 68.2 307.8 0 224 0S72 68.2 72 152v72H48c-26.5 0-48 21.5-48 48v192c0 26.5 21.5 48 48 48h352c26.5 0 48-21.5 48-48V272c0-26.5-21.5-48-48-48zm-104 0H152v-72c0-39.7 32.3-72 72-72s72 32.3 72 72v72z"
    /></svg
  >
{/snippet}

{#snippet unlockedViewIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="16"
    width="16"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M400 256H152V152c0-39.7 32.3-72 72-72s72 32.3 72 72v8c0 13.3 10.7 24 24 24h32c13.3 0 24-10.7 24-24v-8C376 68.2 307.8 0 224 0S72 68.2 72 152v104H48c-26.5 0-48 21.5-48 48v160c0 26.5 21.5 48 48 48h352c26.5 0 48-21.5 48-48V304c0-26.5-21.5-48-48-48z"
    /></svg
  >
{/snippet}

{#snippet toolsIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 512 512"
    height="16"
    width="16"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M501.1 395.7L384 278.6c-23.1-23.1-57.6-27.6-85.4-13.9L192 158.1V96L64 0 0 64l96 128h62.1l106.6 106.6c-13.6 27.8-9.2 62.3 13.9 85.4l117.1 117.1c14.6 14.6 38.2 14.6 52.7 0l52.7-52.7c14.5-14.6 14.5-38.2 0-52.7zM331.7 225c28.3 0 54.9 11 74.9 31l19.4 19.4c15.8-6.9 30.8-16.5 43.8-29.5 37.1-37.1 49.7-89.3 37.9-136.7-2.2-9-13.5-12.1-20.1-5.5l-74.4 74.4-67.9-11.3L334 98.9l74.4-74.4c6.6-6.6 3.4-17.9-5.7-20.2-47.4-11.7-99.6.9-136.6 37.9-28.5 28.5-41.9 66.1-41.2 103.6l82.1 82.1c8.1-1.9 16.5-2.9 24.7-2.9zm-103.9 82l-56.7-56.7L18.7 402.8c-25 25-25 65.5 0 90.5s65.5 25 90.5 0l123.6-123.6c-7.6-19.9-9.9-41.6-5-62.7zM64 472c-13.2 0-24-10.8-24-24 0-13.3 10.7-24 24-24s24 10.7 24 24c0 13.2-10.7 24-24 24z"
    /></svg
  >
{/snippet}

<PageMetadata
  image={SHARE_IMAGES.composer}
  text={song.name !== 'Untitled'
    ? documentTitle(`${song.name} - ${t('home:composer_name')}`)
    : documentTitle(t('home:composer_title', { APP_NAME: game.display.name }))}
  description="Create or edit songs with the composer, using up to 52 layers, tempo changers, multiple instruments and pitches. You can also convert a MIDI, video or audio into a sheet."
/>
{#if isMidiVisible}
  {#key midiParserMount}
    <MidiParser
      data={{
        selectedColumn: song.selected,
        selectedLayer: layer,
      }}
      initialFile={pendingMidiFile}
      functions={{
        changeMidiVisibility,
        loadSong,
        highlightLayers: (layers) => (importerOpenLayers = layers),
      }}
    />
  {/key}
{/if}
<!-- `composer-grid-in-preview` keeps /theme's composer preview on the pre-existing centred layout:
     App.css's desktop block gives the real page a permanent sidebar column and a canvas that fills
     the window, neither of which fits a small box inside a scrolling page (same exclusion as
     `.canvas-wrapper-in-preview` and ComposerMenu's `composer-menu-sidebar`). -->
<!-- `composer-grid-pro` is the Pro View's whole DOM difference (CONTEXT.md; App.css's own PRO VIEW
     block): the canvas' row takes the frame, the keyboard becomes a bottom sheet over it and the
     tempo changers get their own slot. IT IS LIVE IN THE PREVIEW TOO - the two classes land
     together there, and App.css's `.composer-grid-pro.composer-grid-in-preview` block is what makes
     the frame the preview's card instead of the window (`height: 100%`, and a sheet anchored to the
     card rather than fixed to the viewport). -->
<div
  class={[
    'composer-grid',
    'appear-on-mount',
    inPreview && 'composer-grid-in-preview',
    proView && 'composer-grid-pro',
    proView && keyboardSheetRaised && 'composer-grid-pro-raised',
  ]}
>
  <!-- `--canvas-row-height` is the canvas' row (see `canvasRowHeight`); InstrumentControls takes the
       layer list's `min-height` from it, less this column's play button and undo/redo row. -->
  <div class="column composer-left-control" style:--canvas-row-height={canvasRowHeightCss}>
    <AppButton
      class="flex-centered"
      style="height:3rem;min-height:3rem;border-radius:0.3rem;background-color:var(--primary-darken-10)"
      onclick={() => {
        const wasPlaying = playbackActive;
        togglePlay();
        syncTabsPlaying(!wasPlaying);
      }}
      ariaLabel={playbackActive ? t('common:pause') : t('common:play')}
    >
      {#if playbackActive}
        {@render pauseIcon()}
      {:else}
        {@render playIcon()}
      {/if}
    </AppButton>
    <!-- UNDO / REDO (ADR-0013), where the tools panel's old undo button went: the edits it reverses
         are made with that panel CLOSED, so it belongs on the one column that is always on screen.
         A SECONDARY ROW under the play button - two buttons sharing its width at two thirds its
         height - rather than a third full-size control, because this column's one primary control
         is transport.
         `min-width:0` is load-bearing: `.app-button`'s 5rem floor is wider than half of this
         column (6.2rem, 5.4rem under 1000px), so without it the pair overflows the sidebar.
         Enabled off the history itself, which is the only thing that knows whether there is a Step
         to walk - and off `songLocked` like every other write while the importer holds the song.
         `composer-history-buttons` carries ONE declaration (App.css) - the heavier stroke these two
         lucide glyphs are drawn at. -->
    <div class="row composer-history-buttons" style="gap:0.2rem;margin-top:0.2rem">
      <AppButton
        class="flex-centered"
        style="color: var(--icon-color);font-size:1rem;flex:1;min-width:0;height:2rem;min-height:2rem;padding:0;border-radius:0.3rem;background-color:var(--primary-darken-10)"
        disabled={songLocked || !history.canUndo}
        onclick={undo}
        tooltip={t('common:undo')}
        tooltipPosition="right"
        ariaLabel={t('common:undo')}
      >
        <IconUndo />
      </AppButton>
      <AppButton
        class="flex-centered"
        style="color: var(--icon-color);font-size:1rem;flex:1;min-width:0;height:2rem;min-height:2rem;padding:0;border-radius:0.3rem;background-color:var(--primary-darken-10)"
        disabled={songLocked || !history.canRedo}
        onclick={redo}
        tooltip={t('common:redo')}
        tooltipPosition="right"
        ariaLabel={t('common:redo')}
      >
        <IconRedo />
      </AppButton>
    </div>
    <InstrumentControls
      instruments={song.instruments}
      selected={layer}
      usedLayers={usedLayersInSelectedColumn}
      highlightedLayers={importerOpenLayers}
      onLayerSelect={changeLayer}
      onInstrumentAdd={addInstrument}
      onInstrumentChange={editInstrument}
      onInstrumentDelete={removeInstrument}
      onMoveLayer={moveLayer}
      onMerge={mergeLayer}
      onEditGroupStart={beginInstrumentEditGroup}
      onEditGroupEnd={endInstrumentEditGroup}
      songPitch={song.pitch}
      songReverb={settings.reverb.value}
      {songLocked}
      onSettingsOpenChange={layerSettingsOpenChanged}
    />
  </div>
  <div class="top-panel-composer" style="grid-area:b">
    <!-- THE CANVAS AND THE TOOL COLUMN'S ROW. `fit-content` is as tall as the CANVAS, which is what
         the Compressed View wants (the keyboard follows underneath) and what held the Pro View's
         tool column - and with it the tempo changers at its foot - to the canvas' bottom edge,
         above the sliver and the song-info row with a band of nothing under them. In the Pro View
         it takes the whole grid row instead, so the column runs to the window's own bottom; the
         canvas keeps its own height either way (App.css gives `.canvas-wrapper` `align-self:
         flex-start` there). Inline rather than in App.css because an inline `height` is exactly
         what a stylesheet rule cannot override. -->
    <div
      class="row"
      style="height:{proView ? '100%' : 'fit-content'};width:100%"
      bind:clientHeight={canvasRowHeight}
    >
      <!--
        BOTH KEYS, AS ONE STRING. A flip of either one changes the canvas' size, every column
        texture in the ComposerCache and (for `proView`) which end of the canvas the mini-timeline
        is drawn at, none of which ComposerRenderer re-derives after construction - so it is
        remounted instead, exactly as `columnsPerCanvas` has always been. A template literal and not
        an array: an array literal is a fresh identity every time it is evaluated, which is not what
        `{#key}` compares.
      -->
      {#key `${settings.columnsPerCanvas.value}|${proView}`}
        <ComposerCanvas
          columns={song.columns}
          structureVersion={song.structureVersion}
          {isPlaying}
          {playbackColumnStartMs}
          {playbackAnchorGeneration}
          instruments={song.instruments}
          songPitch={song.pitch}
          selected={song.selected}
          currentLayer={layer}
          {inPreview}
          {previewHeight}
          {previewWidth}
          {settings}
          breakpoints={song.breakpoints}
          {selectedColumns}
          cutColumns={cutColumnIndexes}
          {viewLocked}
          keyboardRaised={keyboardSheetRaised}
          {overlayDismissesClicks}
          {songLocked}
          {selectColumn}
          {toggleBreakpoint}
          onProCellTap={handleProCellTap}
          rightPress={rightPressHandlers}
          onProCellLongPress={handleProCellLongPress}
          onProCellLongPressDrag={dragPopoverSpan}
          onProCellLongPressEnd={handleProCellLongPressEnd}
          onCanvasMeasures={(measures) => (canvasMeasures = measures)}
          onKeyboardDismiss={() => (keyboardRaised = false)}
          onViewUnlock={() => (viewLocked = false)}
          onAddPage={() => addColumns(Number(settings.beatMarks.value) * 4, 'end')}
          {heldNoteKeyCodes}
        />
      {/key}
      <div class="buttons-composer-wrapper-right">
        <CanvasTool
          onclick={() => addColumns(1, song.selected)}
          disabled={songLocked}
          tooltip={t('composer:add_column')}
          ariaLabel={t('composer:add_column')}
        >
          {@render addColumnIcon()}
        </CanvasTool>
        <CanvasTool
          onclick={() => removeColumns(1, song.selected)}
          disabled={songLocked}
          tooltip={t('composer:remove_column')}
          ariaLabel={t('composer:remove_column')}
        >
          {@render removeColumnIcon()}
        </CanvasTool>
        <!-- no add-page tool here: the canvas draws that button past the last column, where the
             page it adds will be (ComposerRenderer's ADD_PAGE_FILL_ALPHA) -->
        <CanvasTool
          onclick={toggleTools}
          toggled={isToolsVisible}
          tooltip={t('composer:open_tools')}
          ariaLabel={t('composer:open_tools')}
        >
          {@render toolsIcon()}
        </CanvasTool>
        <!-- THE VIEW LOCK, a fourth tool in this same column and only in the Pro View - there is no
             frame to lock in the Compressed View, whose canvas shows every row of every column at
             once. Locked (the default), the canvas stays framed on the current layer's Editable Zone
             and a drag scrolls horizontally as it always has; unlocked, that drag pans vertically as
             well and the frame stays where the hand left it, until this button eases it back
             (CONTEXT.md: View Lock). App.css's `.composer-grid-pro` variant of this column is what
             keeps four buttons the size three were. -->
        {#if proView}
          <CanvasTool
            onclick={() => (viewLocked = !viewLocked)}
            toggled={!viewLocked}
            tooltip={viewLocked
              ? t('composer:unlock_view_description')
              : t('composer:lock_view_description')}
            ariaLabel={viewLocked ? t('composer:unlock_view') : t('composer:lock_view')}
          >
            {@render (viewLocked ? lockedViewIcon : unlockedViewIcon)()}
          </CanvasTool>
          <!-- THE TEMPO CHANGERS' PRO SLOT. The same component the keyboard renders in the
               Compressed View (ComposerTempoChangers), rendered HERE instead: in the Pro View the
               keyboard is a bottom SHEET that spends most of its life translated off-screen, and
               these must stay reachable while it is down (spec §8).

               INSIDE THIS COLUMN, as its last row, rather than floated into the corner underneath
               it. "Aligned under the right CanvasTool column" was a coordinate before the phase E
               mobile pass and is a grid row now, because a floated slot only LOOKS aligned while
               the window is tall: the tools pack from the top and the slot is pinned to the
               bottom, so on a landscape phone (850x420) the two met and the tempo buttons covered
               the View Lock. As a row of the same grid they cannot overlap at any height - the
               tools shrink toward it instead (App.css's `repeat(5, ...) 1fr`). -->
          <ComposerTempoChangers
            currentColumn={song.selectedColumn}
            {handleTempoChanger}
            {songLocked}
          />
        {/if}
      </div>
    </div>
  </div>
  <!-- THE PRO VIEW'S KEYBOARD OVERLAY, in two pieces:

       1. the KEYBOARD itself, unchanged - the same component, still mounted while it is down. What
          a lowered sheet SHOWS turns on whether the song is running: stopped it stays live, which
          is what makes browsing and editing with it down work; playing it shows nothing at all and
          costs nothing per column (`noteStatesCleared` above, spec §4). It paints its own SCRIM
          (App.css's `.composer-keyboard-wrapper::before`), which is why there is no backdrop
          element here any more: the scrim is the sheet's own band plus a fading head, so the canvas
          above it stays bright, live and scrollable, and a settled tap on it is what dismisses the
          sheet (spec §7, composerInput.stageReleaseIntent) - the swallow is that rule rather than
          an element the press cannot get past.
       2. the SLIVER's tap target, in front of the lowered sheet so raising it cannot also press a
          key. It is gone once the sheet is up, where the canvas is what a tap outside means.

       The Compressed View renders neither and the keyboard is simply the bottom of the page. -->
  <ComposerKeyboard
    functions={{
      handleClick,
      handleNoteRelease,
      handleNoteDrag,
      handleNoteLongPress,
      registerNoteElement,
      selectColumnFromDirection,
      handleTempoChanger,
    }}
    data={{
      isPlaying,
      settings,
      currentLayer: layer,
      instruments: song.instruments,
      keyboard: layers[layer],
      currentColumn: song.selectedColumn,
      heldButtons,
      pitch: song.instruments[layer]?.pitch || song.pitch,
      songPitch: song.pitch,
      noteNameType: settings.noteNameType.value,
      proView,
      noteStatesCleared,
      songLocked,
    }}
  />
  {#if proView}
    <!-- ...and not while the tools are open: the sheet is forced down then (keyboardSheetRaised),
         so this tap could only write a raise the panel refuses to show. -->
    {#if !keyboardSheetRaised && !isToolsVisible}
      <button
        class="composer-keyboard-sliver"
        aria-label={t('composer:show_keyboard')}
        onclick={() => (keyboardRaised = true)}
      ></button>
    {/if}
  {/if}
  {#if durationPopover && popoverSpan !== null}
    <ComposerDurationPopover
      span={popoverSpan}
      maxSpan={popoverMaxSpan}
      anchor={durationPopover.anchor}
      holdActive={durationPopover.holdActive}
      onChange={setPopoverSpan}
      onClose={dismissDurationPopover}
      disabled={songLocked}
    />
  {/if}
</div>
<ComposerMenu
  data={{
    settings,
    hasChanges: songIsDirty,
    currentSongId: song.id,
    currentSongName: song.name,
    songLocked,
  }}
  functions={{
    loadSong: loadSongFromMenu,
    renameSong,
    downloadSong,
    exportSongAudio,
    exportCurrentSongAudio,
    createNewSong,
    changePage,
    updateThisSong,
    handleSettingChange,
    changeVolume,
    changeMidiVisibility: (visible: boolean) =>
      visible ? requestMidiImporter() : changeMidiVisibility(false),
  }}
  {inPreview}
  onPanelOpenChange={(open) => (menuDismissesClicks = open)}
/>
<ComposerTools
  data={{
    isToolsVisible,
    layer,
    hasCopiedColumns: clipboard.columns.length > 0,
    cutPending: pendingCut !== null,
    selectedColumns,
    proView,
    songLocked,
  }}
  functions={{
    copyColumns,
    cutColumns,
    eraseColumns,
    moveNotesBy,
    pasteColumns,
    deleteColumns,
    resetSelection,
  }}
/>
<!-- `song-info-pro` and not a descendant selector: this overlay is a SIBLING of `.composer-grid`, so
     `.composer-grid-pro .song-info` would never match it. All it changes is the SHAPE - the name and
     the time side by side across the window's bottom rather than stacked in its corner, so the line
     it floats over the canvas is one row of the axis instead of two. It reserves nothing and is
     under the keyboard sheet, which may cover it (App.css, user revision 2026-08-22). -->
<div class={['song-info', proView && 'song-info-pro']}>
  <div class="song-info-content">
    <div class="text-ellipsis">
      {song.name}{#if music.on && music.signedIn}<PlaceMark
          id={song.id}
          name={song.name}
          tooltipPosition="top"
        />{/if}
    </div>
    <div>
      {formatMs(songLength.current)}
      /
      {formatMs(songLength.total)}
    </div>
  </div>
</div>
