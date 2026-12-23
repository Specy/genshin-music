/**
 * Where a run is, read off the audio clock (ADR-0026): the VSRG pages' clock, in place of the
 * frame loop's added-up `Date.now()` steps. Its anchor says which millisecond of the run sounds at
 * which second of the audio clock; what is committed ahead is timed by that (audioTimeOf), and what
 * is drawn and judged is where the sound has got to on the way out of the speakers (positionMs).
 */

/** The audio clock as a run reads it. */
export interface RunAudioSource {
  /** The audio clock, in seconds: where commits are aimed (`AudioContext.currentTime`). */
  now(): number;
  /**
   * The second of the audio clock being heard at `atMs` on the performance.now() timeline (now when
   * left out), which trails now() by the output latency. A frame passes its own time, so that every
   * reading in one frame is of the same moment.
   */
  heardNow(atMs?: number): number;
}

/**
 * The second of `context`'s clock reaching the speakers now. `getOutputTimestamp` answers it at the
 * last render quantum, and the time since on `performance.now()` carries it to this moment, so it
 * moves smoothly between quanta. An engine without it, or one that answers zeros before its clock
 * runs (WebKit), is taken to be its reported latency behind. Never ahead of what is scheduled.
 */
export function heardTimeOf(context: AudioContext, performanceNow: number): number {
  const scheduled = context.currentTime;
  const stamp =
    typeof context.getOutputTimestamp === 'function' ? context.getOutputTimestamp() : undefined;
  const contextTime = stamp?.contextTime ?? 0;
  const performanceTime = stamp?.performanceTime ?? 0;
  const heard =
    contextTime > 0 && performanceTime > 0
      ? contextTime + (performanceNow - performanceTime) / 1000
      : scheduled - (context.outputLatency || context.baseLatency || 0);
  return Math.min(heard, scheduled);
}

/**
 * The shared audio context as a run reads it. The heard time never steps back while one context
 * lasts: a latency estimate that grows mid-run holds the notes still rather than pulling them up
 * the screen. A context replaced starts over, since its clock does.
 *
 * The guard also orders readings taken at different moments. A frame reads at its own timestamp,
 * which is when the frame began, so a press handled in that frame before its callback ran has
 * already read a LATER moment (presses read "now"); the frame then draws at the press's reading
 * rather than a little before it. That is a fraction of a frame, and no worse than reading the
 * clock at the callback, as frames did before they passed their time.
 */
export function contextRunAudioSource(getContext: () => AudioContext): RunAudioSource {
  let context: AudioContext | null = null;
  let last = -Infinity;
  return {
    now: () => getContext().currentTime,
    heardNow(atMs?: number) {
      const current = getContext();
      if (current !== context) {
        context = current;
        last = -Infinity;
      }
      last = Math.max(last, heardTimeOf(current, atMs ?? performance.now()));
      return last;
    },
  };
}

/**
 * A run's place on the audio clock: run milliseconds to audio seconds and back, at a speed (the
 * VSRG Composer's tempo; 2 goes through the run twice as fast). Stopped, it stands where it was
 * left. It sounds nothing and schedules nothing: the transports aim at audioTimeOf.
 */
export class AudioRunClock {
  private readonly source: RunAudioSource;
  private anchorMs = 0;
  private anchorAudioS = 0;
  private speedValue = 1;
  /**
   * The stretch before the last change of speed (setSpeed): the times before that change, heard or
   * committed, are read on it, at the speed they were committed at. Null until the speed changes
   * while running.
   */
  private before: {
    readonly anchorMs: number;
    readonly anchorAudioS: number;
    readonly speed: number;
  } | null = null;
  /** Where the run was started (anchor()): it stands there until that is heard. */
  private startMs = 0;
  private running = false;
  private stoppedAtMs = 0;

  constructor(source: RunAudioSource) {
    this.source = source;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get speed(): number {
    return this.speedValue;
  }

  /** The audio clock, in seconds, where commits are aimed. */
  audioNow(): number {
    return this.source.now();
  }

  /** Runs on from `ms`, that millisecond sounding at `atAudioS`. */
  anchor(ms: number, atAudioS: number): void {
    this.anchorMs = ms;
    this.anchorAudioS = atAudioS;
    this.before = null;
    this.startMs = ms;
    this.running = true;
  }

  /** Stops where it is heard, and answers where that is. */
  pause(): number {
    const at = this.positionMs();
    this.stopAt(at);
    return at;
  }

  /** Stops, standing at `ms`. */
  stopAt(ms: number): void {
    this.running = false;
    this.before = null;
    this.stoppedAtMs = ms;
  }

  /**
   * Changes the speed, from the audio time `atAudioS` on (the moment heard now when left out).
   * While running, the run goes on from the millisecond it reaches there at the new speed, and
   * before it at the old one, so the drawn notes neither jump nor stall. A caller that has
   * committed notes ahead gives the moment its commits are taken back from (VsrgRunAudio): those
   * before it sound as they were committed, and the time they are drawn at agrees with them.
   */
  setSpeed(speed: number, atAudioS: number = this.source.heardNow()): void {
    if (this.running) {
      const ms = this.msAt(atAudioS);
      this.before = {
        anchorMs: this.anchorMs,
        anchorAudioS: this.anchorAudioS,
        speed: this.speedValue,
      };
      this.anchorMs = ms;
      this.anchorAudioS = atAudioS;
    }
    this.speedValue = speed;
  }

  /** The second of the audio clock that millisecond `ms` of the run sounds at. */
  audioTimeOf(ms: number): number {
    const before = this.before;
    if (before !== null && ms < this.anchorMs)
      return before.anchorAudioS + (ms - before.anchorMs) / 1000 / before.speed;
    return this.anchorAudioS + (ms - this.anchorMs) / 1000 / this.speedValue;
  }

  /** The millisecond of the run sounding at `audioS`, while running; where it stands otherwise. */
  msAt(audioS: number): number {
    if (!this.running) return this.stoppedAtMs;
    const before = this.before;
    if (before !== null && audioS < this.anchorAudioS)
      return before.anchorMs + (audioS - before.anchorAudioS) * 1000 * before.speed;
    return this.anchorMs + (audioS - this.anchorAudioS) * 1000 * this.speedValue;
  }

  /**
   * Where the run is as it is heard at `atMs` on the performance.now() timeline (now when left
   * out): what the notes are drawn at, a frame passing its own time, and the presses judged
   * against, read at the press. Before its start is heard it stands at its start.
   */
  positionMs(atMs?: number): number {
    if (!this.running) return this.stoppedAtMs;
    return Math.max(this.startMs, this.msAt(this.source.heardNow(atMs)));
  }
}
