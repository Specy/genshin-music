/**
 * THE VSRG PLAYER'S PERSONAL BESTS: for each chart played to its end, the best run on this device,
 * and whether any run of it was a full combo (no miss) or all perfect (nothing under Perfect). The
 * song list shows them on each row, and the results panel says when a run beats them.
 *
 * A chart is named by where it came from (`vsrgChartId`): a saved chart by its song's ID, a chart
 * made on the spot from a library song by that song, the level and the lane count (the player makes
 * those with one fixed seed, so the same three give the same chart). A best also keeps the chart's
 * FINGERPRINT (`vsrgChartFingerprint`), and is shown only while the chart still matches it: a chart
 * edited since, or a song whose notes changed under its made chart, starts over instead of showing
 * a grade earned on something else.
 *
 * Kept in localStorage, on this device only, like the other per-device conveniences: they are not
 * in a backup and do not follow the account.
 */
import { SvelteMap } from 'svelte/reactivity';
import { APP_NAME } from '$core/legacyConfig';
import type { VsrgSong } from '$core/Songs/VsrgSong.svelte';
import type { ChartLevel } from '$core/Songs/vsrgRating';
import { vsrgAccuracy, vsrgGrade, type VsrgGrade, type VsrgHitTally } from '$stores/vsrgGrade';

export interface VsrgBest {
  readonly fingerprint: string;
  readonly grade: VsrgGrade;
  /** 0 to 1, as vsrgAccuracy gives it. */
  readonly accuracy: number;
  readonly score: number;
  readonly maxCombo: number;
  /** Some run of this chart had no miss. */
  readonly fullCombo: boolean;
  /** Some run of this chart had nothing under Perfect. */
  readonly allPerfect: boolean;
  /** When the best run was played (ms since the epoch). */
  readonly at: number;
}

/** A finished run's score as the store keeps it. */
export type VsrgRunTally = VsrgHitTally & { readonly score: number; readonly maxCombo: number };

/** Where a chart comes from: a saved chart, or one made from a library song. */
export type VsrgChartSource =
  | { readonly kind: 'saved'; readonly songId: string }
  | {
      readonly kind: 'made';
      readonly songId: string;
      readonly level: ChartLevel;
      readonly keys: number;
    };

const STORAGE_KEY = `${APP_NAME}_VsrgBests`;

export function vsrgChartId(source: VsrgChartSource): string {
  return source.kind === 'saved'
    ? `saved:${source.songId}`
    : `made:${source.songId}:${source.level}:${source.keys}`;
}

/** What a chart is, short: its lanes, how many notes, and when the last one ends. */
export function vsrgChartFingerprint(song: VsrgSong): string {
  const notes = song.tracks.reduce((sum, track) => sum + track.hitObjects.length, 0);
  return `${song.keys}:${notes}:${Math.round(song.getHighestHitObjectEnd())}`;
}

/** Whether `run` beats `best`: more accurate, or as accurate with the higher score. */
function beats(run: { accuracy: number; score: number }, best: VsrgBest): boolean {
  if (run.accuracy !== best.accuracy) return run.accuracy > best.accuracy;
  return run.score > best.score;
}

function isBest(value: unknown): value is VsrgBest {
  if (typeof value !== 'object' || value === null) return false;
  const best = value as Record<string, unknown>;
  return (
    typeof best.fingerprint === 'string' &&
    typeof best.grade === 'string' &&
    typeof best.accuracy === 'number' &&
    typeof best.score === 'number' &&
    typeof best.maxCombo === 'number' &&
    typeof best.fullCombo === 'boolean' &&
    typeof best.allPerfect === 'boolean' &&
    typeof best.at === 'number'
  );
}

class VsrgBestsStore {
  /** Reactive, so a row showing a best redraws as a run sets a new one. */
  private bests = new SvelteMap<string, VsrgBest>();

  // Read once, as the store is made in the browser (never during prerendering, which has no
  // storage). NOT on the first get(): the song rows read bests inside $derived, and filling the
  // map there would be a state write inside a derived, which Svelte refuses.
  constructor() {
    this.load();
  }

  private load(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
      if (typeof stored !== 'object' || stored === null) return;
      for (const [id, best] of Object.entries(stored)) {
        if (isBest(best)) this.bests.set(id, best);
      }
    } catch (error) {
      console.warn('vsrg: the personal bests could not be read', error);
    }
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(this.bests)));
    } catch (error) {
      console.warn('vsrg: the personal bests could not be saved', error);
    }
  }

  /** The best of a chart as it is now: null when it has none, or only one of an earlier version. */
  get(id: string, fingerprint: string): VsrgBest | null {
    const best = this.bests.get(id);
    return best !== undefined && best.fingerprint === fingerprint ? best : null;
  }

  /**
   * Keeps a finished run. Answers whether it is the chart's new best: its first run counts as one
   * only when there was nothing to beat (a first run is a best, but not news), so the results say
   * "New best" only when an earlier run was beaten.
   */
  record(id: string, fingerprint: string, run: VsrgRunTally): { newBest: boolean } {
    const previous = this.get(id, fingerprint);
    const accuracy = vsrgAccuracy(run);
    const fullCombo = run.miss === 0;
    const allPerfect = fullCombo && run.bad === 0 && run.good === 0 && run.great === 0;
    const better = previous === null || beats({ accuracy, score: run.score }, previous);
    const best: VsrgBest = better
      ? {
          fingerprint,
          grade: vsrgGrade(run),
          accuracy,
          score: run.score,
          maxCombo: run.maxCombo,
          fullCombo: fullCombo || (previous?.fullCombo ?? false),
          allPerfect: allPerfect || (previous?.allPerfect ?? false),
          at: Date.now(),
        }
      : {
          ...previous,
          fullCombo: previous.fullCombo || fullCombo,
          allPerfect: previous.allPerfect || allPerfect,
        };
    this.bests.set(id, best);
    this.save();
    return { newBest: better && previous !== null };
  }
}

export const vsrgBestsStore = new VsrgBestsStore();
