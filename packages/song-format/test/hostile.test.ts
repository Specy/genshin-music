// Files from strangers: each kind of bad file is refused with its own code, and none throws.
import { describe, expect, it } from 'vite-plus/test';
import { LIMITS, readSong, type RefusalCode } from '../src/index.ts';
import { fixtureSong } from './helpers.ts';

type Song = Record<string, unknown>;
type Change = (song: Song) => void;

const composed = () => fixtureSong('Sky', 'composed-song-v5', 'serialized');
const recorded = () => fixtureSong('Sky', 'recorded-song-v4', 'serialized');
const vsrg = () => fixtureSong('Genshin', 'vsrg-song-v3', 'serialized');

function isRecord(value: unknown): value is Song {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What a path of keys and indexes leads to in a song, as the live value, so changes reach it. */
function walk(song: Song, path: (string | number)[]): unknown {
  let value: unknown = song;
  for (const key of path) {
    if (Array.isArray(value) && typeof key === 'number') value = value[key];
    else if (isRecord(value) && typeof key === 'string') value = value[key];
    else throw new Error(`No ${path.join('.')} in the song`);
  }
  return value;
}

function at(song: Song, ...path: (string | number)[]): Song {
  const value = walk(song, path);
  if (!isRecord(value)) throw new Error(`${path.join('.')} is not an object`);
  return value;
}

function list(song: Song, ...path: (string | number)[]): unknown[] {
  const value = walk(song, path);
  if (!Array.isArray(value)) throw new Error(`${path.join('.')} is not a list`);
  return value;
}

function refusedWith(input: unknown): RefusalCode | 'accepted' {
  const result = readSong(input);
  return result.ok ? 'accepted' : result.code;
}

function changed(make: () => Song, change: Change): Song {
  const song = make();
  change(song);
  return song;
}

/** A JSON text's number past what a double holds parses as Infinity, which is how one arrives. */
const INFINITY: unknown = JSON.parse('1e400');
/** An array nested this deep, as JSON.parse builds it from an upload. */
const DEEP: unknown = JSON.parse('['.repeat(100_000) + ']'.repeat(100_000));
const HUGE_TEXT = 'x'.repeat(10_000_000);

function track(song: Song, index = 0): Song {
  return at(song, 'tracks', index);
}

function notesOf(song: Song, index = 0): unknown[] {
  return list(song, 'tracks', index, song['type'] === 'vsrg' ? 'hitObjects' : 'notes');
}

describe('readSong refuses', () => {
  it.each<[string, unknown, RefusalCode]>([
    ['a number', 5, 'not-a-song'],
    ['null', null, 'not-a-song'],
    ['a text', 'song', 'not-a-song'],
    ['an object with no type', { name: 'x' }, 'not-a-song'],
    ['an empty list', [], 'not-one-song'],
    ['a list of two songs', [composed(), recorded()], 'not-one-song'],
    ['a folder', { type: 'folder', name: 'x' }, 'unknown-kind'],
    ['the old Sky sheet format', { name: 'x', songNotes: [] }, 'old-version'],
    ['a list nested deep', DEEP, 'not-a-song'],
  ])('%s', (_, input, code) => {
    expect(refusedWith(input)).toBe(code);
  });

  it.each<[string, () => Song, Change, RefusalCode]>([
    // versions and games
    ['composed v4', composed, (s) => (s['version'] = 4), 'old-version'],
    ['composed v6', composed, (s) => (s['version'] = 6), 'newer-version'],
    ['recorded v3', recorded, (s) => (s['version'] = 3), 'old-version'],
    ['vsrg v2', vsrg, (s) => (s['version'] = 2), 'old-version'],
    ['a game that does not exist', composed, (s) => (at(s, 'data')['appName'] = 'Minecraft'), 'unknown-game'],
    ['no data', composed, (s) => delete s['data'], 'wrong-type'],
    // wrong types
    ['a name that is a number', composed, (s) => (s['name'] = 5), 'wrong-type'],
    ['a bpm in text', recorded, (s) => (s['bpm'] = '120'), 'wrong-type'],
    ['a Note Number in text', composed, (s) => (notesOf(s)[0] = [0, '60']), 'wrong-type'],
    ['a fractional Note Number', recorded, (s) => (notesOf(s)[0] = [60.5, 0]), 'wrong-type'],
    ['a fractional column', composed, (s) => (notesOf(s)[0] = [0.5, 60]), 'wrong-type'],
    ['a fractional Track Colour', composed, (s) => (at(track(s), 'instrument')['color'] = 2.5), 'wrong-type'],
    ['a Track Colour in text', recorded, (s) => (at(track(s), 'instrument')['color'] = '2'), 'wrong-type'],
    ['reverb in text', composed, (s) => (s['reverb'] = 'yes'), 'wrong-type'],
    ['a missing field', composed, (s) => delete s['columnTempos'], 'wrong-type'],
    ['a note with a fourth entry', recorded, (s) => (notesOf(s)[0] = [60, 0, 10, 1]), 'too-many'],
    ['a deeply nested name', composed, (s) => (s['name'] = DEEP), 'wrong-type'],
    // numbers that are not finite
    ['an infinite bpm', recorded, (s) => (s['bpm'] = INFINITY), 'not-finite'],
    ['an infinite time', recorded, (s) => (notesOf(s)[0] = [60, INFINITY]), 'not-finite'],
    ['a volume that is not a number', composed, (s) => (at(track(s), 'instrument')['volume'] = NaN), 'not-finite'],
    // instrument names and settings that are not well formed
    ['an instrument name with a space', composed, (s) => (at(track(s), 'instrument')['name'] = 'Old Zither'), 'invalid-value'],
    ['an instrument name with markup', vsrg, (s) => (at(track(s), 'instrument')['name'] = '<b>Lyre</b>'), 'invalid-value'],
    ['an instrument name that is a path', recorded, (s) => (at(track(s), 'instrument')['name'] = '../Lyre'), 'invalid-value'],
    ['an instrument name outside ASCII', composed, (s) => (at(track(s), 'instrument')['name'] = 'Lyrе'), 'invalid-value'],
    ['an instrument named __proto__', composed, (s) => (at(track(s), 'instrument')['name'] = '__proto__'), 'invalid-value'],
    ['an empty instrument name', composed, (s) => (at(track(s), 'instrument')['name'] = ''), 'invalid-value'],
    ['an instrument name that is a number', composed, (s) => (at(track(s), 'instrument')['name'] = 5), 'wrong-type'],
    ['a chart instrument with a space', vsrg, (s) => list(s, 'instruments').push({ ...at(track(s), 'instrument'), name: 'a b' }), 'invalid-value'],
    ['a setting id with a space', composed, (s) => (at(track(s), 'instrument')['settings'] = { 'my setting': 'ah' }), 'invalid-value'],
    ['a setting named __proto__', composed, (s) => (at(track(s), 'instrument')['settings'] = JSON.parse('{"__proto__": "ah"}')), 'invalid-value'],
    ['a Variant with a space', composed, (s) => (at(track(s), 'instrument')['settings'] = { variant: 'a h' }), 'invalid-value'],
    ['a Variant that is a number', composed, (s) => (at(track(s), 'instrument')['settings'] = { variant: 1 }), 'wrong-type'],
    ['settings in a list', composed, (s) => (at(track(s), 'instrument')['settings'] = ['ah']), 'wrong-type'],
    // unknown fields
    ['an unknown field', composed, (s) => (s['comment'] = 'hello'), 'unknown-field'],
    ['an unknown field in a track', recorded, (s) => (track(s)['extra'] = 1), 'unknown-field'],
    ['an unknown field in data', composed, (s) => (at(s, 'data')['owner'] = 'x'), 'unknown-field'],
    ['an unknown field holding a deep value', composed, (s) => (s['payload'] = DEEP), 'unknown-field'],
    ['an unknown field holding a huge text', composed, (s) => (s['payload'] = HUGE_TEXT), 'unknown-field'],
    ['a field named __proto__', composed, (s) => Object.assign(s, JSON.parse('{"__proto__": {"x": 1}}')), 'unknown-field'],
    // bounds on numbers
    ['a bpm of 0', composed, (s) => (s['bpm'] = 0), 'out-of-range'],
    ['a bpm past the bound', recorded, (s) => (s['bpm'] = LIMITS.maxBpm + 1), 'out-of-range'],
    ['a Note Number past the bound', composed, (s) => (notesOf(s)[0] = [0, LIMITS.maxNoteNumber + 1]), 'out-of-range'],
    ['a Note Number below the bound', recorded, (s) => (notesOf(s)[0] = [LIMITS.minNoteNumber - 1, 0]), 'out-of-range'],
    ['a negative time', recorded, (s) => (notesOf(s)[0] = [60, -1]), 'out-of-range'],
    ['a time past the bound', recorded, (s) => (notesOf(s)[0] = [60, LIMITS.timeMs + 1]), 'out-of-range'],
    ['a span of 0', composed, (s) => (notesOf(s)[0] = [0, 60, 0]), 'out-of-range'],
    ['a volume past the bound', composed, (s) => (at(track(s), 'instrument')['volume'] = 126), 'out-of-range'],
    ['a pan past the bound', composed, (s) => (at(track(s), 'instrument')['pan'] = 2), 'out-of-range'],
    ['a Track Colour of 0', composed, (s) => (at(track(s), 'instrument')['color'] = 0), 'out-of-range'],
    ['a Track Colour past the bound', vsrg, (s) => (at(track(s), 'instrument')['color'] = LIMITS.maxTrackColor + 1), 'out-of-range'],
    ['a tempo changer the game lacks', composed, (s) => (list(s, 'columnTempos')[0] = 4), 'out-of-range'],
    ['a Lane past six', vsrg, (s) => (notesOf(s)[0] = [6, 0, 0, []]), 'out-of-range'],
    ['a Judgment Difficulty of 11', vsrg, (s) => (s['difficulty'] = 11), 'out-of-range'],
    // values a field does not allow
    ['a Basepoint that does not exist', composed, (s) => (s['pitch'] = 'H'), 'invalid-value'],
    ['an unknown note icon', composed, (s) => (at(track(s), 'instrument')['icon'] = 'star'), 'invalid-value'],
    ['five keys', vsrg, (s) => (s['keys'] = 5), 'invalid-value'],
    ['a snap point of 3', vsrg, (s) => (s['snapPoint'] = 3), 'invalid-value'],
    ['a track colour that is not one', vsrg, (s) => (track(s)['color'] = 'url(x)'), 'invalid-value'],
    ['the wrong kind of data', recorded, (s) => (at(s, 'data')['isComposed'] = true), 'invalid-value'],
    // fields that disagree
    ['a note past the last column', composed, (s) => (notesOf(s)[0] = [list(s, 'columnTempos').length, 60]), 'inconsistent'],
    ['a span past the last column', composed, (s) => (notesOf(s)[0] = [0, 60, list(s, 'columnTempos').length + 1]), 'inconsistent'],
    ['the same note twice', composed, (s) => notesOf(s).push(notesOf(s)[0]), 'inconsistent'],
    [
      'a Lane past the keys',
      vsrg,
      (s) => {
        s['keys'] = 4;
        notesOf(s)[0] = [4, 0, 0, []];
      },
      'inconsistent',
    ],
    ['a Hit Object naming a note twice', vsrg, (s) => (notesOf(s)[0] = [0, 0, 0, [60, 60]]), 'inconsistent'],
  ])('%s', (_, make, change, code) => {
    expect(refusedWith(changed(make, change))).toBe(code);
  });
});

describe('readSong refuses sizes past each bound', () => {
  const instrument = () => structuredClone(at(track(composed()), 'instrument'));
  it.each<[string, () => Song, Change, RefusalCode]>([
    ['a name', composed, (s) => (s['name'] = 'x'.repeat(LIMITS.nameLength + 1)), 'too-long'],
    ['a huge name', composed, (s) => (s['name'] = HUGE_TEXT), 'too-long'],
    ['an alias', composed, (s) => (at(track(s), 'instrument')['alias'] = 'x'.repeat(LIMITS.aliasLength + 1)), 'too-long'],
    ['an id', recorded, (s) => (s['id'] = 'x'.repeat(LIMITS.idLength + 1)), 'too-long'],
    ['an instrument name', composed, (s) => (at(track(s), 'instrument')['name'] = 'x'.repeat(LIMITS.keyLength + 1)), 'too-long'],
    ['a huge instrument name', vsrg, (s) => (at(track(s), 'instrument')['name'] = HUGE_TEXT), 'too-long'],
    ['a setting id', composed, (s) => (at(track(s), 'instrument')['settings'] = { ['x'.repeat(LIMITS.keyLength + 1)]: 'ah' }), 'too-long'],
    ['a setting value', composed, (s) => (at(track(s), 'instrument')['settings'] = { variant: 'x'.repeat(LIMITS.keyLength + 1) }), 'too-long'],
    [
      'settings on one track',
      composed,
      (s) => (at(track(s), 'instrument')['settings'] = Object.fromEntries(Array.from({ length: LIMITS.settings + 1 }, (_, i) => [`s${i}`, 'a']))),
      'too-many',
    ],
    [
      'tracks',
      composed,
      (s) => (s['tracks'] = Array.from({ length: LIMITS.tracks + 1 }, () => ({ instrument: instrument(), notes: [] }))),
      'too-many',
    ],
    ['notes in one track', recorded, (s) => (track(s)['notes'] = Array.from({ length: LIMITS.notes + 1 }, (_, i) => [60, i])), 'too-many'],
    [
      'notes in all tracks together',
      recorded,
      (s) => {
        const half = Math.ceil((LIMITS.notes + 1) / 2);
        s['tracks'] = [0, 1].map(() => ({ instrument: instrument(), notes: Array.from({ length: half }, (_, i) => [60, i]) }));
      },
      'too-many',
    ],
    ['columns', composed, (s) => (s['columnTempos'] = new Array(LIMITS.columns + 1).fill(0)), 'too-many'],
    ['breakpoints', composed, (s) => (s['breakpoints'] = new Array(LIMITS.columns + 1).fill(0)), 'too-many'],
    ['Hit Objects', vsrg, (s) => (track(s)['hitObjects'] = Array.from({ length: LIMITS.notes + 1 }, (_, i) => [0, i, 0, []])), 'too-many'],
    ['track modifiers', vsrg, (s) => (s['trackModifiers'] = new Array(LIMITS.tracks + 1).fill({ hidden: false, muted: false, alias: '' })), 'too-many'],
    ['a million notes', recorded, (s) => (track(s)['notes'] = new Array(1_000_000).fill([60, 0])), 'too-many'],
  ])('%s', (_, make, change, code) => {
    expect(refusedWith(changed(make, change))).toBe(code);
  });
});

describe('readSong accepts', () => {
  it('a song alone and a song in a list of one, as downloads are', () => {
    expect(readSong(composed())).toMatchObject({ ok: true, game: 'sky' });
    expect(readSong([composed()])).toMatchObject({ ok: true, game: 'sky' });
  });

  it('the legacy sheet fields of a Sky download, and drops them', () => {
    const song = Object.assign(composed(), {
      isComposed: true,
      pitchLevel: 0,
      bitsPerPage: 16,
      isEncrypted: false,
      songNotes: [{ time: 0, key: '1Key0' }],
    });
    const result = readSong(song);
    if (!result.ok) throw new Error(result.message);
    expect(Object.keys(result.song)).not.toContain('songNotes');
    expect(Object.keys(result.song)).not.toContain('pitchLevel');
    expect(refusedWith({ ...song, isEncrypted: true })).toBe('invalid-value');
  });

  it('accepts shipped instruments of the song game and refuses unknown or cross-game instruments', () => {
    const named = (make: () => Song, name: string, settings?: Record<string, string>) =>
      changed(make, (s) => Object.assign(at(track(s), 'instrument'), { name }, settings && { settings }));
    // Unknown or cross-game instruments are refused (ADR-0020).
    expect(refusedWith(named(composed, 'Theremin'))).toBe('invalid-value');
    expect(refusedWith(named(composed, 'Lyre'))).toBe('invalid-value');
    expect(refusedWith(named(vsrg, 'Piano'))).toBe('invalid-value');
    expect(refusedWith(named(composed, 'constructor'))).toBe('invalid-value');
    // Shipped instruments (including Unlisted Instruments and settings) are accepted.
    expect(refusedWith(named(recorded, 'SFX_TR-909'))).toBe('accepted');
    expect(refusedWith(named(composed, 'Aurora', { variant: 'ee', reverbTail: 'long' }))).toBe('accepted');
    expect(refusedWith(named(composed, 'Piano', { variant: 'ah' }))).toBe('accepted');
  });

  it('a Note Number a Basepoint change took past the MIDI axis', () => {
    expect(refusedWith(changed(recorded, (s) => (notesOf(s)[0] = [LIMITS.maxNoteNumber, 0])))).toBe('accepted');
    expect(refusedWith(changed(recorded, (s) => (notesOf(s)[0] = [LIMITS.minNoteNumber, 0])))).toBe('accepted');
  });

  it('a Track Colour on any kind of song, past the six the app has today, up to the bound', () => {
    for (const make of [composed, recorded, vsrg]) {
      for (const color of [2, 6, 9, LIMITS.maxTrackColor]) {
        expect(refusedWith(changed(make, (s) => (at(track(s), 'instrument')['color'] = color)))).toBe('accepted');
      }
    }
    //a chart's roster stores its tracks' instruments a second time
    expect(refusedWith(changed(vsrg, (s) => list(s, 'instruments').push({ ...at(track(s), 'instrument'), color: 3 })))).toBe('accepted');
  });

  it('a chart track colour from the colour picker', () => {
    expect(refusedWith(changed(vsrg, (s) => (track(s)['color'] = 'rgb(255, 136, 0)')))).toBe('accepted');
    expect(refusedWith(changed(vsrg, (s) => (track(s)['color'] = 'rgb(256, 0, 0)')))).toBe('invalid-value');
  });
});
