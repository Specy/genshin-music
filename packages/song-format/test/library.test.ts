// The `library` field: what a song remembers of the Song Library, and the fields beside it that
// say who last edited a song and when. Any kind of song may carry them, a file without them reads
// as before, and inside them every ID, version, text and key is held to its bounds.
import { describe, expect, it } from 'vite-plus/test';
import { complexity, LIMITS, readSong, songFacts, type RefusalCode, type SongLibrary } from '../src/index.ts';
import { RECEIPT_VECTOR } from '../src/receiptVector.ts';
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

const FROM = { id: ID, version: 1 };
const RECEIPT = RECEIPT_VECTOR;
const OWN = RECEIPT.song.id;
const NOTES = RECEIPT.notes;
const EDITOR = { id: 'profile_0123456789', handle: 'bob', name: 'Bob', notes: NOTES };

describe('a song with a library field', () => {
  const libraries: [string, SongLibrary][] = [
    ['a Download', { receipt: RECEIPT }],
    ['a Download with no receipt', { downloadedFrom: FROM }],
    ['a published song', { publishedAs: { id: OTHER_ID } }],
    ['a published song with its receipt', { publishedAs: { id: OWN, receipt: RECEIPT } }],
    [
      'both',
      {
        downloadedFrom: { id: OTHER_ID, version: LIMITS.publishedSongVersion },
        publishedAs: { id: OWN, receipt: RECEIPT },
      },
    ],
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
      withLibrary(make(), { receipt: RECEIPT, publishedAs: { id: OTHER_ID } })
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
  const receipt = (change: Record<string, unknown>) => ({ receipt: { ...RECEIPT, ...change } });
  const own = (change: Record<string, unknown>) => ({ publishedAs: { id: OWN, receipt: { ...RECEIPT, ...change } } });
  it.each<[string, unknown, RefusalCode]>([
    ['empty', {}, 'unknown-field'],
    ['with an unknown key', { downloadedFrom: FROM, note: 'x' }, 'unknown-field'],
    ['with an unknown key in downloadedFrom', { downloadedFrom: { ...FROM, title: 'x' } }, 'unknown-field'],
    ['with a receipt and downloadedFrom together', { receipt: RECEIPT, downloadedFrom: FROM }, 'inconsistent'],
    ['with an unknown key in publishedAs', { publishedAs: { id: ID, version: 1 } }, 'unknown-field'],
    ['named __proto__ inside', JSON.parse('{"__proto__": {"id": "x"}, "publishedAs": {"id": "AbCdEfGh_-012345"}}'), 'unknown-field'],
    ['that is null', null, 'wrong-type'],
    ['that is a list', [{ publishedAs: { id: ID } }], 'wrong-type'],
    ['that is a text', ID, 'wrong-type'],
    ['with publishedAs null', { publishedAs: null }, 'wrong-type'],
    ['with publishedAs as a bare ID', { publishedAs: ID }, 'wrong-type'],
    ['with an ID that is a number', { publishedAs: { id: 1234567890123456 } }, 'wrong-type'],
    ['with an ID too short', { publishedAs: { id: 'x'.repeat(15) } }, 'invalid-value'],
    ['with an ID too long', { publishedAs: { id: 'x'.repeat(LIMITS.publishedSongIdLength + 1) } }, 'too-long'],
    ['with a huge ID', { publishedAs: { id: 'x'.repeat(10_000_000) } }, 'too-long'],
    ['with an ID holding a space', { publishedAs: { id: 'AbCdEfGh 0123456' } }, 'invalid-value'],
    ['with an ID that is a path', { publishedAs: { id: '../../AbCdEfGh012' } }, 'invalid-value'],
    ['with an ID outside ASCII', { publishedAs: { id: 'AbCdEfGh_-01234е' } }, 'invalid-value'],
    ['with no version', { downloadedFrom: { id: ID } }, 'wrong-type'],
    ['with no ID', { downloadedFrom: { version: 1 } }, 'wrong-type'],
    ['with a version of 0', { downloadedFrom: { id: ID, version: 0 } }, 'out-of-range'],
    ['with a negative version', { downloadedFrom: { id: ID, version: -1 } }, 'out-of-range'],
    ['with a version past the bound', { downloadedFrom: { id: ID, version: LIMITS.publishedSongVersion + 2 } }, 'out-of-range'],
    ['with a fractional version', { downloadedFrom: { id: ID, version: 1.5 } }, 'wrong-type'],
    ['with a version in text', { downloadedFrom: { id: ID, version: '1' } }, 'wrong-type'],
    ['with an infinite version', { downloadedFrom: { id: ID, version: INFINITY } }, 'not-finite'],
    ['with a receipt that has no signature', receipt({ signature: undefined }), 'wrong-type'],
    ['with a receipt that has no author', receipt({ author: undefined }), 'wrong-type'],
    ['with a receipt that has an unknown key', receipt({ artist: 'x' }), 'unknown-field'],
    ['with a receipt that is only a song and a version', { receipt: { song: FROM } }, 'wrong-type'],
    ['with a receipt of another song inside publishedAs', { publishedAs: { id: OTHER_ID, receipt: RECEIPT } }, 'inconsistent'],
    ['with only a song and a version inside publishedAs', { publishedAs: { id: OWN, receipt: { song: FROM } } }, 'wrong-type'],
    ['with an unknown key in a receipt', own({ artist: 'x' }), 'unknown-field'],
    ['with no remixOf in a receipt', own({ remixOf: undefined }), 'wrong-type'],
    ['with a version of 0 in a receipt', own({ song: { ...RECEIPT.song, version: 0 } }), 'out-of-range'],
    ['with a fractional version in a receipt', own({ song: { ...RECEIPT.song, version: 1.5 } }), 'wrong-type'],
    ['with an infinite version in a receipt', own({ song: { ...RECEIPT.song, version: INFINITY } }), 'not-finite'],
    ['with an empty title', own({ song: { ...RECEIPT.song, title: '' } }), 'out-of-range'],
    ['with a title too long', own({ song: { ...RECEIPT.song, title: 'x'.repeat(LIMITS.receiptTextLength + 1) } }), 'too-long'],
    ['with a line break in a title', own({ song: { ...RECEIPT.song, title: 'two\nlines' } }), 'invalid-value'],
    ['with a NUL in a title', own({ song: { ...RECEIPT.song, title: 'a\u0000b' } }), 'invalid-value'],
    ['with a DEL in a name', own({ author: { ...RECEIPT.author, name: 'a\u007fb' } }), 'invalid-value'],
    ['with half a surrogate pair in a name', own({ author: { ...RECEIPT.author, name: 'a\ud83db' } }), 'invalid-value'],
    ['with the other half on its own', own({ author: { ...RECEIPT.author, name: 'a\udc00b' } }), 'invalid-value'],
    ['with a handle holding a space', own({ author: { ...RECEIPT.author, handle: 'bob the builder' } }), 'invalid-value'],
    ['with a profile ID too short', own({ author: { ...RECEIPT.author, id: 'short' } }), 'invalid-value'],
    ['with a date before 1970', own({ signedAt: -1 }), 'out-of-range'],
    ['with a date in text', own({ publishedAt: '2026-12-11' }), 'wrong-type'],
    ['with a fingerprint of another tag', own({ notes: `notes-v2:${'A'.repeat(43)}` }), 'invalid-value'],
    ['with a fingerprint too short', own({ notes: 'notes-v1:abc' }), 'invalid-value'],
    ['with a key ID in capitals', own({ key: 'Beta-1' }), 'invalid-value'],
    ['with a signature too short', own({ signature: 'abc' }), 'invalid-value'],
    ['with a signature too long', own({ signature: 'a'.repeat(87) }), 'too-long'],
  ])('%s', (_, library, code) => {
    for (const [, make] of KINDS) expect(refusedWith(withLibrary(make(), library))).toBe(code);
  });

  it('a whole pair of surrogates in a text is taken', () => {
    const library = { publishedAs: { id: OWN, receipt: { ...RECEIPT, song: { ...RECEIPT.song, title: 'A song 🎵' } } } };
    expect(refusedWith(withLibrary(composed(), library))).toBe('accepted');
  });
});

describe('the Last Editor and the dates', () => {
  it.each(KINDS)('are read, kept as written: %s', (_, make) => {
    const song = { ...make(), editedBy: EDITOR, createdAt: 1765411200000, updatedAt: 1765497600000 };
    const result = readSong(song);
    if (!result.ok) throw new Error(result.message);
    expect(result.song.editedBy).toEqual(EDITOR);
    expect(result.song.createdAt).toBe(1765411200000);
    expect(result.song.updatedAt).toBe(1765497600000);
  });

  it.each(KINDS)('a Last Editor may be an ID and a fingerprint alone: %s', (_, make) => {
    const result = readSong({ ...make(), editedBy: { id: EDITOR.id, notes: NOTES } });
    if (!result.ok) throw new Error(result.message);
    expect(result.song.editedBy).toEqual({ id: EDITOR.id, notes: NOTES });
  });

  it.each(KINDS)('change no fact and no Complexity: %s', (_, make) => {
    const plain = readSong(make());
    const told = readSong({ ...make(), editedBy: EDITOR, createdAt: 1, updatedAt: 2 });
    if (!plain.ok || !told.ok) throw new Error('not read');
    expect(songFacts(told.song)).toEqual(songFacts(plain.song));
    expect(complexity(told.song)).toEqual(complexity(plain.song));
  });

  it.each<[string, Record<string, unknown>, RefusalCode]>([
    ['a Last Editor with no ID', { editedBy: { notes: NOTES } }, 'wrong-type'],
    ['a Last Editor with no fingerprint', { editedBy: { id: EDITOR.id } }, 'wrong-type'],
    ['a Last Editor with an unknown key', { editedBy: { ...EDITOR, email: 'x' } }, 'unknown-field'],
    ['a Last Editor with a null name', { editedBy: { ...EDITOR, name: null } }, 'wrong-type'],
    ['a Last Editor with a control character in its name', { editedBy: { ...EDITOR, name: 'a\tb' } }, 'invalid-value'],
    ['a Last Editor that is a text', { editedBy: 'Bob' }, 'wrong-type'],
    ['a date before 1970', { createdAt: -1 }, 'out-of-range'],
    ['a date with a fraction', { updatedAt: 1.5 }, 'wrong-type'],
    ['a date in text', { createdAt: '2026' }, 'wrong-type'],
    ['a date past the largest whole number', { updatedAt: Number.MAX_SAFE_INTEGER + 2 }, 'out-of-range'],
  ])('%s is refused', (_, fields, code) => {
    for (const [, make] of KINDS) expect(refusedWith({ ...make(), ...fields })).toBe(code);
  });
});
