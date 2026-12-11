<script lang="ts">
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import { onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import { page } from '$app/state';
  import { game } from '$game';
  import { SPEED_CHANGERS } from '$core/legacyConfig';
  import { t } from '$i18n/binding.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PlayerMenu from './PlayerMenu.svelte';
  import PlayerKeyboard from './PlayerKeyboard.svelte';
  import PlayerSongControls from './PlayerSongControls.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import { playerStore } from '$stores/PlayerStore.svelte';
  import { playerControlsStore } from '$stores/PlayerControlsStore.svelte';
  import { Instrument } from '$lib/audio/Instrument.svelte';
  import AudioRecorder from '$lib/audio/AudioRecorder';
  import { AudioProvider } from '$lib/providers/AudioProvider';
  import { metronome } from '$lib/audio/Metronome';
  import { asyncConfirm, asyncPrompt } from '$stores/AsyncPromptStore.svelte';
  import { withLinkWarning } from '$lib/music/shareLinks';
  import { logger } from '$stores/LoggerStore.svelte';
  import { askSongName, sayWithPlace } from '$lib/music/songPlaces.svelte';
  import { music } from '$lib/music/switch.svelte';
  import type { ChosenPlace } from '$lib/sync/engine';
  import { settingsService } from '$core/Services/SettingsService';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { savedForm } from '$lib/music/lastEditor';
  import { createShortcutListener } from '$stores/KeybindsStore.svelte';
  import { delay } from '$core/utils/Utilities';
  import { emit, eventWord, span } from '$lib/telemetry';
  import { noteNamesWord, PlayerSession } from './playerTelemetry';
  import { InstrumentData, Recording } from '$core/Songs/SongClasses';
  import type { PlannedEvent, PlannedTrack } from '$lib/audio/OfflineSongRenderer';
  import { RecordedSong } from '$core/Songs/RecordedSong';
  import { VsrgSong } from '$core/Songs/VsrgSong.svelte';
  import { songService } from '$core/Services/SongService';
  import { exportSongAudio as exportAudio } from '$lib/audio/exportSongAudio';
  import type { SerializedSong, SongStorable } from '$core/Songs/Song.svelte';
  import type { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import type { InstrumentName } from '$core/types';
  import { displayInstrumentNameFor } from '$core/Songs/displayInstrument';
  import { retargetInstruments, type SongRetarget } from '$core/Songs/songRetarget';
  import {
    instrumentIdentityKey,
    type InstrumentSettingValues,
  } from '$lib/games/instrumentSettings';
  import type { Pitch } from '$core/legacyConfig';
  import type { PlayerSettingsDataType } from '$core/BaseSettings';
  import type {
    SettingInstrumentSettingsUpdate,
    SettingUpdate,
    SettingVolumeUpdate,
  } from '$core/types/SettingsPropriety';

  let settings: PlayerSettingsDataType = $state(settingsService.getDefaultPlayerSettings());
  let instruments: Instrument[] = $state([new Instrument(game.instruments.list[0])]);
  /**
   * The instrument the on-screen keyboard is SHAPED like - its grid, its labels and its button
   * count - as opposed to `instruments`, which is what the keyboard SOUNDS like.
   *
   * The two are separate objects because they arrive at different times: `instruments` is rebuilt
   * behind an await on `instrument.load()` (a sample fetch), while this is needed synchronously the
   * moment a song is selected, and building one costs nothing but a note list. It used to be a
   * plain `const` pinned to the game's first instrument for the life of the page, which is why the
   * sound followed a song onto a 2x4 drum kit while the keyboard stayed a 3x5 piano.
   *
   * Reassigned, never mutated: PlayerKeyboard derives its Shape from this, and a $derived only
   * re-runs when the reference it read changes. It is never `.load()`ed, so replacing it leaks no
   * audio nodes - see displayInstrumentNameFor for which instrument it follows and why.
   */
  let songDisplayInstrument = $state(new Instrument(game.instruments.list[0]));
  let isLoadingInstrument = $state(true);
  let isRecording = $state(false);
  let isRecordingAudio = $state(false);
  let isMetronomePlaying = $state(false);
  let hasSong = $state(false);
  let speedChanger = $state(
    SPEED_CHANGERS.find((e) => e.name === 'x1') as (typeof SPEED_CHANGERS)[number]
  );
  let recording = new Recording();
  let mounted = false;
  let cleanup: (() => void)[] = [];
  /**
   * The user's OWN pitch/reverb, captured the first time a song's values are swapped into
   * `settings`, and put back when the song stops. While it is set, `settings` holds the song's
   * values (so the menu shows what is actually playing) but `updateSettings` keeps persisting
   * these - a song must never overwrite what the user chose.
   */
  let settingsBeforeSong: { pitch: Pitch; reverb: boolean } | null = null;
  /**
   * The user's own keyboard as songs play on it, while the "don't sync the song's instrument and
   * pitch" setting is on - null, and every song sounds as it was saved, while it is off. A run moves
   * the song onto it by button (songRetarget.ts): `retargetInstruments` for the engines loaded here,
   * `retargetSong` for the notes PlayerKeyboard builds its run from.
   */
  const songRetarget: SongRetarget | null = $derived(
    settings.dontSyncSongData.value
      ? {
          name: settings.instrument.value,
          settings: settings.instrument.settings ?? {},
          pitch: settings.pitch.value,
          reverb: settings.reverb.value,
        }
      : null
  );
  /**
   * The top-left instrument picker is held while a song runs with its own instrument (the "don't
   * sync" setting off): a pick then would only be saved for after the song, so it shows the
   * song's instrument instead. Off, a pick moves the running song onto it (handleSettingChange).
   */
  const instrumentLocked = $derived(
    !settings.dontSyncSongData.value && playerStore.eventType !== 'stop'
  );

  let { inPreview = false }: { inPreview?: boolean } = $props();

  // Arriving from the Song Library's "View in my songs": start with the Songs panel open on the
  // first paint so closesOnBack treats it as opened with the page (no Back-button trap) and no
  // panel-open transition fights centering the row. `onMount` below still clears the history state.
  const initialHanded = untrack(() =>
    music.on && !inPreview ? (page.state.handedSong ?? null) : null
  );
  let revealSong = $state.raw<{ readonly id: string } | null>(
    initialHanded !== null && 'reveal' in initialHanded ? { id: initialHanded.reveal } : null
  );

  /**
   * The Player's usage summaries (playerTelemetry.ts): one event per stretch of a loaded song and
   * one for the keys pressed with none, never one per key or run. Not in the Theme page's preview.
   */
  const session = new PlayerSession();
  $effect(() => {
    const { song, eventType, paused } = playerStore.state;
    untrack(() => {
      if (!inPreview) session.observe(song, eventType, paused);
    });
  });

  onMount(() => {
    const loadedSettings = settingsService.getPlayerSettings();
    //for now reset this to prevent users from being confused
    // QUIRK: practice mode is force-reset on load so a returning user is not dropped into it unexpectedly. Old did this deliberately.
    loadedSettings.hidePracticeMode.value = false;
    settings = loadedSettings;
    mounted = true;
    const instrument = instruments[0];
    if (instrument) playerStore.setKeyboardLayout(instrument.notes);
    const disposeShortcuts = createShortcutListener('player', 'player', ({ shortcut }) => {
      const { name } = shortcut;
      if (name === 'toggle_record') toggleRecord();
    });
    cleanup.push(disposeShortcuts);
    if (!inPreview) {
      // Capture on window, so that these run BEFORE telemetry's own listeners (on the document, and
      // on window without capture) flush the sinks as the page hides or closes: the stretch sent
      // here goes out with that flush instead of waiting for a next one that may never come.
      const onVisibility = () =>
        document.visibilityState === 'hidden' ? session.hidden() : session.shown();
      cleanup.push(
        on(window, 'visibilitychange', onVisibility, { capture: true }),
        on(window, 'pagehide', () => session.hidden(), { capture: true })
      );
    }
    //missed key-up guard: leaving the tab releases only LIVE held keys (their key-up is
    //delivered elsewhere) and closes their recording entries. Scheduled playback voices
    //are deliberately untouched — music keeps playing in a background tab.
    const releaseOnLeave = () => {
      instruments.forEach((ins) => ins.releaseHeldNotes());
      if (isRecording) recording.closeAllOpenNotes();
    };
    window.addEventListener('blur', releaseOnLeave);
    document.addEventListener('visibilitychange', releaseOnLeave);
    cleanup.push(() => {
      window.removeEventListener('blur', releaseOnLeave);
      document.removeEventListener('visibilitychange', releaseOnLeave);
    });
    //A context rebuild replaces the recorder with a fresh, inactive one, so whatever was being
    //captured is gone and nothing is being captured now. Left alone, this mirror keeps the UI
    //claiming a recording is in progress until the user presses stop on a recorder that never
    //started. (AudioRecorder.stop tolerates that press; this stops it being offered.)
    cleanup.push(
      AudioProvider.onContextTeardown(() => {
        isRecordingAudio = false;
      })
    );

    // init() is intentionally not awaited: $effect below must be registered synchronously,
    // before any await, or Svelte throws effect_orphan. Fire-and-forget is safe here since
    // playerStore.state.song is always null this early - nothing can call play/practice/
    // approaching before the user interacts with the now-visible page.
    const ready = init(settings);
    // A song the Song Library handed to this navigation (src/lib/stores/PlayerSongRoute.ts), only
    // while the music switch is on and never in the Theme page's preview: with the switch off,
    // nothing of it is loaded. Anything the person does here first keeps it from playing.
    const handedSong = music.on && !inPreview ? (page.state.handedSong ?? null) : null;
    if (handedSong !== null) {
      let touched = false;
      const touch = () => (touched = true);
      cleanup.push(
        on(window, 'pointerdown', touch, { capture: true }),
        on(window, 'keydown', touch, { capture: true })
      );
      import('$stores/PlayerSongRoute')
        .then(({ playHandedSong }) =>
          playHandedSong(handedSong, {
            ready,
            untouched: () =>
              mounted &&
              !touched &&
              !isRecording &&
              !isRecordingAudio &&
              playerStore.eventType === 'stop',
            play: (song, mode) => {
              emit('player.song.opened', {
                detail: 'unsaved' in handedSong ? 'library-unsaved' : 'library',
              });
              // As the Songs panel's rows start each mode (PlayerSongRow).
              const notes = song instanceof RecordedSong ? song.notes.length : 0;
              if (mode === 'practice') playerStore.practice(song, 0, notes);
              else if (mode === 'approaching') playerStore.approaching(song, 0, notes);
              else playerStore.play(song, 0);
            },
            reveal: (id) => {
              if (revealSong?.id !== id) revealSong = { id };
            },
          })
        )
        .catch((error: unknown) =>
          console.error('player: the song handed over did not open', error)
        );
    }

    $effect(() => {
      // Read (and discard) key/playId so this effect reruns on every play/practice/
      // approaching/resetSong/restartSong call, even when the song object is reference-equal.
      void playerStore.state.key;
      void playerStore.state.playId;
      // untrack: the body reads settings.pitch/reverb and, via applySetting, writes the same
      // settings path - without untrack that read-then-write self-triggers this effect and
      // throws effect_update_depth_exceeded once a song actually plays.
      untrack(() => {
        const { eventType, song } = playerStore.state;
        const isSongEvent =
          song !== null && ['play', 'practice', 'approaching'].includes(eventType);
        // The keyboard's SHAPE - which instrument the buttons on screen belong to - is a separate
        // question from which instruments SOUND, so it is asked first and on its own:
        // displayInstrumentNameFor answers it from the song's track names alone.
        //
        // Synchronous, and ahead of loadInstruments below: that call is queued behind
        // `instrumentsTasks` and awaits a sample fetch, but PlayerKeyboard publishes the keyboard
        // layout from this instrument on a 4ms debounce - so the shape has to be right now, not
        // whenever the audio finishes loading. A song's own track names need none of that.
        //...from the instruments the song PLAYS with, which are the user's own while songs play on it
        if (isSongEvent) {
          syncDisplayInstrument(playbackInstruments(song).map((instrument) => instrument.name));
        } else if (eventType === 'stop') {
          syncDisplayInstrument([]);
        }
        if (eventType === 'stop' && isMetronomePlaying) {
          // Free play/recording uses the user's own tempo after a song is dismissed. The scheduler
          // adopts this on its next wake without resetting the still-running free-play phase.
          metronome.bpm = settings.bpm.value;
        }
        //A LOADED SONG BRINGS ITS OWN pitch, reverb and instruments: under absolute Note Numbers
        //(ADR-0007) a song's notes only resolve at the Basepoint they were saved at, so simply
        //keeping the user's Basepoint would silence the song rather than transpose it. The user's
        //own values are snapshotted below and put back at stop.
        //
        //The one way around it is the "don't sync" setting, which keeps the user's pitch, reverb and
        //instrument and MOVES the song onto them instead, by button (songRetarget.ts): the engines
        //here, the notes in PlayerKeyboard's run.
        if (isSongEvent && settings.dontSyncSongData.value) {
          //the setting can be switched on under a song that already swapped its values in: the
          //user's go back first, since they are what this run is moved onto
          restoreSettingsBeforeSong();
          timeSongLoad(song, loadInstruments(playbackInstruments(song)));
        } else if (isSongEvent) {
          //remember the user's own values before the first song overrides them (a second song
          //replacing the first must not snapshot the previous song's values)
          settingsBeforeSong ??= { pitch: settings.pitch.value, reverb: settings.reverb.value };
          applySetting({ data: { ...settings.pitch, value: song.pitch }, key: 'pitch' });
          applySetting({ data: { ...settings.reverb, value: song.reverb }, key: 'reverb' });
          timeSongLoad(song, loadInstruments(song.instruments));
        } else if (eventType === 'stop') {
          //song stopped: the branch above swapped the song's pitch/reverb/instruments in, so
          //put all three back to the user's own (queued, so a stop right after play cannot
          //race the song load still in flight)
          restoreSettingsBeforeSong();
          //back to the user's own instrument, the same way the pitch and reverb above go back
          loadInstruments([
            new InstrumentData({
              name: settings.instrument.value,
              volume: settings.instrument.volume ?? 100,
              settings: settings.instrument.settings ?? {},
            }),
          ]);
        }
      });
    });

    return () => {
      if (!inPreview) session.leave();
      playerStore.resetSong();
      playerStore.resetKeyboardLayout();
      playerControlsStore.clearPages();
      playerControlsStore.resetScore();
      AudioProvider.clear();
      logger.hidePill();
      instruments.forEach((ins) => ins.dispose());
      cleanup.forEach((c) => c());
      mounted = false;
      metronome.stop();
    };
  });

  async function init(loadedSettings: PlayerSettingsDataType) {
    await AudioProvider.waitReverb();
    await loadInstrument(loadedSettings.instrument.value, loadedSettings.instrument.settings);
    AudioProvider.setReverb(loadedSettings.reverb.value);
  }

  function setHasSong(data: boolean) {
    hasSong = data;
  }

  /** Puts back the user's own pitch and reverb a synced song swapped out, if one did. */
  function restoreSettingsBeforeSong() {
    if (!settingsBeforeSong) return;
    const { pitch, reverb } = settingsBeforeSong;
    applySetting({ data: { ...settings.pitch, value: pitch }, key: 'pitch' });
    applySetting({ data: { ...settings.reverb, value: reverb }, key: 'reverb' });
    //cleared last: while it is set, updateSettings substitutes it into what it saves
    settingsBeforeSong = null;
  }

  /**
   * The instruments a loaded song plays with: its own, or - while songs play on the user's
   * keyboard - every track moved onto the user's instrument. The display keyboard and the loaded
   * engines both ask this, so the keys on screen and the sound always follow the same instrument.
   */
  function playbackInstruments(song: RecordedSong | ComposedSong): InstrumentData[] {
    return songRetarget ? retargetInstruments(song.instruments, songRetarget) : song.instruments;
  }

  /**
   * The user's own keyboard Variant (ADR-0017). Saved either way, heard now only in free play:
   * while a song is loaded its tracks bring their own settings, and the stop-time restore picks
   * this one up, the way the user's pitch and reverb come back. The exception is a song playing on
   * the user's own keyboard, whose tracks take this Variant too - so the run restarts on it.
   */
  function changeInstrumentSettings(update: SettingInstrumentSettingsUpdate) {
    if (update.key !== 'instrument') return;
    settings.instrument = { ...settings.instrument, settings: update.settings };
    updateSettings();
    const instrumentWord = eventWord(settings.instrument.value);
    emit(
      'player.variant.changed',
      instrumentWord === undefined ? undefined : { detail: instrumentWord }
    );
    if (playerStore.eventType === 'stop') {
      loadInstrument(settings.instrument.value, settings.instrument.settings);
    } else if (settings.dontSyncSongData.value && isPlayingSong()) {
      //...unless songs play on the user's own keyboard: then the running one moves onto it now
      restartSong();
    }
  }

  function changeVolume(obj: SettingVolumeUpdate) {
    if (obj.key === 'instrument') {
      settings.instrument = { ...settings.instrument, volume: obj.value };
      instruments.forEach((ins) => ins.changeVolume(obj.value));
    }
    updateSettings();
  }

  /**
   * Point the display keyboard at the instrument the song's track 0 uses, or back at the user's own
   * when there is no song. Rebuilds only on a CHANGED name: the reassignment is what publishes to
   * PlayerKeyboard's $derived, so an unconditional one would rebuild the note list on every
   * play/practice/restart event for no change on screen.
   */
  function syncDisplayInstrument(songInstrumentNames: InstrumentName[]) {
    const name = displayInstrumentNameFor(songInstrumentNames, settings.instrument.value);
    if (songDisplayInstrument.name === name) return;
    songDisplayInstrument = new Instrument(name);
    // THE SHAPE AND THE BUTTON COUNT, PUBLISHED BY THE SAME WRITE. PlayerKeyboard derives its grid
    // from this instrument's `shape` but takes how many buttons to put in it from
    // `playerStore.keyboard`, and that array was only written inside PlayerKeyboard's own 4ms
    // debounce - which waits on `await stopSong()`. Switching directly from one song to another
    // therefore drew the NEW instrument's grid holding the OLD instrument's buttons for that
    // window: 15 piano buttons flowed into a drum's 4 columns. Writing it here makes the pair
    // atomic; the debounce still runs and sets the same array, which is why this is safe to add
    // rather than a second source of truth.
    playerStore.setKeyboardLayout(songDisplayInstrument.notes);
  }

  let instrumentsTasks: Promise<unknown> = Promise.resolve();

  /**
   * Every mutation of `instruments` (initial/settings loads, song loads, the
   * stop-time restore) runs through this queue: the loaders await mid-flight while
   * diffing the shared array in place, so two running concurrently would interleave
   * and leak or double-connect AudioNodes. Requests run in order, so the last
   * requested state always wins.
   */
  function enqueueInstrumentsTask<T>(task: () => Promise<T>): Promise<T> {
    const run = instrumentsTasks.then(task, task);
    instrumentsTasks = run;
    return run;
  }

  /**
   * The longest a run waits for its instruments, in ms. A sample that fails to download or decode
   * still lets its load finish, but one whose download hangs without failing never would, and
   * the song would never start: past this it starts anyway, the loading pill staying up until the
   * loads are done (the owner, 2026-12-09).
   */
  const INSTRUMENTS_WAIT_MAX_MS = 10_000;

  /**
   * Settles once every instrument load asked for so far has finished, loaded or not (the end of
   * the queue above as it stands), or after INSTRUMENTS_WAIT_MAX_MS, whichever comes first. A run
   * waits on it before it starts (PlayerKeyboard), so that a song's first notes are not played on
   * engines still fetching their samples.
   */
  function instrumentsLoaded(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, INSTRUMENTS_WAIT_MAX_MS);
    });
    const loaded = instrumentsTasks.then(
      () => {},
      () => {}
    );
    return Promise.race([loaded, late]).finally(() => clearTimeout(timer));
  }

  function loadInstrument(name: InstrumentName, instrumentSettings?: InstrumentSettingValues) {
    return enqueueInstrumentsTask(async () => {
      //queued before the page left: the unmount already disposed every engine, nothing to replace
      if (!mounted) return;
      const oldInstrument = instruments[0];
      AudioProvider.disconnect(oldInstrument.endNode);
      instruments[0].dispose();
      const instrument = new Instrument(name, instrumentSettings);
      isLoadingInstrument = true;
      const loaded = await instrument.load(AudioProvider.getAudioContext());
      if (!loaded) logger.error(t('toast:instrument_not_loaded'));
      //left while the samples loaded: the engine is nobody's, so it must not become live
      if (!mounted) return instrument.dispose();
      AudioProvider.connect(instrument.endNode, null);
      //AFTER load: load() builds the gain node, so a volume set before it went nowhere and the
      //keyboard came back at the default level whatever the slider said
      instrument.changeVolume(settings.instrument.volume ?? 100);
      if (playerStore.eventType === 'stop') playerStore.setKeyboardLayout(instrument.notes);
      instruments[0] = instrument;
      instruments = [...instruments];
      isLoadingInstrument = false;
      AudioProvider.setReverb(settings.reverb.value);
    });
  }

  function handleSpeedChanger(name: string) {
    const changer = SPEED_CHANGERS.find((el) => el.name === name);
    if (!changer) return;
    speedChanger = changer;
    const detail = eventWord(changer.name);
    emit('player.speed.changed', detail === undefined ? undefined : { detail });
    restartSong();
  }

  async function restartSong(override?: number) {
    if (!mounted) return;
    playerStore.restartSong(
      typeof override === 'number' ? override : playerControlsStore.position,
      playerControlsStore.end
    );
  }

  function seekToNote(noteIndex: number) {
    if (!mounted) return;
    // "Go to here" (ADR-0010): the run restarts at the chosen frame and the Section stays where the
    // user drew it - `playerStore.seek` is what keeps the dispatch from publishing this range as
    // the Section. A target already at or past the Section's end would otherwise be a dead run, so
    // THAT ONE RUN goes to the song's end instead; the stored `end` is never written.
    const end = playerControlsStore.end;
    playerStore.seek(noteIndex, noteIndex >= end ? playerControlsStore.size : end);
  }

  /**
   * SWITCHING MODE RUNS THE SECTION AGAIN IN THE NEW MODE, FROM ITS START (user decision
   * 2026-08-27, replacing "carry on from where the ear is"). The three modes are three ways of
   * running the SAME stretch of song, and the reason to reach for another one is almost always to
   * take that stretch again differently - hear the passage you have been practising, then practise
   * it again from the top - so landing part-way through it is the answer nobody wanted. The Section
   * the user drew, the song and the speed all stay as they are; only what the run asks of the user
   * changes, and it asks from the beginning.
   *
   * That makes it the SAME COMMAND the song menu's own rows issue, so it is issued through the same
   * three store methods rather than a fourth of its own: a mode over [Section start, Section end),
   * with the song already loaded. Everything downstream follows from the `key` bump - PlayerKeyboard
   * tears the old run down through `stopSong` before building the new one, which is what clears the
   * pages and the score - so approaching entered this way scores from zero and leaving it strands
   * nothing.
   */
  function switchPlayMode(mode: 'play' | 'practice' | 'approaching') {
    if (!mounted) return;
    const type = playerStore.eventType;
    //nothing to switch to: no run is going, or the pressed mode is the one already running
    if (type === 'stop' || type === mode) return;
    const song = playerStore.song;
    //`eventType !== 'stop'` already implies a loaded song; this is the type's version of that
    if (!song) return;
    const { position, end } = playerControlsStore;
    emit('player.mode.changed', { detail: mode });
    if (mode === 'play') playerStore.play(song, position, end);
    else if (mode === 'practice') playerStore.practice(song, position, end);
    else playerStore.approaching(song, position, end);
  }

  async function onSongFinished() {
    session.finished();
    if (!settings.loopPractice.value) return;
    const finishedKey = playerStore.state.key;
    const finishedType = playerStore.eventType;
    if (!['play', 'practice', 'approaching'].includes(finishedType)) return;
    await delay(1000);
    // Selecting/stopping/restarting during the pause transfers ownership to another run. The old
    // completion must not wake up and restart that newer run from its current slider position.
    if (
      !mounted ||
      !settings.loopPractice.value ||
      playerStore.state.key !== finishedKey ||
      playerStore.eventType !== finishedType
    )
      return;
    restartSong();
  }

  /** The song last timed: a restart or a change of mode of the same song is not a load. */
  let timedSong: object | null = null;

  /** `timing.song.load` of a song given to the Player, from then to its instruments loaded. */
  function timeSongLoad(song: object, loaded: Promise<unknown>) {
    if (song === timedSong) return;
    timedSong = song;
    const timed = span('timing.song.load');
    void loaded.then(() => timed('player'));
  }

  function loadInstruments(toLoad: InstrumentData[]) {
    return enqueueInstrumentsTask(() => doLoadInstruments(toLoad));
  }

  async function doLoadInstruments(toLoad: InstrumentData[]) {
    //remove excess instruments
    const extraInstruments = instruments.splice(toLoad.length);
    extraInstruments.forEach((ins) => {
      AudioProvider.disconnect(ins.endNode);
      ins.dispose();
    });
    //the pill only when something actually loads — same-identity syncs are silent. Identity, not
    //name: a changed Variant (ADR-0017) is a different engine with different samples
    const keyOf = (ins: InstrumentData) => instrumentIdentityKey(ins.name, ins.settings);
    const needsLoad = toLoad.some((ins, i) => instruments[i]?.identityKey !== keyOf(ins));
    if (needsLoad) logger.showPill(t('logs:loading_instruments'), { spinner: true });
    const promises = toLoad.map(async (ins, i) => {
      if (instruments[i] === undefined) {
        //If it doesn't have a layer, create one
        const instrument = new Instrument(ins.name, ins.settings);
        instruments[i] = instrument;
        const loaded = await instrument.load(AudioProvider.getAudioContext());
        if (!loaded) logger.error(t('toast:instrument_not_loaded'));
        if (!mounted) return instrument.dispose();
        AudioProvider.connect(instrument.endNode, ins.reverbOverride);
        instrument.changeVolume(ins.volume);
        instrument.changePan(ins.pan);
        return instrument;
      } else if (instruments[i].identityKey === keyOf(ins)) {
        //if it has a layer and it's the same, just set the volume and reverb
        instruments[i].changeVolume(ins.volume);
        instruments[i].changePan(ins.pan);
        AudioProvider.setReverbOfNode(instruments[i].endNode, ins.reverbOverride);
        return instruments[i];
      } else {
        //if it has a layer and it's different, delete the layer and create a new one
        const old = instruments[i];
        AudioProvider.disconnect(old.endNode);
        old.dispose();
        const instrument = new Instrument(ins.name, ins.settings);
        instruments[i] = instrument;
        const loaded = await instrument.load(AudioProvider.getAudioContext());
        if (!loaded) logger.error(t('toast:instrument_not_loaded'));
        if (!mounted) return instrument.dispose();
        AudioProvider.connect(instrument.endNode, ins.reverbOverride);
        instrument.changeVolume(ins.volume);
        instrument.changePan(ins.pan);
        return instrument;
      }
    });
    const newInstruments = (await Promise.all(promises)) as Instrument[];
    if (!mounted) return;
    // Free play resumed while this load was in flight (or this IS the stop-time
    // restore): the live keyboard shows instruments[0] again, so sync its layout.
    // The old code also wrote instruments[0].name into settings.instrument here,
    // silently making the song's instrument the user's saved one — removed; settings
    // stay whatever the user chose, and the stop-time restore reloads from them.
    if (instruments[0] && playerStore.eventType === 'stop') {
      playerStore.setKeyboardLayout(instruments[0].notes);
    }
    instruments = newInstruments;
    if (needsLoad) logger.hidePill();
  }

  /**
   * The LIVE press entry point, keyed by NOTE NUMBER (ADR-0005 §4 / ADR-0007): PlayerKeyboard
   * hands over the number the pressed key ENTERS at the player's Basepoint, never a button — so
   * an instrument that cannot voice that number is simply silent instead of sounding whatever its
   * button of the same index happens to be.
   *
   * The recording stores that pressed Note Number, which is also what the saved song carries (a
   * recording is saved at settings.pitch, the same Basepoint the press entered at). pressNote =
   * one-shot on non-sustaining instruments, held Voice on sustaining ones (released by
   * releaseSound on key/pointer up).
   *
   * Song playback does NOT come through here: its notes are planned and committed to the audio
   * clock ahead of time (ADR-0009) — see commitSongNote.
   */
  function playSound(number: number) {
    session.press(instruments[0].name);
    if (isRecording) handleRecording(number);
    instruments[0].pressNote(number, settings.pitch.value);
  }

  /**
   * Commit one planned song event to the audio clock (ADR-0009). Everything musical about it —
   * which track, which Note Number, press or plain trigger, how long, at what Basepoint — was
   * decided by `planSongRender`, mute and solo included, so this only hands it to that track's
   * engine at the absolute time the transport chose. `skipMs` enters the sample partway in, for a
   * note whose span was already running when playback started.
   */
  function commitSongNote(
    event: PlannedEvent,
    track: PlannedTrack,
    atAudioTime: number,
    skipMs?: number
  ) {
    //the roster is loaded asynchronously and can lag a freshly selected song; a track with no
    //engine yet is silent, exactly as it was before
    const instrument = instruments[event.trackIndex];
    if (!instrument) return;
    if (event.kind === 'press') {
      instrument.pressNote(event.id, track.pitch, {
        at: atAudioTime,
        durationMs: event.durationMs,
        skipMs,
      });
    } else {
      instrument.play(event.id, track.pitch, atAudioTime);
    }
  }

  /**
   * Retract every committed-but-unstarted event on every track, from this instant on. The
   * transport never touches audio (its contract), so the stop path runs this sweep itself and
   * BEFORE fading what already sounds: with a ~1 s horizon an uncancelled stop leaks the whole
   * window as runaway notes (ADR-0006).
   */
  function cancelScheduledSounds() {
    const now = AudioProvider.getAudioContext().currentTime;
    instruments.forEach((ins) => ins.cancelScheduledAfter(now));
  }

  function releaseSound(number: number) {
    //both sides are number-keyed and ignore a number they are not holding: the recording closes
    //the open note of that number, the engine releases the live voice held on it
    if (isRecording) recording.releaseNote(number);
    instruments[0]?.releaseNote(number);
  }

  function releaseAllSounds() {
    instruments.forEach((ins) => ins.releaseAllNotes());
  }

  function updateSettings(override?: PlayerSettingsDataType) {
    const next = override !== undefined ? override : settings;
    //while a song's pitch/reverb are swapped in, `settings` holds the SONG's values - persist
    //the user's own instead, so an unrelated save (volume, loop, hide-notes) can't make the
    //song's values stick, and closing the tab mid-song can't either
    settingsService.updatePlayerSettings(
      settingsBeforeSong
        ? {
            ...next,
            pitch: { ...next.pitch, value: settingsBeforeSong.pitch },
            reverb: { ...next.reverb, value: settingsBeforeSong.reverb },
          }
        : next
    );
  }

  /** Applies a setting to the live state and its audio side effect, WITHOUT persisting it. */
  function applySetting(setting: SettingUpdate) {
    const { data } = setting;
    const previousInstrument = settings.instrument.value;
    // @ts-expect-error SettingUpdateKey spans all 4 settings families; narrower here by design
    settings[setting.key] = { ...settings[setting.key], value: data.value };
    if (setting.key === 'instrument') {
      //a setting belongs to the instrument that declared it (ADR-0018): ANOTHER instrument starts
      //on its own defaults, re-picking the same one keeps its Variant
      if (data.value !== previousInstrument) {
        settings.instrument = { ...settings.instrument, settings: {} };
      }
      //a loaded song brings its own instruments: while one is, the pick is only saved, and the
      //stop-time restore plays it - the way the user's pitch, reverb and Variant come back. (While
      //songs play on the user's own keyboard, handleSettingChange restarts the run on the pick.)
      if (playerStore.eventType === 'stop') {
        loadInstrument(data.value as InstrumentName, settings.instrument.settings);
      }
    }
    if (setting.key === 'reverb') AudioProvider.setReverb(data.value as boolean);
    if (setting.key === 'bpm') metronome.bpm = data.value as number;
    if (setting.key === 'metronomeBeats') metronome.beats = data.value as number;
    if (setting.key === 'metronomeVolume') metronome.changeVolume(data.value as number);
  }

  //TODO make method to sync settings to the song
  function handleSettingChange(setting: SettingUpdate) {
    countSettingChange(setting);
    applySetting(setting);
    //a deliberate change by the user outranks the song's value: it is what gets persisted and
    //what the stop-time restore puts back
    if (settingsBeforeSong) {
      if (setting.key === 'pitch') settingsBeforeSong.pitch = setting.data.value as Pitch;
      if (setting.key === 'reverb') settingsBeforeSong.reverb = setting.data.value as boolean;
    }
    updateSettings();
    //A PITCH CHANGE MID-SONG INVALIDATES THE QUEUE, the same way a speed change does. The song's
    //notes are absolute Note Numbers (ADR-0007): the sounding Basepoint is read live off
    //`settings.pitch` on every note, while each note's key on the keyboard was resolved ONCE at
    //queue-build - so without this the lit keys and the sounded buttons speak different
    //Basepoints. Restarting from the current position re-runs resolvePlayerNoteButtons, and the
    //song-sync effect re-adopts `song.pitch` on the way through: a loaded song cannot be
    //transposed by moving the player's Basepoint, only silenced. The user's choice is not lost -
    //it is kept in settingsBeforeSong above and takes effect when the song is stopped.
    //(While songs play on the user's own keyboard there is no song pitch to re-adopt: the restart
    //moves the song onto the new Basepoint, buttons kept - see songRetarget.ts.)
    if (setting.key === 'pitch' && isPlayingSong()) restartSong();
    //The same restart re-aims a running song at the user's keyboard when it starts or stops being
    //the one songs play on, or - while it is - when the instrument it plays with changes. The
    //effect above re-reads the setting on the way through.
    if (
      isPlayingSong() &&
      (setting.key === 'dontSyncSongData' ||
        (setting.key === 'instrument' && settings.dontSyncSongData.value))
    ) {
      restartSong();
    }
    if (
      (setting.key === 'numberOfVisualRows' || setting.key === 'numberOfVisualColumns') &&
      isPlayingSong()
    ) {
      // Page grouping is captured when a run is dispatched. While it is still running, seek from
      // the next note so the rebuilt pages use the new dimensions without moving the Section the
      // user drew. A completed run has no remaining range to seek through, so rebuild it from its
      // Section instead.
      const { current, runEnd } = playerControlsStore.state;
      if (runEnd > 0 && current < runEnd) seekToNote(current);
      else restartSong();
    }
  }

  /**
   * The settings whose choice is counted (catalog/player.ts), each only when it changes; the rest
   * are the settings' own to count, and the sliders among them are never counted per move.
   */
  function countSettingChange({ key, data }: SettingUpdate) {
    const before = (settings as Record<string, { value: unknown } | undefined>)[key]?.value;
    if (before === data.value) return;
    let detail: string | undefined;
    if (key === 'instrument') {
      detail = eventWord(String(data.value));
      emit('player.instrument.changed', detail === undefined ? undefined : { detail });
    } else if (key === 'pitch') {
      detail = eventWord(String(data.value));
      emit('player.pitch.changed', detail === undefined ? undefined : { detail });
    } else if (key === 'noteNameType') {
      detail = noteNamesWord(String(data.value));
      emit('player.note-names.changed', detail === undefined ? undefined : { detail });
    } else if (key === 'showVisualSheet') {
      emit('player.visual-sheet.toggled', { detail: data.value ? 'on' : 'off' });
    }
  }

  /** Is a song loaded AND running - i.e. is there a resolved note queue a change could invalidate? */
  function isPlayingSong() {
    return (
      playerStore.song !== null &&
      ['play', 'practice', 'approaching'].includes(playerStore.eventType)
    );
  }

  /**
   * `place` is where the prompt that named the song asked to keep it, when it asked. `saved` is the
   * song as it is written, for a recording, which says who made it (toggleRecord); a song that
   * only arrives here (one found in the old library) is written as it is.
   */
  async function addSong(
    song: RecordedSong | ComposedSong,
    place?: ChosenPlace,
    saved?: SerializedSong
  ) {
    try {
      const id = await songsStore.addSong(song, place, saved);
      song.id = id;
      const type = song.type ?? (song.data.isComposedVersion ? 'composed' : 'recorded');
      sayWithPlace(
        t('logs:song_added_to_folder', {
          song_name: song.name,
          folder_name: t(`menu:${type}`),
        }),
        (text) => logger.success(t('toast:song_added'), text),
        [id]
      );
    } catch (e) {
      console.error(e);
      return logger.error(
        t('toast:song_not_imported'),
        t('logs:error_importing_song', { song_name: song.name })
      );
    }
  }

  async function removeSong(name: string, id: string) {
    // Removed only as the person was asked about it: with sync running, not once it changed since.
    const removed = await songsStore.removeAsked(id, name, async () => {
      // A song shared by its link stops being shared once deleted (decision 0047).
      const result = await asyncConfirm(
        withLinkWarning(t('confirm:delete_song', { song_name: name }), [id])
      );
      return mounted && result === true;
    });
    if (removed) emit('player.song.deleted');
  }

  async function renameSong(newName: string, id: string) {
    await songsStore.renameSong(id, newName);
  }

  function handleRecording(number: number) {
    if (isRecording) {
      recording.addNote(number);
    }
  }

  /** Re-anchor the click grid on a transport boundary, leaving the toggle state unchanged. */
  function restartMetronome(bpm: number, firstBeatDelayMs?: number) {
    if (!isMetronomePlaying) return;
    metronome.bpm = bpm;
    metronome.beats = settings.metronomeBeats.value;
    metronome.changeVolume(settings.metronomeVolume.value);
    metronome.restart(firstBeatDelayMs);
  }

  function toggleMetronome() {
    const wasPlaying = isMetronomePlaying;
    isMetronomePlaying = !wasPlaying;
    emit('player.metronome.toggled', { detail: wasPlaying ? 'off' : 'on' });
    if (wasPlaying) {
      metronome.stop();
    } else {
      const playingSong = playerStore.eventType === 'play' ? playerStore.song : null;
      restartMetronome(playingSong ? playingSong.bpm * speedChanger.value : settings.bpm.value);
    }
  }

  async function toggleRecord(override?: boolean | null) {
    if (typeof override !== 'boolean') override = null;
    const wasRecording = isRecording;
    const newState = override !== null ? override : !isRecording;
    if (!newState && recording.notes.length > 0) {
      //if there was a song recording — keys still held at stop count as released now
      recording.closeAllOpenNotes();
      const answer = await askSongName(t('question:ask_song_name_cancellable'));
      if (!mounted) return;
      if (answer !== null) {
        const song = new RecordedSong(answer.name, recording.notes, [instruments[0].name]);
        //the recorded track sounds as the keyboard did: its Instrument Settings (the Variant) too
        song.instruments = song.instruments.map((ins, i) =>
          i === 0 ? ins.clone().set({ settings: { ...instruments[0].settings } }) : ins
        );
        song.bpm = settings.bpm.value;
        song.pitch = settings.pitch.value;
        song.reverb = settings.reverb.value;
        // A recording is a song made here: as it is written, it says who made it and when
        // (lastEditor.ts)
        addSong(song, answer.place, await savedForm(song));
        emit('player.recording.saved', { value: recording.notes.length });
      }
    } else {
      recording = new Recording();
      //durations are only captured on instruments that can actually sustain
      recording.captureDurations = instruments[0]?.supportsSustain ?? false;
    }
    isRecording = newState;
    // Only the actual off -> on edge is a new recording origin. In particular, stopping an empty
    // recording also takes the branch which replaces `recording` above and must not reset the beat.
    if (newState && !wasRecording) {
      restartMetronome(settings.bpm.value);
      emit('player.recording.started');
    }
  }

  function enableLoop(enabled: boolean) {
    emit('player.loop.toggled', { detail: enabled ? 'on' : 'off' });
    settings.loopPractice.value = enabled;
    updateSettings();
  }

  function setHidePracticeNotes(hide: boolean) {
    emit('player.practice-notes.toggled', { detail: hide ? 'hidden' : 'shown' });
    settings.hidePracticeMode.value = hide;
    updateSettings();
  }

  /**
   * Offline audio export of a song in the list. The player has no dirty state of its own — what
   * a row points at IS the song — so this never asks about saving first, unlike the composer's.
   */
  async function exportSongAudio(storable: SongStorable) {
    const parsed = await songService.fromStorableSong(storable);
    // A VSRG song has no notes an instrument renders; PlayerSongRow does not offer this on one
    // (its `data.type === 'vsrg'` branch replaces the whole row), so narrow rather than assert.
    if (parsed instanceof VsrgSong) return;
    await exportAudio(parsed, parsed.name);
  }

  async function toggleRecordAudio(override?: boolean | null) {
    if (!mounted) return;
    if (typeof override !== 'boolean') override = null;
    const newState = override !== null ? override : !isRecordingAudio;
    isRecordingAudio = newState;
    if (newState) {
      AudioProvider.startRecording();
      emit('player.audio-recording.started');
    } else {
      const audioRecording = await AudioProvider.stopRecording();
      const fileName = await asyncPrompt(t('question:ask_audio_recording_name_cancellable'), true, {
        placeholder: t('question:file_name_placeholder'),
      });
      if (!mounted || !audioRecording) return;
      try {
        if (fileName) {
          await AudioRecorder.downloadBlob(audioRecording.data, fileName + '.wav');
          emit('player.audio-recording.saved');
        }
      } catch (e) {
        console.error(e);
        logger.error(t('toast:audio_not_downloaded'), t('logs:error_downloading_audio'));
      }
    }
  }
</script>

<PageMetadata
  image={SHARE_IMAGES.player}
  text={documentTitle(t('home:player_title', { APP_NAME: game.display.name }))}
  description="Learn how to play songs, play them by hand and record them. Use the approaching circles mode or the guided tutorial to learn sections of a song at your own pace. Share your sheets or import existing ones."
/>
<PlayerMenu
  functions={{
    addSong,
    removeSong,
    handleSettingChange,
    changeVolume,
    changeInstrumentSettings,
    renameSong,
    exportSongAudio,
  }}
  data={{ settings }}
  {inPreview}
  recording={isRecording}
  {revealSong}
/>
<div class="right-panel appear-on-mount">
  <div class="upper-right">
    {#if !hasSong}
      <!-- The page's main action while no song runs, so a primary (accent) button; recording, it
           turns red with its dot beating (App.css's `.app-button-recording`), and stops it. -->
      <AppButton
        cssVar={isRecording ? undefined : 'accent'}
        class={{ 'app-button-recording': isRecording }}
        onclick={() => toggleRecord()}
        style="margin-top:0.8rem"
      >
        {#snippet icon()}<span class="record-dot" aria-hidden="true"></span>{/snippet}
        {isRecording ? t('common:stop') : t('common:record')}
      </AppButton>
    {/if}
  </div>
  <div class="keyboard-wrapper">
    <PlayerKeyboard
      data={{
        isLoading: isLoadingInstrument,
        instrument: instruments[0],
        songDisplayInstrument,
        songRetarget,
        pitch: settings.pitch.value,
        keyboardSize: settings.keyboardSize.value,
        noteNameType: settings.noteNameType.value,
        hasSong,
        hasAnimation: settings.noteAnimation.value,
        approachRate: settings.approachSpeed.value,
        keyboardYPosition: settings.keyboardYPosition.value,
        speedChanger,
        hideNotesInPracticeMode: settings.hidePracticeMode.value,
        visualSheetSize: settings.numberOfVisualColumns.value * settings.numberOfVisualRows.value,
      }}
      functions={{
        playSound,
        releaseSound,
        releaseAllSounds,
        commitSongNote,
        recordSoundedNote: handleRecording,
        cancelScheduledSounds,
        restartMetronome,
        setHasSong,
        onSongFinished,
        instrumentsLoaded,
      }}
    />
  </div>
</div>
<PlayerSongControls
  hidePracticeNotes={settings.hidePracticeMode.value}
  {isRecordingAudio}
  isVisualSheetVisible={settings.showVisualSheet.value}
  visualSheetColumns={settings.numberOfVisualColumns.value}
  loopEnabled={settings.loopPractice.value}
  {isMetronomePlaying}
  {speedChanger}
  setLoopEnabled={enableLoop}
  {setHidePracticeNotes}
  onToggleRecordAudio={toggleRecordAudio}
  onRestart={restartSong}
  onSeek={seekToNote}
  onSwitchMode={switchPlayMode}
  onToggleMetronome={toggleMetronome}
  onRawSpeedChange={handleSpeedChanger}
  instrument={instrumentLocked ? songDisplayInstrument.name : settings.instrument.value}
  {instrumentLocked}
  onInstrumentChange={(instrument) =>
    handleSettingChange({
      key: 'instrument',
      data: { ...settings.instrument, value: instrument },
    })}
/>

<style>
  .right-panel {
    flex: 1;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
  }
</style>
