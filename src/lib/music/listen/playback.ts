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

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** How long a press holds its note, in seconds; 0 for a hit. */
const holdS = (event: PlannedEvent) =>
  event.kind === 'press' ? (event.durationMs ?? 0) / 1000 : 0;

/**
 * One song's playback: play from any point, pause, seek and stop, with where it is read off the
 * audio clock. Made once the song's instruments are loaded (ListenAudio.load), since how long the
 * song lasts counts how long its last notes ring.
 */
export class ListenPlayback {
  /** Seconds, from the song's start to the end of the last note's sound. */
  readonly durationS: number;
  readonly tracks: readonly PlannedTrack[];
  private readonly events: readonly PlannedEvent[];
  /**
   * What the transport runs over: the notes, then the song's end, so that a run from a point where
   * only held notes are left has an event to start from and ends when they have sounded.
   */
  private readonly timeline: PlayerTimeline;
  private readonly audio: ListenAudio;
  private readonly transport: PlayerTransport;
  /** Which second of the song sounds at which time of the audio clock, while it plays. */
  private anchor: { readonly songS: number; readonly audioS: number } | null = null;
  private pausedAtS = 0;

  constructor(
    plan: ListenPlan,
    audio: ListenAudio,
    onFinished: () => void,
    timer?: TransportTimer
  ) {
    this.audio = audio;
    this.tracks = plan.tracks;
    this.events = plan.events;
    this.durationS = this.events.reduce(
      (end, event) =>
        Math.max(
          end,
          event.atS + Math.max(holdS(event), audio.lengthS(event, this.tracks[event.trackIndex]))
        ),
      0
    );
    this.timeline = {
      events: [...this.events, { atS: this.durationS }],
      finishS: this.durationS,
    };
    this.transport = new PlayerTransport(
      audio,
      {
        commitEvent: (index, at) => {
          // The song's end, after its notes, sounds nothing.
          if (index >= this.events.length) return;
          const event = this.events[index];
          this.audio.sound(event, this.tracks[event.trackIndex], at);
        },
        onSounding: () => {},
        onFinished: () => {
          this.anchor = null;
          this.pausedAtS = 0;
          onFinished();
        },
      },
      timer
    );
  }

  get playing(): boolean {
    return this.anchor !== null;
  }

  /** Where the song is, in seconds. */
  position(): number {
    if (this.anchor === null) return this.pausedAtS;
    const { songS, audioS } = this.anchor;
    return clamp(songS + this.audio.now() - audioS, songS, this.durationS);
  }

  /**
   * Plays from `fromS`, by default where it was paused. Answers false, playing nothing, when
   * nothing is left to sound from there: no note starts at or after it and no held note is still
   * held there, as at the very end.
   */
  play(fromS: number = this.pausedAtS): boolean {
    if (this.anchor !== null) return true;
    const from = clamp(fromS, 0, this.durationS);
    if (from >= this.durationS) return false;
    const ahead = this.events.findIndex((event) => event.atS >= from);
    // Held notes that began before `from` and still sound there come in where the playhead is, as
    // the Player resumes them: the nearest earlier note of each key is the one being heard.
    const held: PlannedEvent[] = [];
    const seen = new Set<string>();
    for (let index = (ahead === -1 ? this.events.length : ahead) - 1; index >= 0; index--) {
      const event = this.events[index];
      const key = `${event.trackIndex}:${event.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (event.atS + holdS(event) > from && event.kind === 'press') held.push(event);
    }
    if (ahead === -1 && held.length === 0) return false;
    // The end stands after every note, so some event of the timeline is at or after `from`.
    const fromIndex = ahead === -1 ? this.events.length : ahead;
    // The silence before the first note heard is kept, so that a seek lands where it was dragged.
    const gapS = this.timeline.events[fromIndex].atS - from;
    this.transport.anchor(this.timeline, fromIndex, START_MARGIN_S + gapS);
    const anchorAudioS = this.transport.anchorAudioTime;
    if (anchorAudioS === null) return false;
    const audioS = anchorAudioS - gapS;
    this.anchor = { songS: from, audioS };
    for (const event of held) {
      this.audio.sound(
        { ...event, durationMs: (event.atS + holdS(event) - from) * 1000 },
        this.tracks[event.trackIndex],
        audioS,
        (from - event.atS) * 1000
      );
    }
    return true;
  }
  pause(): void {
    if (this.anchor === null) return;
    this.pausedAtS = this.position();
    this.halt();
  }

  /** Moves to `toS`, playing on from there if it was playing; answers as play does. */
  seek(toS: number): boolean {
    const to = clamp(toS, 0, this.durationS);
    if (this.anchor === null) {
      this.pausedAtS = to;
      return true;
    }
    this.halt();
    this.pausedAtS = to;
    return this.play(to);
  }

  stop(): void {
    this.halt();
    this.pausedAtS = 0;
  }

  /** The transport never touches audio, so what it committed is taken back here (ADR-0006). */
  private halt(): void {
    if (this.anchor === null) return;
    this.anchor = null;
    this.transport.stop();
    this.audio.silence();
  }
}
