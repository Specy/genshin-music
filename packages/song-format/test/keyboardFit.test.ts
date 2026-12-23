// Keyboard Fit on songs small enough to work out by hand. The keyboards these lean on, at
// Basepoint C: the Lyre, the Zither and the Leaping Spirit Piano sound the same 21 notes, 48 to 83;
// the Nightwind Horn the lower 14 of them and the Vodyanitsa the upper 14; the Ukulele sounds 60 to
// 83 and has seven chords, 84 to 95, which are Assigned Buttons; the DunDun's eight are all assigned.
// Sky's Piano sounds 60 to 84 and its Guitar 48 to 72.
import { describe, expect, it } from 'vite-plus/test';
import {
  keyboardFit,
  keyboardFitFromRaw,
  readSong,
  type ComposedSongFile,
  type RecordedSongFile,
} from '../src/index.ts';

type TrackOpts = { muted?: boolean; solo?: boolean; pitch?: string };
type Track = [name: string, notes: number[][], opts?: TrackOpts];
type SongOpts = { game?: 'Genshin' | 'Sky'; pitch?: string };

const instrument = (name: string, opts: TrackOpts = {}) => ({
  name,
  volume: 100,
  pitch: opts.pitch ?? '',
  visible: true,
  icon: 'circle',
  alias: '',
  muted: opts.muted ?? false,
  solo: opts.solo ?? false,
  reverbOverride: null,
});

function read(file: unknown): ComposedSongFile | RecordedSongFile {
  const result = readSong(file);
  if (!result.ok) throw new Error(`${result.code} at ${result.path.join('.')}: ${result.message}`);
  if (result.song.type === 'vsrg') throw new Error('a chart has no Keyboard Fit');
  return result.song;
}

/** A recorded song: each note is [Note Number, time in ms]. */
function recorded(tracks: Track[], opts: SongOpts = {}): ComposedSongFile | RecordedSongFile {
  return read({
    id: null,
    folderId: null,
    name: 'Test',
    pitch: opts.pitch ?? 'C',
    type: 'recorded',
    version: 4,
    bpm: 220,
    data: { isComposed: false, isComposedVersion: false, appName: opts.game ?? 'Genshin' },
    reverb: false,
    tracks: tracks.map(([name, notes, track]) => ({ instrument: instrument(name, track), notes })),
  });
}

/** A composed song of eight columns: each note is [column, Note Number]. */
function composed(tracks: Track[], opts: SongOpts = {}): ComposedSongFile | RecordedSongFile {
  return read({
    id: null,
    folderId: null,
    name: 'Test',
    pitch: opts.pitch ?? 'C',
    type: 'composed',
    version: 5,
    bpm: 220,
    data: { isComposed: true, isComposedVersion: true, appName: opts.game ?? 'Genshin' },
    reverb: false,
    breakpoints: [],
    columnTempos: [0, 0, 0, 0, 0, 0, 0, 0],
    tracks: tracks.map(([name, notes, track]) => ({ instrument: instrument(name, track), notes })),
  });
}

describe('keyboardFit', () => {
  it('fits a song whole when every Track has the same keyboard, and names the first', () => {
    const song = recorded([
      ['Zither', [[48, 0], [60, 100]]],
      ['Lyre', [[83, 200]]],
      ['LeapingSpiritPiano', [[72, 300]]],
    ]);
    expect(keyboardFit(song)).toEqual({
      instrument: 'Zither',
      basepoint: 'C',
      counted: 4,
      fitting: 4,
      percent: 100,
    });
  });

  it('finds a keyboard that no Track has: the default instrument before the rest', () => {
    // 48 is below the Vodyanitsa and 83 above the Horn; the Lyre and five more hold both
    const song = recorded([
      ['NightwindHorn', [[48, 0]]],
      ['Vodyanitsa', [[83, 100]]],
    ]);
    expect(keyboardFit(song)).toMatchObject({ instrument: 'Lyre', basepoint: 'C', percent: 100 });
  });

  it('reads a composed note at its Note Number, not at its column', () => {
    // Columns 0, 1 and 2 would all be Stranded Notes if they were read as Note Numbers.
    const song = composed(
      [
        ['Piano', [[0, 60], [1, 84]]],
        ['Guitar', [[2, 48]]],
      ],
      { game: 'Sky' }
    );
    // 48 to 84 is wider than any keyboard of Sky; the Piano holds two of the three
    expect(keyboardFit(song)).toEqual({
      instrument: 'Piano',
      basepoint: 'C',
      counted: 3,
      fitting: 2,
      percent: 66,
    });
  });

  it('fits two instruments of different keyboards while the notes stay on the keys they share', () => {
    const song = recorded(
      [
        ['Piano', [[60, 0], [72, 100]]],
        ['Guitar', [[62, 0], [71, 100]]],
      ],
      { game: 'Sky' }
    );
    expect(keyboardFit(song)).toMatchObject({ instrument: 'Piano', percent: 100 });
  });

  describe('Basepoints', () => {
    it('fits a song moved whole to another Basepoint, on the keyboard set to it', () => {
      // the Lyre's 48 and 60, lifted by a semitone
      const song = recorded([['Lyre', [[49, 0], [61, 100]]]], { pitch: 'Db' });
      expect(keyboardFit(song)).toMatchObject({ instrument: 'Lyre', basepoint: 'Db', percent: 100 });
    });

    it("names a Track's own Basepoint before the song's", () => {
      // 62 and 64 are on the Lyre at C and at D alike
      const song = recorded([['Lyre', [[62, 0], [64, 100]], { pitch: 'D' }]]);
      expect(keyboardFit(song)).toMatchObject({ instrument: 'Lyre', basepoint: 'D', percent: 100 });
    });

    it('does not fit Tracks whose Basepoints put them on notes no one keyboard holds', () => {
      // C and F at Basepoint C, D and F sharp at Basepoint D: no keyboard has both F and F sharp
      const song = recorded([
        ['Lyre', [[60, 0], [65, 100]]],
        ['Lyre', [[62, 0], [66, 100]], { pitch: 'D' }],
      ]);
      expect(keyboardFit(song)).toEqual({
        instrument: 'Lyre',
        basepoint: 'C',
        counted: 4,
        fitting: 3,
        percent: 75,
      });
    });

    it('finds the one Basepoint that holds Tracks of two', () => {
      // G major holds C, D, G (written at C) and D, F sharp, A (written at D)
      const song = recorded([
        ['Lyre', [[60, 0], [62, 100], [67, 200]]],
        ['Lyre', [[62, 0], [66, 100], [69, 200]], { pitch: 'D' }],
      ]);
      expect(keyboardFit(song)).toMatchObject({ instrument: 'Lyre', basepoint: 'G', percent: 100 });
    });
  });

  describe('what is counted', () => {
    it('leaves out muted Tracks, Tracks outside the Solo set, and Stranded Notes', () => {
      const muted = recorded([
        ['Lyre', [[60, 0]]],
        ['Lyre', [[61, 0]], { pitch: 'Db', muted: true }],
      ]);
      expect(keyboardFit(muted)).toMatchObject({ counted: 1, percent: 100 });

      const solo = recorded([
        ['Lyre', [[60, 0]], { solo: true }],
        ['Lyre', [[61, 0]], { pitch: 'Db' }],
      ]);
      expect(keyboardFit(solo)).toMatchObject({ counted: 1, percent: 100 });

      // the Lyre has no key for 61 at Basepoint C: it is silent, so it is nothing to play
      const stranded = recorded([['Lyre', [[60, 0], [61, 100]]]]);
      expect(keyboardFit(stranded)).toMatchObject({ counted: 1, percent: 100 });
    });

    it('leaves a drum Track out of a song that has a melody', () => {
      const song = recorded([
        ['Lyre', [[60, 0], [62, 100]]],
        ['DunDun', [[60, 0], [72, 50], [64, 100]]],
      ]);
      expect(keyboardFit(song)).toEqual({
        instrument: 'Lyre',
        basepoint: 'C',
        counted: 2,
        fitting: 2,
        percent: 100,
      });
    });

    it('counts a song of drums alone on the drums, each drum on its own', () => {
      const one = recorded([['DunDun', [[60, 0], [72, 100], [62, 200]]]]);
      expect(keyboardFit(one)).toEqual({
        instrument: 'DunDun',
        basepoint: 'C',
        counted: 3,
        fitting: 3,
        percent: 100,
      });

      // the two drums have the same eight Note Numbers, and no pad of one is a pad of the other
      const two = recorded([
        ['DunDun', [[60, 0], [72, 100]]],
        ['DjemDjemDrum', [[62, 0]]],
      ]);
      expect(keyboardFit(two)).toMatchObject({ instrument: 'DunDun', counted: 3, fitting: 2 });
    });

    it("counts a drum on its Track's own Basepoint alone", () => {
      const song = recorded([['DunDun', [[62, 0], [64, 100]], { pitch: 'D' }]]);
      expect(keyboardFit(song)).toMatchObject({ instrument: 'DunDun', basepoint: 'D', percent: 100 });
    });

    it('counts a chord, which only a keyboard with that chord holds', () => {
      // a melody on the notes the Ukulele sounds too, with one of its chords: all on the Ukulele
      const within = recorded([
        ['Lyre', [[60, 0], [83, 100]]],
        ['Ukulele', [[84, 0]]],
      ]);
      expect(keyboardFit(within)).toMatchObject({ instrument: 'Ukulele', counted: 3, percent: 100 });

      // 48 is below the Ukulele, and the Lyre has no chord
      const below = recorded([
        ['Lyre', [[48, 0]]],
        ['Ukulele', [[84, 0]]],
      ]);
      expect(keyboardFit(below)).toMatchObject({ instrument: 'Lyre', counted: 2, percent: 50 });
    });

    it("never lets another keyboard's key stand in for an Assigned Button's number", () => {
      // Two keyboards have keys of both numbers, and neither has the Ukulele's chord: the Lyre at
      // D flat sounds 49 and 84 as pitches, and the Lingering Euphonia at D flat sounds 49 and has
      // a chord of its own numbered 84.
      const song = recorded([
        ['Lyre', [[49, 0]], { pitch: 'Db' }],
        ['Ukulele', [[84, 0]]],
      ]);
      expect(keyboardFit(song)).toMatchObject({ counted: 2, fitting: 1, percent: 50 });
    });
  });

  it('says 100 only for a song that fits whole', () => {
    const song = recorded(
      [
        ['Piano', Array.from({ length: 199 }, (_, i) => [84, i * 100])],
        ['Guitar', [[48, 0]]],
      ],
      { game: 'Sky' }
    );
    expect(keyboardFit(song)).toMatchObject({ counted: 200, fitting: 199, percent: 99 });
  });

  it('reads a song held as parsed JSON without the schemas, and says null for what is no such song', () => {
    const song = recorded([
      ['NightwindHorn', [[48, 0]]],
      ['Vodyanitsa', [[83, 100]]],
    ]);
    const raw: unknown = JSON.parse(JSON.stringify(song));
    expect(keyboardFitFromRaw(raw)).toEqual(keyboardFit(song));
    expect(keyboardFitFromRaw(null)).toBeNull();
    expect(keyboardFitFromRaw({ ...song, type: 'vsrg' })).toBeNull();
    expect(keyboardFitFromRaw({ ...song, data: { appName: 'Another game' } })).toBeNull();
    expect(keyboardFitFromRaw({ ...song, tracks: [null] })).toBeNull();
  });

  it('says 0, on no instrument, for a song that sounds nothing', () => {
    expect(keyboardFit(recorded([['Lyre', []]]))).toEqual({
      instrument: null,
      basepoint: 'C',
      counted: 0,
      fitting: 0,
      percent: 0,
    });
    const allMuted = recorded([['Lyre', [[60, 0]], { muted: true }]]);
    expect(keyboardFit(allMuted)).toMatchObject({ instrument: null, counted: 0, percent: 0 });
  });
});
