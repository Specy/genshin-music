<script lang="ts">
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import { game } from '$game';
  import { onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import { MediaQuery } from 'svelte/reactivity';
  import AppBackground from '$cmp/theme/AppBackground.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import VsrgPlayerMenu from '$cmp/pages/VsrgPlayer/VsrgPlayerMenu.svelte';
  import VsrgPlayerCanvas from '$cmp/pages/VsrgPlayer/VsrgPlayerCanvas.svelte';
  import VsrgPlayerKeyboard from '$cmp/pages/VsrgPlayer/VsrgPlayerKeyboard.svelte';
  import VsrgPlayerRight from '$cmp/pages/VsrgPlayer/VsrgPlayerRight.svelte';
  import VsrgLatestScore from '$cmp/pages/VsrgPlayer/VsrgLatestScore.svelte';
  import VsrgPlayerCountDown from '$cmp/pages/VsrgPlayer/VsrgPlayerCountDown.svelte';
  import VsrgPlayerLevelDialog from '$cmp/pages/VsrgPlayer/VsrgPlayerLevelDialog.svelte';
  import VsrgTimingHelper from '$cmp/pages/VsrgPlayer/VsrgTimingHelper.svelte';
  import { makeChart } from '$cmp/pages/VsrgPlayer/madeChart';
  import type { VsrgSongSelectType } from '$cmp/pages/VsrgPlayer/VsrgPlayerSongRow.svelte';
  import type { VsrgPlayerCanvasSizes } from '$cmp/pages/VsrgPlayer/VsrgPlayerRenderer';
  import { DEFAULT_DOM_RECT } from '$core/legacyConfig';
  import { VSRG_BASE_APPROACH_MS } from '$core/sharedConfig';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import type { VsrgSongKeys } from '$core/types';
  import type { ChartLevel } from '$core/Songs/vsrgRating';
  import {
    vsrgBestsStore,
    vsrgChartFingerprint,
    vsrgChartId,
    type VsrgChartSource,
  } from '$stores/VsrgBestsStore.svelte';
  import { VsrgSong, type VsrgHitObject } from '$core/Songs/VsrgSong.svelte';
  import { AudioPlayer } from '$lib/audio/AudioPlayer';
  import { VsrgRunAudio, unmutedLayers } from '$lib/audio/VsrgRunAudio';
  import { playComboBreak, playThud } from '$lib/audio/VsrgEffectSounds';
  import { listenableSong } from '$lib/music/listen/playback';
  import { vsrgRunStartMs } from '$cmp/pages/VsrgPlayer/runStart';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { settingsService } from '$core/Services/SettingsService';
  import type { VsrgPlayerSettingsDataType } from '$core/BaseSettings';
  import type { SettingUpdate } from '$core/types/SettingsPropriety';
  import { vsrgPlayerStore } from '$stores/VsrgPlayerStore.svelte';
  import { keyBinds, createShortcutListener } from '$stores/KeybindsStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { sayIfDamaged } from '$stores/storageMessages';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import { rateChart } from '$core/Songs/vsrgRating';
  import { VsrgRunTracker } from '$cmp/pages/VsrgPlayer/vsrgRun';
  import { browserFullscreen } from '$cmp/shell/browserFullscreen.svelte';

  let settings = $state(settingsService.getDefaultVsrgPlayerSettings());
  // UPRIGHT, THE KEYS ARE ALWAYS IN THE COLUMNS. The play column takes the whole width there (the
  // portrait blocks in VsrgPlayerCanvas/VsrgPlayerKeyboard), which leaves no room beside it for the
  // 'line' layout's side buttons, so the setting is overruled rather than changed: turning the
  // phone back keeps whichever layout the person chose. The same query as the CSS half, so the two
  // switch together. Its server answer is landscape, the layout every page is prerendered in.
  const portrait = new MediaQuery('screen and (orientation: portrait)', false);
  const keyboardLayout = $derived(portrait.current ? 'circles' : settings.keyboardLayout.value);
  // ...and the settings that only place the side buttons leave the panel while they do nothing.
  const hiddenSettings = $derived(
    portrait.current ? (['keyboardLayout', 'horizontalOffset', 'verticalOffset'] as const) : []
  );
  // the Scroll speed setting as the time a note takes to fall the column, which is what the canvas
  // and the renderer work in
  const approachMs = $derived(VSRG_BASE_APPROACH_MS / settings.scrollSpeed.value);
  let song: VsrgSong | null = $state(null);
  /**
   * What the chart being played is, for its personal best (VsrgBestsStore): where it came from, and
   * its fingerprint. Null for one that cannot have a best (a chart never saved).
   */
  let chart: { source: VsrgChartSource; fingerprint: string } | null = null;
  /** The finished run beat the chart's best. */
  let newBest = $state(false);
  /** What the results say of the run's timing; see TIMING_NOTE below. */
  let timingNote: { shiftMs: number; applied: boolean } | null = $state(null);
  /** A library song whose level is being chosen, to play a chart made from it. */
  let levelChoice: SongStorable | null = $state(null);
  let madeChartKeys: VsrgSongKeys = $state(4);
  let timingHelperOpen = $state(false);
  let songDuration = $state(0);
  // QUIRK (load-bearing): duplicated verbatim from VsrgPlayerRenderer.ts's own
  // defaultVsrgPlayerSizes export - this route must never statically import that module (it
  // touches pixi.js, which would break prerendering), so it keeps its own copy instead.
  let canvasSizes: VsrgPlayerCanvasSizes = $state({
    el: { ...DEFAULT_DOM_RECT },
    rawWidth: 0,
    rawHeight: 0,
    width: 0,
    height: 0,
    keyWidth: 0,
    hitObjectSize: 0,
    scaling: 0,
    verticalOffset: 0,
  });
  /** A run is going: from the song picked until its score shows, or it is stopped. */
  let isPlaying = $state(false);
  // PAUSE, the rhythm games' way (user's call, 2026-12-08): a button (a stop beside it, which
  // leaves the song at once), a menu of Resume, Restart and Quit, and a 3-2-1 back in. The run's
  // clock is runAudio's position, which the renderer reads each frame and which stands still while
  // runAudio is paused; the renderer also stops its frame loop while the canvas is told the run is
  // not playing. So pausing is only `paused` and runAudio.pause(), and the canvas reads `paused`
  // with isPlaying.
  // `resumeCount` is the 3-2-1, counted while still paused: the notes stand where they stopped, so
  // the person sees what is coming before it moves.
  let paused = $state(false);
  let resumeCount: number | null = $state(null);
  let resumeTimer: ReturnType<typeof setInterval> | undefined;
  const RESUME_STEP_MS = 1000;
  let menu: VsrgPlayerMenu | undefined = $state();

  // Hardcoded 'C' base pitch below (not settings-derived - VsrgPlayerSettingsDataType has no
  // pitch field), matching old.
  const keyboardAudioPlayer = new AudioPlayer('C');
  // THE RUN'S CLOCK AND ITS SONG (ADR-0026): where the run is is read off the audio clock, and the
  // background song is committed ahead on it, as the Player plays a song. The keyboard's sounds are
  // the person's presses and sound at once, on keyboardAudioPlayer.
  const runAudio = new VsrgRunAudio({ onInterrupted: () => pauseRun() });
  let lastTimestamp = 0;
  /** The runs, counted: one event as each starts and one as it finishes or is left (vsrgRun.ts). */
  const runs = new VsrgRunTracker();

  onMount(() => {
    settings = settingsService.getVsrgPlayerSettings();
    vsrgPlayerStore.setLayout(keyBinds.getVsrgKeybinds(4));
    const disposeShortcuts = createShortcutListener(
      'vsrg_player',
      'vsrg_player',
      ({ shortcut }) => {
        const { name } = shortcut;
        if (name === 'restart') onRetrySong();
        // Escape by default. While the pause menu is up it never gets here: the menu is the App's
        // dialog, which takes Escape to close itself (closesOnBack), and closing it resumes.
        if (name === 'pause') togglePause();
      }
    );
    setPageVisited('vsrgPlayer');
    // Captured on window, so that it runs BEFORE telemetry's own listener flushes the sinks as the
    // page closes, and the run left goes out with that flush.
    const offPageHide = on(window, 'pagehide', () => quitRun('page'), { capture: true });
    // A run pauses as the page goes out of sight (another app, another tab, the screen locked), as
    // mobile rhythm games do: it would otherwise play on unheard, or the audio would stop while the
    // notes did not.
    const offVisibility = on(document, 'visibilitychange', () => {
      if (document.visibilityState === 'hidden') pauseRun();
    });
    return () => {
      offPageHide();
      offVisibility();
      clearResume();
      quitRun('page');
      browserFullscreen.release('vsrg-run');
      runAudio.dispose();
      keyboardAudioPlayer.destroy();
      vsrgPlayerStore.resetScore();
      logger.hidePill();
      disposeShortcuts();
    };
  });

  /** The run going is left before its end (nothing when none is, or its score already shows). */
  function quitRun(reason: 'stop' | 'retry' | 'replaced' | 'page') {
    runs.quit(reason, lastTimestamp, vsrgPlayerStore.score);
  }

  async function onSongSelect(
    newSong: VsrgSong,
    type: VsrgSongSelectType,
    from: 'menu' | 'retry' = 'menu',
    made: { source: VsrgChartSource; fingerprint: string } | null = null
  ) {
    if (type === 'play') playFullscreen();
    quitRun('replaced');
    // a saved chart is named by its song; a made one comes with its name from playMadeChart, and a
    // chart with neither (never saved) keeps no best
    chart =
      made ??
      (newSong.id !== null
        ? {
            source: { kind: 'saved', songId: newSong.id },
            fingerprint: vsrgChartFingerprint(newSong),
          }
        : null);
    newBest = false;
    timingNote = null;
    // the run being replaced stops here, paused or not: it would otherwise play on (or resume)
    // while the new song's instruments load
    isPlaying = false;
    clearResume();
    paused = false;
    runAudio.stop();
    // A damaged background song (its notes gone) is said, and the chart plays without it.
    const serializedAudioSong = await songsStore
      .getSongById(newSong.audioSongId)
      .catch((error: unknown) => {
        if (sayIfDamaged(error)) return null;
        throw error;
      });
    logger.showPill(t('logs:loading_instruments'), { spinner: true });
    // planned as the Player plays it: its own Basepoint, and its tracks muted in the chart left out
    const audioSong = serializedAudioSong ? listenableSong(serializedAudioSong) : null;
    runAudio.setLayers(
      audioSong === null
        ? null
        : unmutedLayers(newSong.trackModifiers, audioSong.instruments.length)
    );
    runAudio.setOffset(settings.offset.value);
    await runAudio.setBackground(audioSong);
    //the vsrg song's own Basepoint: its hit objects store Note Numbers entered at it, so the
    //keyboard player must resolve them at it (ADR-0007). Previously left at the constructor's 'C',
    //which under the old play-time-rate meaning was only the wrong playback speed.
    keyboardAudioPlayer.setBasePitch(newSong.pitch);
    await keyboardAudioPlayer.syncInstruments(newSong.tracks.map((track) => track.instrument));
    logger.hidePill();
    song = newSong;
    //the END of the last hit object, not the moment it starts: handleTick below turns this into
    //the instant the run is over, and a chart closing on a long hold would otherwise be over while
    //the key is still down
    songDuration = newSong.getHighestHitObjectEnd();
    isPlaying = true;
    if (type === 'play') {
      vsrgPlayerStore.setLayout(keyBinds.getVsrgKeybinds(newSong.keys));
      vsrgPlayerStore.playSong(newSong);
      // in the same task as the renderer's pick, so no frame reads the clock between the two
      runAudio.start(vsrgRunStartMs(approachMs));
      runs.start(
        { rating: untrack(() => rateChart(newSong)), keys: newSong.keys, durationMs: songDuration },
        from
      );
    }
  }

  function handleSettingChange(setting: SettingUpdate) {
    const { data } = setting;
    // @ts-expect-error SettingUpdateKey spans all settings families; narrower here by design.
    settings[setting.key] = { ...settings[setting.key], value: data.value };
    updateSettings();
    if (setting.key === 'offset') runAudio.setOffset(data.value as number);
    //the settings the canvas reads (scroll speed, timing offset) need nothing here: they are plain
    //props it already receives, and the renderer picks a change up by diffing them
  }

  function updateSettings(override?: VsrgPlayerSettingsDataType) {
    settingsService.updateVsrgPlayerSettings(override !== undefined ? override : settings);
  }

  function onSizeChange(sizes: VsrgPlayerCanvasSizes) {
    canvasSizes = sizes;
  }

  /**
   * A run plays in the browser's fullscreen on a phone in a browser tab, its screen held to the way
   * the phone is held, so that tilting it mid-run does not turn the column (browserFullscreen.svelte.ts).
   * Called in the tap that starts the run, before anything is awaited: the browser grants
   * fullscreen only to a tap. The lock goes when the run ends; the fullscreen stays until the
   * person leaves it.
   */
  function playFullscreen() {
    void browserFullscreen.enter({ orientation: 'current', owner: 'vsrg-run' });
  }

  function onStopSong() {
    browserFullscreen.release('vsrg-run');
    quitRun('stop');
    isPlaying = false;
    clearResume();
    paused = false;
    song = null;
    //stopping playback releases voices still held from hold notes
    silenceKeyboard();
    runAudio.stop(0);
    vsrgPlayerStore.stopSong();
  }

  function onRetrySong() {
    if (!song) return;
    quitRun('retry');
    // a made chart is retried as itself: the same chart, the same best
    onSongSelect(song, 'play', 'retry', chart?.source.kind === 'made' ? chart : null);
  }

  /** A library song played through a chart made from it at the level chosen (madeChart.ts). */
  async function playMadeChart(from: SongStorable, level: ChartLevel) {
    // here as well as in onSongSelect: the chart is made first, which may take the tap's time
    playFullscreen();
    levelChoice = null;
    if (from.id === null) return;
    const keys = madeChartKeys;
    logger.showPill(t('vsrg_player:making_chart'), { spinner: true });
    try {
      const made = await makeChart(from, level, keys);
      made.chart.set({
        name: t('vsrg_composer:generate.generated_song_name', {
          song_name: from.name,
          level: t(`vsrg_composer:generate.level_${level}`),
        }),
      });
      menu?.hide();
      await onSongSelect(made.chart, 'play', 'menu', {
        source: { kind: 'made', songId: from.id, level, keys },
        fingerprint: made.fingerprint,
      });
    } catch (error) {
      console.error(error);
      logger.hidePill();
      // The song to make it from is damaged (its notes gone): said, with where to restore it.
      if (!sayIfDamaged(error)) logger.error(t('toast:chart_not_generated'));
    }
  }

  // THE RUN'S TIMING, said with its score: when the presses leaned one way by enough to matter, the
  // results offer to move the Timing offset by that much. Enough presses for the middle of them to
  // mean something, and a lean past the offset's own step and the width of the Amazing window's
  // tightest third, so a well-timed run is not told to change anything.
  const TIMING_NOTE_MIN_PRESSES = 20;
  const TIMING_NOTE_MIN_MS = 15;

  /** The run reached its end: its score shows, its best is kept, its timing is said. */
  function finishRun() {
    browserFullscreen.release('vsrg-run');
    isPlaying = false;
    runAudio.stop();
    vsrgPlayerStore.showScore();
    const tally = vsrgPlayerStore.score;
    runs.finish(tally);
    if (chart !== null) {
      newBest = vsrgBestsStore.record(vsrgChartId(chart.source), chart.fingerprint, {
        amazing: tally.amazing,
        perfect: tally.perfect,
        great: tally.great,
        good: tally.good,
        bad: tally.bad,
        miss: tally.miss,
        score: tally.score,
        maxCombo: tally.maxCombo,
      }).newBest;
    }
    const timing = vsrgPlayerStore.timingSummary();
    if (
      timing !== null &&
      timing.count >= TIMING_NOTE_MIN_PRESSES &&
      Math.abs(timing.medianMs) >= TIMING_NOTE_MIN_MS
    ) {
      timingNote = { shiftMs: Math.round(timing.medianMs / 5) * 5, applied: false };
    }
  }

  /** Moves the Timing offset by what the results said: the next run's presses land on time. */
  function adjustTiming(shiftMs: number) {
    setTimingOffset(settings.timingOffset.value + shiftMs);
    timingNote = { shiftMs, applied: true };
  }

  function setTimingOffset(value: number) {
    const [min, max] = settings.timingOffset.threshold;
    handleSettingChange({
      key: 'timingOffset',
      data: { ...settings.timingOffset, value: Math.max(min, Math.min(max, value)) },
    });
  }

  /** Pauses the run going: from its button, its key, or the page going out of sight. */
  function pauseRun() {
    if (!isPlaying) return;
    // out of sight during the 3-2-1, or Escape in it: back to the menu, not into the song
    clearResume();
    if (paused) return;
    paused = true;
    // what is ringing (a hold's voice, the song's own notes) stops with the run, not over the menu
    silenceKeyboard();
    runAudio.pause();
  }

  /** Back into the run after a 3-2-1, or at once when paused in its own count-in. */
  function resumeRun() {
    if (!paused || resumeCount !== null) return;
    // still before the first note's approach: the canvas's own 3-2-1 is on screen and has yet to
    // run out, so a second one over it would only count twice
    if (lastTimestamp + approachMs < 0) {
      continueRun();
      return;
    }
    resumeCount = 3;
    resumeTimer = setInterval(() => {
      if (resumeCount === null || resumeCount <= 1) {
        clearResume();
        continueRun();
        return;
      }
      resumeCount -= 1;
    }, RESUME_STEP_MS);
  }

  /** The run goes on from where it was paused, its song with it. */
  function continueRun() {
    paused = false;
    runAudio.start(runAudio.positionMs());
  }

  function clearResume() {
    clearInterval(resumeTimer);
    resumeTimer = undefined;
    resumeCount = null;
  }

  function togglePause() {
    if (!paused) pauseRun();
    else if (resumeCount !== null) pauseRun();
    else resumeRun();
  }

  /** The stop button and the pause menu's Quit: the song is left, and the song list comes up. */
  function leaveSong() {
    onStopSong();
    menu?.openSongs();
  }

  function handleTick(timestamp: number) {
    lastTimestamp = timestamp;
    if (!song) return;
    if (lastTimestamp >= songDuration + 2000) finishRun();
  }

  function playHitObject(hitObject: VsrgHitObject, instrumentIndex: number) {
    // EARLY HITS LAND ON THE BEAT (user's call, 2026-12-09): a hit pressed before its note's time
    // is committed to sound at that time on the audio clock, in step with the song; one pressed
    // after it sounds at once, as it always did, since a sound cannot be moved back.
    const at = runAudio.aheadAudioTime(hitObject.timestamp) ?? undefined;
    hitObject.notes.forEach((n) => {
      //hold notes sustain for their hold length when the track's instrument supports it
      keyboardAudioPlayer.pressNoteOfInstrument(
        instrumentIndex,
        n,
        hitObject.isHeld ? hitObject.holdDuration : undefined,
        undefined,
        at
      );
    });
  }

  /** Lets go of the keyboard's sounds, those committed ahead by early hits with them. */
  function silenceKeyboard() {
    keyboardAudioPlayer.cancelScheduledAfter(runAudio.clock.audioNow());
    keyboardAudioPlayer.releaseAllNotes();
  }
</script>

<AppBackground page="Main">
  <PageMetadata
    image={SHARE_IMAGES.vsrgPlayer}
    text={documentTitle(t('home:vsrg_player_title', { APP_NAME: game.display.name }))}
    description="Play or practice VSRG songs"
  />
  <PageHeading text={t('home:vsrg_player_name')} />
  <VsrgPlayerMenu
    bind:this={menu}
    {settings}
    {hiddenSettings}
    openerHidden={isPlaying}
    onSettingsUpdate={handleSettingChange}
    {onSongSelect}
    onPickLevel={(from) => (levelChoice = from)}
    onOpenTimingHelper={() => (timingHelperOpen = true)}
  />
  <!-- Both drawn here and not in the menu: the menu's panel is transformed as it slides, and a dialog
       inside it would be placed against the panel instead of the window. -->
  {#if levelChoice !== null}
    {@const from = levelChoice}
    <VsrgPlayerLevelDialog
      song={from}
      keys={madeChartKeys}
      onKeysChange={(keys) => (madeChartKeys = keys)}
      onPlay={(level) => playMadeChart(from, level)}
      onClose={() => (levelChoice = null)}
    />
  {/if}
  {#if timingHelperOpen}
    <VsrgTimingHelper
      onApply={(offsetMs) => {
        setTimingOffset(offsetMs);
        timingHelperOpen = false;
      }}
      onClose={() => (timingHelperOpen = false)}
    />
  {/if}
  <div class="vsrg-player-page appear-on-mount">
    <div class="vsrg-player-grid">
      <VsrgPlayerCanvas
        {keyboardLayout}
        onTick={handleTick}
        scrollSpeed={approachMs}
        inputOffset={settings.timingOffset.value}
        runPositionMs={(frameTimeMs) => runAudio.positionMs(frameTimeMs)}
        {onSizeChange}
        {playHitObject}
        onEmptyPress={() => {
          if (settings.missSounds.value) playThud();
        }}
        onComboBreak={() => {
          if (settings.missSounds.value) playComboBreak();
        }}
        isPlaying={isPlaying && !paused}
      >
        <!-- inside the canvas, not beside it: the combo sits in the play column's top-left corner
             and the judgment pops up over the falling notes, neither of which is expressible
             against <body>, which is what every other overlay on this page is positioned in. -->
        <VsrgLatestScore />
        {#if resumeCount !== null}
          <VsrgPlayerCountDown time={resumeCount} />
        {/if}
      </VsrgPlayerCanvas>
      <VsrgPlayerKeyboard
        {keyboardLayout}
        offset={canvasSizes.verticalOffset}
        hitObjectSize={canvasSizes.hitObjectSize}
        verticalOffset={settings.verticalOffset.value}
        horizontalOffset={settings.horizontalOffset.value}
      />
    </div>
    <VsrgPlayerRight
      {song}
      running={isPlaying}
      {paused}
      resuming={resumeCount !== null}
      onPause={pauseRun}
      onResume={resumeRun}
      onRestart={onRetrySong}
      onQuit={leaveSong}
      {newBest}
      {timingNote}
      onAdjustTiming={adjustTiming}
    />
  </div>
</AppBackground>

<style>
  .vsrg-player-page {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    align-items: center;
  }

  .vsrg-player-grid {
    width: 100%;
    height: 100%;
    display: grid;
    justify-items: center;
    align-items: flex-end;
    grid-template-areas:
      'a'
      'b';
    perspective: 100vh;
    grid-template-rows: 1fr min-content;
  }

  /* SEE-THROUGH ONLY OVER AN IMAGE: the theme's background image shows faintly through the play
     column and its keys. Without one there is only the page's flat colour behind, and opacity below
     1 would cost a blended pass over the whole column on every frame for under 4% of a difference
     against that colour, which is taken: unlike the VSRG Composer's canvas (canvasOpacity.ts), the
     colours are not mixed to make it up. `has-background-image` is AppBackground's. */
  :global(.has-background-image) .vsrg-player-grid {
    opacity: 0.96;
  }
</style>
