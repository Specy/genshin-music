import { timedNotes } from './facts.ts';
import type { SongFile } from './schema.ts';

export const COMPLEXITY_LEVELS = [1, 2, 3, 4, 5] as const;
export type ComplexityLevel = (typeof COMPLEXITY_LEVELS)[number];

export type Complexity = {
  level: ComplexityLevel;
  /** The measure the level is read from: presses per second at the song's busy pace. */
  pressRate: number;
};

/**
 * Notes closer than this to the first note of a group are pressed together. The app groups the
 * notes of a Chunk with the same window (SIMULTANEOUS_NOTE_THRESHOLD_MS).
 */
export const CHUNK_WINDOW_MS = 50;
/** How long a stretch of the song the pace is measured over. */
export const PACE_WINDOW_MS = 4000;
/** How far apart the stretches start: every half second of the song, so stretches overlap. */
export const PACE_STEP_MS = 500;
/** The most stretches one song is cut into; a longer song has its stretches start further apart. */
const MAX_STRETCHES = 100_000;
/** Which stretch stands for the song's busy pace: the one busier than 85% of the song's time. */
export const PACE_PERCENTILE = 0.85;
/** What each note beyond the first adds to a Chunk: a chord is one press, but a harder one. */
export const CHORD_NOTE_WEIGHT = 0.5;
/** The press rates at which a song moves up a level, from level 1 to 2 up to level 4 to 5. */
export const LEVEL_EDGES = [1.5, 3, 4.5, 6] as const;

/**
 * Complexity: how hard a song is to learn and play, from 1 to 5, worked out from its notes alone.
 *
 * A SIMPLE FIRST MEASURE, to be replaced. The owner means to work out a fuller one later (decided on
 * 30 November 2026), so nothing should be built on these numbers. Every constant above is a first
 * guess, and since Complexity is derived and never stored, changing the measure re-grades every
 * song at once.
 *
 * The measure is the song's sustained busy pace. Its notes are grouped into Chunks the way the
 * player groups them (notes within 50 ms of a Chunk's first note sound together), and a Chunk
 * counts as one press, plus half a press for each further note in it, since a chord takes one
 * movement but more fingers. The song, from its first note to its last, is cut into four-second
 * stretches, one starting every half second; the presses in each are counted as a rate per second,
 * and the song's pace is the rate higher than that of 85% of the stretches.
 * A level is read off that pace: up to 1.5 presses a second is 1, up to 3 is 2, up to 4.5 is 3, up
 * to 6 is 4, and faster is 5. Every note of every track counts.
 *
 * Why the pace and why these choices:
 * - On these keyboards the hand, not the reading, is what fails first: a melody at three notes a
 *   second is easy to learn and hard to keep up at seven. The pace is also what a person feels
 *   when listening, so the level should rarely surprise.
 * - A percentile rather than the busiest stretch, so that one fast flourish does not make a calm
 *   song look hard; and rather than the average, so that long rests do not make a hard song look
 *   easy. Stretches are placed by time, not at notes, so a busy part counts for as long as it
 *   lasts and not for how many notes it has.
 * - Four seconds is a phrase or two at common tempos: long enough that a single run is not taken
 *   for the song's pace, short enough to find the song's busiest part. A song or a burst shorter
 *   than that counts as spread over four seconds, since a short burst is easier to learn than a
 *   pace held throughout.
 * - It is not the chart Rating (1 to 10), which is about Lanes and the strain on each finger in a
 *   rhythm game. A song has no Lanes, so that model does not apply to it; for a chart, a press here
 *   is a Hit Object and a chord is several Lanes at once.
 *
 * Left out on purpose, for the owner to weigh: the song's length (longer songs take longer to
 * learn), how many different keys it uses, and held notes. Each could be added as a second term,
 * at the cost of a number that is harder to explain.
 */
export function complexity(song: SongFile): Complexity {
  const pressRate = busyPressRate(song);
  const below = LEVEL_EDGES.filter((edge) => pressRate > edge).length;
  return { level: COMPLEXITY_LEVELS[below] ?? 5, pressRate };
}

/** The pace Complexity is read from, in presses per second. */
export function busyPressRate(song: SongFile): number {
  const notes = timedNotes(song).sort((a, b) => a.timeMs - b.timeMs);
  const chunks: { timeMs: number; weight: number }[] = [];
  let next = 0;
  while (next < notes.length) {
    const head = notes[next];
    if (head === undefined) break;
    const keys = new Set<number>();
    for (
      let note = notes[next];
      note !== undefined && note.timeMs - head.timeMs < CHUNK_WINDOW_MS;
      note = notes[++next]
    ) {
      keys.add(note.key);
    }
    chunks.push({ timeMs: head.timeMs, weight: 1 + CHORD_NOTE_WEIGHT * (keys.size - 1) });
  }
  const first = chunks[0];
  const last = chunks[chunks.length - 1];
  if (first === undefined || last === undefined) return 0;
  const span = last.timeMs - first.timeMs;
  const step = Math.max(PACE_STEP_MS, span / MAX_STRETCHES);
  const rates: number[] = [];
  let from = 0;
  let to = 0;
  let weight = 0;
  for (let start = first.timeMs; start <= last.timeMs; start += step) {
    for (
      let chunk = chunks[to];
      chunk !== undefined && chunk.timeMs < start + PACE_WINDOW_MS;
      chunk = chunks[++to]
    ) {
      weight += chunk.weight;
    }
    for (
      let chunk = chunks[from];
      chunk !== undefined && chunk.timeMs < start;
      chunk = chunks[++from]
    ) {
      weight -= chunk.weight;
    }
    rates.push(weight / (PACE_WINDOW_MS / 1000));
  }
  rates.sort((a, b) => a - b);
  return rates[Math.ceil(PACE_PERCENTILE * rates.length) - 1] ?? 0;
}
