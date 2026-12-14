/**
 * A VSRG run's sound on the audio clock (ADR-0026): the VSRG Player's and the VSRG Composer's
 * background song, and the Composer's chart sounds while it plays, committed ahead on the clock the
 * run is read off (AudioRunClock) instead of fired from the frame loop. What a person presses still
 * sounds at once, on the page's own instruments; nothing here touches it.
 *
 * The background song is a listen (ListenPlayback): planned by the audio export's planner and
 * handed to the clock by the Player's transport, so it sounds as the Player and an export play it.
 * The chart's sounds go through a PlayerTransport of their own, which is resynced whenever the
 * chart changes under it, as the Composer's transport is (ADR-0006).
 */
import type { RecordedSong } from '$core/Songs/RecordedSong';
import type { VsrgHitObject } from '$core/Songs/VsrgSong.svelte';
import { AudioProvider } from '$lib/providers/AudioProvider';
import { appListenAudio } from '$lib/music/listen/appAudio';
import {
  ListenPlayback,
  planListen,
  type ListenAudio,
  type ListenShape,
} from '$lib/music/listen/playback';
import { AudioRunClock, contextRunAudioSource, type RunAudioSource } from './AudioRunClock';
import type { TransportTimer } from './ComposerTransport';
import { PlayerTransport, type PlayerTimeline } from './PlayerTransport';

/** How far ahead of the press a run begins, so its first notes are committed in time. */
const START_MARGIN_S = 0.1;
/**
 * How far ahead a run already going picks up again after a change of speed, of the layers heard or
 * of the chart: just enough that what is committed lands in the future. What was committed before
 * that moment is left to sound as it was, and only what comes from it on is taken back and
 * committed again, so that no note is lost in between nor sounded twice.
 */
const RESYNC_MARGIN_S = 0.02;

/** The chart's sounds while the VSRG Composer plays, on the page's own instruments. */
export interface VsrgChartSounds {
  /** The chart's tracks as they are now; read at each start and each change. */
  tracks(): readonly { readonly hitObjects: readonly VsrgHitObject[] }[];
  /** Sounds note `id` of track `trackIndex` at `atAudioS`, held `holdMs` when given. */
  sound(trackIndex: number, id: number, atAudioS: number, holdMs: number | undefined): void;
  /**
   * Takes back what was handed to the clock to start at or after `fromS` and has not started; what
   * starts before it, and what sounds, rings on.
   */
  retract(fromS: number): void;
  /** Takes back what has not started and lets go of what sounds. */
  silence(): void;
}

export interface VsrgRunAudioInputs {
  /** The background song's instruments; the App's own when left out. */
  readonly audio?: ListenAudio;
  /** The audio clock; the shared context's when left out. */
  readonly source?: RunAudioSource;
  /** The transports' wake timer; theirs when left out. */
  readonly timer?: TransportTimer;
  /** The chart's sounds, for a page that plays them (the VSRG Composer). */
  readonly chart?: VsrgChartSounds;
  /** The audio clock was replaced under a run going, which stopped where it was. */
  readonly onInterrupted?: () => void;
}

/** One note of the chart, where it sounds on the run. */
interface ChartEvent {
  readonly atMs: number;
  readonly trackIndex: number;
  readonly id: number;
  readonly holdMs: number | undefined;
  readonly hitObject: VsrgHitObject;
}

export class VsrgRunAudio {
  /** Where the run is; the renderers draw and judge at its positionMs(). */
  readonly clock: AudioRunClock;
  private readonly audio: ListenAudio;
  private readonly timer: TransportTimer | undefined;
  private readonly chart: VsrgChartSounds | null;
  private readonly chartTransport: PlayerTransport | null;
  private readonly onInterrupted: (() => void) | undefined;
  private readonly offTeardown: () => void;
  private playback: ListenPlayback | null = null;
  /** Counts the background songs asked for: a load overtaken by a later one changes nothing. */
  private loads = 0;
  private offsetMs = 0;
  private layers: readonly number[] | null = null;
  private chartEvents: readonly ChartEvent[] = [];
  /** The hit objects the person tapped in while it plays, which sounded at the tap already. */
  private tapped = new WeakSet<VsrgHitObject>();
  /** Where a seek made while running goes on from, until it is carried out. */
  private pendingSeekMs: number | null = null;
  private disposed = false;

  constructor(inputs: VsrgRunAudioInputs = {}) {
    this.audio = inputs.audio ?? appListenAudio();
    this.clock = new AudioRunClock(
      inputs.source ?? contextRunAudioSource(() => AudioProvider.getAudioContext())
    );
    this.timer = inputs.timer;
    this.chart = inputs.chart ?? null;
    this.onInterrupted = inputs.onInterrupted;
    this.chartTransport =
      this.chart === null
        ? null
        : new PlayerTransport(
            { now: () => this.clock.audioNow() },
            {
              commitEvent: (index, at) => this.soundChartEvent(index, at),
              onSounding: () => {},
              onFinished: () => {},
            },
            this.timer
          );
    this.offTeardown = this.audio.onTeardown(() => {
      if (!this.running) return;
      this.pause();
      this.onInterrupted?.();
    });
  }

  /** Whether the run goes: started and not paused or stopped since. */
  get running(): boolean {
    return this.clock.isRunning || this.pendingSeekMs !== null;
  }

  /**
   * Where the run is, in ms, as it is heard at `atMs` on the performance.now() timeline (now when
   * left out): a frame passes its own time (AudioRunClock.positionMs).
   */
  positionMs(atMs?: number): number {
    return this.clock.positionMs(atMs);
  }

  /**
   * When a note at `ms` of the run should sound, on the audio clock, while that is still ahead and
   * the run goes; null once it has passed. A hit pressed before its note's time is sounded there,
   * exactly on the beat; one pressed after it sounds at once (ADR-0026).
   */
  aheadAudioTime(ms: number): number | null {
    if (!this.clock.isRunning) return null;
    const at = this.clock.audioTimeOf(ms);
    return at > this.clock.audioNow() ? at : null;
  }

  /**
   * The song played under the chart, or none. Loads its instruments, and answers whether they all
   * loaded; a song asked for after this one, or the run let go, makes it answer false and play
   * nothing. A run going picks the song up where it is.
   */
  async setBackground(song: RecordedSong | null): Promise<boolean> {
    const load = ++this.loads;
    this.playback?.stop();
    this.playback = null;
    if (song === null) return true;
    const plan = planListen(song);
    const current = () => load === this.loads && !this.disposed;
    const loaded = await this.audio.load(plan.tracks, current);
    if (!current()) return false;
    this.playback = new ListenPlayback(plan, this.audio, () => {}, this.timer, this.shape());
    if (this.clock.isRunning) this.resumeBackground();
    return loaded;
  }

  /**
   * How much earlier than the chart the background song plays, in ms (the VSRG Player's song
   * offset): its second `s` sounds at the run's `s * 1000 - offsetMs`.
   */
  setOffset(offsetMs: number): void {
    if (offsetMs === this.offsetMs) return;
    this.offsetMs = offsetMs;
    if (this.clock.isRunning) this.resumeBackground();
  }

  /** The background song's tracks heard, by index; null for all of them. */
  setLayers(layers: readonly number[] | null): void {
    if (sameLayers(layers, this.layers)) return;
    this.layers = layers;
    if (this.clock.isRunning) this.resumeBackground();
    else this.playback?.reshape(this.shape());
  }

  /**
   * How fast the run goes, 1 being the chart's own pace (the VSRG Composer's tempo). A run going
   * changes speed just ahead (resyncAt), the notes committed before then sounding as they were.
   */
  setSpeed(speed: number): void {
    if (speed === this.clock.speed || !(speed > 0)) return;
    if (!this.clock.isRunning) {
      this.clock.setSpeed(speed);
      this.playback?.reshape(this.shape());
      return;
    }
    const at = this.resyncAt();
    this.clock.setSpeed(speed, at);
    this.resumeBackground(at);
    this.resumeChart(at);
  }

  /** Runs from `ms` of the chart; a negative `ms` is before it starts, as in a count-in. */
  start(ms: number): void {
    if (this.disposed) return;
    this.pendingSeekMs = null;
    this.halt();
    this.tapped = new WeakSet();
    void this.audio.start();
    const at = this.clock.audioNow() + START_MARGIN_S;
    this.clock.anchor(ms, at);
    this.playback?.playAt((ms + this.offsetMs) / 1000, at);
    this.anchorChart(ms);
  }

  /** Stops where it is heard, and answers where that is. */
  pause(): number {
    const pending = this.pendingSeekMs;
    this.pendingSeekMs = null;
    const at = pending ?? this.clock.pause();
    this.clock.stopAt(at);
    this.halt();
    return at;
  }

  /** Stops, standing at `ms`. */
  stop(ms: number = this.clock.positionMs()): void {
    this.pendingSeekMs = null;
    this.clock.stopAt(ms);
    this.halt();
  }

  /**
   * The run reached its end at `ms`: it stops there, and what was committed for later is taken
   * back, while what sounds rings out, as the last notes of a song do (stop() would cut them).
   */
  finish(ms: number): void {
    this.pendingSeekMs = null;
    const now = this.clock.audioNow();
    this.clock.stopAt(ms);
    this.chartTransport?.stop();
    this.chart?.retract(now);
    this.playback?.retractFrom(now);
  }

  /**
   * Moves to `ms`. A run going goes on from there; seeks made in one task are carried out once, at
   * its end, and a pointer's or a wheel's come at most once a frame (the browser aligns them), so a
   * dragged timeline starts the run again at most once a frame, never playing what it skipped.
   */
  seek(ms: number): void {
    if (!this.running) {
      this.clock.stopAt(ms);
      return;
    }
    const queued = this.pendingSeekMs !== null;
    this.pendingSeekMs = ms;
    this.clock.stopAt(ms);
    if (queued) return;
    queueMicrotask(() => {
      const to = this.pendingSeekMs;
      if (to === null) return;
      this.start(to);
    });
  }

  /**
   * The chart changed: what was committed of it and has not started is taken back, and it is
   * committed again from where the run is. What sounds rings on.
   */
  chartChanged(): void {
    if (this.clock.isRunning) this.resumeChart();
  }

  /** A hit object the person tapped in while it plays: it sounded then, and is not sounded again. */
  markSounded(hitObject: VsrgHitObject): void {
    this.tapped.add(hitObject);
  }

  /** Stops, and lets the background song's instruments go. */
  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.loads++;
    this.playback = null;
    this.offTeardown();
    this.audio.release();
  }

  private shape(): ListenShape {
    return { speed: this.clock.speed, fromS: 0, toS: null, loop: false, layers: this.layers };
  }

  /** Everything committed is taken back, and what sounds is let go. */
  private halt(): void {
    this.chartTransport?.stop();
    this.chart?.silence();
    this.playback?.stop();
  }

  /** Where a change to a run going takes effect, on the audio clock: see RESYNC_MARGIN_S. */
  private resyncAt(): number {
    return this.clock.audioNow() + RESYNC_MARGIN_S;
  }

  /**
   * The background song, played again as it is now set from `at` (resyncAt) on: what it committed
   * from then on is taken back and committed again, and what comes before it, or sounds, rings on.
   * A song that was not playing (loaded while the run goes) comes in with its held notes too.
   */
  private resumeBackground(at: number = this.resyncAt()): void {
    const playback = this.playback;
    if (playback === null) return;
    const wasPlaying = playback.playing;
    playback.retractFrom(at);
    playback.reshape(this.shape());
    playback.playAt((this.clock.msAt(at) + this.offsetMs) / 1000, at, { held: !wasPlaying });
  }

  /**
   * The chart, committed again as it is now from `at` (resyncAt) on: what was committed from then on
   * is taken back, and what comes before it, or sounds, rings on.
   */
  private resumeChart(at: number = this.resyncAt()): void {
    if (this.chart === null || this.chartTransport === null) return;
    this.chartTransport.stop();
    this.chart.retract(at);
    this.anchorChart(this.clock.msAt(at));
  }

  /** Commits the chart's notes from `fromMs` on, on the run's grid. */
  private anchorChart(fromMs: number): void {
    const chart = this.chart;
    const transport = this.chartTransport;
    if (chart === null || transport === null) return;
    const events: ChartEvent[] = [];
    chart.tracks().forEach((track, trackIndex) => {
      for (const hitObject of track.hitObjects) {
        const holdMs = hitObject.isHeld ? hitObject.holdDuration : undefined;
        for (const id of hitObject.notes) {
          events.push({ atMs: hitObject.timestamp, trackIndex, id, holdMs, hitObject });
        }
      }
    });
    events.sort((a, b) => a.atMs - b.atMs);
    this.chartEvents = events;
    const from = events.findIndex((event) => event.atMs >= fromMs);
    if (from === -1) return;
    const speed = this.clock.speed;
    const timeline: PlayerTimeline = {
      events: events.map((event) => ({ atS: event.atMs / 1000 / speed })),
      finishS: events[events.length - 1].atMs / 1000 / speed,
    };
    transport.anchorAt(timeline, from, this.clock.audioTimeOf(events[from].atMs));
  }

  private soundChartEvent(index: number, at: number): void {
    const event = this.chartEvents[index];
    if (event === undefined || this.chart === null || this.tapped.has(event.hitObject)) return;
    const holdMs = event.holdMs === undefined ? undefined : event.holdMs / this.clock.speed;
    this.chart.sound(event.trackIndex, event.id, at, holdMs);
  }
}

/**
 * The background song's tracks heard, for a chart whose modifiers mute some of its `count` tracks:
 * null when none is muted, which plays them all.
 */
export function unmutedLayers(
  modifiers: readonly { readonly muted?: boolean }[],
  count: number
): number[] | null {
  const layers: number[] = [];
  for (let index = 0; index < count; index++) {
    if (!modifiers[index]?.muted) layers.push(index);
  }
  return layers.length === count ? null : layers;
}

function sameLayers(a: readonly number[] | null, b: readonly number[] | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.length !== b.length) return false;
  return a.every((layer, index) => layer === b[index]);
}
