// The Notes Fingerprint: what tells that two songs have the same notes. It is worked out from the
// notes alone, as they sound, and it is a public contract: the Song Library measures an exact copy
// on it, a Library Receipt signs it (receipt.ts), and a Last Editor records it. A change to how
// notes are timed therefore needs a new tag, with this one kept for the receipts that carry it.
import { timedNotes } from './facts.ts';
import type { SongFile } from './schema.ts';
import { sha256Base64Url } from './web.ts';

/** The tag of the fingerprint this package computes. */
export const NOTES_FINGERPRINT_TAG = 'notes-v1:';

const OCTAVE = 12;

type FingerprintNote = {
  timeMs: number;
  durationMs: number;
  key: number;
  /** A chart's Hit Object: the Note Numbers it sounds, ascending, joined with `,`. */
  sounds?: string;
};

function notesOf(song: SongFile): FingerprintNote[] {
  if (song.type === 'vsrg') {
    return song.tracks.flatMap((track) =>
      track.hitObjects.map(([lane, timeMs, durationMs, notes]) => ({
        timeMs: Math.round(timeMs),
        durationMs: Math.round(durationMs),
        key: lane,
        sounds: [...notes].sort((a, b) => a - b).join(','),
      }))
    );
  }
  return timedNotes(song).map((note) => ({
    timeMs: Math.round(note.timeMs),
    durationMs: Math.round(note.durationMs),
    key: note.key,
  }));
}

/**
 * The Notes Fingerprint of a song.
 *
 * Every note of every track is taken as the package times it (timedNotes: a composed song's
 * columns turned into milliseconds the way the App plays them): its start, rounded to the
 * millisecond and counted from the first note, how long it is held, and its Note Number counted
 * from the octave of the song's lowest note. A note is written `start:length:key`, each such note
 * once; the notes are ordered by start, then key, then length, joined with `;`, and the list is
 * hashed with SHA-256. So the name, the IDs, the folder, the tracks' instruments, volumes, Track
 * Colours and order, the Basepoint, reverb, silence before the first note, a recorded song's stated tempo, and
 * the game and the octave the whole song sits in change nothing. Changing any note's time, length
 * or pitch, moving the whole song by less than an octave, or the tempo of a composed song, makes
 * another fingerprint.
 *
 * A chart's note is a Hit Object, written `start:length:lane:sounds`, where `sounds` is the Note
 * Numbers it sounds, ascending and joined with `,`. A Lane is below an octave, so nothing of a
 * chart is counted from one, and Hit Objects that agree in start, Lane and length are ordered by
 * that whole text.
 *
 * What it does not promise: a conversion between kinds or between games can move a note by a
 * millisecond or onto a grid, and the converted song then has another fingerprint.
 */
export async function notesFingerprint(song: SongFile): Promise<string> {
  const notes = notesOf(song);
  const start = notes.reduce(
    (first, note) => Math.min(first, note.timeMs),
    Number.POSITIVE_INFINITY
  );
  const lowest = notes.reduce((low, note) => Math.min(low, note.key), Number.POSITIVE_INFINITY);
  const octave = Number.isFinite(lowest) ? OCTAVE * Math.floor(lowest / OCTAVE) : 0;
  const once = new Map(
    notes.map((note) => {
      const timeMs = note.timeMs - start;
      const key = note.key - octave;
      const line =
        note.sounds === undefined
          ? `${timeMs}:${note.durationMs}:${key}`
          : `${timeMs}:${note.durationMs}:${key}:${note.sounds}`;
      return [line, { timeMs, durationMs: note.durationMs, key }];
    })
  );
  const ordered = [...once]
    .sort(
      ([lineA, a], [lineB, b]) =>
        a.timeMs - b.timeMs ||
        a.key - b.key ||
        a.durationMs - b.durationMs ||
        (lineA < lineB ? -1 : lineA > lineB ? 1 : 0)
    )
    .map(([line]) => line);
  return `${NOTES_FINGERPRINT_TAG}${await sha256Base64Url(ordered.join(';'))}`;
}
