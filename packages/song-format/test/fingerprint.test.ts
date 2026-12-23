// The Notes Fingerprint: pinned as text, because a Library Receipt signs it and a file keeps it for
// good. A change here that moves one of these values breaks every receipt ever handed out.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vite-plus/test';
import { notesFingerprint, readSong, timedNotes, type SongFile } from '../src/index.ts';
import { currentFormatFixtures, fixtureSong } from './helpers.ts';

type Song = Record<string, unknown>;

function read(song: Song): SongFile {
  const result = readSong(song);
  if (!result.ok) throw new Error(result.message);
  return result.song;
}

const composed = () => fixtureSong('Sky', 'composed-song-v5', 'serialized');
const recorded = () => fixtureSong('Genshin', 'recorded-song-v4', 'serialized');
const chart = () => fixtureSong('Genshin', 'vsrg-song-v3', 'serialized');

/**
 * The music App Service's own function as it was on 2026-12-11, before it took this package's
 * (specy-services, services/music/src/features/library/rules.ts), kept here word for word: the
 * fingerprints its database holds were made by it.
 */
function serviceFingerprintOf2026(song: SongFile): string {
  const notes = timedNotes(song).map((note) => ({
    timeMs: Math.round(note.timeMs),
    durationMs: Math.round(note.durationMs),
    key: note.key,
  }));
  const start = notes.reduce((first, note) => Math.min(first, note.timeMs), Number.POSITIVE_INFINITY);
  const lowest = notes.reduce((low, note) => Math.min(low, note.key), Number.POSITIVE_INFINITY);
  const octave = Number.isFinite(lowest) ? 12 * Math.floor(lowest / 12) : 0;
  const once = new Map(
    notes.map((note) => {
      const timeMs = note.timeMs - start;
      const key = note.key - octave;
      return [`${timeMs}:${note.durationMs}:${key}`, { timeMs, durationMs: note.durationMs, key }];
    })
  );
  const ordered = [...once]
    .sort(([, a], [, b]) => a.timeMs - b.timeMs || a.key - b.key || a.durationMs - b.durationMs)
    .map(([line]) => line);
  return `notes-v1:${createHash('sha256').update(ordered.join(';'), 'utf8').digest('base64url')}`;
}

describe('the Notes Fingerprint', () => {
  it.each([
    ['a composed song', composed, 'notes-v1:aHvz5VIJa-Ht24ZFCBp7MxhAD4AqPKqec93RhAWxRfk'],
    ['a recorded song', recorded, 'notes-v1:DIgqhKezcrdnKyz6OOrRKL-xTozuAlOxUtVHoIgzLlw'],
    ['a chart', chart, 'notes-v1:1hLbNeQegIkobjVBasF_EJNfLbTxxCjZsmqc3gdptdc'],
  ])('of %s is pinned', async (_, make, fingerprint) => {
    expect(await notesFingerprint(read(make()))).toBe(fingerprint);
  });

  it('is what the music App Service computed before, for every song that can be published', async () => {
    const songs = currentFormatFixtures()
      .map(({ song }) => readSong(song))
      .flatMap((result) => (result.ok && result.song.type !== 'vsrg' ? [result.song] : []));
    expect(songs.length).toBeGreaterThan(30);
    for (const song of songs) expect(await notesFingerprint(song)).toBe(serviceFingerprintOf2026(song));
  });

  it('of a song with no note is the hash of nothing', async () => {
    const empty = read({ ...recorded(), tracks: [] });
    expect(await notesFingerprint(empty)).toBe(
      `notes-v1:${createHash('sha256').update('', 'utf8').digest('base64url')}`
    );
  });

  it('is unchanged by a name, a folder, an ID, a tempo a recorded song states, and what it remembers', async () => {
    const before = await notesFingerprint(read(recorded()));
    const after = read({
      ...recorded(),
      name: 'Another name',
      id: 'another-id',
      folderId: 'a-folder',
      bpm: 123,
      createdAt: 1,
      updatedAt: 2,
    });
    expect(await notesFingerprint(after)).toBe(before);
  });

  it("is unchanged by a track's Track Colour, on every kind of song", async () => {
    for (const make of [composed, recorded, chart]) {
      const song = make();
      const tracks = song['tracks'];
      if (!Array.isArray(tracks)) throw new Error('no tracks');
      const coloured = {
        ...song,
        tracks: tracks.map((track: { instrument: Song }, at: number) => ({
          ...track,
          instrument: { ...track.instrument, color: at + 2 },
        })),
      };
      expect(await notesFingerprint(read(coloured))).toBe(await notesFingerprint(read(song)));
    }
  });

  it('is unchanged by a move of a whole octave, and by silence before the first note', async () => {
    const song = recorded();
    const tracks = song['tracks'];
    if (!Array.isArray(tracks)) throw new Error('no tracks');
    const moved = {
      ...song,
      tracks: tracks.map((track: { notes: [number, number, number?][] }) => ({
        ...track,
        notes: track.notes.map(([key, time, held]) =>
          held === undefined ? [key + 12, time + 500] : [key + 12, time + 500, held]
        ),
      })),
    };
    expect(await notesFingerprint(read(moved))).toBe(await notesFingerprint(read(song)));
  });

  it('changes when one note moves by a millisecond, by a semitone, or is held longer', async () => {
    const song = recorded();
    const tracks = song['tracks'];
    if (!Array.isArray(tracks)) throw new Error('no tracks');
    const before = await notesFingerprint(read(song));
    const change = (edit: (note: [number, number, number?]) => [number, number, number?]) => ({
      ...song,
      tracks: tracks.map((track: { notes: [number, number, number?][] }, at: number) =>
        at === 0 ? { ...track, notes: track.notes.map((note, index) => (index === 1 ? edit(note) : note)) } : track
      ),
    });
    for (const edited of [
      change(([key, time, held]) => (held === undefined ? [key, time + 1] : [key, time + 1, held])),
      change(([key, time, held]) => (held === undefined ? [key + 1, time] : [key + 1, time, held])),
      change(([key, time, held]) => [key, time, (held ?? 0) + 1]),
    ]) {
      expect(await notesFingerprint(read(edited))).not.toBe(before);
    }
  });

  it("changes with what a chart's Hit Object sounds, and not with the order those notes are written in", async () => {
    const song = chart();
    const tracks = song['tracks'];
    if (!Array.isArray(tracks)) throw new Error('no tracks');
    type HitObject = [number, number, number, number[]];
    const withFirst = (edit: (hit: HitObject) => HitObject) => ({
      ...song,
      tracks: tracks.map((track: { hitObjects: HitObject[] }, at: number) =>
        at === 0 ? { ...track, hitObjects: track.hitObjects.map((hit, index) => (index === 0 ? edit(hit) : hit)) } : track
      ),
    });
    const before = await notesFingerprint(read(withFirst(([lane, time, held]) => [lane, time, held, [60, 64]])));
    const reordered = await notesFingerprint(read(withFirst(([lane, time, held]) => [lane, time, held, [64, 60]])));
    const other = await notesFingerprint(read(withFirst(([lane, time, held]) => [lane, time, held, [60, 65]])));
    expect(reordered).toBe(before);
    expect(other).not.toBe(before);
  });
});
