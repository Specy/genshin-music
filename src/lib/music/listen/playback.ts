/**
 * Listening (the interface study, 3.6): a song played through the App's own instruments on a page
 * with no keyboard. Nothing here is a scheduler of its own: the song is planned by the audio
 * export's planner (planSongRender) and its notes are handed to the audio clock by the Player's
 * transport (PlayerTransport, ADR-0009), so a listen sounds as the Player and an export do.
 */
import { songService } from '$core/Services/SongService';
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import type { TransportTimer } from '$lib/audio/ComposerTransport';
import {
  planSongRender,
  type PlannedEvent,
  type PlannedTrack,
} from '$lib/audio/OfflineSongRenderer';
import { PlayerTransport, type PlayerTimeline } from '$lib/audio/PlayerTransport';

/** The audio a listen plays through: the App's instruments, or a stand-in in the tests. */
export interface ListenAudio {
  /** The audio clock, in seconds. */
  now(): number;
  /** Lets the audio clock run; asked at the press, which is what a browser lets start audio. */
  start(): Promise<void>;
  /**
   * Loads the instruments of a song's audible tracks, keeping those already loaded that it still
   * needs and letting the others go; answers whether every one loaded. A load that `wanted` says
   * is no longer wanted, because a later listen or a stop came first, changes nothing.
   */
  load(tracks: readonly PlannedTrack[], wanted: () => boolean): Promise<boolean>;
  /**
   * How long a planned note sounds once it has begun, in seconds: a hit its whole sample, a held
   * note its hold and its release. Asked once the instruments are loaded.
   */
  lengthS(event: PlannedEvent, track: PlannedTrack): number;
  /** Sounds one planned note at `at` on the audio clock, `skipMs` into it. */
  sound(event: PlannedEvent, track: PlannedTrack, at: number, skipMs?: number): void;
  /** Takes back the notes handed to the clock that have not started, and fades those sounding. */
  silence(): void;
  /**
   * Takes back the notes handed to the clock that start at or after `fromS` and have not started;
   * those before it, and those sounding, ring on.
   */
  retract(fromS: number): void;
  /** Fades what sounds and lets the instruments go. */
  release(): void;
  /** Calls `handler` when the audio clock is about to be replaced; answers how to stop asking. */
  onTeardown(handler: () => void): () => void;
}

/** A song planned for a listen: its tracks, and its notes in time order. */
export interface ListenPlan {
  readonly tracks: readonly PlannedTrack[];
  readonly events: readonly PlannedEvent[];
}

/**
 * The plan of a song, as the audio export's planner makes it, with its notes in time order, which
 * the transport needs and a recorded song's notes are not always in.
 */
export function planListen(song: RecordedSong): ListenPlan {
  const plan = planSongRender(song);
  return { tracks: plan.tracks, events: [...plan.events].sort((a, b) => a.atS - b.atS) };
}

/**
 * The song a serialized one holds, ready to be listened to, or null when it is none: a recorded or
 * a composed song of this App's game, or of another game, converted as an import is
 * (SongService.parseSong). A rhythm game chart is not listened to.
 */
export function listenableSong(serialized: unknown): RecordedSong | null {
  let song: ReturnType<typeof songService.parseSong>;
  try {
    song = songService.parseSong(serialized);
  } catch {
    return null;
  }
  if (song instanceof RecordedSong) return song;
  // 0, not the default: the default puts 100 ms of silence before the first note.
  if (song instanceof ComposedSong) return song.toRecordedSong(0);
  return null;
}

/** How far ahead of the press a run begins, so that its first notes are not committed too late. */
const START_MARGIN_S = 0.1;

/**
 * How far a note may come before the start of the part played and still be in it, in seconds: the
 * sheet's frames and the planned notes have their times worked out apart, and a composed song's
 * may differ in the last digits.
 */
const EDGE_S = 0.001;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** How long a press holds its note, in seconds; 0 for a hit. */
const holdS = (event: PlannedEvent) =>
  event.kind === 'press' ? (event.durationMs ?? 0) / 1000 : 0;

/**
 * How a listen plays its song: how fast, which part of it, and whether that part starts again
 * when it ends. Times are the song's own, at its own pace, whatever the speed.
 */
export interface ListenShape {
  /** How fast, the song's own pace being 1: 0.5 takes twice as long. */
  readonly speed: number;
  /** Where the part played begins, in seconds of the song. */
  readonly fromS: number;
  /** Where it ends, in seconds of the song (the notes from there on are not played); null for the song's end. */
  readonly toS: number | null;
  /** Whether it starts again from `fromS` each time it ends. */
  readonly loop: boolean;
  /**
   * The song's layers (its tracks, by index) played, the others' notes left out (the Sheet
   * Visualizer's layers); null or left out for every layer.
   */
  readonly layers?: readonly number[] | null;
}

/** The whole song, at its own pace, once. */
export const WHOLE_SONG: ListenShape = { speed: 1, fromS: 0, toS: null, loop: false, layers: null };

/** Whether `a` and `b` play the same. */
export function sameShape(a: ListenShape, b: ListenShape): boolean {
  const aLayers = a.layers ?? null;
  const bLayers = b.layers ?? null;
  const sameLayers =
    aLayers === bLayers ||
    (aLayers !== null &&
      bLayers !== null &&
      aLayers.length === bLayers.length &&
      aLayers.every((layer, index) => layer === bLayers[index]));
  return (
    a.speed === b.speed && a.fromS === b.fromS && a.toS === b.toS && a.loop === b.loop && sameLayers
  );
}

/** One run's notes and where it ends, on the audio's time base (the song's seconds over the speed). */
interface Run {
  /** The notes of the part played, in time order. */
  readonly events: readonly PlannedEvent[];
  /** The notes, then the part's end, at their times over the speed. */
  readonly timeline: PlayerTimeline;
}

/**
 * One song's playback: play from any point, pause, seek and stop, with where it is read off the
 * audio clock. Made once the song's instruments are loaded (ListenAudio.load), since how long the
 * song lasts counts how long its last notes ring. Its shape (ListenShape) says how fast it goes
 * and which part of the song it plays; where it is is always said in the song's own seconds, so a
 * slower listen moves through the same times, more slowly, as a video played slower does.
 */
export class ListenPlayback {
  /** Seconds, from the song's start to the end of the last note's sound at its own pace. */
  readonly durationS: number;
  readonly tracks: readonly PlannedTrack[];
  private readonly events: readonly PlannedEvent[];
  /** How long each note rings once begun, in seconds of sound, which the speed does not change. */
  private readonly ringS: readonly number[];
  private readonly audio: ListenAudio;
  private readonly transport: PlayerTransport;
  private readonly onFinished: () => void;
  private shape: ListenShape;
  /** The run going, while it plays. */
  private run: Run | null = null;
  /** Which second of the song sounds at which time of the audio clock, while it plays. */
  private anchor: { readonly songS: number; readonly audioS: number } | null = null;
  private pausedAtS: number;

  constructor(
    plan: ListenPlan,
    audio: ListenAudio,
    onFinished: () => void,
    timer?: TransportTimer,
    shape: ListenShape = WHOLE_SONG
  ) {
    this.audio = audio;
    this.onFinished = onFinished;
    this.tracks = plan.tracks;
    this.events = plan.events;
    this.ringS = this.events.map((event) => audio.lengthS(event, this.tracks[event.trackIndex]));
    this.durationS = this.events.reduce(
      (end, event, index) => Math.max(end, event.atS + Math.max(holdS(event), this.ringS[index])),
      0
    );
    this.shape = shape;
    this.pausedAtS = this.startS;
    this.transport = new PlayerTransport(
      audio,
      {
        commitEvent: (index, at) => {
          const events = this.run?.events;
          // The part's end, after its notes, sounds nothing.
          if (events === undefined || index >= events.length) return;
          this.sound(events[index], at);
        },
        onSounding: () => {},
        onFinished: () => this.ended(),
      },
      timer
    );
  }

  get playing(): boolean {
    return this.anchor !== null;
  }

  get speed(): number {
    return this.shape.speed;
  }

  /** Where the part played begins, in seconds of the song. */
  private get startS(): number {
    return clamp(this.shape.fromS, 0, this.durationS);
  }

  /**
   * Whether the part played stops before the song does: some note comes after its end. A part
   * with none after it plays on until its last notes have rung, as the whole song does.
   */
  private get bounded(): boolean {
    const toS = this.shape.toS;
    return toS !== null && this.firstAtOrAfter(toS - EDGE_S) < this.events.length;
  }

  /** Where it ends: the part's end when it is bounded, or the end of the song's sound. */
  private get endS(): number {
    return this.bounded && this.shape.toS !== null
      ? clamp(this.shape.toS, 0, this.durationS)
      : this.durationS;
  }

  /** Where the song is, in seconds. */
  position(): number {
    if (this.anchor === null) return this.pausedAtS;
    const { songS, audioS } = this.anchor;
    // Short of a part's end by a hair: at its end is the first note after it, which is not heard.
    const last = this.bounded ? this.endS - EDGE_S : this.durationS;
    const at = songS + (this.audio.now() - audioS) * this.shape.speed;
    return clamp(at, songS, Math.max(songS, last));
  }

  /** Whether it waits at the end of the part played, as it does once that part ended (finish). */
  get atEnd(): boolean {
    return this.anchor === null && this.pausedAtS >= this.endS - EDGE_S;
  }

  /**
   * Plays from `fromS`, by default where it was paused, or from the part's start again when it
   * waits at its end, kept inside the part played. Answers false, playing nothing, when nothing is
   * left to sound from there: no note starts at or after it before the part ends and no held note
   * is still held there, as at the very end.
   */
  play(fromS?: number): boolean {
    const from = fromS ?? (this.atEnd ? this.startS : this.pausedAtS);
    return this.playAt(from, this.audio.now() + START_MARGIN_S);
  }

  /**
   * Plays as play() does, with the second `fromS` of the song sounding at `atAudioS` on the audio
   * clock: for a caller keeping a clock of its own that the song has to follow (a VSRG run,
   * ADR-0026). A `fromS` before the part played starts the part where the audio clock reaches it.
   * `held: false` leaves out the held notes still sounding at `fromS`, for a caller whose earlier
   * notes ring on (retractFrom): sounded again, they would sound twice.
   */
  playAt(fromS: number, atAudioS: number, { held: resumeHeld = true } = {}): boolean {
    if (this.anchor !== null) return true;
    const speed = this.shape.speed;
    const startS = this.startS;
    const endS = this.endS;
    const from = clamp(fromS, startS, endS);
    // Where `from` sounds: later than `atAudioS` by as much as it was moved into the part.
    const fromAudioS = atAudioS + Math.max(0, from - fromS) / speed;
    if (from >= endS) return false;
    const first = this.firstAtOrAfter(startS - EDGE_S);
    const bounded = this.bounded;
    const last = bounded ? this.firstAtOrAfter(endS - EDGE_S) : this.events.length;
    // The notes of the part, of the layers played, by their place in the song's.
    const layers = this.shape.layers ? new Set(this.shape.layers) : null;
    const indices: number[] = [];
    for (let index = first; index < last; index++) {
      if (layers === null || layers.has(this.events[index].trackIndex)) indices.push(index);
    }
    const events = indices.map((index) => this.events[index]);
    const ahead = events.findIndex((event) => event.atS >= from);
    // Held notes of the part that began before `from` and still sound there come in where the
    // playhead is, as the Player resumes them: the nearest earlier note of each key is the one
    // being heard.
    const held: PlannedEvent[] = [];
    const seen = new Set<string>();
    for (let index = (ahead === -1 ? events.length : ahead) - 1; index >= 0; index--) {
      const event = events[index];
      const key = `${event.trackIndex}:${event.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (event.atS + holdS(event) > from && event.kind === 'press') held.push(event);
    }
    if (ahead === -1 && held.length === 0) return false;
    // The part ends where the next note after it would begin, its last notes ringing on; the song
    // ends when its last note has rung, at whatever speed, since a sample rings as long either way.
    const finishS = bounded
      ? endS / speed
      : events.reduce(
          (end, event, index) =>
            Math.max(
              end,
              event.atS / speed + Math.max(holdS(event) / speed, this.ringS[indices[index]])
            ),
          0
        );
    const timeline: PlayerTimeline = {
      events: [...events.map((event) => ({ atS: event.atS / speed })), { atS: finishS }],
      finishS,
    };
    this.run = { events, timeline };
    // The end stands after every note, so some event of the timeline is at or after `from`.
    const fromIndex = ahead === -1 ? events.length : ahead;
    // The silence before the first note heard is kept, so that a seek lands where it was dragged.
    const gapS = Math.max(0, timeline.events[fromIndex].atS - from / speed);
    this.transport.anchorAt(timeline, fromIndex, fromAudioS + gapS);
    const anchorAudioS = this.transport.anchorAudioTime;
    if (anchorAudioS === null) {
      this.run = null;
      return false;
    }
    const audioS = anchorAudioS - gapS;
    this.anchor = { songS: from, audioS };
    for (const event of resumeHeld ? held : []) {
      this.sound(
        { ...event, durationMs: (event.atS + holdS(event) - from) * 1000 },
        audioS,
        ((from - event.atS) * 1000) / speed
      );
    }
    return true;
  }

  pause(): void {
    if (this.anchor === null) return;
    this.pausedAtS = this.position();
    this.halt();
  }

  /** Moves to `toS`, kept inside the part played, playing on from there if it was playing; answers as play does. */
  seek(toS: number): boolean {
    const to = clamp(toS, this.startS, this.endS);
    if (this.anchor === null) {
      this.pausedAtS = to;
      return true;
    }
    this.halt();
    this.pausedAtS = to;
    return this.play(to);
  }

  /**
   * Plays on as `shape` says, from where it is: a part that no longer holds where it is plays from
   * the part's start. Answers as play does while it plays, true while it is paused.
   */
  reshape(shape: ListenShape): boolean {
    if (sameShape(shape, this.shape)) return true;
    const playing = this.anchor !== null;
    const at = this.position();
    this.halt();
    this.shape = shape;
    const startS = this.startS;
    const inside = at >= startS - EDGE_S && at < this.endS - EDGE_S;
    this.pausedAtS = inside ? Math.max(at, startS) : startS;
    return playing ? this.play() : true;
  }

  /** Stops, and waits at the start of the part played. */
  stop(): void {
    this.halt();
    this.pausedAtS = this.startS;
  }

  /** Stops, and waits at the end of the part played: play then starts it again from its start. */
  finish(): void {
    this.halt();
    this.pausedAtS = this.endS;
  }

  /**
   * Stops handing notes to the audio clock from `atAudioS` on: those handed over for then or later
   * are taken back, while what starts before it, and what sounds, rings on. For a caller keeping a
   * clock of its own (a VSRG run, ADR-0026) that plays on from that moment itself, with
   * playAt(..., { held: false }), or that lets a song's last notes ring out at its end.
   */
  retractFrom(atAudioS: number): void {
    if (this.anchor === null) return;
    this.pausedAtS = this.position();
    this.anchor = null;
    this.run = null;
    this.transport.stop();
    this.audio.retract(atAudioS);
  }

  /**
   * The run reached its end: a part that loops starts again, anything else is finished, and waits
   * at its end.
   */
  private ended(): void {
    this.anchor = null;
    this.run = null;
    if (this.shape.loop && this.play(this.startS)) return;
    this.pausedAtS = this.endS;
    this.onFinished();
  }

  /** Sounds `event` at `at` on the audio clock, a held note held as long as the speed makes it. */
  private sound(event: PlannedEvent, at: number, skipMs?: number): void {
    const timed =
      event.kind === 'press' && event.durationMs !== undefined && this.shape.speed !== 1
        ? { ...event, durationMs: event.durationMs / this.shape.speed }
        : event;
    this.audio.sound(timed, this.tracks[event.trackIndex], at, skipMs);
  }

  /** The index of the first note at or after `seconds`; the count of notes when there is none. */
  private firstAtOrAfter(seconds: number): number {
    let low = 0;
    let high = this.events.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.events[middle].atS < seconds) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /** The transport never touches audio, so what it committed is taken back here (ADR-0006). */
  private halt(): void {
    if (this.anchor === null) return;
    this.anchor = null;
    this.run = null;
    this.transport.stop();
    this.audio.silence();
  }
}
