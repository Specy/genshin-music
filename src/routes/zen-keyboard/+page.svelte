<script lang="ts">
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import { game } from '$game';
  import AppBackground from '$cmp/theme/AppBackground.svelte';
  import { onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import { emit, eventWord } from '$lib/telemetry';
  import { KeyTally, noteNamesWord, sendKeysPlayed } from '$cmp/pages/Player/playerTelemetry';
  import { SvelteSet } from 'svelte/reactivity';
  import { t } from '$i18n/binding.svelte';
  import { i18n } from '$i18n/i18n';
  import ZenKeypad from '$cmp/pages/ZenKeyboard/ZenKeypad.svelte';
  import ZenKeyboardMenu from '$cmp/pages/ZenKeyboard/ZenKeyboardMenu.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import { ZenKeyboardSettings, type ZenKeyboardSettingsDataType } from '$core/BaseSettings';
  import { Instrument, type ObservableNote } from '$lib/audio/Instrument.svelte';
  import { metronome } from '$lib/audio/Metronome';
  import { AudioProvider } from '$lib/providers/AudioProvider';
  import { MIDIProvider } from '$lib/providers/MIDIProvider';
  import { settingsService } from '$core/Services/SettingsService';
  import { logger } from '$stores/LoggerStore.svelte';
  import { zenKeyboardStore } from '$stores/ZenKeyboardStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import type { InstrumentName } from '$core/types';
  import type {
    SettingInstrumentSettingsUpdate,
    SettingUpdate,
    SettingVolumeUpdate,
  } from '$core/types/SettingsPropriety';

  let settings: ZenKeyboardSettingsDataType = $state(ZenKeyboardSettings.data);
  let instrument: Instrument = $state(new Instrument());
  let isMetronomePlaying = $state(false);
  // Nominal Ids physically held right now (pointer or bound key) — rendered pressed-down.
  // ONE keyboard, ONE coordinate space: this set indexes the keys of the instrument on
  // screen, so it stays on the nominal axis that ZenKeypad's `note.id` speaks.
  const heldNotes = new SvelteSet<number>();
  // ...while the ENGINE is keyed by Note Number (ADR-0007), which depends on the Basepoint.
  // The number pressed is remembered per held key rather than re-derived on release: a
  // Basepoint change under a held key would otherwise compute a number no voice is held on
  // and leave that voice sounding forever.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- engine bookkeeping, never rendered
  const heldNumbers = new Map<number, number>();
  // Nominal Ids a MIDI note-ON has been broadcast for and not yet the note-OFF. Its own set
  // rather than `heldNotes` because that one only tracks sustaining instruments (the pressed-down
  // visual), while a connected device must get the OFF for every ON — and because ZenNote fires
  // release on pointerleave too, so a finger sliding across keys releases notes it never pressed;
  // the delete() test below is what keeps those from broadcasting stray note-offs.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- MIDI bookkeeping, never rendered
  const midiSentIds = new Set<number>();

  onMount(() => {
    setPageVisited('zenKeyboard');
  });

  /**
   * The keys pressed here, sent as one `zen.session.ended` as the page hides or is left, never one
   * per key. Captured on window, so that it runs BEFORE telemetry's own listeners flush the sinks
   * as the page hides or closes, and goes out with that flush.
   */
  const keysPlayed = new KeyTally();
  onMount(() => {
    const send = () => sendKeysPlayed('zen.session.ended', keysPlayed);
    const offVisibility = on(
      window,
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') send();
      },
      { capture: true }
    );
    const offPageHide = on(window, 'pagehide', send, { capture: true });
    return () => {
      offVisibility();
      offPageHide();
      send();
    };
  });

  onMount(() => {
    const loaded = settingsService.getZenKeyboardSettings();
    metronome.bpm = loaded.metronomeBpm.value;
    instrument = new Instrument(loaded.instrument.value, loaded.instrument.settings);
    settings = loaded;
    AudioProvider.setReverb(loaded.reverb.value);
    return () => {
      logger.hidePill();
      //the metronome is app-global, so leaving the page has to silence it explicitly
      metronome.stop();
    };
  });

  $effect(() => {
    const currentInstrument = instrument;
    // QUIRK (load-bearing): zenKeyboardStore.setKeyboardLayout does a splice that reads
    // keyboard.length (for the delete count) and writes to that same $state array in one
    // call. Svelte auto-tracks any reactive read anywhere in an $effect's call stack, so that
    // .length read became a tracked dependency of THIS effect too, and the splice's own write
    // immediately invalidated it - an infinite effect_update_depth_exceeded reschedule loop.
    // untrack() confines tracking to the explicit `instrument` read above, so this still
    // reruns whenever `instrument` is reassigned without also tracking setKeyboardLayout's
    // own internal bookkeeping read.
    untrack(() => {
      zenKeyboardStore.setKeyboardLayout(currentInstrument.notes);
    });
  });

  $effect(() => {
    // Snapshots `instrument` here (not read fresh inside load()/the cleanup) - otherwise the
    // cleanup below would read whatever `instrument` has ALREADY been reassigned to by the
    // time it runs (a brand-new, not-yet-loaded Instrument whose .endNode is still null),
    // silently leaking the true previous instrument's connected audio nodes on every swap.
    //
    // `instrument` is this effect's ONLY dependency - everything else runs untracked. The cleanup
    // disposes the engine, so a re-run for the same engine (a settings write, a logger update)
    // would kill the one still playing.
    const currentInstrument = instrument;
    async function load() {
      // QUIRK: 'instruments.' + ... below is a literal dot, not the ':' namespace separator
      // every other instrument-label lookup in this codebase uses - i18next resolves this
      // as a literal key path instead of the `instruments` namespace, so the pill likely
      // shows a raw untranslated key fragment. Preserved from old, not "fixed" to a colon.
      logger.showPill(
        i18n.t('zen_keyboard:loading_instrument', {
          instrument: i18n.t('instruments.' + currentInstrument.name),
        }),
        { spinner: true }
      );
      await currentInstrument.load(AudioProvider.getAudioContext());
      logger.hidePill();
      //replaced while its samples loaded: disposed, with no node left to route
      if (currentInstrument.isDeleted) return;
      AudioProvider.connect(currentInstrument.endNode, null);
      //after load(), which builds the gain node - a new engine starts at the saved volume
      currentInstrument.changeVolume(settings.instrument.volume ?? 100);
    }

    untrack(() => void load());
    return () => {
      //hard-release held voices before the node is disconnected (instrument swap mid-hold)
      currentInstrument.releaseAllNotes(true);
      heldNotes.clear();
      heldNumbers.clear();
      //the keypad remounts under the still-held finger, so the old note's pointerup may never
      //reach onNoteRelease — send the note-offs now, like the voices above
      for (const id of midiSentIds) MIDIProvider.broadcastNoteUp(id);
      midiSentIds.clear();
      AudioProvider.disconnect(currentInstrument.endNode);
      //finished for good either way - this runs when the engine is replaced (another instrument or
      //Variant) and when the page is left. Undisposed, it would stay registered as live, and every
      //context rebuild would re-decode and reconnect it. (No need to tell the two cases apart, and
      //no way to: Svelte hands a cleanup the values from BEFORE the change.)
      currentInstrument.dispose();
    };
  });

  $effect(() => {
    //missed key-up guard: leaving the tab releases only LIVE held keys (audio is
    //otherwise allowed to keep sounding in a background tab)
    const currentInstrument = instrument;
    const releaseOnLeave = () => {
      currentInstrument.releaseHeldNotes();
      heldNotes.clear();
      heldNumbers.clear();
      //flush the wire too: a tab switch mid-press means no pointerup ever fires, and a
      //connected device would hold the broadcast notes forever without their note-offs
      for (const id of midiSentIds) MIDIProvider.broadcastNoteUp(id);
      midiSentIds.clear();
    };
    window.addEventListener('blur', releaseOnLeave);
    document.addEventListener('visibilitychange', releaseOnLeave);
    return () => {
      window.removeEventListener('blur', releaseOnLeave);
      document.removeEventListener('visibilitychange', releaseOnLeave);
    };
  });

  $effect(() => {
    // No cleanup here on purpose: this reruns on every toggle, so a cleanup would stop and
    // immediately restart the metronome. Leaving the page is handled by the onMount cleanup
    // above (old had neither, and left it ticking in the background forever).
    if (isMetronomePlaying) metronome.start();
    else metronome.stop();
  });

  function updateSettings(settings: ZenKeyboardSettingsDataType) {
    settingsService.updateZenKeyboardSettings(settings);
  }

  /** The settings whose choice is counted (catalog/zen.ts), each only when it changes. */
  function countSettingChange({ key, data }: SettingUpdate) {
    const before = (settings as Record<string, { value: unknown } | undefined>)[key]?.value;
    if (before === data.value) return;
    let detail: string | undefined;
    if (key === 'instrument') {
      detail = eventWord(String(data.value));
      emit('zen.instrument.changed', detail === undefined ? undefined : { detail });
    } else if (key === 'pitch') {
      detail = eventWord(String(data.value));
      emit('zen.pitch.changed', detail === undefined ? undefined : { detail });
    } else if (key === 'noteNameType') {
      detail = noteNamesWord(String(data.value));
      emit('zen.note-names.changed', detail === undefined ? undefined : { detail });
    }
  }

  function setMetronome(playing: boolean) {
    if (playing !== isMetronomePlaying)
      emit('zen.metronome.toggled', { detail: playing ? 'on' : 'off' });
    isMetronomePlaying = playing;
  }

  function handleSettingChange(setting: SettingUpdate) {
    countSettingChange(setting);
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
      instrument = new Instrument(data.value as InstrumentName, settings.instrument.settings);
    }
    if (setting.key === 'reverb') {
      AudioProvider.setReverb(data.value as boolean);
    }
    if (setting.key === 'metronomeBpm') metronome.bpm = data.value as number;
    if (setting.key === 'metronomeBeats') metronome.beats = data.value as number;
    if (setting.key === 'metronomeVolume') metronome.changeVolume(data.value as number);
    updateSettings(settings);
  }

  // Both handlers receive the note itself — from ZenNote's pointer events or from the
  // keybind listener's getNoteFromCode — and ask IT for the Note Number it enters at the
  // current Basepoint (ADR-0007 §4). Nothing here derives a Button; where the note is drawn
  // is the Shape's business, and the animation goes straight to the note object.
  function onNoteClick(note: ObservableNote) {
    keysPlayed.press(instrument.name);
    const number = note.numberAt(settings.pitch.value);
    //one-shot on non-sustaining instruments (exact old path), held Voice on sustaining ones
    instrument.pressNote(number, settings.pitch.value);
    //the pressed-down visual only applies where holding means something
    if (instrument.supportsSustain) {
      heldNotes.add(note.id);
      heldNumbers.set(note.id, number);
    }
    zenKeyboardStore.animateNote(note);
    //deliberately the NOMINAL: this broadcasts to a connected MIDI device the key that was
    //pressed, which is what it has always sent and what the receiving device is mapped to.
    //A real note-DOWN, with the note-UP sent from the release below rather than a fixed timer,
    //so a receiver (e.g. the composer recording sustains) sees how long the key was truly held.
    MIDIProvider.broadcastNoteDown(note.id);
    midiSentIds.add(note.id);
  }

  function onNoteRelease(note: ObservableNote) {
    heldNotes.delete(note.id);
    const number = heldNumbers.get(note.id);
    heldNumbers.delete(note.id);
    instrument.releaseNote(number ?? note.numberAt(settings.pitch.value));
    //only for notes this page actually sent the ON for — see midiSentIds
    if (midiSentIds.delete(note.id)) MIDIProvider.broadcastNoteUp(note.id);
  }

  /** The keyboard's Variant (ADR-0017): a new engine for the new samples, and remembered. */
  function onInstrumentSettingsChange(update: SettingInstrumentSettingsUpdate) {
    if (update.key !== 'instrument') return;
    settings.instrument = { ...settings.instrument, settings: update.settings };
    instrument = new Instrument(settings.instrument.value, settings.instrument.settings);
    updateSettings(settings);
    const instrumentWord = eventWord(settings.instrument.value);
    emit(
      'zen.variant.changed',
      instrumentWord === undefined ? undefined : { detail: instrumentWord }
    );
  }

  function onVolumeChange(data: SettingVolumeUpdate) {
    instrument.changeVolume(data.value);
    //saved, so the next engine (another instrument, another Variant, the next visit) keeps it
    if (data.key === 'instrument') {
      settings.instrument = { ...settings.instrument, volume: data.value };
      updateSettings(settings);
    }
  }
</script>

<AppBackground page="Main">
  <PageMetadata
    image={SHARE_IMAGES.zenKeyboard}
    text={documentTitle(t('home:zen_keyboard_title', { APP_NAME: game.display.name }))}
    description="The simplest keyboard in the app, focus only on playing manually with all the features of the player, instrument and pitch selection, animations and metronome"
  />
  <PageHeading text={t('home:zen_keyboard_name')} />
  <ZenKeyboardMenu
    {settings}
    {isMetronomePlaying}
    setIsMetronomePlaying={setMetronome}
    {onVolumeChange}
    {onInstrumentSettingsChange}
    {handleSettingChange}
  />
  <div class="flex-centered">
    <ZenKeypad
      {onNoteRelease}
      {heldNotes}
      {instrument}
      {onNoteClick}
      noteNameType={settings.noteNameType.value}
      pitch={settings.pitch.value}
      scale={settings.keyboardSize.value}
      keySpacing={settings.keyboardSpacing.value}
      verticalOffset={settings.keyboardYPosition.value}
    />
  </div>
</AppBackground>
