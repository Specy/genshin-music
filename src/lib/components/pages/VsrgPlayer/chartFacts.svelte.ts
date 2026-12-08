/**
 * What the VSRG Player's song list shows of each song. Of a saved chart: its level (the derived 1-10
 * Rating, vsrgRating.ts), its lanes, its length, and the fingerprint its personal best is matched
 * against (VsrgBestsStore). Of a library song, which is played through a chart made from it
 * (madeChart.ts): only the fingerprint its made charts' bests are matched against, a short sum of
 * the song as stored, since what the made chart is follows from the song (and one fixed seed).
 * A row only knows a song's ID and name, so the song is read from the database
 * and worked out once a row asks, one song after another with a pause between two, so that opening
 * a folder of charts never holds the panel. Kept for the session, by ID, and worked out again for a
 * song saved since: the songs store hands the rows a new storable for a song saved again, which is
 * what `checked` tells apart (as songFacts.svelte.ts does for the library filters).
 */
import { SvelteMap } from 'svelte/reactivity';
import type { SongStorable } from '$core/Songs/Song.svelte';
import { VsrgSong } from '$core/Songs/VsrgSong.svelte';
import { rateChart } from '$core/Songs/vsrgRating';
import { songService } from '$core/Services/SongService';
import { vsrgChartFingerprint } from '$stores/VsrgBestsStore.svelte';

export type ChartFacts =
  | {
      readonly kind: 'chart';
      /** The Rating, 1 to 10. */
      readonly rating: number;
      readonly keys: number;
      /** When the last note ends. */
      readonly lengthMs: number;
      readonly fingerprint: string;
    }
  | { readonly kind: 'song'; readonly fingerprint: string };

const known = new SvelteMap<string, ChartFacts | null>();

/** A short sum of a song as stored (FNV-1a): what a made chart's best is matched against. */
export function storedSongSum(stored: unknown): string {
  const text = JSON.stringify(stored);
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at++) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `song:${text.length}:${hash.toString(36)}`;
}

let checked = new WeakSet<SongStorable>();
const waiting: SongStorable[] = [];
let working = false;

/** A chart's facts: undefined while not worked out yet, null for one that could not be read. */
export function chartFactsOf(id: string | null): ChartFacts | null | undefined {
  return id === null ? null : known.get(id);
}

const PLAYABLE_TYPES: ReadonlySet<string> = new Set(['vsrg', 'composed', 'recorded']);

/** Asks for a song's facts, worked out soon unless they are already as the song is now. */
export function wantChartFacts(song: SongStorable): void {
  if (song.id === null || !PLAYABLE_TYPES.has(song.type)) return;
  if (checked.has(song) || waiting.includes(song)) return;
  waiting.push(song);
  void workThrough();
}

async function workThrough(): Promise<void> {
  if (working) return;
  working = true;
  try {
    while (waiting.length > 0) {
      const song = waiting.shift()!;
      const id = song.id!;
      try {
        const stored = await songService.getSongById(id);
        if (stored === null) known.delete(id);
        else if (stored.type !== 'vsrg') {
          known.set(id, { kind: 'song', fingerprint: storedSongSum(stored) });
        } else {
          const chart = songService.parseSong(stored);
          known.set(
            id,
            chart instanceof VsrgSong
              ? {
                  kind: 'chart',
                  rating: rateChart(chart),
                  keys: chart.keys,
                  lengthMs: chart.getHighestHitObjectEnd(),
                  fingerprint: vsrgChartFingerprint(chart),
                }
              : null
          );
        }
      } catch (error) {
        console.warn('vsrg: the facts of a chart were not worked out', error);
        known.set(id, null);
      }
      checked.add(song);
      await new Promise((next) => setTimeout(next, 0));
    }
  } finally {
    working = false;
  }
}

/** Forgets every chart's facts (tests). */
export function forgetChartFacts(): void {
  known.clear();
  checked = new WeakSet();
  waiting.length = 0;
}

/** A length as the lane games print it: minutes and two-digit seconds (1:05). */
export function formatChartLength(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** A Rating as the rows print it: one decimal, none when it is whole (4, 4.5). */
export function formatChartLevel(rating: number): string {
  return String(Math.round(rating * 10) / 10);
}
