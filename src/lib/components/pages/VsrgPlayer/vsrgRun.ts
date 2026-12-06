/**
 * The VSRG Player's runs, counted (ADR-0022): one event as a run starts, and one as it ends, by
 * reaching its score or by being left (src/lib/telemetry/catalog/vsrg.ts says what each holds).
 * Never one per hit: the tallies are read once, from the score the store already keeps.
 */
import { emit, type EventExtra, type EventName } from '$lib/telemetry';
import { vsrgAccuracy, vsrgGrade, type VsrgGrade, type VsrgHitTally } from '$stores/vsrgGrade';

type Send = (name: EventName, extra?: EventExtra) => void;

/** The grades as event words (`+` is not one). */
const GRADE_WORDS: Record<VsrgGrade, string> = {
  'S+': 's-plus',
  S: 's',
  A: 'a',
  B: 'b',
  C: 'c',
  D: 'd',
  E: 'e',
  F: 'f',
};

/** What a run needs known about its chart, read once as it starts. */
export interface VsrgChartFacts {
  /** rateChart's 1-10. */
  readonly rating: number;
  readonly keys: number;
  /** When the last hit object ends, in ms: the run's length. */
  readonly durationMs: number;
}

/** A run's score as the store keeps it: the tallies and the highest combo. */
export type VsrgRunScore = VsrgHitTally & { readonly maxCombo: number };

export type VsrgQuitReason = 'stop' | 'retry' | 'replaced' | 'page';

function percentToTenth(ratio: number): number {
  return Math.round(ratio * 1000) / 10;
}

export class VsrgRunTracker {
  #chart: VsrgChartFacts | null = null;
  readonly #send: Send;

  constructor(send: Send = emit) {
    this.#send = send;
  }

  /** A run starts; detail = from where. A run still open is not quit by this: call `quit` first. */
  start(chart: VsrgChartFacts, from: 'menu' | 'retry'): void {
    this.#chart = chart;
    this.#send('vsrg.play.started', { detail: from, value: chart.rating, value2: chart.keys });
  }

  /** The run reached its end and its score shows. Once a run; nothing without one open. */
  finish(score: VsrgRunScore): void {
    const chart = this.#chart;
    if (chart === null) return;
    this.#chart = null;
    this.#send('vsrg.play.finished', {
      detail: GRADE_WORDS[vsrgGrade(score)],
      value: percentToTenth(vsrgAccuracy(score)),
      value2: score.maxCombo,
      value3: chart.rating,
    });
  }

  /** The run is left before its end, at `atMs` into it; nothing when none is open (or it finished). */
  quit(reason: VsrgQuitReason, atMs: number, score: VsrgRunScore): void {
    const chart = this.#chart;
    if (chart === null) return;
    this.#chart = null;
    const played = chart.durationMs > 0 ? Math.min(Math.max(atMs / chart.durationMs, 0), 1) : 0;
    this.#send('vsrg.play.quit', {
      detail: reason,
      value: Math.round(played * 100),
      value2: percentToTenth(vsrgAccuracy(score)),
      value3: chart.rating,
    });
  }
}
