/**
 * The Complexity and length of the person's own songs, and whether each fits one keyboard, for the
 * Songs panel's filters by them
 * (src/lib/components/music/library/SongFilterMenu.svelte). A song of the person's keeps neither:
 * they are worked out from the song as publishing works them out (./publishFacts.ts), only while
 * such a filter is on, one song after another, yielding in between, as the page that publishes
 * does for its list, so that a long list never holds the panel or the search. What is worked out
 * is kept for the session, and worked out again only when the song itself changed. Loaded only
 * while the music switch is on; the song format, which works them out, only once a filter needs it.
 */
import { SvelteMap } from 'svelte/reactivity';
import { songService } from '$core/Services/SongService';
import type { SongStorable } from '$core/Songs/Song.svelte';
import { FITS_ONE_KEYBOARD_FROM, type Complexity, type LengthRange } from '../contract';

/** What the filters read of a song. */
export interface SongFactsKnown {
  readonly complexity: Complexity;
  readonly length: LengthRange;
  /** Whether one person can play it whole on one instrument, as the Song Library's filter reads it. */
  readonly playable: boolean;
}

/**
 * The ranges of length, from (inclusive) to (exclusive), as the service reads the Contract's
 * LENGTH_RANGES (the stand-in restates them as standIn.ts, LENGTH_RANGE_MS), so that a song of the
 * person's falls in the range the Song Library would put it in.
 */
const LENGTH_FROM_MS: readonly (readonly [LengthRange, number])[] = [
  ['over-5-min', 300_000],
  ['3-to-5-min', 180_000],
  ['1-to-3-min', 60_000],
  ['under-1-min', 0],
];

function lengthOf(ms: number): LengthRange {
  return LENGTH_FROM_MS.find(([, from]) => ms >= from)?.[0] ?? 'under-1-min';
}

/**
 * Each song's facts by its ID, with what they were worked out from (`seen`, a short sum of the
 * song as stored): null for a song they cannot be worked out of, as a chart.
 */
const known = new SvelteMap<
  string,
  { readonly seen: string; readonly facts: SongFactsKnown | null }
>();
/** The rows' songs already checked as they are now: a song saved again is a new one here. */
let checked = new WeakSet<SongStorable>();

/** A song's facts: undefined while they are not worked out yet. */
export function factsOf(id: string | null): SongFactsKnown | null | undefined {
  return id === null ? null : known.get(id)?.facts;
}

/** A short sum of a song as stored (FNV-1a), to tell whether it changed since it was worked out. */
function sumOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at++) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length}:${hash.toString(36)}`;
}

/**
 * Works out the facts of each of `songs` not worked out as it is now, one after another with a
 * pause between two, telling `progress` how many are left. Answers what stops it: it stops at the
 * song it is on.
 */
export function workOut(
  songs: readonly SongStorable[],
  progress: (left: number) => void
): () => void {
  let stopped = false;
  const waiting = songs.filter((song) => song.id !== null && !checked.has(song));
  void (async () => {
    progress(waiting.length);
    if (waiting.length === 0) return;
    // What publishing reads a song with, loaded with the song format, once a filter needs it.
    const [{ workedOutFacts }, { publishable }] = await Promise.all([
      import('./publishFacts'),
      import('./publish.svelte'),
    ]);
    for (const [index, song] of waiting.entries()) {
      if (stopped) return;
      const id = song.id;
      if (id !== null) {
        try {
          const stored = await songService.getSongById(id);
          if (stopped) return;
          if (stored === null) known.delete(id);
          else {
            const seen = sumOf(JSON.stringify(stored));
            if (known.get(id)?.seen !== seen) {
              const worked = publishable(stored.type) ? workedOutFacts(stored) : null;
              known.set(id, {
                seen,
                facts:
                  worked === null
                    ? null
                    : {
                        complexity: worked.complexity,
                        length: lengthOf(worked.lengthMs),
                        playable: worked.keyboardFit >= FITS_ONE_KEYBOARD_FROM,
                      },
              });
            }
          }
          checked.add(song);
        } catch (error) {
          console.warn('library: the facts of a song were not worked out', error);
          known.set(id, { seen: '', facts: null });
          checked.add(song);
        }
      }
      progress(waiting.length - index - 1);
      await new Promise((next) => setTimeout(next, 0));
    }
  })();
  return () => {
    stopped = true;
  };
}

/** Forgets every song's facts: the next filter works them out again (tests). */
export function forgetFacts(): void {
  known.clear();
  checked = new WeakSet();
}

/**
 * The Songs panel's filter by Complexity, length and fitting one keyboard: the songs it keeps, of
 * the levels and the ranges chosen (any of each, the groups together), and only the playable ones
 * when that is asked. A song not worked out yet is not kept until it is, so that the list only
 * grows as the songs are worked out.
 */
export interface FactsFilterChoice {
  readonly complexity: readonly Complexity[];
  readonly lengths: readonly LengthRange[];
  readonly playable: boolean;
  readonly keep: (id: string | null) => boolean;
}

/** The filter of `complexity`, `lengths` and `playable`; null when none of them is chosen. */
export function factsFilter(
  complexity: readonly Complexity[],
  lengths: readonly LengthRange[],
  playable = false
): FactsFilterChoice | null {
  if (complexity.length === 0 && lengths.length === 0 && !playable) return null;
  return {
    complexity,
    lengths,
    playable,
    keep: (id) => {
      const facts = factsOf(id);
      if (facts === null || facts === undefined) return false;
      return (
        (complexity.length === 0 || complexity.includes(facts.complexity)) &&
        (lengths.length === 0 || lengths.includes(facts.length)) &&
        (!playable || facts.playable)
      );
    },
  };
}
