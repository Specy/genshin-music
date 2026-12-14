<script lang="ts">
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import { game } from '$game';
  import AppBackground from '$cmp/theme/AppBackground.svelte';
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { ClickType, clamp, isFocusable } from '$core/utils/Utilities';
  import { buttonToNumber, effectiveTrackPitch } from '$core/Songs/noteIds';
  import type { Pitch } from '$core/legacyConfig';
  import { DEFAULT_VSRG_KEYS_MAP } from '$core/legacyConfig';
  import { t } from '$i18n/binding.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import DecoratedCard from '$cmp/layout/DecoratedCard.svelte';
  import VsrgComposerMenu from '$cmp/pages/VsrgComposer/VsrgComposerMenu.svelte';
  import VsrgTop from '$cmp/pages/VsrgComposer/VsrgTop.svelte';
  import VsrgBottom from '$cmp/pages/VsrgComposer/VsrgBottom.svelte';
  import type { VsrgHitObjectType } from '$cmp/pages/VsrgComposer/VsrgBottom.svelte';
  import VsrgComposerCanvas from '$cmp/pages/VsrgComposer/VsrgComposerCanvas.svelte';
  import VsrgGenerateDialog from '$cmp/pages/VsrgComposer/VsrgGenerateDialog.svelte';
  import {
    NO_PLACE,
    VsrgSong,
    type VsrgHitObject,
    type VsrgSongHistory,
    type VsrgTrackModifierPatch,
    type VsrgTrackPatch,
    type VsrgSongKeys,
  } from '$core/Songs/VsrgSong.svelte';
  import type { SnapPoint } from '$core/types';
  import type { SettingUpdate } from '$core/types/SettingsPropriety';
  import type { VsrgComposerSettingsDataType } from '$core/BaseSettings';
  import { AudioPlayer } from '$lib/audio/AudioPlayer';
  import { VsrgRunAudio, unmutedLayers } from '$lib/audio/VsrgRunAudio';
  import { AudioProvider } from '$lib/providers/AudioProvider';
  import { KeyboardProvider } from '$lib/providers/KeyboardProvider';
  import type { KeyboardEventData } from '$lib/providers/KeyboardProvider';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import { askSongName } from '$lib/music/songPlaces.svelte';
  import { EditorSession, writtenAsBegun } from '$lib/music/editorSession.svelte';
  import { backgroundCounts } from '$cmp/pages/VsrgComposer/chartChanges';
  import { music } from '$lib/music/switch.svelte';
  import { createShortcutListener, type ShortcutListener } from '$stores/KeybindsStore.svelte';
  import { registerLeaveHandler } from '$stores/navigationGuard.svelte';
  import { settingsService } from '$core/Services/SettingsService';
  import { vsrgComposerStore } from '$stores/VsrgComposerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { savedForm, stampSaved } from '$lib/music/lastEditor';
  import { songService } from '$core/Services/SongService';
  import { RecordedSong } from '$core/Songs/RecordedSong';
  import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import type { SerializedSong, Song } from '$core/Songs/Song.svelte';
  import type { RecordedNote } from '$core/Songs/SongClasses';
  import { homeStore } from '$stores/HomeStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { sayIfDamaged } from '$stores/storageMessages';
  import { emit } from '$lib/telemetry';

  // This whole file IS the page (state, lifecycle, every method, the render tree) - unlike
  // Composer.svelte/Player.svelte, which split into a $cmp component + thin route wrapper
  // because both are also mounted a second time in preview mode from theme/+page.svelte. This
  // page has no such second caller, so there's no split to make.
  //
  // QUIRK (load-bearing - read before touching any vsrg mutation in this file): vsrg is a
  // VsrgSong class instance. Svelte 5's $state() runtime proxy never wraps it - only
  // Object.prototype/Array.prototype-rooted values are deep-proxied - so a mutation is observed
  // only if the field it writes is itself a signal on the class.
  //
  // Phases 1 and 2 of the 2026-08-06 reactive-model plan put signals behind the song state this
  // page edits, and the instance is STABLE: this page never reassigns `vsrg` except when it
  // genuinely swaps songs (createNewSong, onSongOpen). Which write publishes what is not uniform,
  // and that is what a mutation here has to be written against:
  //  - name/bpm/pitch/id/folderId (phase 1) and keys/duration/difficulty/snapPoint/audioSongId
  //    are `$state` scalars with public setters, so a write publishes by itself. An EDIT still goes
  //    through the song's mutator (setBpm, setDuration, changeBasepoint, ...), which records its
  //    Undo Step (ADR-0030); `set()` is left for the name and the snap point, which are no steps.
  //  - breakpoints/trackModifiers are `$state.raw`: assigning the field publishes, editing an
  //    element in place publishes NOTHING. Go through vsrg.setBreakpoint/setTrackModifier.
  //  - the track and hit-object graph is behind a private #tracks with a `tracks` getter that
  //    reads one structure signal. Every edit to it - including writing a field on a VsrgHitObject
  //    this file is holding - has to go through a VsrgSong method, or the canvas and the track
  //    list keep painting the previous state with nothing failing anywhere.
  //
  // What replaced refreshVsrg() (`vsrg = vsrg.clone()`, formerly called after every mutation):
  // the model's own mutators. The clone also re-pointed this file's retained hit-object
  // references across each rebuild, and nulled the ones whose object had been deleted; stable
  // identity makes the first job unnecessary, and forgetRemovedHitObjects() below still does the
  // second.
  //
  // The pixi renderer (VsrgComposerCanvas.svelte/VsrgComposerRenderer.ts) is fed the same way the
  // templates are: its canvas component reads the song's fields inside its own $effect and hands
  // the renderer a snapshot. It used to also be poked through vsrgComposerStore events, which the
  // React original emitted from `setState(..., callback)` (i.e. after the new props had landed)
  // but this port emitted synchronously, one flush too early - so those recalculations ran on
  // stale props. The store now carries only the seek command; see VsrgComposerRenderer.update().
  let settings = $state(settingsService.getDefaultVsrgComposerSettings());
  let vsrg: VsrgSong = $state(new VsrgSong('Untitled'));
  // svelte-ignore state_referenced_locally
  vsrg.addTrack('DunDun');
  // One-time seed from the DEFAULT settings - the persisted ones are not readable yet, so onMount
  // re-seeds the same fields (pitch included, which this placeholder would otherwise keep at the
  // constructor's 'C'). Later edits flow through handleSettingChange instead.
  // svelte-ignore state_referenced_locally
  vsrg.set({
    bpm: settings.bpm.value,
    keys: settings.keys.value,
  });

  // svelte-ignore state_referenced_locally
  const audioPlayer = new AudioPlayer(settings.pitch.value);
  /**
   * PLAYBACK ON THE AUDIO CLOCK (ADR-0026). Where playback is is read off the audio clock, and both
   * the background song and the chart's own sounds are committed ahead on it, as the Composer plays
   * a song; the canvas draws where the run is heard. What the person taps or clicks still sounds at
   * once, on audioPlayer. The chart's sounds share audioPlayer's instruments: a change to the chart
   * while it plays takes back what was committed of it and commits it again (the $effect below).
   */
  const runAudio = new VsrgRunAudio({
    chart: {
      tracks: () => vsrg.tracks,
      sound: (trackIndex, id, at, holdMs) =>
        audioPlayer.pressNoteOfInstrument(trackIndex, id, holdMs, undefined, at),
      retract: (fromS) => audioPlayer.cancelScheduledAfter(fromS),
      silence: () => {
        audioPlayer.cancelScheduledAfter(AudioProvider.now());
        audioPlayer.releaseAllNotes();
      },
    },
    onInterrupted: () => {
      isPlaying = false;
      endTakeIfDone();
    },
  });
  let selectedTrack = $state(0);
  let snapPoint: SnapPoint = $state(1);
  /**
   * `$state.raw`, for the same reason as VsrgSong's `breakpoints`/`trackModifiers` and
   * Composer.svelte's `selectedColumns`: this array reaches the pixi renderer, which walks it in
   * full on every scrollable-track draw and indexes it per wheel/snap event, and a deep `$state`
   * proxy turns each of those element reads into a trap plus a dependency registration. Raw keeps
   * the whole-array signal - which is all any consumer here uses - and drops the per-index sources.
   *
   * THE RULE THAT COMES WITH IT: a writer ASSIGNS a new array - calculateSnapPoints() below, which
   * rebuilds the grid from bpm and snapPoint, does. An in-place push/splice publishes nothing.
   */
  let snapPoints: number[] = $state.raw([0]);
  let snapPointDuration = $state(0);
  let selectedHitObject: VsrgHitObject | null = $state(null);
  let scaling = $state(60);
  let selectedType: VsrgHitObjectType = $state('tap');
  let isPlaying = $state(false);
  let lastCreatedHitObject: VsrgHitObject | null = $state(null);
  let audioSong: RecordedSong | null = $state(null);
  /**
   * The same background song BEFORE the flattening above, kept because a ComposedSong's
   * `toRecordedSong()` builds a fresh song and copies no `id`. Generation needs the original for
   * exactly that: `setAudioSong` stores the id and builds one track modifier per instrument off it,
   * and refuses a background song that carries neither.
   */
  let audioSongOriginal: Song | null = $state(null);
  let isGenerateVisible = $state(false);
  /**
   * `$state.raw`, same rule as `snapPoints` above: VsrgComposerRenderer.drawTimeline walks this on
   * every timeline draw. Same rule too - a writer assigns a whole new array, which is what the
   * writes here do anyway (`vsrg.getRenderableNotes()` builds one; the reset paths assign `[]`), so
   * nothing wanted the per-index sources.
   */
  let renderableNotes: RecordedNote[] = $state.raw([]);
  let tempoChanger = $state(1);
  /**
   * THE CHART'S UNDO STEP HISTORY (ADR-0030), and what says whether it has unsaved work: the chart
   * is dirty while `history.isDirty`, so undoing back to the last save makes it clean (CONTEXT.md:
   * Savepoint). It replaced the `changes` counter, which only ever went up.
   *
   * A page field and not a read of `vsrg.history`: that field is no signal, and a fresh history is
   * attached at every chart install (installHistory), so the templates follow this one instead.
   * `$state.raw` because the container keeps its stacks plain on purpose (UndoHistory's header).
   */
  // svelte-ignore state_referenced_locally
  let history: VsrgSongHistory = $state.raw(vsrg.attachHistory());
  /**
   * THE BACKGROUND SONG ON SCREEN, by id: what `audioSong` shows, which an undo or redo can leave
   * behind the chart's own `audioSongId` (followSong shows the chart's one again). Also kept when the
   * chart's background could not be read, so that it is not looked up again on every step.
   */
  let shownBackgroundId: string | null = null;
  /**
   * THE GESTURES THAT SPAN TIME, each one Undo Step (ADR-0030): the group each opened, on the chart
   * it was opened on, so that it is closed on that chart whatever happened meanwhile. Every path that
   * ends a gesture closes its group; a group left open would fold every later edit into one Step.
   *  - `drag`: a hit object picked up on the canvas, from the press to releaseHitObject; `from` is
   *    where it was picked up, so that a press that never moved leaves no Step.
   *  - `keyGroups`: a key held while stopped, from its key down to its key up.
   *  - `take`: a recording take (CONTEXT.md: Take), from the first key tapped while playing to
   *    playback stopping, or to the last held key coming up when that is later. `$state.raw` because
   *    the Undo and Redo buttons are disabled while it is open, as undo is.
   *  - `trackGesture`: a slider dragged in the track panel, from its press to its release.
   */
  let drag: { song: VsrgSong; hitObject: VsrgHitObject; timestamp: number; index: number } | null =
    null;
  const keyGroups: (VsrgSong | undefined)[] = [];
  let take: VsrgSong | null = $state.raw(null);
  let trackGesture: VsrgSong | null = null;

  let lastTimestamp = 0;
  /**
   * The chart open here as sync knows it, while the switch is on (decision 0037 of
   * specy-services): the version it was opened at, which each save says it was made from, so that
   * a save never replaces unseen a version sync took meanwhile; with no unsaved work, a newer
   * version that comes is opened in its place. With the switch off the page saves as it always did.
   */
  const editing = new EditorSession({
    songId: () => vsrg.id,
    // Not while the generation dialog is open: its rolls write the chart open here themselves.
    clean: () => !history.isDirty && !isGenerateVisible,
    reload: (serialized, opened) => {
      const parsed = songService.parseSong(serialized);
      if (!(parsed instanceof VsrgSong)) return;
      editing.hold(opened);
      // A fresh history, clean: loading its background song is no edit of the chart (adoptSong).
      void adoptSong(parsed);
    },
    // A save through sync says who last edited the chart in the very form it writes (lastEditor.ts)
    stamp: (edited, serialized) =>
      edited instanceof VsrgSong ? stampSaved(edited, serialized) : Promise.resolve(),
  });
  const heldKeys: (boolean | undefined)[] = [];
  const pressedDownHitObjects: (VsrgHitObject | undefined)[] = [];
  const cleanup: (() => void)[] = [];

  /**
   * Drop every retained hit-object reference whose object is no longer in the song.
   *
   * This is the half of refreshVsrg() that deleting the clone did NOT make unnecessary. The clone
   * did two things: it re-pointed each retained reference at the freshly copied object (needed
   * only because cloning detached them - stable identity removes that job entirely), and it
   * NULLED any reference it could not find, i.e. one whose hit object had been deleted. Deletion
   * has nothing to do with cloning, so that job survives.
   *
   * Without it, arming a hold note and then right-clicking that same object away leaves
   * lastCreatedHitObject pointing at a detached-but-valid object: the track/note panel stays
   * disabled (.vsrg-top-right-disabled) and the next hold click sets a tail on an object that is
   * not in any track. Worse for selectedHitObject after deleteTrack - the `delete` shortcut would
   * then remove whatever note in the RE-CLAMPED track happens to share its timestamp and index.
   *
   * Called from the paths that REMOVE hit objects, rather than after every edit as refreshVsrg()
   * was: it is the same whole-song scan, just run far less often.
   */
  function forgetRemovedHitObjects() {
    if (selectedHitObject !== null && !vsrg.containsHitObject(selectedHitObject)) {
      selectedHitObject = null;
    }
    if (lastCreatedHitObject !== null && !vsrg.containsHitObject(lastCreatedHitObject)) {
      lastCreatedHitObject = null;
    }
    pressedDownHitObjects.forEach((hitObject, key) => {
      if (hitObject !== undefined && !vsrg.containsHitObject(hitObject)) {
        pressedDownHitObjects[key] = undefined;
      }
    });
  }

  /**
   * Forget everything that points into the song being replaced. Nothing prunes these otherwise -
   * refreshVsrg() used to, on the next edit - and a key held across a song load left a hit object
   * from the PREVIOUS song in pressedDownHitObjects, which endHitObjectTap then handed to
   * vsrg.setHeldHitObjectTail() against the new song: that mutates the foreign object AND deletes
   * every real hit object between its timestamp bounds.
   */
  function forgetHitObjectsOfPreviousSong() {
    //before the held keys go: what they held is let go of with the chart it was in, unwritten
    abandonGestures();
    selectedHitObject = null;
    lastCreatedHitObject = null;
    pressedDownHitObjects.length = 0;
    heldKeys.length = 0;
  }

  /** Opens a gesture's group on the chart open now, and returns that chart, which closes it. */
  function openGroup(): VsrgSong {
    vsrg.beginGroup();
    return vsrg;
  }

  /** The end of a hit-object drag: its group closes, and the Step lands (none if nothing moved). */
  function endDrag() {
    const open = drag;
    if (open === null) return;
    drag = null;
    open.song.endGroup();
  }

  /**
   * The end of a key held while stopped, and of the take once nothing holds it open: playback has
   * stopped and no key is down any more.
   */
  function endKeyGroup(key: number) {
    const song = keyGroups[key];
    keyGroups[key] = undefined;
    song?.endGroup();
    endTakeIfDone();
  }

  function endTakeIfDone() {
    if (take === null || isPlaying || heldKeys.some(Boolean)) return;
    const song = take;
    take = null;
    song.endGroup();
  }

  /**
   * Every open gesture closed WITHOUT writing what it would write at its end: for a chart being
   * replaced, and for the page going away. What each did so far stays one Step on its own chart.
   */
  function abandonGestures() {
    endDrag();
    endTrackGesture();
    keyGroups.forEach((song, key) => {
      keyGroups[key] = undefined;
      song?.endGroup();
    });
    if (take !== null) {
      const song = take;
      take = null;
      song.endGroup();
    }
  }

  function addTrack() {
    vsrg.addTrack();
    emit('vsrg.track.added', { value: vsrg.tracks.length });
  }

  onMount(() => {
    const id = 'vsrg-composer';
    const loadedSettings = settingsService.getVsrgComposerSettings();
    settings = loadedSettings;
    //the persisted settings arrive AFTER the defaults the placeholder song above was seeded
    //from, so re-seed every song-level value it carries (Composer.svelte does the same for its
    //own fresh song). The Basepoint is the one that bites: the audio players adopt the persisted
    //pitch on the next two lines, so a placeholder left at the constructor's 'C' would store
    //every note entered in it at C and resolve it at the settings' Basepoint. Nothing is loaded
    //yet, so there are no hit objects for any of these to move.
    vsrg.set({
      bpm: loadedSettings.bpm.value,
      keys: loadedSettings.keys.value,
      pitch: loadedSettings.pitch.value,
    });
    audioPlayer.setBasePitch(loadedSettings.pitch.value);
    calculateSnapPoints();
    syncInstruments();

    cleanup.push(registerLeaveHandler(prepareToLeave));
    const disposeShortcuts = createShortcutListener(
      'vsrg_composer',
      'vsrg_composer',
      handleShortcut
    );
    cleanup.push(disposeShortcuts);
    KeyboardProvider.listen(handleKeyboardDown, { id, type: 'keydown' });
    KeyboardProvider.listen(handleKeyboardUp, { id, type: 'keyup' });
    //A key held while the window loses focus never gets its key-up here, which would leave its
    //group, or a whole Take, open: every later edit would fold into it and Undo would stay off.
    const releaseKeys = () => releaseHeldKeys();
    const releaseKeysWhenHidden = () => {
      if (document.visibilityState === 'hidden') releaseHeldKeys();
    };
    window.addEventListener('blur', releaseKeys);
    document.addEventListener('visibilitychange', releaseKeysWhenHidden);
    cleanup.push(() => {
      window.removeEventListener('blur', releaseKeys);
      document.removeEventListener('visibilitychange', releaseKeysWhenHidden);
    });

    setPageVisited('vsrgComposer');

    return () => {
      abandonGestures();
      KeyboardProvider.unregisterById('vsrg-composer');
      runAudio.dispose();
      audioPlayer.destroy();
      cleanup.forEach((dispose) => dispose());
    };
  });

  const handleShortcut: ShortcutListener<'vsrg_composer'> = ({ shortcut, event }) => {
    const { name } = shortcut;
    if (event.code === 'Space') {
      if (event.repeat && name === 'toggle_play') return;
      if (isFocusable(document.activeElement)) {
        (document.activeElement as HTMLElement | null)?.blur();
      }
    }
    if (name === 'set_tap_hand') selectedType = 'tap';
    if (name === 'set_hold_hand') selectedType = 'hold';
    if (name === 'set_delete_hand') selectedType = 'delete';
    if (name === 'deselect') {
      selectedHitObject = null;
      lastCreatedHitObject = null;
    }
    if (name === 'toggle_play') togglePlay();
    //preventDefault, as in the Composer: the browser's own undo is still aimed at the last text
    //field written into (the bpm box, a track's name), which Ctrl+Z would otherwise retype too
    if (name === 'undo') {
      event.preventDefault();
      undo();
    }
    if (name === 'redo') {
      event.preventDefault();
      redo();
    }
    if (name === 'next_breakpoint') onBreakpointSelect(1);
    if (name === 'previous_breakpoint') onBreakpointSelect(-1);
    if (name === 'next_track') selectTrack(Math.min(vsrg.tracks.length - 1, selectedTrack + 1));
    if (name === 'previous_track') selectTrack(Math.max(0, selectedTrack - 1));
    if (name === 'delete') {
      if (!selectedHitObject) return;
      vsrg.removeHitObjectInTrackAtTimestamp(
        selectedTrack,
        selectedHitObject.timestamp,
        selectedHitObject.index
      );
      selectedHitObject = null;
      lastCreatedHitObject = null;
      forgetRemovedHitObjects();
    }
    // The four move_* branches below write through vsrg.moveHitObject rather than onto the hit
    // object directly: the object is the song's, and a bare `selectedHitObject.index = ...` is
    // invisible to the canvas and the note keyboard. Which axis each arrow moves depends on the
    // orientation - preserved exactly, including that `keys` (not keys - 1) is the clamp's upper
    // bound, which lets a note sit one lane past the last one.
    if (name === 'move_right') {
      moveSelectedHitObject(settings.isVertical.value ? 1 : 0, settings.isVertical.value ? 0 : 1);
    }
    if (name === 'move_down') {
      moveSelectedHitObject(settings.isVertical.value ? 0 : 1, settings.isVertical.value ? -1 : 0);
    }
    if (name === 'move_left') {
      moveSelectedHitObject(settings.isVertical.value ? -1 : 0, settings.isVertical.value ? 0 : -1);
    }
    if (name === 'move_up') {
      moveSelectedHitObject(settings.isVertical.value ? 0 : -1, settings.isVertical.value ? 1 : 0);
    }
  };

  /**
   * One snap point / one lane at a time, then the same snap-and-clear pass a mouse drag ends in:
   * the move and that pass are one Undo Step.
   */
  function moveSelectedHitObject(lanes: number, steps: number) {
    if (selectedHitObject === null) return;
    //the lane is clamped only when the move is a lane move, exactly as the four branches did: a
    //pure time move must not re-clamp an index it is not touching
    const index =
      lanes === 0 ? selectedHitObject.index : clamp(selectedHitObject.index + lanes, 0, vsrg.keys);
    const song = openGroup();
    try {
      vsrg.moveHitObject(
        selectedHitObject,
        selectedHitObject.timestamp + steps * snapPointDuration,
        index
      );
      snapAndClear();
    } finally {
      song.endGroup();
    }
  }

  function updateSettings(override?: VsrgComposerSettingsDataType) {
    settingsService.updateVsrgComposerSettings(override !== undefined ? override : settings);
  }

  function syncInstruments() {
    // a swapped instrument takes back what was committed on it; the chart is committed again on
    // the one that replaced it
    void audioPlayer
      .syncInstruments(vsrg.tracks.map((track) => track.instrument))
      .then(() => runAudio.chartChanged());
  }

  /** The background song, planned and loaded to play as the Player plays it (ADR-0026). */
  function syncAudioSongInstruments() {
    void runAudio.setBackground(audioSong);
  }

  // The background song's tracks muted in the chart are left out of what plays.
  $effect(() => {
    const layers =
      audioSong === null ? null : unmutedLayers(vsrg.trackModifiers, audioSong.instruments.length);
    untrack(() => runAudio.setLayers(layers));
  });
  // The tempo is the run's speed: the chart and its song go through faster or slower together.
  $effect(() => {
    const speed = tempoChanger;
    untrack(() => runAudio.setSpeed(speed));
  });
  // A change to the chart while it plays is committed again from where it is (ADR-0006's rule).
  $effect(() => {
    void vsrg.structureVersion;
    untrack(() => runAudio.chartChanged());
  });

  function handleKeyboardDown({ event, letter, shift }: KeyboardEventData) {
    if (shift) return;
    //A LANE KEY IS A BARE KEY, as a note key is in createKeyboardListener: KeyboardProvider hands
    //every keydown to every listener, so without this a chord whose letter is a lane key (Ctrl+S,
    //Ctrl+A) would also tap a hit object in, and that new Step would clear the redo branch an undo
    //had just made. The key up has no such guard: whoever holds the key needs its release.
    if (event.ctrlKey || event.metaKey) return;
    const key = DEFAULT_VSRG_KEYS_MAP[vsrg.keys]?.indexOf(letter);
    if (key >= 0) {
      if (event.repeat) return;
      startHitObjectTap(key);
    }
  }

  function handleKeyboardUp({ letter }: KeyboardEventData) {
    const key = DEFAULT_VSRG_KEYS_MAP[vsrg.keys]?.indexOf(letter);
    if (key >= 0) {
      endHitObjectTap(key);
    }
  }

  /**
   * A lane key goes down. While playing it is part of the take, which the first one opens; while
   * stopped the key's own group runs to its key up, so a hit object and its tail are one Step.
   */
  function startHitObjectTap(key: number) {
    if (isPlaying) {
      if (take === null) take = openGroup();
    } else if (take === null && keyGroups[key] === undefined) {
      keyGroups[key] = openGroup();
    }
    heldKeys[key] = true;
    const timestamp = findClosestSnapPoint(lastTimestamp);
    if (selectedType === 'delete') {
      vsrg.removeHitObjectInTrackAtTimestamp(selectedTrack, timestamp, key);
      selectedHitObject = null;
      forgetRemovedHitObjects();
      return;
    }
    const hitObject = vsrg.createHitObjectInTrack(selectedTrack, timestamp, key);
    pressedDownHitObjects[key] = hitObject;
    selectedHitObject = hitObject;
  }

  function endHitObjectTap(key: number) {
    const hitObject = pressedDownHitObjects[key];
    if (heldKeys[key] && hitObject) {
      const snap = findClosestSnapPoint(hitObject.timestamp + hitObject.holdDuration);
      vsrg.setHeldHitObjectTail(selectedTrack, hitObject, snap - hitObject.timestamp);
      //the tail removes every hit object it now covers, in this track and in the others
      forgetRemovedHitObjects();
    }
    heldKeys[key] = false;
    pressedDownHitObjects[key] = undefined;
    endKeyGroup(key);
  }

  /** Every key still held is let go of as its key up would, so each lands its own Step. */
  function releaseHeldKeys() {
    heldKeys.forEach((held, key) => {
      if (held) endHitObjectTap(key);
    });
  }

  function handleSettingChange({ key, data }: SettingUpdate) {
    // @ts-expect-error SettingUpdateKey spans all 4 settings families; narrower here by design
    settings[key] = { ...settings[key], value: data.value };
    // The pitch branch below is NEW with ADR-0007, and it replaces a documented quirk: `pitch` was
    // already marked songSetting: true, but changing it never reached `vsrg.pitch` for an
    // already-open song (only createNewSong seeded it), so the setting silently did nothing.
    // A Basepoint is now part of what every stored Note Number means, so "did nothing" is no
    // longer an available behaviour: the setting either moves the song or must not exist.
    // All three branches below are now a bare write to a `$state` scalar, which is the whole
    // update: the canvas's $effect reads vsrg.keys and vsrg.bpm itself, and
    // VsrgComposerRenderer.needsSizes() diffs those captured VALUES, so both recalculate. Each of
    // the three used to be followed by refreshVsrg() - `keys` and `difficulty` because they wrote
    // plain fields nothing could see, `bpm` (already a signal since phase 1) only because the
    // canvas read the `vsrg` prop rather than `.bpm` and the renderer's diff compared bpm to
    // itself through one shared instance.
    //
    // calculateSnapPoints() is NOT reactivity plumbing and stays: `snapPoints` is this page's own
    // derived grid, and bpm is one of its two inputs.
    //
    // `difficulty` has no reader in the composer at all (only VsrgSong.getAccuracyBounds, which
    // the PLAYER calls against its own copy) - it is a signal for consistency with the other song
    // scalars, not because anything here observes it.
    //
    // These used to lean on vsrgComposerStore events instead, which pushed the renderer to
    // recalculate from props it had not received yet. isVertical needs nothing here: it is a
    // plain prop the canvas already receives.
    //
    // Each of the four below is one Undo Step, recorded by the song's own mutator (ADR-0030); an
    // undo writes the value back and followSong mirrors it into `settings` again.
    if (key === 'keys') {
      vsrg.changeKeys(data.value as VsrgSongKeys);
    }
    if (key === 'bpm') {
      vsrg.setBpm(data.value as number);
      calculateSnapPoints();
    }
    if (key === 'difficulty') {
      vsrg.setDifficulty(data.value as number);
    }
    if (key === 'pitch') {
      const next = data.value as Pitch;
      if (next !== vsrg.pitch) {
        //the Basepoint and every track that follows it, moved by the interval, as one Step; a
        //track with its own override keeps its effective Basepoint and does not move (ADR-0007)
        vsrg.changeBasepoint('song', next);
        //the audio player resolves stored numbers against this Basepoint, so it follows too
        audioPlayer.setBasePitch(next);
      }
    }
    updateSettings();
  }

  async function prepareToLeave(): Promise<boolean> {
    if (!history.isDirty) return true;
    if (settings.autosave.value) return (await saveSong()) !== null;
    const shouldSave = await asyncConfirm(
      t('question:unsaved_song_save', { song_name: vsrg.name }),
      true
    );
    if (shouldSave === null) return false;
    if (!shouldSave) return true;
    return (await saveSong()) !== null;
  }

  // QUIRK: dead code - changePage is never wired to any child prop (this page has no
  // "change app theme" link). Unreachable, preserved rather than removed.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- unreachable, see comment above
  async function changePage(page: string) {
    if (page === 'Home') return homeStore.open();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see AppLink.svelte's identical resolve(href as any) note; page is a general runtime string, not a literal route id
    await goto(resolve(`/${page}` as any));
  }

  function onSnapPointChange(newSnapPoint: SnapPoint) {
    //stored on the song so it survives a save/reload, and mirrored into this page's own
    //`snapPoint` $state, which is what VsrgBottom and the canvas actually read
    vsrg.set({ snapPoint: newSnapPoint });
    snapPoint = newSnapPoint;
    calculateSnapPoints();
  }

  function selectHitObject(hitObject: VsrgHitObject, trackIndex: number, clickType: ClickType) {
    const newSelectedType: VsrgHitObjectType = hitObject.isHeld ? 'hold' : 'tap';
    if (selectedType === 'delete' || clickType === ClickType.Right) {
      vsrg.removeHitObjectInTrack(trackIndex, hitObject);
      selectedHitObject = null;
      forgetRemovedHitObjects();
      return;
    }
    // Selecting is not creating. There used to be a `selectedType === 'hold'` branch here that
    // also armed lastCreatedHitObject with the clicked object - which disables the whole
    // track/note panel (.vsrg-top-right-disabled, the "place the tail first" state). It could
    // never be disarmed: the same branch set selectedType to the CLICKED object's type, so if
    // that was a tap, onSnapPointSelect took its tap path from then on and nothing ever
    // consumed the armed object. Clicking a hit object with the hold tool active therefore
    // disabled the panel until the deselect shortcut was pressed. Every other assignment in
    // that branch was an exact duplicate of the three below it.
    //
    // THE PRESS PICKS IT UP (the canvas drags it from here, ADR-0030): the drag is one Undo Step,
    // from here to releaseHitObject. A drag whose release never came is closed first, so that two
    // groups are never open for one object.
    endDrag();
    drag = {
      song: openGroup(),
      hitObject,
      timestamp: hitObject.timestamp,
      index: hitObject.index,
    };
    selectedHitObject = hitObject;
    selectedTrack = trackIndex;
    selectedType = newSelectedType;
  }

  /**
   * Clicking the empty background of a snap point that already holds a hit object selects that
   * object - and must sync the same three pieces of state clicking the object itself does, or
   * the note keyboard maps note ids through a different track's instrument than the one the
   * selection lives in, and the tap/hold toggle disagrees with what is selected. This path used
   * to set only `selectedHitObject` (an original bug, faithfully ported from React).
   */
  function selectExistingHitObject(hitObject: VsrgHitObject, trackIndex: number) {
    selectedHitObject = hitObject;
    selectedTrack = trackIndex;
    selectedType = hitObject.isHeld ? 'hold' : 'tap';
  }

  function onSnapPointSelect(timestamp: number, key: number, type?: ClickType) {
    if (timestamp < 0) {
      console.warn('Timestamp is less than 0');
      return;
    }
    //getHitObjectsAt returns one slot per track, so the index IS the owning track
    const existing = vsrg.getHitObjectsAt(timestamp, key);
    const firstNoteTrack = existing.findIndex((h) => h !== null);
    const firstNote = firstNoteTrack === -1 ? null : existing[firstNoteTrack];
    if (type === ClickType.Unknown) console.warn('unknown click type');
    // if wants to add a tap note
    if (selectedType === 'tap' && type === ClickType.Left) {
      if (firstNote) {
        //nothing in the song changed in this branch - it only re-points the selection
        selectExistingHitObject(firstNote, firstNoteTrack);
        return;
      }
      const hitObject = vsrg.createHitObjectInTrack(selectedTrack, timestamp, key);
      playHitObject(hitObject, selectedTrack);
      // it sounded now; playback going past it does not sound it again
      if (isPlaying) runAudio.markSounded(hitObject);
      selectedHitObject = hitObject;
    }
    // if wants to add a hold note
    if (selectedType === 'hold' && type === ClickType.Left) {
      if (lastCreatedHitObject !== null) {
        vsrg.setHeldHitObjectTail(
          selectedTrack,
          lastCreatedHitObject,
          timestamp - lastCreatedHitObject.timestamp
        );
        lastCreatedHitObject = null;
        selectedHitObject = null;
        //the tail swallows every hit object it now covers, in this track and in the others
        forgetRemovedHitObjects();
      } else {
        if (firstNote) {
          // Same as the 'tap' branch's firstNote check above - nothing in the song changed.
          selectExistingHitObject(firstNote, firstNoteTrack);
          return;
        }
        const newLastCreatedHitObject = vsrg.createHeldHitObject(selectedTrack, timestamp, key);
        lastCreatedHitObject = newLastCreatedHitObject;
        selectedHitObject = newLastCreatedHitObject;
      }
    }
    // if wants to remove a note
    if (selectedType === 'delete' || type === ClickType.Right) {
      vsrg.removeHitObjectInTrackAtTimestamp(selectedTrack, timestamp, key);
      selectedHitObject = null;
      forgetRemovedHitObjects();
    }
  }

  function selectTrack(newSelectedTrack: number) {
    selectedTrack = newSelectedTrack;
  }

  /** A background song as this page uses it: the song as stored, and the notes it plays. */
  type Background = { original: Song; recorded: RecordedSong };

  /**
   * A stored background song read for this page: a recorded song plays as it is, a composed one as
   * its recording. Null for none, and for a song of any other kind, which cannot be one.
   */
  function readBackground(song: SerializedSong | null): Background | null {
    if (song === null) return null;
    const parsed = songService.parseSong(song);
    if (parsed instanceof RecordedSong) return { original: parsed, recorded: parsed };
    //kept as the composed song because it is the original song: the chart stores its id
    if (parsed instanceof ComposedSong)
      return { original: parsed, recorded: parsed.toRecordedSong(0) };
    return null;
  }

  /**
   * THE BACKGROUND SONG WRITTEN INTO THE CHART, one Undo Step when a history is attached: its id,
   * the track modifiers built from its instruments, and the chart grown to its notes
   * (setBackgroundSong). `song` null takes it off. A song that cannot be a background (readBackground
   * null for a stored song) writes nothing, as before.
   */
  function writeBackground(
    chart: VsrgSong,
    song: SerializedSong | null,
    background: Background | null
  ) {
    if (song === null) chart.setBackgroundSong(null);
    else if (background !== null)
      chart.setBackgroundSong(background.original, background.recorded.notes);
  }

  /**
   * THE BACKGROUND SONG SHOWN, and nothing written into the chart: what plays under it, its notes on
   * the timeline, its instruments, and the grid the chart's length gives. `id` is the background the
   * chart names, which is what is on screen from now on even when it could not be read.
   * setBackgroundSong's id and modifiers are signals, so VsrgComposerMenu's modifier list follows the
   * chart without this.
   */
  function showBackground(background: Background | null, id: string | null) {
    shownBackgroundId = id;
    audioSong = background?.recorded ?? null;
    audioSongOriginal = background?.original ?? null;
    renderableNotes = background === null ? [] : vsrg.getRenderableNotes(background.recorded);
    syncAudioSongInstruments();
    calculateSnapPoints();
  }

  /** A background song the person chose, or took off, in the menu: written and shown. */
  function setAudioSong(song: SerializedSong | null) {
    const background = readBackground(song);
    if (song !== null && background === null) return;
    writeBackground(vsrg, song, background);
    showBackground(background, vsrg.audioSongId);
  }

  /**
   * After an undo or redo, the background song the chart names now, read from the library and
   * shown with nothing written (followSong). A song no longer there, or no longer readable, shows
   * none, and the person is told.
   */
  async function showStoredBackground(id: string | null) {
    shownBackgroundId = id;
    if (id === null) {
      showBackground(null, null);
      return;
    }
    let stored: SerializedSong | null;
    try {
      stored = await songsStore.getSongById(id);
    } catch (error) {
      if (!sayIfDamaged(error)) throw error;
      // A damaged song (its notes gone or unreadable), and said as such: none is shown, and the
      // chart keeps naming it, for when it is restored.
      if (vsrg.audioSongId === id && shownBackgroundId === id) showBackground(null, id);
      return;
    }
    //another undo or redo, or another chart, has moved on from it meanwhile
    if (vsrg.audioSongId !== id || shownBackgroundId !== id) return;
    //a song that cannot be read (a newer app's, a damaged one) is shown as one that is gone
    let background: Background | null = null;
    try {
      background = readBackground(stored);
    } catch (error) {
      console.error(error);
    }
    showBackground(background, id);
    if (background === null) {
      logger.warn(t('toast:background_song_gone'), t('vsrg_composer:background_song_gone'));
    }
  }

  async function askForSongUpdate() {
    return await asyncConfirm(t('question:unsaved_song_save', { song_name: vsrg.name }), true);
  }

  async function createNewSong() {
    if (vsrg.name !== 'Untitled' && history.isDirty) {
      const promptResult = await askForSongUpdate();
      if (promptResult === null) return;
      if (promptResult) {
        await saveSong();
      }
    }
    const answer = await askSongName(t('question:enter_song_name'));
    if (answer !== null && answer.name) {
      const newVsrg = new VsrgSong(answer.name);
      newVsrg.set({
        bpm: settings.bpm.value,
        keys: settings.keys.value,
        pitch: settings.pitch.value,
        snapPoint,
      });
      newVsrg.addTrack();
      // A chart made here: as it is written, it says who made it and when (lastEditor.ts)
      const id = await songsStore.addSong(newVsrg, answer.place, await savedForm(newVsrg));
      newVsrg.set({ id });
      vsrg = newVsrg;
      emit('vsrg.composer.created');
      editing.added(newVsrg);
      //the references below point into the song being replaced
      forgetHitObjectsOfPreviousSong();
      //a chart install: a fresh history, clean, as the chart was just written whole
      installHistory(newVsrg);
      //no background on a new chart, and none shown
      showBackground(null, null);
      syncInstruments();
    }
  }

  /**
   * A CHART INSTALL (ADR-0030): a fresh history for the chart being installed, which is the whole of
   * the clear-on-chart-change rule, the previous one holding hit objects and tracks of the chart
   * that just left, by reference. Every install point calls it: the new chart here, and adoptSong
   * for a chart opened, reloaded or generated. Undo never reaches across one.
   */
  function installHistory(chart: VsrgSong): VsrgSongHistory {
    history = chart.attachHistory();
    return history;
  }

  function calculateSnapPoints() {
    const amount = (vsrg.duration / (60000 / vsrg.bpm)) * snapPoint;
    const newSnapPointDuration = vsrg.duration / amount;
    snapPoints = new Array(Math.floor(amount)).fill(0).map((_, i) => i * newSnapPointDuration);
    snapPointDuration = newSnapPointDuration;
  }

  function dragHitObject(newTimestamp: number, key?: number) {
    if (selectedHitObject === null) return;
    //a lane outside the song's key range is ignored, not clamped - the drag just keeps the lane
    //the object was already on
    const index = key !== undefined && key < settings.keys.value ? key : selectedHitObject.index;
    vsrg.moveHitObject(selectedHitObject, newTimestamp, index);
  }

  function findClosestSnapPoint(timestamp: number) {
    return snapPoints.reduce((prev, curr) => {
      if (Math.abs(curr - timestamp) < Math.abs(prev - timestamp)) return curr;
      return prev;
    });
  }

  /**
   * The canvas lets go of the hit object it picked up: it lands on its snap point, clearing what it
   * landed on, and the drag's group closes, so the whole drag is one Undo Step. A press that never
   * moved the object writes nothing, and so leaves no Step. `finally`: however it ends, the group
   * closes.
   */
  function releaseHitObject() {
    try {
      const open = drag;
      const unmoved =
        open !== null &&
        open.hitObject === selectedHitObject &&
        open.timestamp === selectedHitObject.timestamp &&
        open.index === selectedHitObject.index;
      if (unmoved) return;
      //A press that wobbled the object off its snap point and lets it go there lands back where
      //it was picked up: the move back takes the drag's record with it (VsrgSong folds it away),
      //so no Step lands and the chart stays clean, and nothing is cleared, since what it covers
      //there it covered before.
      const held = selectedHitObject;
      const backHome =
        open !== null &&
        held !== null &&
        open.hitObject === held &&
        open.index === held.index &&
        findClosestSnapPoint(held.timestamp) === open.timestamp;
      if (backHome) vsrg.moveHitObject(held, open.timestamp, open.index);
      else snapAndClear();
    } finally {
      endDrag();
    }
  }

  /** The selected hit object onto its nearest snap point, and what it then covers removed. */
  function snapAndClear() {
    if (selectedHitObject === null) return;
    vsrg.moveHitObject(
      selectedHitObject,
      findClosestSnapPoint(selectedHitObject.timestamp),
      selectedHitObject.index
    );
    const tracks = vsrg.getHitObjectsBetween(
      selectedHitObject.timestamp,
      selectedHitObject.timestamp + selectedHitObject.holdDuration,
      selectedHitObject.index
    );
    tracks.forEach((track, i) =>
      track.forEach(
        (h) =>
          h !== selectedHitObject && vsrg.removeHitObjectInTrackAtTimestamp(i, h.timestamp, h.index)
      )
    );
    //the snap can land on top of other hit objects, which the pass above then deletes
    forgetRemovedHitObjects();
  }

  /**
   * An edit from the track panel (VsrgTrackSettings), as a PATCH: the panel no longer writes the
   * live track. setTrackField reads every old value before it writes and REPLACES the instrument,
   * so the one replaced waits unchanged in the Undo Step (ADR-0030); a new instrument name or
   * Basepoint override rewrites the track's Note Numbers at the old effective Basepoint in the same
   * Step (ADR-0007), and a new name starts on its own default settings (ADR-0018). It publishes
   * `structure` when anything changed, which is what rebuilds the canvas's per-colour textures.
   *
   * The engines follow every edit: a swapped instrument or Variant is a new one, and a volume
   * reaches the one there.
   */
  function onTrackChange(index: number, patch: VsrgTrackPatch) {
    vsrg.setTrackField(index, patch);
    syncInstruments();
  }

  /** A slider dragged in the track panel: one Undo Step from its press to its release. */
  function startTrackGesture() {
    if (trackGesture === null) trackGesture = openGroup();
  }

  function endTrackGesture() {
    const song = trackGesture;
    trackGesture = null;
    song?.endGroup();
  }

  function onNoteSelect(button: number) {
    //the picker passes button positions; hit objects store the Note NUMBER that button enters at
    //the track's effective Basepoint (ADR-0007). Buttons past a short instrument's range were
    //silent pseudo-notes pre-v2 — no number, not stored.
    const track = vsrg.tracks[selectedTrack];
    const id = buttonToNumber(
      track?.instrument.name ?? '',
      effectiveTrackPitch(track?.instrument, vsrg.pitch),
      button
    );
    if (id === null) return;
    //through the song: hitObject.toggleNote() alone rewrites a plain array on a plain object, so
    //neither the canvas nor the mini keyboard's own highlight would see it. This used to reassign
    //selectedHitObject to a .clone() of itself to force reactivity instead, which pointed it at an
    //object that is not in the song: the canvas' identity check stopped matching (the selection
    //ring vanished) and every further toggle mutated the detached copy.
    if (selectedHitObject !== null) vsrg.toggleNoteInHitObject(selectedHitObject, id);
    audioPlayer.playNoteOfInstrument(selectedTrack, id);
  }

  function togglePlay() {
    if (isPlaying) {
      stopPlayback();
      return;
    }
    if (lastTimestamp >= vsrg.duration) return;
    isPlaying = true;
    runAudio.start(lastTimestamp);
  }

  /**
   * Playback stops where the canvas last drew it, and what it committed is taken back; voices
   * still held from hold notes are let go.
   */
  function stopPlayback() {
    isPlaying = false;
    runAudio.stop(lastTimestamp);
    endTakeIfDone();
  }

  /**
   * Playback reached the end of the timeline: it stops there as stopPlayback does, but what sounds
   * rings out, as a song's last notes do, rather than being cut as they are heard.
   */
  function endPlayback() {
    isPlaying = false;
    runAudio.finish(lastTimestamp);
    endTakeIfDone();
  }

  function playHitObject(hitObject: VsrgHitObject, trackIndex: number) {
    const notes = hitObject.notes;
    for (let i = 0; i < notes.length; i++) {
      //hold notes sustain for their hold length when the track's instrument supports it
      audioPlayer.pressNoteOfInstrument(
        trackIndex,
        notes[i],
        hitObject.isHeld ? hitObject.holdDuration : undefined
      );
    }
  }

  /**
   * Where the canvas is, each playback tick and each move of the timeline. Playback's SOUND is not
   * here: it is committed ahead on the audio clock by runAudio (ADR-0026), and each tick only reads
   * where that clock is. What is left per tick is growing the holds being recorded.
   */
  function onTimestampChange(timestamp: number) {
    lastTimestamp = timestamp;
    if (!isPlaying) return;
    if (lastTimestamp >= vsrg.duration) {
      endPlayback();
      return;
    }
    for (let i = 0; i < heldKeys.length; i++) {
      if (!heldKeys[i]) continue;
      const hitObject = pressedDownHitObjects[i];
      if (!hitObject) continue;
      const diff = timestamp - hitObject.timestamp;
      //extendHeldHitObject deliberately publishes NOTHING - this runs every frame for as long
      //as the key is down, and what shows the growing tail is the canvas, which is already
      //redrawing on its own playback tick. See its comment in VsrgSong.svelte.ts.
      if (diff > snapPointDuration) vsrg.extendHeldHitObject(hitObject, diff);
    }
  }

  /** The person moved the timeline: playback going goes on from there, nothing skipped sounding. */
  function onSeek(timestamp: number) {
    if (isPlaying) runAudio.seek(timestamp);
  }

  /** No question first: the delete is one Undo Step, and undo brings the track back with its notes. */
  function deleteTrack(index: number) {
    if (vsrg.tracks.length === 1) {
      logger.error(t('vsrg_composer:cannot_delete_last_track'));
      return;
    }
    vsrg.deleteTrack(index);
    emit('vsrg.track.deleted', { value: vsrg.tracks.length });
    selectedTrack = Math.max(0, index - 1);
    //every hit object in that track just went with it, including - very possibly - the selected
    //one, which the `delete` shortcut would otherwise use to address a note in the re-clamped track
    forgetRemovedHitObjects();
  }

  /** A chart opened from the menu's songs, counted (the generator's opening is not). */
  async function openFromMenu(song: VsrgSong) {
    if (await onSongOpen(song)) emit('vsrg.composer.opened');
  }

  /** A background song chosen, or taken off, in the menu, counted (a chart's own, as it opens, is not). */
  function chooseAudioSong(song: SerializedSong | null) {
    emit('vsrg.background.chosen', {
      detail: song === null ? 'none' : song.type === 'composed' ? 'composed' : 'recorded',
    });
    setAudioSong(song);
  }

  /** false when the unsaved-work question below was cancelled, i.e. nothing was opened. */
  async function onSongOpen(song: VsrgSong): Promise<boolean> {
    if (history.isDirty) {
      let confirm = settings.autosave.value && vsrg.name !== 'Untitled';
      if (!confirm) {
        const promptResult = await asyncConfirm(
          t('question:unsaved_song_save', { song_name: vsrg.name }),
          true
        );
        if (promptResult === null) return false;
        confirm = promptResult;
      }
      if (confirm) {
        if ((await saveSong()) === null) return false;
      }
    }
    // Signed in, opening a chart is no edit of it, and it is read again with the version it is
    // opened at; signed out, as with the switch off, it counts as one, as it always did: adoptSong
    // decides which, as it installs the chart's history (backgroundCounts).
    const opened = music.on && song.id !== null ? await editing.open(song.id) : null;
    const read = opened === null ? null : songService.parseSong(opened.song);
    await adoptSong(read instanceof VsrgSong ? read : song);
    if (read instanceof VsrgSong) editing.hold(opened?.opened ?? null);
    else editing.hold(null, song.id === null ? null : song.serialize());
    return true;
  }

  /**
   * Put a song on screen, question already settled. Split out of onSongOpen for the generator,
   * which has a case where there is nothing to ask about - see openGeneratedSong.
   */
  async function adoptSong(song: VsrgSong) {
    mirrorSongSettings(song);
    //the loaded song's Basepoint is what its stored Note Numbers were entered at, so the audio
    //player has to adopt it or every one of them resolves against the wrong keys (ADR-0007). It
    //used to be seeded from the SETTINGS at mount and never updated, which under the old
    //play-time-rate meaning was merely the wrong playback speed.
    audioPlayer.setBasePitch(song.pitch);
    vsrg = song;
    snapPoint = song.snapPoint;
    selectedTrack = 0;
    forgetHitObjectsOfPreviousSong();
    syncInstruments();
    //Attached before the load below, so that an edit made while the background loads is recorded
    //and counts as unsaved, and so that a background that cannot be read (the load throws) still
    //leaves this chart with a history of its own rather than the previous chart's.
    const installed = installHistory(song);
    let stored: SerializedSong | null;
    try {
      stored = await songsStore.getSongById(song.audioSongId);
    } catch (error) {
      if (!sayIfDamaged(error)) throw error;
      // Its background song is damaged (its notes gone or unreadable), and said: the chart opens
      // without it and keeps naming it, for when it is restored. Nothing is written, so nothing
      // counts as an edit.
      if (vsrg === song) showBackground(null, song.audioSongId);
      return;
    }
    //another chart was put on screen meanwhile: this one is not installed
    if (vsrg !== song) return;
    //Loading the background is NO EDIT, so it is written with the history set aside and lands in
    //no Step. Where it did change the chart (a background no longer there, or a length the chart
    //grew to; with the switch off, always, as it always counted), the file and the chart on screen
    //differ with no Step between them: the history is stranded, dirty until the next save, with
    //nothing more to undo (ADR-0030).
    const before = { audioSongId: song.audioSongId, duration: song.duration };
    const background = readBackground(stored);
    song.history = null;
    try {
      writeBackground(song, stored, background);
    } finally {
      song.history = installed;
    }
    showBackground(background, song.audioSongId);
    if (backgroundCounts(before, song, true, music.on && music.signedIn)) installed.strand();
  }

  /**
   * The chart's own values into the settings panel, which shows them and keeps them for the next
   * new chart, and persisted: at each chart install, and after each undo or redo (followSong).
   */
  function mirrorSongSettings(song: VsrgSong) {
    settings.bpm = { ...settings.bpm, value: song.bpm };
    settings.keys = { ...settings.keys, value: song.keys };
    settings.pitch = { ...settings.pitch, value: song.pitch };
    settings.difficulty = { ...settings.difficulty, value: song.difficulty };
    updateSettings();
  }

  /**
   * Open a chart the generation dialog just made, having already written it to the library.
   *
   * A re-roll hands back the song that is ALREADY open - it overwrites the one it made and no
   * other - and that song is generator-owned and unedited, so onSongOpen's unsaved-work question
   * would be asking about work nobody did. Only a first generation, which displaces whatever the
   * user had open, goes through it.
   */
  async function openGeneratedSong(song: VsrgSong) {
    if (vsrg.id !== song.id) {
      if (!(await onSongOpen(song))) return;
    } else {
      await adoptSong(song);
    }
    // Written whole by the generator just now: the version the device holds is this one.
    editing.added(song);
    //what is on screen came straight back out of the library, so there is nothing unsaved about
    //it. adoptSong attached a fresh history, so undo does not reach back across the generation:
    //the chart open before it is in the library
    history.markSavepoint();
  }

  //`duration` is a public $state field, so these two writes publish on their own - the canvas
  //reads vsrg.duration in its own $effect. Neither re-validates breakpoints against the shrunken
  //timeline; see VsrgSong.#installBreakpoints for why that is deliberate. Each is one Undo Step.
  function addTime() {
    vsrg.setDuration(vsrg.duration + 1000);
    calculateSnapPoints();
  }

  function removeTime() {
    vsrg.setDuration(vsrg.duration - 1000);
    calculateSnapPoints();
  }

  function onScalingChange(newScaling: number) {
    scaling = newScaling;
  }

  async function saveSong() {
    const answer =
      vsrg.id !== null
        ? { name: vsrg.name, place: undefined }
        : await askSongName(t('question:enter_song_name'));
    if (answer === null) return null;
    vsrg.set({ name: answer.name });
    const isNew = vsrg.id === null;
    //THE SAVEPOINT IS SET at each of the three writes below (CONTEXT.md: Savepoint), at the
    //history's position as the write took the chart: an edit made while it is under way stays
    //unsaved, and undoing back to a save makes the chart clean
    const saving = vsrg;
    const savingHistory = history;
    if (saving.id === null) {
      // An editor's save: the chart as it is written says who last edited it and when
      // (lastEditor.ts), here and in the two saves below
      const id = await writtenAsBegun(savingHistory, async () =>
        songsStore.addSong(saving, answer.place, await savedForm(saving))
      );
      saving.set({ id });
      editing.added(saving);
    } else if (!editing.tracks(saving.id) || !(await editing.save(saving, savingHistory))) {
      // Taken as it is now, and written once it says who edited it: not waited for, as before.
      void writtenAsBegun(savingHistory, async () =>
        songsStore.updateSong(saving, await savedForm(saving))
      );
    }
    emit('vsrg.composer.saved', {
      detail: isNew ? 'new' : 'update',
      value: vsrg.tracks.reduce((count, track) => count + track.hitObjects.length, 0),
      value2: vsrg.tracks.length,
    });
    //with the switch on, the save says which version it was made from (editing, above), never
    //writes over what anyone wrote meanwhile, is never dropped, and takes off the count only the
    //edits it wrote (edits, above): one made while it is under way stays unsaved
    return vsrg;
  }

  /**
   * The eye/mute buttons on a background song's tracks. It takes a PATCH rather than a mutated
   * VsrgTrackModifier: setTrackModifier installs a new modifier object into a new array, which is
   * what both `trackModifiers` being `$state.raw` (only assigning the array publishes) and
   * VsrgComposerMenu's `{#each}` (an item whose value did not change is not re-rendered) require.
   */
  function onTrackModifierChange(
    index: number,
    patch: VsrgTrackModifierPatch,
    recalculate: boolean
  ) {
    //one Undo Step, recorded by the song (an unchanged patch records nothing)
    vsrg.setTrackModifier(index, patch);
    //`hidden` decides which of the background song's notes the timeline draws, so the eye button
    //has to rebuild that list; the mute button does not.
    if (recalculate && audioSong) renderableNotes = vsrg.getRenderableNotes(audioSong);
  }

  function onTempoChangerChange(newTempoChanger: number) {
    tempoChanger = newTempoChanger;
  }

  function selectType(newSelectedType: VsrgHitObjectType) {
    selectedType = newSelectedType;
    lastCreatedHitObject = null;
  }

  function onBreakpointChange(remove: boolean) {
    const timestamp = findClosestSnapPoint(lastTimestamp);
    vsrg.setBreakpoint(timestamp, !remove);
  }

  function onBreakpointSelect(direction: -1 | 1) {
    const breakpoint = vsrg.getClosestBreakpoint(lastTimestamp, direction);
    // the canvas moves there as a seek, which playback going follows (onSeek)
    vsrgComposerStore.emitEvent('timestampChange', breakpoint);
  }

  /**
   * UNDO / REDO, the page's half of ADR-0030: the song applies the Step, this restores everything
   * the song does not own (followSong).
   *
   * Allowed while the chart plays (VsrgRunAudio commits the chart again on `structureVersion`),
   * EXCEPT during a take: everything tapped in since playback started is one Step still being made,
   * and the buttons are disabled for it too.
   *
   * SETTLE FIRST: whatever a gesture holds is let go of as its release would, so its Step lands and
   * the walk undoes it, which is what pressing Undo in the middle of it means: the canvas's dragged
   * hit object (settlePress, which reaches releaseHitObject) and the keys held while stopped. Then
   * any group still open is closed, the defence against one nobody closed.
   *
   * The canvas glides to the edit only when it is off screen (revealTimestamp); an edit with no
   * place (bpm, a track, the background song) moves nothing.
   */
  function walkHistory(direction: 'undo' | 'redo') {
    if (take !== null) return;
    vsrgComposerStore.emitEvent('settlePress');
    endDrag();
    releaseHeldKeys();
    endTrackGesture();
    while ((vsrg.history?.groupDepth ?? 0) > 0) vsrg.endGroup();
    const memo = direction === 'undo' ? vsrg.undo() : vsrg.redo();
    if (memo === null) return;
    //not while the chart plays: a reveal there is a seek, and an undo must not move the run
    if (memo.timestamp !== NO_PLACE && !isPlaying) {
      vsrgComposerStore.emitEvent('revealTimestamp', memo.timestamp);
    }
    followSong();
  }

  function undo() {
    walkHistory('undo');
  }

  function redo() {
    walkHistory('redo');
  }

  /**
   * THE PAGE FOLLOWS THE CHART after an undo or redo: a Step can bring back or take away hit
   * objects and tracks, and write bpm, keys, the Basepoint, difficulty, the length, the track
   * modifiers and the background song, and every copy of those the page keeps is brought back in
   * line here. Nothing here writes the chart.
   */
  function followSong() {
    //what left the chart is no longer selected, held or armed; an armed hold whose hold was undone
    //is no longer armed
    forgetRemovedHitObjects();
    if (lastCreatedHitObject !== null && !lastCreatedHitObject.isHeld) lastCreatedHitObject = null;
    //the selected track is cursor state the Step does not carry, but the track list it indexes is
    selectedTrack = clamp(selectedTrack, 0, Math.max(0, vsrg.tracks.length - 1));
    mirrorSongSettings(vsrg);
    audioPlayer.setBasePitch(vsrg.pitch);
    calculateSnapPoints();
    //a Step can add, remove or swap tracks and their instruments
    syncInstruments();
    if (vsrg.audioSongId !== shownBackgroundId) {
      //another background song, read and shown with no write to the chart
      void showStoredBackground(vsrg.audioSongId);
    } else if (audioSong !== null) {
      //the same one, whose hidden tracks the Step may have changed
      renderableNotes = vsrg.getRenderableNotes(audioSong);
    }
  }
</script>

<AppBackground page="Composer">
  <PageMetadata
    image={SHARE_IMAGES.vsrgComposer}
    text={vsrg.name && vsrg.name !== 'Untitled'
      ? documentTitle(`${vsrg.name} - ${t('home:vsrg_composer_name')}`)
      : documentTitle(t('home:vsrg_composer_title', { APP_NAME: game.display.name }))}
    description="Create new VSRG songs using existing background songs and create your own beatmap for it."
  />
  <PageHeading text={`${t('home:vsrg_composer_name')} - ${vsrg.name ?? 'Unnamed'}`} />
  <VsrgComposerMenu
    data={{
      settings,
      hasChanges: history.isDirty,
      audioSong,
      trackModifiers: vsrg.trackModifiers,
      currentSongId: vsrg.id,
      audioSongId: vsrg.audioSongId,
    }}
    functions={{
      setAudioSong: chooseAudioSong,
      handleSettingChange,
      onSave: saveSong,
      onSongOpen: openFromMenu,
      onCreateSong: createNewSong,
      onTrackModifierChange,
      onOpenGenerate: () => (isGenerateVisible = true),
    }}
  />
  <!-- Rendered here rather than inside the menu, and mounted/unmounted by this {#if}: the mount is
       the dialog's whole lifecycle, which is what makes closing it release ownership of the song it
       created. It needs BOTH background songs - the original for its id and roster, the flattening
       for the notes - so it cannot open without one. -->
  {#if isGenerateVisible && audioSong !== null && audioSongOriginal !== null}
    <VsrgGenerateDialog
      data={{
        audioSong: audioSongOriginal,
        source: audioSong,
        keys: settings.keys.value,
        snapPoint,
      }}
      functions={{
        onClose: () => (isGenerateVisible = false),
        onOpenGenerated: openGeneratedSong,
      }}
    />
  {/if}
  <div class="vsrg-page appear-on-mount">
    <VsrgTop
      canUndo={history.canUndo && take === null}
      canRedo={history.canRedo && take === null}
      onUndo={undo}
      onRedo={redo}
      {vsrg}
      {onBreakpointSelect}
      {onBreakpointChange}
      {selectedHitObject}
      isHorizontal={!settings.isVertical.value}
      {selectedTrack}
      {lastCreatedHitObject}
      onTrackAdd={addTrack}
      {onTrackChange}
      onTrackGestureStart={startTrackGesture}
      onTrackGestureEnd={endTrackGesture}
      onTrackDelete={deleteTrack}
      onTrackSelect={selectTrack}
      {onNoteSelect}
    >
      <DecoratedCard class="decorated-vsrg-canvas" size="1.2rem">
        <VsrgComposerCanvas
          {vsrg}
          {renderableNotes}
          {onTimestampChange}
          {onSeek}
          runPositionMs={(frameTimeMs) => runAudio.positionMs(frameTimeMs)}
          {selectedHitObject}
          isHorizontal={!settings.isVertical.value}
          scrollSnap={settings.scrollSnap.value}
          {scaling}
          {audioSong}
          {snapPoint}
          {snapPoints}
          {isPlaying}
          onRemoveTime={removeTime}
          onAddTime={addTime}
          onKeyDown={startHitObjectTap}
          onKeyUp={endHitObjectTap}
          {dragHitObject}
          {releaseHitObject}
          {selectHitObject}
          {onScalingChange}
          {onSnapPointSelect}
        />
      </DecoratedCard>
    </VsrgTop>
    <VsrgBottom
      {vsrg}
      {scaling}
      {tempoChanger}
      {onTempoChangerChange}
      {onScalingChange}
      {isPlaying}
      {togglePlay}
      selectedSnapPoint={snapPoint}
      {onSnapPointChange}
      selectedHitObjectType={selectedType}
      onHitObjectTypeChange={selectType}
    />
  </div>
</AppBackground>

<style>
  /* pulled from vsrg-composer/VsrgComposer.css (old: src/app/_client-pages/vsrg-composer/
     VsrgComposer.css, 270 lines — globally imported in app/layout.tsx at import order 12, after
     Theme.css; this insertion instead sits BEFORE the separately-imported Theme.css, the one
     cascade-order inversion this task's selector-intersection guard proves inert (see the task
     report) — P4c Task 2. SKIPS 5 rules already ported verbatim into MultipleOptionSlider.svelte's
     own <style> block (P4a Task 8; that file's own header names them): `.multiple-option-slider`,
     `.multiple-option-slider button` (both the bare rule and its max-width:1000px override),
     `.multiple-options-selected`, `.multiple-option-slider-overlay`. */
  /* THAT BLOCK NO LONGER EXISTS AS A BLOCK: its rules now live in the <style> of whichever
     VsrgComposer component owns the markup they style - VsrgTop, VsrgBottom, VsrgComposerKeyboard,
     VsrgComposerCanvas and VsrgComposerMenu each hold their own; only the two page-level rules
     below stayed here. `.vsrg-top` and `.vsrg-track-settings` were dropped as dead. */
  .vsrg-page {
    max-height: 100vh;
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-areas:
      'a b'
      'c c';
    flex: 1;
    grid-template-rows: calc(100% - 2.9rem) min-content;
    grid-template-columns: 1fr min-content;
    gap: 0.4rem;
    padding: 0.5rem;
  }

  /* :global() because `decorated-vsrg-canvas` is a `class` prop handed to <DecoratedCard>, so it
     lands on that component's own root div rather than on markup written here. */
  :global(.decorated-vsrg-canvas) {
    grid-area: a;
    display: flex;
    border-radius: 0.4rem;
    border: solid 0.15rem var(--secondary);
  }

  @media only screen and (max-width: 1000px) {
    .vsrg-page {
      grid-template-rows: calc(100% - 2.5rem) min-content;
    }
  }
</style>
