// The `library` field: what a song remembers of the Song Library. Any kind of song may carry it, a
// file without it reads as before, and inside it every ID, version and key is held to its bounds.
import { describe, expect, it } from 'vite-plus/test';
import { complexity, LIMITS, readSong, songFacts, type RefusalCode, type SongLibrary } from '../src/index.ts';
import { fixtureSong } from './helpers.ts';

type Song = Record<string, unknown>;

const composed = () => fixtureSong('Sky', 'composed-song-v5', 'serialized');

const KINDS: [string, () => Song][] = [
  ['composed', composed],
  ['recorded', () => fixtureSong('Genshin', 'recorded-song-v4', 'serialized')],
  ['vsrg', () => fixtureSong('Genshin', 'vsrg-song-v3', 'serialized')],
];

const ID = 'AbCdEfGh_-012345';
const OTHER_ID = 'x'.repeat(LIMITS.publishedSongIdLength);

function withLibrary(song: Song, library: unknown): Song {
  return { ...song, library };
}

function refusedWith(input: unknown): RefusalCode | 'accepted' {
  const result = readSong(input);
  return result.ok ? 'accepted' : result.code;
}

describe('a song with no library field', () => {
  it.each(KINDS)('reads as before: %s', (_, make) => {
    const result = readSong(make());
    if (!result.ok) throw new Error(result.message);
    expect(result.song).not.toHaveProperty('library');
  });
});

describe('a song with a library field', () => {
  const libraries: [string, SongLibrary][] = [
    ['a Download', { downloadedFrom: { id: ID, version: 1 } }],
    ['a published song', { publishedAs: { id: OTHER_ID } }],
    ['both', { downloadedFrom: { id: OTHER_ID, version: LIMITS.publishedSongVersion }, publishedAs: { id: ID } }],
  ];

  it.each(KINDS.flatMap(([kind, make]) => libraries.map(([what, library]) => [kind, what, make, library] as const)))(
    'is read, kept as written: %s, %s',
    (_, __, make, library) => {
      const result = readSong(withLibrary(make(), library));
      if (!result.ok) throw new Error(result.message);
      expect(result.song.library).toEqual(library);
    }
  );

  it.each(KINDS)('changes no fact and no Complexity: %s', (_, make) => {
    const plain = readSong(make());
    const remembered = readSong(
      withLibrary(make(), { downloadedFrom: { id: ID, version: 3 }, publishedAs: { id: OTHER_ID } })
    );
    if (!plain.ok || !remembered.ok) throw new Error('not read');
    expect(songFacts(remembered.song)).toEqual(songFacts(plain.song));
    expect(complexity(remembered.song)).toEqual(complexity(plain.song));
  });

  it('is read from a download, a list of one song', () => {
    const result = readSong([withLibrary(composed(), { publishedAs: { id: ID } })]);
    expect(result).toMatchObject({ ok: true, song: { library: { publishedAs: { id: ID } } } });
  });
});

describe('a library field is refused', () => {
  const INFINITY: unknown = JSON.parse('1e400');
  it.each<[string, unknown, RefusalCode]>([
    ['empty', {}, 'unknown-field'],
    ['with an unknown key', { downloadedFrom: { id: ID, version: 1 }, note: 'x' }, 'unknown-field'],
    ['with an unknown key in downloadedFrom', { downloadedFrom: { id: ID, version: 1, title: 'x' } }, 'unknown-field'],
    ['with an unknown key in publishedAs', { publishedAs: { id: ID, version: 1 } }, 'unknown-field'],
    ['named __proto__ inside', JSON.parse('{"__proto__": {"id": "x"}, "publishedAs": {"id": "AbCdEfGh_-012345"}}'), 'unknown-field'],
    ['that is null', null, 'wrong-type'],
    ['that is a list', [{ publishedAs: { id: ID } }], 'wrong-type'],
    ['that is a text', ID, 'wrong-type'],
    ['with publishedAs null', { publishedAs: null }, 'wrong-type'],
    ['with publishedAs as a bare ID', { publishedAs: ID }, 'wrong-type'],
    ['with no version', { downloadedFrom: { id: ID } }, 'wrong-type'],
    ['with no ID', { downloadedFrom: { version: 1 } }, 'wrong-type'],
    ['with an ID that is a number', { publishedAs: { id: 1234567890123456 } }, 'wrong-type'],
    ['with an ID too short', { publishedAs: { id: 'x'.repeat(15) } }, 'invalid-value'],
    ['with an ID too long', { publishedAs: { id: 'x'.repeat(LIMITS.publishedSongIdLength + 1) } }, 'too-long'],
    ['with a huge ID', { downloadedFrom: { id: 'x'.repeat(10_000_000), version: 1 } }, 'too-long'],
    ['with an ID holding a space', { publishedAs: { id: 'AbCdEfGh 0123456' } }, 'invalid-value'],
    ['with an ID that is a path', { publishedAs: { id: '../../AbCdEfGh012' } }, 'invalid-value'],
    ['with an ID outside ASCII', { publishedAs: { id: 'AbCdEfGh_-01234е' } }, 'invalid-value'],
    ['with a version of 0', { downloadedFrom: { id: ID, version: 0 } }, 'out-of-range'],
    ['with a negative version', { downloadedFrom: { id: ID, version: -1 } }, 'out-of-range'],
    ['with a version past the bound', { downloadedFrom: { id: ID, version: LIMITS.publishedSongVersion + 2 } }, 'out-of-range'],
    ['with a fractional version', { downloadedFrom: { id: ID, version: 1.5 } }, 'wrong-type'],
    ['with a version in text', { downloadedFrom: { id: ID, version: '1' } }, 'wrong-type'],
    ['with an infinite version', { downloadedFrom: { id: ID, version: INFINITY } }, 'not-finite'],
  ])('%s', (_, library, code) => {
    for (const [, make] of KINDS) expect(refusedWith(withLibrary(make(), library))).toBe(code);
  });
});
