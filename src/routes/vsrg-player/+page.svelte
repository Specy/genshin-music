<script lang="ts">
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import { game } from '$game';
  import { onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import AppBackground from '$cmp/theme/AppBackground.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import VsrgPlayerMenu from '$cmp/pages/VsrgPlayer/VsrgPlayerMenu.svelte';
  import VsrgPlayerCanvas from '$cmp/pages/VsrgPlayer/VsrgPlayerCanvas.svelte';
  import VsrgPlayerKeyboard from '$cmp/pages/VsrgPlayer/VsrgPlayerKeyboard.svelte';
  import VsrgPlayerRight from '$cmp/pages/VsrgPlayer/VsrgPlayerRight.svelte';
  import VsrgLatestScore from '$cmp/pages/VsrgPlayer/VsrgLatestScore.svelte';
  import type { VsrgSongSelectType } from '$cmp/pages/VsrgPlayer/VsrgPlayerSongRow.svelte';
  import type { VsrgPlayerCanvasSizes } from '$cmp/pages/VsrgPlayer/VsrgPlayerRenderer';
  import { DEFAULT_DOM_RECT } from '$core/legacyConfig';
  import { VsrgSong, type VsrgHitObject } from '$core/Songs/VsrgSong.svelte';
  import { RecordedSong } from '$core/Songs/RecordedSong';
  import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import { AudioPlayer } from '$lib/audio/AudioPlayer';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { songService } from '$core/Services/SongService';
  import { settingsService } from '$core/Services/SettingsService';
  import type { VsrgPlayerSettingsDataType } from '$core/BaseSettings';
  import type { SettingUpdate } from '$core/types/SettingsPropriety';
  import { vsrgPlayerStore } from '$stores/VsrgPlayerStore.svelte';
  import { keyBinds, createShortcutListener } from '$stores/KeybindsStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import { rateChart } from '$core/Songs/vsrgRating';
  import { VsrgRunTracker } from '$cmp/pages/VsrgPlayer/vsrgRun';

  let settings = $state(settingsService.getDefaultVsrgPlayerSettings());
  let song: VsrgSong | null = $state(null);
  let songDuration = $state(0);
  let audioSong: RecordedSong | null = $state(null);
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
  let isPlaying = $state(false);

  // Hardcoded 'C' base pitch below (not settings-derived - VsrgPlayerSettingsDataType has no
  // pitch field), matching old.
  const songAudioPlayer = new AudioPlayer('C');
  const keyboardAudioPlayer = new AudioPlayer('C');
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
        if (name === 'stop') onStopSong();
      }
    );
    setPageVisited('vsrgPlayer');
    // Captured on window, so that it runs BEFORE telemetry's own listener flushes the sinks as the
    // page closes, and the run left goes out with that flush.
    const offPageHide = on(window, 'pagehide', () => quitRun('page'), { capture: true });
    return () => {
      offPageHide();
      quitRun('page');
      songAudioPlayer.destroy();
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
    from: 'menu' | 'retry' = 'menu'
  ) {
    quitRun('replaced');
    const serializedAudioSong = await songsStore.getSongById(newSong.audioSongId);
    logger.showPill(t('logs:loading_instruments'), { spinner: true });
    if (serializedAudioSong) {
      const parsed = songService.parseSong(serializedAudioSong);
      // QUIRK: raw field write below, not the .setBasePitch() method AudioPlayer also exposes - functionally identical (setBasePitch is a one-line wrapper around this same field write), but reproduced verbatim to match old rather than "cleaned up" to call the method.
      songAudioPlayer.basePitch = parsed.pitch;
      if (parsed instanceof RecordedSong) {
        audioSong = parsed;
        await songAudioPlayer.syncInstruments(parsed.instruments);
      }
      if (parsed instanceof ComposedSong) {
        const recorded = parsed.toRecordedSong(0);
        audioSong = recorded;
        await songAudioPlayer.syncInstruments(recorded.instruments);
      }
    } else {
      audioSong = null;
    }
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
    //maxFps needs nothing here: it is a plain prop the canvas already receives, and the
    //renderer picks the change up by diffing it (it used to be pushed through a store event
    //that fired before the prop landed, so the renderer re-read the previous value)
  }

  function updateSettings(override?: VsrgPlayerSettingsDataType) {
    settingsService.updateVsrgPlayerSettings(override !== undefined ? override : settings);
  }

  function onSizeChange(sizes: VsrgPlayerCanvasSizes) {
    canvasSizes = sizes;
  }

  function onStopSong() {
    quitRun('stop');
    isPlaying = false;
    song = null;
    //stopping playback releases voices still held from hold notes
    keyboardAudioPlayer?.releaseAllNotes();
    songAudioPlayer?.releaseAllNotes();
    vsrgPlayerStore.stopSong();
  }

  function onRetrySong() {
    if (!song) return;
    quitRun('retry');
    onSongSelect(song, 'play', 'retry');
  }

  function handleTick(timestamp: number) {
    lastTimestamp = timestamp;
    if (!song) return;
    if (lastTimestamp >= songDuration + 2000) {
      isPlaying = false;
      vsrgPlayerStore.showScore();
      runs.finish(vsrgPlayerStore.score);
    }
    if (lastTimestamp >= song.duration || timestamp < 0) return;
    if (audioSong) {
      const notes = audioSong.tickPlayback(timestamp + settings.offset.value);
      notes.forEach((n) => {
        if (song!.trackModifiers[n.trackIndex]?.muted) return;
        songAudioPlayer.pressNoteOfInstrument(n.trackIndex, n.id, n.duration);
      });
    }
  }

  function playHitObject(hitObject: VsrgHitObject, instrumentIndex: number) {
    if (keyboardAudioPlayer) {
      hitObject.notes.forEach((n) => {
        //hold notes sustain for their hold length when the track's instrument supports it
        keyboardAudioPlayer.pressNoteOfInstrument(
          instrumentIndex,
          n,
          hitObject.isHeld ? hitObject.holdDuration : undefined
        );
      });
    }
  }
</script>

<AppBackground page="Main">
  <PageMetadata
    image={SHARE_IMAGES.vsrgPlayer}
    text={documentTitle(t('home:vsrg_player_title', { APP_NAME: game.display.name }))}
    description="Play or practice VSRG songs"
  />
  <PageHeading text={t('home:vsrg_player_name')} />
  <VsrgPlayerMenu {settings} onSettingsUpdate={handleSettingChange} {onSongSelect} />
  <div class="vsrg-player-page appear-on-mount">
    <div class="vsrg-player-grid">
      <VsrgPlayerCanvas
        keyboardLayout={settings.keyboardLayout.value}
        onTick={handleTick}
        maxFps={settings.maxFps.value}
        scrollSpeed={settings.approachTime.value}
        {onSizeChange}
        {playHitObject}
        {isPlaying}
      >
        <!-- inside the canvas, not beside it: the combo sits in the play column's top-left corner
             and the judgment pops up over the falling notes, neither of which is expressible
             against <body>, which is what every other overlay on this page is positioned in. -->
        <VsrgLatestScore />
      </VsrgPlayerCanvas>
      <VsrgPlayerKeyboard
        keyboardLayout={settings.keyboardLayout.value}
        offset={canvasSizes.verticalOffset}
        hitObjectSize={canvasSizes.hitObjectSize}
        verticalOffset={settings.verticalOffset.value}
        horizontalOffset={settings.horizontalOffset.value}
      />
    </div>
    <VsrgPlayerRight {song} {onStopSong} {onRetrySong} />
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
    opacity: 0.96;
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
</style>
