// Imports value data directly from $core/legacyConfig rather than $game - see that file's own
// header for the audio-engine-tier carve-out this file and MIDIProvider.ts are on.
// EXCEPTION (ADR-0003): the Shape registry is code, not adapter data — it rides on the
// GameDefinition itself, so `game` is imported for `game.shapes` (and game.id for the
// URL-locked audio path, which equals the old APP_NAME.toLowerCase()).
import { gameAsset } from '$lib/utils/appPathname';
import { game } from '$game';
import {
  DEFAULT_NOTE_ICON,
  DO_RE_MI_NOTE_SCALE,
  INSTRUMENTS,
  INSTRUMENTS_DATA,
  NOTE_SCALE,
  type NoteNameType,
  type Pitch,
  PITCH_TO_INDEX,
} from '$core/legacyConfig';
import { baseNoteText } from '$core/sharedConfig';
import type { InstrumentName, NoteStatus } from '$core/types';
import { capitalize, getPitchChanger } from '$core/utils/Utilities';
import type {
  InstrumentDefinition,
  InstrumentSustain,
  NoteImage,
  ShapeDefinition,
  SustainLoopMode,
} from '$lib/games/types';
import { shapeSlots } from '$lib/games/shapes/assignment';
import {
  instrumentIdentityKey,
  type InstrumentSettingValues,
  resolveInstrumentSettings,
  variantFiles,
} from '$lib/games/instrumentSettings';
import { basepointOffset, numberToButton } from '$core/Songs/noteIds';
import { Voice } from '$lib/audio/Voice';
import { normalizePan } from '$lib/audio/panning';
import { crossfadeLoopRegion, DEFAULT_LOOP_CROSSFADE_S } from '$lib/audio/loopCrossfade';
import { trimSilentTail } from '$lib/audio/trimSilentTail';
import { KeyboardProvider } from '$lib/providers/KeyboardProvider';
import type { KeyboardCode } from '$lib/providers/KeyboardProvider/KeyboardTypes';
import { keyBinds } from '$stores/KeybindsStore.svelte';
import { DEFAULT_ENG_KEYBOARD_MAP } from '$i18n/i18n';
import { eventWord, span } from '$lib/telemetry';

type Layouts = {
  keyboard: string[];
  abc: string[];
  number: string[];
  playstation: string[];
  switch: string[];
};
// QUIRK: deliberately a plain Map, not SvelteMap - this is a module-level cache, not UI-observed
// state, so making it reactive would be pointless overhead.
// Keyed by the engine's identityKey, never by name alone: two tracks on one instrument but
// different Variants (ADR-0017) load different samples, and a name-keyed pool handed every
// Variant whichever one decoded first - live and in audio export alike, since both share it.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const INSTRUMENT_BUFFER_POOL = new Map<string, AudioBuffer[]>();

/** One identity's samples as its engines play them: decoded, loop-crossfaded and tail-trimmed. */
type InstrumentSamples = { buffers: AudioBuffer[]; loadedCorrectly: boolean };

/**
 * The sample loads still running, by context and then by identityKey. The pool is written only once
 * a load has finished, so engines of one identity that start loading together (a song's tracks on
 * one instrument, an export's tracks) all miss it. Without this map each of them would fetch,
 * decode, crossfade and trim a copy of its own, and only the last to finish would stay pooled.
 *
 * Keyed by the context first, so an engine joins only a load that decodes onto its own context. A
 * rebuilt live context and an export's offline one are new keys: an export never inherits a live
 * decode's failure, and a rebuild needs no bookkeeping here. A load still running on a retired
 * context does not pool (see loadSamples), and a context's map goes when the context does.
 */
const LOADS_IN_FLIGHT = new WeakMap<BaseAudioContext, Map<string, Promise<InstrumentSamples>>>();

/**
 * Every engine currently loaded against the LIVE audio context, so AudioProvider can re-home
 * them onto a replacement one (its rebuild rung). An AudioBuffer belongs to the context that
 * decoded it and a GainNode to the context that created it, so a new context means every engine
 * in the app has to be rebuilt or it plays into nothing.
 *
 * OFFLINE engines are deliberately excluded - see `load`. An export renders on its own
 * throwaway OfflineAudioContext, has no relationship to the live one, and is finished long
 * before anything could rebuild it; re-homing one mid-render would corrupt the render.
 */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- engine registry, never UI-observed
const LIVE_INSTRUMENTS = new Set<Instrument>();

/** OfflineAudioContext renders to a buffer and has startRendering; a live AudioContext has not. */
function isOfflineContext(audioContext: BaseAudioContext): boolean {
  return 'startRendering' in audioContext;
}

/**
 * Which generation of the live audio context loads are decoding against.
 *
 * A load is a long await - fetch, then decodeAudioData - and AudioProvider's rebuild rung closes
 * the context out from under anything in flight. Without this token such a load lands after the
 * close and quietly poisons the app: it pools buffers decoded by a dead context, marks itself
 * loaded, and leaves its owner to connect a dead gain node to the new destination (which throws).
 * Bumped by AudioProvider before it starts tearing the old context down.
 */
let CONTEXT_EPOCH = 0;

/**
 * The engine's gain at 100% volume. A little under unity: chords sum, so each engine keeps some
 * headroom of its own, and the master bus (MasterBus.ts) limits whatever still piles up past it.
 * Composer layers go to 125%, which lands just above unity.
 */
const FULL_VOLUME_GAIN = 0.9;

type ScheduledOneShot = {
  source: AudioBufferSourceNode;
  /** The absolute AudioContext time this one-shot was committed to sound at. */
  at: number;
};

//TODO refactor everything here

/**
 * The audio engine for one instrument.
 *
 * PUBLIC API IS KEYED BY NOTE NUMBER + BASEPOINT (ADR-0005 §4 under ADR-0007's axis):
 * `play(number, pitch)`, `pressNote(number, pitch)`, `getNoteByNumber(number, pitch)`,
 * `getButtonOfNumber(number, pitch)`. A Note Number is what songs, the keyboard surfaces and
 * every recording already carry, so callers never round-trip through a Button, and a number
 * this instrument cannot voice at this Basepoint (a Stranded Note) is simply silent instead
 * of needing a -1 guard at each call site.
 *
 * The resolution itself is NOT reimplemented here: it is `noteIds.numberToButton`, the same
 * function the composer canvas, the keyboard and the player resolve through. One rule, one
 * place — a second copy is exactly how an engine and a surface come to disagree about which
 * key a stored number means.
 *
 * `releaseNote(number)` takes NO Basepoint, deliberately: the number a press ENTERED at is
 * remembered as an alias of the Button it landed on (see heldVoices/heldNumberAliases), so a
 * Basepoint change under a held key releases the key that is actually sounding rather than
 * whichever one the new Basepoint would resolve to. What a surface owes the engine in return
 * is to release the number it pressed, not one re-derived at key-up.
 *
 * Buttons survive only as PRIVATE STORAGE: the position of a note in the authored note list
 * indexes `notes`, `buffers` and `instrumentData.notes`. Where a button is drawn is neither
 * of those — it is the Shape's slot, resolved through the Shape's assignment (`this.slots`),
 * which is also where the Label Sets are read.
 */
export class Instrument {
  name: InstrumentName;
  /**
   * The Instrument Settings this engine plays (ADR-0018), resolved against the declaration at
   * construction and fixed for its life - a changed Variant is a NEW engine, never a reload of
   * this one (a second load() would orphan the gain node AudioProvider routes). Carried here so
   * a context rebuild's rehome() -> load() reloads the same samples.
   */
  readonly settings: InstrumentSettingValues;
  /**
   * What makes two engines interchangeable: the name plus every sample-choosing setting. Every
   * reuse check and the decoded-sample pool compare this, never the name alone.
   */
  readonly identityKey: string;
  volumeNode: GainNode | null = null;
  panNode: StereoPannerNode | null = null;
  /** Retained while unloaded so context recovery preserves the track's position. */
  private pan = 0;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- audio graph, never UI-observed
  private destinations = new Set<AudioNode>();
  instrumentData: (typeof INSTRUMENTS_DATA)[InstrumentName];
  /** This instrument's notes in authored Button order — array position IS the Button. */
  notes: ObservableNote[] = [];
  layouts: Layouts = {
    keyboard: [],
    abc: [],
    playstation: [],
    number: [],
    switch: [],
  };
  buffers: AudioBuffer[] = [];
  isDeleted: boolean = false;
  isLoaded: boolean = false;
  /** Invalidates an older async load when this engine is detached, disposed, or loaded again. */
  private loadGeneration = 0;
  /**
   * BaseAudioContext, not AudioContext: everything this class asks of it (createGain,
   * createBufferSource, createBuffer, currentTime, decodeAudioData) is on the base
   * interface, and an offline render needs the very same engine driving an
   * OfflineAudioContext — one code path, so what an export contains is what playback
   * builds. Nothing here reaches for a live-only member (resume/suspend/close).
   */
  audioContext: BaseAudioContext | null = null;
  /** Sounding sustained voices (pruned opportunistically); engine state, never UI-observed. */
  private activeVoices: Voice[] = [];
  /** The gain the engine was carrying when it was detached, held across a context swap. */
  private detachedGain: number | null = null;
  /**
   * Live (key-still-down) voice per BUTTON — the registry the one-voice-per-key retrigger choke
   * in pressNote is enforced through, and where the minimum note length is read from the key
   * that is actually sounding.
   *
   * Keyed by BUTTON, not by the Note Number the press entered at, because a number names a
   * different key at every Basepoint: number-keyed, a re-press of the same key after a Basepoint
   * change looked up an entry that was filed under the old number, choked nothing, and left two
   * voices on one button — the first of them sounding forever on a looping instrument.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- engine state, never UI-observed
  private heldVoices = new Map<number, Voice>();
  /**
   * PRESS-TIME Note Number -> the Button it was pressed on, which is how `releaseNote(number)`
   * (Basepoint-less by design) reaches a voice held from before a Basepoint change. Registered
   * at press, so it stays valid however the Basepoint moves afterwards — what it asks of a
   * surface is that it release the number it PRESSED, which every keyboard surface remembers
   * per held key.
   *
   * SEMANTICS when two live aliases name one button (two holders on one key, or a re-press at a
   * new Basepoint while the old holder is still down): every alias resolves to that button's
   * CURRENT voice, so the first release to arrive ends the sound and drops all of the button's
   * aliases with it, and the later one finds nothing held and is a no-op. That is exactly what a
   * number-keyed store did when two holders shared one number, and it is the safe direction: a
   * stale release can silence a key nobody expects to be silenced, but it can never leak a voice.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- engine state, never UI-observed
  private heldNumberAliases = new Map<number, number>();
  /**
   * One-shots committed to a future audio-clock start (ADR-0006) — the retractable set
   * cancelScheduledAfter operates on. An immediately-started one-shot never enters: it
   * is already sounding, so there is nothing left to retract.
   */
  private scheduledOneShots: ScheduledOneShot[] = [];
  /**
   * Button -> the slot the Shape draws it at (ADR-0005 §2), which is also the entry of the
   * Shape's Label Sets that button wears. Identity for every shipped (grid) Shape.
   */
  private slots: readonly number[] = [];
  /** Maximum voices that are already sounding; future transport commits do not spend it early. */
  private static readonly MAX_VOICES = 64;
  /**
   * How long after its start time a committed one-shot is kept registered, in seconds.
   * Mirrors Metronome's BEAT_RETENTION_S: only a one-shot that has not started yet can
   * be cancelled, so dropping an older entry costs nothing; the 'ended' listener
   * normally removes an entry, and this bound keeps the registry finite over a long
   * session even if an 'ended' event never arrives.
   */
  private static readonly ONE_SHOT_RETENTION_S = 1;

  get endNode() {
    // Stable routing identity: adding/removing the optional panner must not orphan the
    // provider's reverb and recording registrations.
    return this.volumeNode;
  }

  private get outputNode() {
    return this.panNode ?? this.volumeNode;
  }

  get sustainConfig(): SustainConfig | null {
    return sustainConfigOf(this.instrumentData);
  }

  /** Whether this instrument responds to hold length (spec 2026-08-03: capability, per instrument). */
  get supportsSustain() {
    return this.sustainConfig !== null;
  }

  /** The instrument's Shape (ADR-0003) — keyboard surfaces render through this. */
  get shape(): ShapeDefinition {
    return game.shapes[this.instrumentData.shape];
  }

  static clearPool() {
    INSTRUMENT_BUFFER_POOL.clear();
  }

  /** Engines loaded against the live context, in load order. See LIVE_INSTRUMENTS. */
  static liveInstruments(): Instrument[] {
    return [...LIVE_INSTRUMENTS];
  }

  /** Retire the current live context: loads still in flight for it will discard their results. */
  static beginContextEpoch() {
    CONTEXT_EPOCH++;
  }

  constructor(name: InstrumentName = INSTRUMENTS[0], settings?: InstrumentSettingValues) {
    const known = INSTRUMENTS.includes(name);
    this.name = known ? name : INSTRUMENTS[0];
    this.instrumentData = INSTRUMENTS_DATA[this.name as keyof typeof INSTRUMENTS_DATA];
    // Settings meant for an unknown instrument never reach the default one it falls back to, even
    // where a value would happen to be valid there: they belong to the instrument that declared them.
    this.settings = resolveInstrumentSettings(this.name, known ? settings : undefined);
    this.identityKey = instrumentIdentityKey(this.name, this.settings);
    const files = variantFiles(this.name, this.settings);
    // Label Sets ride on the Shape, not the instrument (ADR-0003).
    const labels = this.shape.labels;
    this.layouts = {
      keyboard: [...labels.keyboard],
      abc: [...labels.abc],
      playstation: [...labels.playstation],
      number: [...labels.number],
      switch: [...labels.switch],
    };
    for (const [i, configNote] of this.instrumentData.notes.entries()) {
      // URL-locked path (§5.3 / ADR-0003): game id = the old APP_NAME.toLowerCase().
      // A Variant owns every sample (ADR-0017); otherwise the note's own file.
      const file = files?.[i] ?? configNote.file;
      const url = gameAsset(`assets/audio/${game.id}/${this.name}/${file}`);
      const note = new ObservableNote(
        i,
        { keyboard: '' },
        url,
        configNote.baseNote,
        configNote.nominal ?? 0,
        configNote.sounding
      );
      note.instrument = this.name;
      note.noteImage = configNote.icon;
      this.notes.push(note);
    }
    // The Shape says where each note sits; its Label Sets are indexed by that SLOT, not by
    // authored order (ADR-0005 §2). Identity for every shipped Shape, so `noteNames.keyboard`
    // is byte-identical to the old `layouts.keyboard[i]`.
    this.slots = shapeSlots(this.shape, this.notes);
    for (const [i, note] of this.notes.entries()) {
      note.noteNames = { keyboard: this.layouts.keyboard[this.slotOf(i)] };
    }
  }

  /** Where the Shape draws this Button — the index into every Label Set. */
  private slotOf = (button: number) => this.slots[button] ?? -1;

  /** The note bound to a keyboard label (a resolved keybind), null when this Shape has none. */
  getNoteFromCode = (code: string) => {
    const index = this.getNoteIndexFromCode(code);
    return index !== -1 ? this.notes[index] : null;
  };
  /** The note voicing a Note Number at this Basepoint, null when the number is stranded here. */
  getNoteByNumber = (number: number, pitch: Pitch): ObservableNote | null => {
    const button = this.getButtonOfNumber(number, pitch);
    return button === -1 ? null : (this.notes[button] ?? null);
  };
  /** Button voicing a Note Number at this Basepoint, -1 when the number is stranded here. */
  getButtonOfNumber = (number: number, pitch: Pitch) => {
    return numberToButton(this.name, pitch, number);
  };
  getNoteFromIndex = (index: number) => {
    return this.notes[index] ?? null;
  };
  /** Button bound to a keyboard label, -1 when unbound — prefer `getNoteFromCode`. */
  getNoteIndexFromCode = (code: string) => {
    const slot = this.layouts.keyboard.findIndex((e) => e === code);
    if (slot === -1) return -1;
    // the label lives at a SLOT; the button wearing it is the one the Shape put there
    return this.slots.indexOf(slot);
  };
  /**
   * The display text of a BUTTON in one naming mode. Label Sets are read at the button's
   * Shape slot, so the text always matches where the Shape drew it.
   * (The sheet visualizer deliberately calls this with Song-Grid slots on the default
   * instrument — identity there, unchanged by ADR-0005.)
   */
  getNoteText = (index: number, type: NoteNameType, pitch: Pitch) => {
    const layout = this.layouts;
    const slot = this.slotOf(index);
    try {
      if (type === 'Note name') {
        // the label AND whether it may transpose both come from the authored note
        // (`instrumentData.notes` is button-indexed private storage, like minNoteMs')
        const note = this.instrumentData.notes[index];
        return baseNoteText(
          NOTE_SCALE,
          note.baseNote,
          PITCH_TO_INDEX.get(pitch) ?? 0,
          note.pitched
        );
      }
      if (type === 'Your Keyboard layout') {
        const key =
          keyBinds.getKeyOfShortcut('keyboard', layout.keyboard[slot]) ?? layout.keyboard[slot];
        const res = KeyboardProvider.getTextOfCode(key as KeyboardCode) ?? key.replace('Key', '');
        return capitalize(res);
      }
      if (type === 'Keyboard layout') {
        const key =
          keyBinds.getKeyOfShortcut('keyboard', layout.keyboard[slot]) ?? layout.keyboard[slot];
        const res = DEFAULT_ENG_KEYBOARD_MAP[key] ?? key.replace('Key', '');
        return capitalize(res);
      }
      if (type === 'Do Re Mi') {
        const note = this.instrumentData.notes[index];
        return baseNoteText(
          DO_RE_MI_NOTE_SCALE,
          note.baseNote,
          PITCH_TO_INDEX.get(pitch) ?? 0,
          note.pitched
        );
      }
      if (type === 'ABC') return layout.abc[slot];
      if (type === '1 2 3') return layout.number[slot];
      if (type === 'No Text') return '';
      if (type === 'Playstation') return layout.playstation[slot];
      if (type === 'Switch') return layout.switch[slot];
    } catch {
      // QUIRK: intentionally silent - swallows any index/lookup error without logging.
    }
    return '';
  };
  changeVolume = (amount: number) => {
    let newVolume = (amount / 100) * FULL_VOLUME_GAIN;
    if (amount < 5) newVolume = 0;
    if (this.volumeNode) this.volumeNode.gain.value = newVolume;
  };

  changePan = (amount: number) => {
    this.pan = normalizePan(amount);
    if (!this.volumeNode || !this.audioContext) return;
    if (this.pan === 0) {
      if (!this.panNode) return;
      this.volumeNode.disconnect(this.panNode);
      this.panNode.disconnect();
      this.panNode = null;
      this.destinations.forEach((node) => this.volumeNode!.connect(node));
      return;
    }
    if (!this.panNode) {
      const panner = this.audioContext.createStereoPanner();
      // Mono previously upmixed to both speakers at full level. Treat it as that same
      // stereo signal here, so approaching center does not introduce a 3 dB level drop.
      panner.channelCount = 2;
      panner.channelCountMode = 'explicit';
      panner.pan.value = this.pan;
      this.volumeNode.disconnect();
      this.volumeNode.connect(panner);
      this.panNode = panner;
      this.destinations.forEach((node) => panner.connect(node));
      return;
    }
    if (isOfflineContext(this.audioContext)) {
      this.panNode.pan.value = this.pan;
    } else {
      this.panNode.pan.setTargetAtTime(this.pan, this.audioContext.currentTime, 0.01);
    }
  };

  /**
   * Trigger a Note Number at a Basepoint (ADR-0005 §4 / ADR-0007), immediately or committed
   * at the absolute AudioContext time `at`. A number this instrument cannot voice at this
   * Basepoint is silent. `pitch` decides BOTH the button and the playback rate, which is what
   * makes the same stored number sound its own pitch at every Basepoint.
   *
   * `through` is a node of the caller's, already connected on to this engine, that the one-shot
   * goes through instead of straight in: a listen fades its hits there (appListenAudio).
   * The started source is answered so that such a caller can stop it; null when nothing started,
   * and for a sustaining instrument, whose taps are voices it fades itself.
   */
  play = (
    number: number,
    pitch: Pitch,
    at?: number,
    through?: AudioNode
  ): AudioBufferSourceNode | null => {
    // A sustaining instrument has no meaningful whole-file one-shot: plain triggers
    // (composer previews and span-1 columns, recorded taps, VSRG hits, MIDI-setup
    // auditions) become a tap — press + immediate release, so the authored
    // minLength/release define the sound instead of the raw multi-second sample.
    if (this.supportsSustain) {
      this.pressNote(number, pitch, { at, durationMs: 0 });
      return null;
    }
    if (this.isDeleted || !this.volumeNode || !this.audioContext) return null;
    const button = this.getButtonOfNumber(number, pitch);
    if (button === -1) return null;
    const now = this.audioContext.currentTime;
    // Lazy retention prune (Metronome's BEAT_RETENTION_S rationale): an entry this far
    // past its start time can no longer be cancelled, so dropping it costs nothing —
    // and an 'ended' that never arrives must not grow the registry over a long session.
    this.scheduledOneShots = this.scheduledOneShots.filter(
      (entry) => entry.at >= now - Instrument.ONE_SHOT_RETENTION_S
    );
    const pitchChanger = getPitchChanger(pitch);
    const player = this.audioContext.createBufferSource();
    player.buffer = this.buffers[button];
    player.connect(through ?? this.volumeNode);
    //player.detune.value = pitch * 100, pitch should be 0 indexed from C
    player.playbackRate.value = pitchChanger;
    // Only a FUTURE start is committed on the absolute audio clock and registered as
    // retractable (ADR-0006); anything else starts now and is fire-and-forget — it is
    // already sounding, and sounding audio always rings out.
    const entry = at !== undefined && at > now ? { source: player, at } : null;
    if (entry) {
      player.start(entry.at);
      this.scheduledOneShots.push(entry);
    } else {
      player.start();
    }

    const handleEnd = () => {
      player.stop();
      player.disconnect();
      if (entry) {
        const index = this.scheduledOneShots.indexOf(entry);
        if (index !== -1) this.scheduledOneShots.splice(index, 1);
      }
    };

    player.addEventListener('ended', handleEnd, { once: true });
    return player;
  };

  /**
   * Press a Note Number at a Basepoint. Non-sustaining instruments take the exact one-shot
   * `play()` path (returns null). Sustaining instruments start a looped Voice that sounds
   * until `releaseNote(number)` — or self-releases after `durationMs` (song playback,
   * committed sample-accurately on the audio timeline: `at` is the absolute AudioContext
   * start time, and `durationMs` counts from it). `skipMs` resumes mid-note (playback started
   * inside a spanned note): audio picks up at the position the playhead would have
   * reached, and `durationMs` counts the REMAINING hold.
   * A number this instrument cannot voice at this Basepoint is silent (returns null).
   */
  pressNote = (
    number: number,
    pitch: Pitch,
    options?: { at?: number; durationMs?: number; skipMs?: number }
  ): Voice | null => {
    const sustain = this.sustainConfig;
    if (!sustain) {
      this.play(number, pitch, options?.at);
      return null;
    }
    if (this.isDeleted || !this.volumeNode || !this.audioContext) return null;
    const button = this.getButtonOfNumber(number, pitch);
    if (button === -1) return null;
    const buffer = this.buffers[button];
    if (!buffer) return null;
    const now = this.audioContext.currentTime;
    const requestedAt = options?.at;
    const scheduledAhead =
      typeof requestedAt === 'number' && Number.isFinite(requestedAt) && requestedAt > now;
    //same-note live retrigger: choke the previous sustain quickly instead of
    //layering its full release tail under the new attack. A future Composer commit
    //must not choke what the player is hearing NOW merely because it was scheduled
    //early; scheduled song voices also stay out of heldVoices below.
    if (!scheduledAhead) {
      //by BUTTON, so a re-press at another Basepoint still finds what that key is holding.
      //Its aliases are deliberately left in place: they name the key, and the new voice is
      //about to become what they resolve to (see heldNumberAliases).
      const previous = this.heldVoices.get(button);
      if (previous) {
        this.heldVoices.delete(button);
        if (!previous.isDisposed) previous.choke();
      }
    }
    this.pruneVoices();
    if (!scheduledAhead) {
      let soundingCount = this.activeVoices.reduce(
        (count, voice) => count + (voice.startedAt <= now ? 1 : 0),
        0
      );
      while (soundingCount >= Instrument.MAX_VOICES) {
        const oldestSounding = this.activeVoices.findIndex((voice) => voice.startedAt <= now);
        if (oldestSounding === -1) break;
        // Oldest-first stealing keeps the newest notes audible. Committed future
        // voices neither trigger a present-time cut nor consume the sounding cap.
        this.activeVoices[oldestSounding].stop();
        soundingCount--;
      }
    }
    const voice = new Voice({
      context: this.audioContext,
      buffer,
      destination: this.volumeNode,
      playbackRate: getPitchChanger(pitch),
      // per-note loop override lives on the note itself (ADR-0003)
      loop: this.instrumentData.notes[button]?.loop ?? sustain.loop,
      loopMode: sustain.loopMode,
      release: sustain.release,
      crossfade: sustain.crossfade,
      at: options?.at,
      skip: options?.skipMs !== undefined ? options.skipMs / 1000 : undefined,
      onDispose: this.forgetVoice,
    });
    this.activeVoices.push(voice);
    if (options?.durationMs !== undefined) {
      // the note must sound at least minLength from ITS start — a resumed voice
      // (skipMs) already served that much of the note before this press
      const minRemainingMs = Math.max(0, this.minNoteMs(button) - (options.skipMs ?? 0));
      voice.releaseAt(voice.startedAt + Math.max(options.durationMs, minRemainingMs) / 1000);
    } else {
      this.heldVoices.set(button, voice);
      this.heldNumberAliases.set(number, button);
    }
    return voice;
  };

  /** Drop a button's held voice and every press-time number that aliased it. */
  private forgetHeldButton = (button: number) => {
    this.heldVoices.delete(button);
    for (const [number, aliased] of this.heldNumberAliases) {
      if (aliased === button) this.heldNumberAliases.delete(number);
    }
  };

  /**
   * Minimum milliseconds a triggered note must sound before its release begins
   * (sustain.minLength with per-note override; 0 when unset) — the Instrument-level
   * tap guarantee: a very fast tap still plays this much, then the normal release.
   * Button-keyed: `instrumentData.notes` is private storage, indexed by authored position.
   */
  private minNoteMs = (button: number): number => {
    const sustain = this.sustainConfig;
    if (!sustain) return 0;
    const min = this.instrumentData.notes[button]?.minLength ?? sustain.minLength;
    return typeof min === 'number' && Number.isFinite(min) && min > 0 ? min * 1000 : 0;
  };

  /**
   * Release the live voice held on a PRESS-TIME Note Number (no-op for one-shot instruments and
   * for numbers nothing was pressed on). The number is resolved to its button through the
   * press-time alias, never through the current Basepoint.
   */
  releaseNote = (number: number) => {
    const button = this.heldNumberAliases.get(number);
    if (button === undefined) return;
    const voice = this.heldVoices.get(button);
    // the alias outlives its voice when another holder of the same key released first: drop it
    // and leave whatever is sounding now alone
    this.forgetHeldButton(button);
    if (!voice) return;
    // releaseAt clamps to "now" once the minimum has already elapsed, so held
    // notes released late act exactly on the key-up
    voice.releaseAt(voice.startedAt + this.minNoteMs(button) / 1000);
  };

  /**
   * Release only the LIVE held voices (key-still-down registry) — the missed-key-up
   * guard for blur/visibility loss. Scheduled playback voices are untouched so music
   * keeps playing in a background tab.
   */
  releaseHeldNotes = () => {
    this.heldVoices.forEach((voice, button) =>
      voice.releaseAt(voice.startedAt + this.minNoteMs(button) / 1000)
    );
    this.heldVoices.clear();
    this.heldNumberAliases.clear();
  };

  /** Release everything sounding, live and scheduled — ramped (playback stop) or hard (teardown). */
  releaseAllNotes = (hard = false) => {
    this.heldVoices.clear();
    this.heldNumberAliases.clear();
    // Clear ownership before stopping: hard stop invokes the per-voice dispose callback,
    // which must not splice the array while this traversal is in progress.
    const voices = this.activeVoices;
    this.activeVoices = [];
    voices.forEach((voice) => (hard ? voice.stop() : voice.fadeOut()));
  };

  /**
   * Retract every committed-but-unstarted event whose start time is at or after `at`
   * (transport stop/resync, ADR-0006). Committed audio is retractable until it starts;
   * once sounding it always rings out — deleting a note never silences its in-flight
   * sound. heldVoices needs no handling: a scheduled voice is never held (only a live
   * no-durationMs press registers there — see the retrigger comment in pressNote), so
   * activeVoices covers every cancellable Voice.
   */
  cancelScheduledAfter = (at: number) => {
    if (!this.audioContext) return;
    const now = this.audioContext.currentTime;
    const keptOneShots: ScheduledOneShot[] = [];
    for (const entry of this.scheduledOneShots) {
      // Equality with `now` is already sounding: currentTime is the audio renderer's
      // authoritative boundary, so only a strictly-future event remains retractable.
      if (entry.at > now && entry.at >= at) {
        // Safe: entries are pushed only after start() was called on them — stop() on a
        // never-started source throws InvalidStateError.
        entry.source.stop();
        entry.source.disconnect();
      } else {
        keptOneShots.push(entry);
      }
    }
    this.scheduledOneShots = keptOneShots;
    const keptVoices: Voice[] = [];
    // stop() synchronously invokes forgetVoice; iterate a snapshot so adjacent future
    // voices cannot be skipped as that callback removes them from the live registry.
    for (const voice of [...this.activeVoices]) {
      // Pre-start Voice.stop() is silent teardown, never a mid-waveform cut — the
      // source has not produced a sample yet (see Voice's fadeOut/stopSource).
      if (voice.startedAt > now && voice.startedAt >= at) voice.stop();
      else keptVoices.push(voice);
    }
    this.activeVoices = keptVoices;
  };

  private pruneVoices = () => {
    // A voice with a future release scheduled is still sounding and must continue to
    // count toward the cap (and remain available to releaseAllNotes on stop/blur).
    this.activeVoices = this.activeVoices.filter((voice) => !voice.isDisposed);
    for (const [button, voice] of this.heldVoices) {
      if (voice.isDisposed) this.forgetHeldButton(button);
    }
  };

  /** Remove every registry reference as soon as a Voice reaches terminal teardown. */
  private forgetVoice = (voice: Voice) => {
    const index = this.activeVoices.indexOf(voice);
    if (index !== -1) this.activeVoices.splice(index, 1);
    for (const [button, held] of this.heldVoices) {
      if (held === voice) this.forgetHeldButton(button);
    }
  };

  load = async (audioContext: BaseAudioContext) => {
    const generation = ++this.loadGeneration;
    const epoch = CONTEXT_EPOCH;
    const isLive = !isOfflineContext(audioContext);
    this.audioContext = audioContext;
    this.volumeNode = audioContext.createGain();
    this.volumeNode.gain.value = FULL_VOLUME_GAIN;
    this.changePan(this.pan);
    // Registered BEFORE the await, not after it. A rebuild snapshots this registry, and an engine
    // that only appears once its samples have decoded is invisible to one that starts mid-load -
    // so it would be left behind on the closed context with nothing to re-home it.
    if (isLive) LIVE_INSTRUMENTS.add(this);
    const pooled = INSTRUMENT_BUFFER_POOL.get(this.identityKey);
    const { buffers, loadedCorrectly } =
      pooled !== undefined
        ? { buffers: pooled, loadedCorrectly: true }
        : await sharedSamples(
            this.name,
            this.identityKey,
            this.notes.map((note) => note.url),
            this.instrumentData,
            audioContext
          );
    // This engine's own guard. A shared load finishes for its other engines whatever became of
    // this one, so this engine drops the result silently when its context was retired while it
    // waited (the rebuild is already re-loading it onto the replacement), or when it was disposed
    // or loaded again.
    if (this.isDeleted || generation !== this.loadGeneration || (isLive && epoch !== CONTEXT_EPOCH))
      return false;
    // Possibly the very array other engines and the pool hold, so `buffers` is only ever
    // replaced, never changed in place.
    this.buffers = buffers;
    this.isLoaded = true;
    return loadedCorrectly;
  };

  /**
   * Cut every tie to the current context WITHOUT retiring the engine, so it can be loaded again
   * onto a replacement one. Everything below - committed one-shots, sounding voices, the gain
   * node - belongs to the outgoing context, and must be torn down while that context is still
   * open: the same calls throw once it has been closed.
   *
   * Unlike `dispose` this leaves `isDeleted` false and keeps the engine registered, because its
   * owner (a keyboard, a composer layer) still holds it and expects it to make sound again.
   */
  detachFromContext = () => {
    // A load which finishes after this point belongs to the node/context being retired. A
    // rehome starts a new generation immediately; a standalone detach leaves it invalidated.
    this.loadGeneration++;
    this.cancelScheduledAfter(0);
    this.releaseAllNotes(true);
    this.disconnect();
    // Remembered HERE rather than read back in `rehome`, because the rebuild detaches every
    // engine up front - while the outgoing context can still be torn down safely - and re-homes
    // them only after the replacement exists. Read at re-home time the node is long gone, and
    // every layer silently came back at load()'s full-volume default.
    this.detachedGain = this.volumeNode?.gain.value ?? this.detachedGain;
    this.volumeNode?.disconnect();
    this.volumeNode = null;
    this.panNode = null;
    this.audioContext = null;
    this.buffers = [];
    this.isLoaded = false;
  };

  /**
   * Load onto a replacement context, preserving the gain the engine was carrying.
   *
   * `load` always sets a fresh node to the full-volume default and every ordinary caller follows
   * it with `changeVolume(...)` from the roster it is syncing. A rebuild has no roster to read - it
   * is repairing whatever is already on screen - so the level is carried across here instead, or
   * a muted layer would come back audible.
   */
  rehome = async (audioContext: BaseAudioContext) => {
    if (this.isDeleted) return false;
    // Idempotent: the caller may already have detached this engine (the rebuild does, in an
    // earlier pass), in which case the level it was carrying is waiting in `detachedGain`.
    this.detachFromContext();
    const gain = this.detachedGain;
    const loading = this.load(audioContext);
    // load() creates the replacement gain synchronously before its first await. Restore the old
    // level now, so a newer owner changing volume while samples decode wins instead of being
    // overwritten when the rehome eventually settles.
    if (gain !== null && this.volumeNode) this.volumeNode.gain.value = gain;
    const loaded = await loading;
    this.detachedGain = null;
    return loaded;
  };
  disconnect = (node?: AudioNode) => {
    if (node) {
      this.outputNode?.disconnect(node);
      this.destinations.delete(node);
    } else {
      this.outputNode?.disconnect();
      this.destinations.clear();
    }
  };
  connect = (node: AudioNode) => {
    if (!this.outputNode) return;
    this.outputNode.connect(node);
    this.destinations.add(node);
  };
  dispose = () => {
    this.loadGeneration++;
    // Committed one-shots are NOT voices, so releaseAllNotes cannot reach them: an engine
    // disposed while a transport still had a window committed on it (the player swaps the song's
    // instruments back to the user's own at stop, ADR-0009) would leave up to a horizon of
    // sources started on the audio clock. Disconnecting below makes them inaudible, which is not
    // the same as retracting them - retract first, so the rule holds without depending on that.
    this.cancelScheduledAfter(0);
    this.releaseAllNotes(true);
    this.disconnect();
    this.volumeNode?.disconnect();
    this.isDeleted = true;
    this.buffers = [];
    this.volumeNode = null;
    this.panNode = null;
    LIVE_INSTRUMENTS.delete(this);
  };
}

type SustainConfig = InstrumentSustain & { loopMode: Exclude<SustainLoopMode, 'one-shot'> };

/**
 * An instrument's sustain, or null when it does not hold its notes. A function of the instrument's
 * data alone, so the sample processing shared between engines can read it without an engine.
 */
function sustainConfigOf(instrumentData: InstrumentDefinition): SustainConfig | null {
  const sustain = instrumentData.sustain;
  // 'one-shot' = "ignores note-off": behaviorally identical to omitting `sustain`,
  // so the whole sustain machinery (Voice, hold/duration UX, recorded durations)
  // stays off and pressNote takes the plain play() path.
  if (!sustain || sustain.loopMode === 'one-shot') return null;
  return sustain as SustainConfig;
}

/**
 * Bake each sustained note's loop-boundary crossfade into its decoded buffer, in place (see
 * loopCrossfade.ts). Not idempotent: a buffer blended twice is blended over its own blend.
 */
function renderLoopCrossfades(
  buffers: readonly AudioBuffer[],
  instrumentData: InstrumentDefinition
) {
  const sustain = sustainConfigOf(instrumentData);
  if (!sustain) return;
  const seconds = sustain.loopCrossfade ?? DEFAULT_LOOP_CROSSFADE_S;
  for (const [index, note] of instrumentData.notes.entries()) {
    const loop = note.loop ?? sustain.loop;
    const buffer = buffers[index];
    if (!loop || !buffer) continue;
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      crossfadeLoopRegion(buffer.getChannelData(channel), buffer.sampleRate, loop, seconds);
    }
  }
}

/**
 * Cut each one-shot sample's inaudible tail (see trimSilentTail.ts). A sustaining instrument is
 * left whole: its tail is the release a Voice plays out of the loop, not dead time at the end.
 * The fade before the cut is written into the decoded buffer in place.
 */
function trimSilentTails(
  buffers: AudioBuffer[],
  instrumentData: InstrumentDefinition,
  audioContext: BaseAudioContext
): AudioBuffer[] {
  if (sustainConfigOf(instrumentData)) return buffers;
  return buffers.map((buffer) => {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
      buffer.getChannelData(channel)
    );
    const length = trimSilentTail(channels, buffer.sampleRate);
    if (length === null) return buffer;
    const trimmed = audioContext.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
    // getChannelData().set rather than copyToChannel, which the older WebKit this engine still
    // serves does not have.
    channels.forEach((data, channel) =>
      trimmed.getChannelData(channel).set(data.subarray(0, length))
    );
    return trimmed;
  });
}

/**
 * The samples of one identity on one context: the load of them already running there, joined, or
 * a new one (see LOADS_IN_FLIGHT). An engine disposed or re-homed while it waits does not stop the
 * load: it runs on for every engine that joined it, and the guard in `load` drops it for that
 * engine alone.
 */
function sharedSamples(
  name: InstrumentName,
  identityKey: string,
  urls: readonly string[],
  instrumentData: InstrumentDefinition,
  audioContext: BaseAudioContext
): Promise<InstrumentSamples> {
  let loads = LOADS_IN_FLIGHT.get(audioContext);
  if (loads === undefined) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- load registry, never UI-observed
    loads = new Map();
    LOADS_IN_FLIGHT.set(audioContext, loads);
  }
  const running = loads.get(identityKey);
  if (running !== undefined) return running;
  const entries = loads;
  const loading: Promise<InstrumentSamples> = loadSamples(
    name,
    identityKey,
    urls,
    instrumentData,
    audioContext
  ).finally(() => {
    // A finished load leaves the map, so the next engine reads the pool, or tries again after a
    // failure. Only while the entry is still this load, so it can never remove a later one.
    if (entries.get(identityKey) === loading) entries.delete(identityKey);
  });
  entries.set(identityKey, loading);
  return loading;
}

/**
 * Fetch and decode one identity's samples onto `audioContext`, then crossfade and trim them. Only
 * this finished result is ever shared, never the raw decode: both steps change the decoded buffers
 * in place, and neither may run twice on one buffer.
 */
async function loadSamples(
  name: InstrumentName,
  identityKey: string,
  urls: readonly string[],
  instrumentData: InstrumentDefinition,
  audioContext: BaseAudioContext
): Promise<InstrumentSamples> {
  const epoch = CONTEXT_EPOCH;
  const isLive = !isOfflineContext(audioContext);
  // Timed only where samples are fetched and decoded for the App's own playing, once per decode
  // however many engines share it.
  const timed = isLive ? span('timing.instrument.load') : null;
  const emptyBuffer = audioContext.createBuffer(
    2,
    audioContext.sampleRate,
    audioContext.sampleRate
  );
  let loadedCorrectly = true;
  const decoded = await Promise.all(
    urls.map((url) =>
      fetchAudioBuffer(url, audioContext).catch(() => {
        loadedCorrectly = false;
        return emptyBuffer;
      })
    )
  );
  // Rendered once per decode, BEFORE pooling: pool hits must reuse the processed buffers, never
  // re-blend already-blended audio.
  renderLoopCrossfades(decoded, instrumentData);
  const buffers = trimSilentTails(decoded, instrumentData, audioContext);
  // A live context retired while these decoded can no longer play them, and pooling them would hand
  // them to the replacement's engines: they are not pooled, and each engine's own guard drops them.
  // An offline context is never retired.
  if (loadedCorrectly && (!isLive || epoch === CONTEXT_EPOCH)) {
    INSTRUMENT_BUFFER_POOL.set(identityKey, buffers);
    timed?.(eventWord(name));
  }
  return { buffers, loadedCorrectly };
}

export function fetchAudioBuffer(
  url: string,
  audioContext: BaseAudioContext
): Promise<AudioBuffer> {
  //dont change any of this, safari bug
  return new Promise((res, rej) => {
    fetch(url)
      .then((result) => result.arrayBuffer())
      .then((buffer) => {
        audioContext
          .decodeAudioData(buffer, res, (e) => {
            console.error(e);
            rej();
          })
          .catch((e) => {
            console.error(e);
            rej();
          });
      })
      // A failed FETCH (offline, network error) - not a failed decode, which the callbacks above
      // cover - must settle too: unsettled, it left `load()` pending forever, and with it the
      // Player's instrument queue and any audio export waiting on it.
      .catch((e) => {
        console.error(e);
        rej();
      });
  });
}

interface NoteName {
  keyboard: string;
}

export type NoteDataState = {
  status: NoteStatus;
  delay: number;
  animationId: number;
  /** Practice-mode hold hint (ms) shown as a bar on the button; 0 = none. */
  holdMs: number;
  /**
   * Practice-mode release timer (ms): how much longer this *currently pressed* button should
   * be held, drawn as a ring outside the button so a fingertip can't cover it. 0 = no ring.
   */
  holdTimerMs: number;
  /** Bumped per press so the ring's CSS animation restarts on a re-press of the same button. */
  holdTimerId: number;
  /**
   * The song note this state shows comes from a layer after the first (track 1+), drawn in the
   * other layer colour (ThemeVars' LAYER COLOURS) - sheets split by hand put each hand on its own
   * layer. Read while `status` is a to-click one or 'clicked'; every write of 'toClick' and of
   * 'clicked' sets it. A live press is drawn in the main layer colour whatever this says.
   */
  otherLayer: boolean;
  /**
   * The player's own press, kept APART from `status`: the key flashes while this is true, over
   * whatever the song wants of it. One field could not hold both - in practice the press that
   * finishes a chunk repaints the next chunk in the same handler, and when that chunk wants the
   * same key its 'toClick' overwrote the 'clicked' before the press was ever drawn.
   */
  pressed: boolean;
};

/**
 * One note of a loaded instrument: its identity, its display data, and the reactive
 * per-note UI state every keyboard surface mutates.
 *
 * It satisfies `ShapeNote` structurally (`id`, `baseNote`, `icon`), so a surface can hand
 * its own notes straight to a Shape and get these very objects back out of the `button`
 * snippet — per-note state is addressed through the object, never through a slot index.
 */
export class ObservableNote {
  /**
   * PRIVATE STORAGE (ADR-0005): this note's Button — its position in the instrument's
   * authored note list, which indexes `Instrument.notes`/`buffers`/`instrumentData.notes`.
   * It is NOT a screen position (that is the Shape's slot) and NOT a song identity (that is
   * `id`). No new external consumer: address notes by `id`, or by the object itself.
   */
  index: number;
  noteImage: NoteImage = DEFAULT_NOTE_ICON;
  nominalNote: number;
  /**
   * This button's Sounding Pitch (ADR-0007) — its Note Number at Basepoint C. Derived and
   * validated at registry build; equal to `nominalNote` for every button whose instrument is not
   * tuned away from its nominal grid, and for every Assigned Button by definition.
   */
  soundingNote: number;
  instrument: InstrumentName = INSTRUMENTS[0];
  noteNames: NoteName;
  url: string;
  /** Display label; free text on an Assigned Button (see InstrumentNote.baseNote). */
  baseNote: string = 'C';
  buffer: ArrayBuffer = new ArrayBuffer(8);
  // Treated as readonly by convention only - always mutated in place via setState()'s
  // Object.assign, never reassigned.
  data: NoteDataState = $state({
    status: '',
    delay: 0,
    animationId: 0,
    holdMs: 0,
    holdTimerMs: 0,
    holdTimerId: 0,
    otherLayer: false,
    pressed: false,
  });

  constructor(
    index: number,
    noteNames: NoteName,
    url: string,
    baseNote: string,
    nominalNote: number,
    soundingNote: number = nominalNote
  ) {
    this.index = index;
    this.noteNames = noteNames;
    this.url = url;
    this.baseNote = baseNote;
    this.nominalNote = nominalNote;
    this.soundingNote = soundingNote;
  }

  /** Nominal Id (ADR-0001) — the ShapeNote/grid-facing name of `nominalNote`, never a song identity. */
  get id(): number {
    return this.nominalNote;
  }

  /**
   * The Note Number pressing this button ENTERS at `pitch` (ADR-0007 §4) — what a keyboard
   * press hands to the engine, to a recording and to the song. Answered by the note rather
   * than by the surface so no surface has to reach for `index` (private storage) to get it.
   */
  numberAt(pitch: Pitch): number {
    return this.soundingNote + basepointOffset(pitch);
  }

  /** Glyph key — the ShapeNote-facing name of `noteImage`. */
  get icon(): NoteImage {
    return this.noteImage;
  }

  get status(): NoteStatus {
    return this.data.status;
  }

  setStatus(status: NoteStatus) {
    return this.setState({ status });
  }

  triggerAnimation(status?: NoteStatus) {
    this.setState({
      animationId: this.data.animationId + 1,
      status,
    });
  }

  setState(data: Partial<NoteDataState>) {
    Object.assign(this.data, data);
  }

  clone() {
    const obj = new ObservableNote(
      this.index,
      this.noteNames,
      this.url,
      this.baseNote,
      this.nominalNote,
      this.soundingNote
    );
    obj.buffer = this.buffer;
    obj.noteImage = this.noteImage;
    obj.instrument = this.instrument;
    obj.setState(this.data);
    return obj;
  }
}
