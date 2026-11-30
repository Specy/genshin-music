// The arithmetic of the facts and of Complexity, on songs small enough to work out by hand.
import { describe, expect, it } from 'vitest';
import { complexity, readSong, songFacts, type SongFile } from '../src/index.ts';

const instrument = (name: string) => ({
  name,
  volume: 100,
  pitch: '',
  visible: true,
  icon: 'circle',
  alias: '',
  muted: false,
  solo: false,
  reverbOverride: null,
});

function read(file: unknown): SongFile {
  const result = readSong(file);
  if (!result.ok) throw new Error(`${result.code} at ${result.path.join('.')}: ${result.message}`);
  return result.song;
}

const header = { id: null, folderId: null, name: 'Test', pitch: 'C' };

function composed(bpm: number, columnTempos: number[], tracks: [string, number[][]][]): SongFile {
  return read({
    ...header,
    type: 'composed',
    version: 5,
    bpm,
    data: { isComposed: true, isComposedVersion: true, appName: 'Sky' },
    reverb: false,
    breakpoints: [],
    columnTempos,
    tracks: tracks.map(([name, notes]) => ({ instrument: instrument(name), notes })),
  });
}

function recorded(tracks: [string, number[][]][]): SongFile {
  return read({
    ...header,
    type: 'recorded',
    version: 4,
    bpm: 220,
    data: { isComposed: false, isComposedVersion: false, appName: 'Genshin' },
    reverb: false,
    tracks: tracks.map(([name, notes]) => ({ instrument: instrument(name), notes })),
  });
}

/** A recorded song of `count` single notes, `gapMs` apart, each a chord of `chord` notes. */
function steady(count: number, gapMs: number, chord = 1): SongFile {
  const notes = Array.from({ length: count }, (_, i) =>
    Array.from({ length: chord }, (_, n) => [60 + n, i * gapMs])
  ).flat();
  return recorded([['Lyre', notes]]);
}

describe('songFacts', () => {
  it('times a composed song on its columns and tempo changers', () => {
    // bpm 60: a column of tempo 1 is 1000 ms, of 1/2 is 500 ms; four columns end at 3000 ms
    const song = composed(60, [0, 1, 1, 0], [
      ['Piano', [[0, 60], [1, 62, 3]]],
      ['Flute', []],
    ]);
    expect(songFacts(song)).toEqual({
      game: 'sky',
      kind: 'composed',
      instruments: ['Piano'],
      // the note at column 1 starts at 1000 and holds three columns, to 3000
      lengthMs: 3000,
      noteCount: 2,
      bpm: 60,
    });
  });

  it('rounds column times the way the app does, from exact sums', () => {
    // bpm 220: a column is 272.7272... ms; column 3 starts at 818.18 and so at 818
    const song = composed(220, [0, 0, 0, 0], [['Piano', [[3, 60]]]]);
    expect(songFacts(song).lengthMs).toBe(818);
  });

  it('ends a recorded song when its last note is released', () => {
    const song = recorded([
      ['Lyre', [[60, 100], [62, 500, 1000]]],
      ['Zither', [[64, 1200]]],
      ['Lyre', [[65, 1300]]],
    ]);
    expect(songFacts(song)).toEqual({
      game: 'genshin',
      kind: 'recorded',
      instruments: ['Lyre', 'Zither'],
      lengthMs: 1500,
      noteCount: 4,
      bpm: 220,
    });
  });

  it('lists instruments by the names the file gives, known to a game or not', () => {
    const song = recorded([
      ['Theremin', [[60, 0]]],
      ['Piano', [[62, 10]]],
      ['Lyre', [[64, 20]]],
    ]);
    expect(songFacts(song).instruments).toEqual(['Theremin', 'Piano', 'Lyre']);
  });

  it('says 0 for a song with no notes', () => {
    expect(songFacts(recorded([['Lyre', []]]))).toMatchObject({ lengthMs: 0, noteCount: 0, instruments: [] });
  });
});

describe('complexity (a proposal)', () => {
  it('is 1 for a song with no notes', () => {
    expect(complexity(recorded([['Lyre', []]]))).toEqual({ level: 1, pressRate: 0 });
  });

  it('reads the level off the presses per second', () => {
    expect(complexity(steady(60, 1000)).level).toBe(1);
    expect(complexity(steady(60, 400)).level).toBe(2);
    expect(complexity(steady(60, 250)).level).toBe(3);
    expect(complexity(steady(60, 200)).level).toBe(4);
    expect(complexity(steady(60, 125)).level).toBe(5);
  });

  it('counts a chord as one press and a half for each further note', () => {
    expect(complexity(steady(60, 1000)).pressRate).toBe(1);
    expect(complexity(steady(60, 1000, 3)).pressRate).toBe(2);
  });

  it('does not let one fast run decide for a calm song', () => {
    const calm = Array.from({ length: 60 }, (_, i) => [60, i * 1000]);
    const run = Array.from({ length: 16 }, (_, i) => [62, 30_000 + 25 + i * 60]);
    expect(complexity(recorded([['Lyre', [...calm, ...run]]])).level).toBe(1);
  });

  it('gives a composed song and the same notes recorded the same pace', () => {
    // bpm 240: 250 ms a column, every column a note
    const columns = Array.from({ length: 40 }, () => 0);
    const song = composed(240, columns, [['Piano', columns.map((_, i) => [i, 60])]]);
    expect(complexity(song)).toEqual(complexity(steady(40, 250)));
  });
});
