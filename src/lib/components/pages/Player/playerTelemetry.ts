/**
 * The Player's usage summaries (ADR-0022): what a person did with a loaded song, and with the
 * keyboard when no song was loaded, each counted in memory and sent as ONE event when the stretch
 * ends, never one per key or per run (src/lib/telemetry/catalog/player.ts says what each holds).
 * The Zen Keyboard counts its keys with the same KeyTally.
 */
import { emit, eventWord, type EventExtra, type EventName } from '$lib/telemetry';
import type { NoteNameType } from '$lib/games/types';

type Send = (name: EventName, extra?: EventExtra) => void;
type Clock = () => number;

const defaultClock: Clock = () =>
  typeof performance === 'undefined' ? Date.now() : performance.now();

/** The words the note names settings are sent as (catalog/player.ts lists them). */
const NOTE_NAMES_WORDS: Record<NoteNameType, string> = {
  'Note name': 'note-name',
  'Keyboard layout': 'keyboard-layout',
  'Your Keyboard layout': 'your-keyboard-layout',
  'Do Re Mi': 'do-re-mi',
  ABC: 'abc',
  'No Text': 'no-text',
  Playstation: 'playstation',
  Switch: 'switch',
  '1 2 3': 'numbers',
};

/** The event word of a note names setting; undefined for a value no game has. */
export function noteNamesWord(type: string): string | undefined {
  return Object.hasOwn(NOTE_NAMES_WORDS, type) ? NOTE_NAMES_WORDS[type as NoteNameType] : undefined;
}

/** A pause between two key presses longer than this counts as this much playing, no more. */
export const PLAYING_GAP_CAP_MS = 10_000;

/** What a KeyTally held: keys pressed and the seconds spent playing them. */
export interface KeysPlayed {
  readonly presses: number;
  readonly seconds: number;
  /** The instrument of the last press, as it was given. */
  readonly instrument: string | undefined;
}

/**
 * Keys pressed on a keyboard, and how long the person was playing them: the time from each press
 * to the next, a gap counting up to PLAYING_GAP_CAP_MS, so a keyboard left open between two tunes
 * is not counted as played.
 */
export class KeyTally {
  #presses = 0;
  #playingMs = 0;
  #last: number | null = null;
  #instrument: string | undefined;
  readonly #now: Clock;

  constructor(now: Clock = defaultClock) {
    this.#now = now;
  }

  press(instrument?: string): void {
    const at = this.#now();
    if (this.#last !== null)
      this.#playingMs += Math.min(Math.max(0, at - this.#last), PLAYING_GAP_CAP_MS);
    this.#last = at;
    this.#presses += 1;
    if (instrument !== undefined) this.#instrument = instrument;
  }

  /** What was counted since the last take, or null when no key was pressed; starts counting again. */
  take(): KeysPlayed | null {
    if (this.#presses === 0) return null;
    const played: KeysPlayed = {
      presses: this.#presses,
      seconds: Math.round(this.#playingMs / 1000),
      instrument: this.#instrument,
    };
    this.#presses = 0;
    this.#playingMs = 0;
    this.#last = null;
    return played;
  }
}

/** Sends what a KeyTally held as `name` (player.freeplay.ended, zen.session.ended); nothing for none. */
export function sendKeysPlayed(name: EventName, tally: KeyTally, send: Send = emit): void {
  const played = tally.take();
  if (played === null) return;
  const detail = played.instrument === undefined ? undefined : eventWord(played.instrument);
  send(name, {
    ...(detail !== undefined && { detail }),
    value: played.seconds,
    value2: played.presses,
  });
}

export type PlayerMode = 'play' | 'practice' | 'approaching';
type PlayerEventType = PlayerMode | 'stop';

/** A stretch shorter than this is not sent: a song replaced at once, or a hide right after a stretch began. */
export const SESSION_MIN_MS = 1000;

interface Stretch {
  readonly song: object;
  mode: PlayerMode;
  paused: boolean;
  readonly modeMs: Record<PlayerMode, number>;
  /** When the clock last started for this stretch; null while it is not running. */
  since: number | null;
  finished: number;
  presses: number;
}

/**
 * The Player's session summaries: one `player.session.ended` per stretch of a loaded song, and one
 * `player.freeplay.ended` for the keys pressed with none, as the page hides or is left.
 *
 * Fed by Player.svelte: `observe` on every change of the song, its mode or its pause (what
 * PlayerStore holds), `press` on every key the person presses, `finished` when a run reaches its
 * end, `hidden` / `shown` as the page hides and shows, `leave` as the Player unmounts. The clock
 * runs while a song is loaded, not paused and the page shown.
 */
export class PlayerSession {
  #stretch: Stretch | null = null;
  #visible = true;
  readonly #free: KeyTally;
  readonly #send: Send;
  readonly #now: Clock;

  constructor(send: Send = emit, now: Clock = defaultClock) {
    this.#send = send;
    this.#now = now;
    this.#free = new KeyTally(now);
  }

  /** What PlayerStore holds now: the loaded song (null for none), its mode and its pause. */
  observe(song: object | null, eventType: PlayerEventType, paused: boolean): void {
    const loaded = song !== null && eventType !== 'stop' ? song : null;
    const current = this.#stretch;
    if (current !== null && current.song !== loaded) this.#end();
    if (loaded === null) return;
    const mode = eventType as PlayerMode;
    if (this.#stretch === null) {
      this.#stretch = {
        song: loaded,
        mode,
        paused,
        modeMs: { play: 0, practice: 0, approaching: 0 },
        since: null,
        finished: 0,
        presses: 0,
      };
    } else {
      this.#stop();
      this.#stretch.mode = mode;
      this.#stretch.paused = paused;
    }
    this.#start();
  }

  /** A key pressed on the Player's keyboard, with the instrument it sounded on. */
  press(instrument?: string): void {
    if (this.#stretch !== null) this.#stretch.presses += 1;
    else this.#free.press(instrument);
  }

  /** A run of the loaded song reached its end. */
  finished(): void {
    if (this.#stretch !== null) this.#stretch.finished += 1;
  }

  /** The page hides: the stretch so far is sent, and the next one starts as it shows again. */
  hidden(): void {
    if (!this.#visible) return;
    this.#stop();
    this.#visible = false;
    const current = this.#stretch;
    if (current !== null) {
      this.#end();
      this.#stretch = {
        ...current,
        modeMs: { play: 0, practice: 0, approaching: 0 },
        finished: 0,
        presses: 0,
        since: null,
      };
    }
    sendKeysPlayed('player.freeplay.ended', this.#free, this.#send);
  }

  shown(): void {
    if (this.#visible) return;
    this.#visible = true;
    this.#start();
  }

  /** The Player is left: everything counted is sent. */
  leave(): void {
    this.#end();
    sendKeysPlayed('player.freeplay.ended', this.#free, this.#send);
  }

  #start(): void {
    const current = this.#stretch;
    if (current === null || current.paused || !this.#visible || current.since !== null) return;
    current.since = this.#now();
  }

  #stop(): void {
    const current = this.#stretch;
    if (current === null || current.since === null) return;
    current.modeMs[current.mode] += Math.max(0, this.#now() - current.since);
    current.since = null;
  }

  #end(): void {
    this.#stop();
    const current = this.#stretch;
    this.#stretch = null;
    if (current === null) return;
    const modes = Object.entries(current.modeMs) as [PlayerMode, number][];
    const total = modes.reduce((sum, [, ms]) => sum + ms, 0);
    if (total < SESSION_MIN_MS) return;
    const [longest] = modes.reduce((best, entry) => (entry[1] > best[1] ? entry : best));
    this.#send('player.session.ended', {
      detail: longest,
      value: Math.round(total / 1000),
      value2: current.finished,
      value3: current.presses,
    });
  }
}
