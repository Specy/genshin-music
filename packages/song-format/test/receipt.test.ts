// The Library Receipt and the Last Editor as rules: the bytes a receipt signs, the check with no
// network, and the Last Editor against the notes. The vector is what another implementation is
// held to.
import { describe, expect, it } from 'vite-plus/test';
import {
  checkLibraryReceipt,
  lastEditorCheck,
  libraryReceiptBytes,
  makeReceiptKeyPair,
  notesFingerprint,
  readSong,
  signLibraryReceipt,
  songReceipt,
  songSource,
  LIBRARY_RECEIPT_KEYS,
  type LibraryReceipt,
  type ReceiptKey,
  type SongFile,
  type UnsignedLibraryReceipt,
} from '../src/index.ts';
import { RECEIPT_VECTOR, RECEIPT_VECTOR_KEY, RECEIPT_VECTOR_SIGNED_TEXT } from '../src/receiptVector.ts';
import { fixtureSong } from './helpers.ts';

function read(song: Record<string, unknown>): SongFile {
  const result = readSong(song);
  if (!result.ok) throw new Error(result.message);
  return result.song;
}

const published = () => read(fixtureSong('Sky', 'composed-song-v5', 'serialized'));
const another = () => read(fixtureSong('Genshin', 'recorded-song-v4', 'serialized'));
const KEYS = [RECEIPT_VECTOR_KEY];

describe('the bytes a receipt signs', () => {
  it('are the vector text, in UTF-8', () => {
    const { signature: _, ...unsigned } = RECEIPT_VECTOR;
    expect(new TextDecoder().decode(libraryReceiptBytes(unsigned))).toBe(RECEIPT_VECTOR_SIGNED_TEXT);
  });

  it('hold every field of a receipt but its signature', () => {
    const { signature: _, ...unsigned } = RECEIPT_VECTOR;
    const base = new TextDecoder().decode(libraryReceiptBytes(unsigned));
    const changes: UnsignedLibraryReceipt[] = [
      { ...unsigned, song: { ...unsigned.song, id: 'AbCdEfGh_-012346' } },
      { ...unsigned, song: { ...unsigned.song, version: 4 } },
      { ...unsigned, song: { ...unsigned.song, title: 'Another' } },
      { ...unsigned, author: { ...unsigned.author, id: 'profile_0123456780' } },
      { ...unsigned, author: { ...unsigned.author, handle: 'bobby' } },
      { ...unsigned, author: { ...unsigned.author, name: null } },
      { ...unsigned, remixOf: null },
      { ...unsigned, publishedAt: unsigned.publishedAt + 1 },
      { ...unsigned, updatedAt: unsigned.updatedAt + 1 },
      { ...unsigned, signedAt: unsigned.signedAt + 1 },
      { ...unsigned, notes: 'notes-v1:DIgqhKezcrdnKyz6OOrRKL-xTozuAlOxUtVHoIgzLlw' },
      { ...unsigned, key: 'test-2' },
    ];
    const texts = changes.map((change) => new TextDecoder().decode(libraryReceiptBytes(change)));
    expect(new Set([base, ...texts]).size).toBe(changes.length + 1);
  });
});

describe('checking a receipt', () => {
  it('the vector is verified against the song it names', async () => {
    expect(await notesFingerprint(published())).toBe(RECEIPT_VECTOR.notes);
    expect(await checkLibraryReceipt(RECEIPT_VECTOR, published(), KEYS)).toBe('verified');
  });

  it('reads as edited on a song with other notes', async () => {
    expect(await checkLibraryReceipt(RECEIPT_VECTOR, another(), KEYS)).toBe('edited');
  });

  it.each<[string, (receipt: LibraryReceipt) => LibraryReceipt]>([
    ['title', (receipt) => ({ ...receipt, song: { ...receipt.song, title: 'Mine now' } })],
    ['author', (receipt) => ({ ...receipt, author: { ...receipt.author, name: 'Mallory' } })],
    ['handle', (receipt) => ({ ...receipt, author: { ...receipt.author, handle: 'mallory' } })],
    ['original', (receipt) => ({ ...receipt, remixOf: null })],
    ['version', (receipt) => ({ ...receipt, song: { ...receipt.song, version: 4 } })],
    ['date', (receipt) => ({ ...receipt, signedAt: receipt.signedAt + 1 })],
    ['fingerprint', (receipt) => ({ ...receipt, notes: 'notes-v1:DIgqhKezcrdnKyz6OOrRKL-xTozuAlOxUtVHoIgzLlw' })],
    ['signature', (receipt) => ({ ...receipt, signature: `A${receipt.signature.slice(1)}` })],
    ['signature, to one that is no base64url', (receipt) => ({ ...receipt, signature: '!'.repeat(86) })],
  ])('reads as forged once its %s is changed', async (_, change) => {
    expect(await checkLibraryReceipt(change(RECEIPT_VECTOR), published(), KEYS)).toBe('forged');
    expect(await checkLibraryReceipt(change(RECEIPT_VECTOR), another(), KEYS)).toBe('forged');
  });

  it('reads as signed with an unknown key when no trusted key has its ID', async () => {
    expect(await checkLibraryReceipt(RECEIPT_VECTOR, published(), [])).toBe('unknown-key');
    const other: ReceiptKey = { ...RECEIPT_VECTOR_KEY, id: 'test-2' };
    expect(await checkLibraryReceipt(RECEIPT_VECTOR, published(), [other])).toBe('unknown-key');
  });

  it('reads as forged under a trusted key that did not sign it', async () => {
    const { publicJwk } = await makeReceiptKeyPair();
    const wrong: ReceiptKey = { id: 'test-1', origin: 'https://other.invalid', jwk: publicJwk };
    expect(await checkLibraryReceipt(RECEIPT_VECTOR, published(), [wrong])).toBe('forged');
  });

  it('a receipt signed here checks, and one with a fingerprint tag from later is not judged', async () => {
    const pair = await makeReceiptKeyPair();
    const keys: ReceiptKey[] = [{ id: 'made-here', origin: 'https://here.invalid', jwk: pair.publicJwk }];
    const { signature: _, ...unsigned } = RECEIPT_VECTOR;
    const signed = await signLibraryReceipt({ ...unsigned, key: 'made-here' }, pair.privateJwk);
    expect(signed.signature).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(await checkLibraryReceipt(signed, published(), keys)).toBe('verified');
    expect(await checkLibraryReceipt(signed, another(), keys)).toBe('edited');
    const later = await signLibraryReceipt(
      { ...unsigned, key: 'made-here', notes: `notes-v2:${'A'.repeat(43)}` },
      pair.privateJwk
    );
    expect(await checkLibraryReceipt(later, published(), keys)).toBe('unknown-notes');
    // A tag this package does not know excuses nothing: a receipt nobody signed is forged first.
    const forged = { ...later, author: { ...later.author, name: 'Mallory' } };
    expect(await checkLibraryReceipt(forged, published(), keys)).toBe('forged');
    expect(await checkLibraryReceipt({ ...later, signature: 'A'.repeat(86) }, published(), keys)).toBe(
      'forged'
    );
  });

  it('every trusted key has an ID of its own and the address of the service that signs with it', () => {
    for (const key of LIBRARY_RECEIPT_KEYS) {
      expect(key.id).toMatch(/^[a-z0-9][a-z0-9-]{0,31}$/);
      expect(key.origin).toMatch(/^https:\/\//);
    }
    expect(new Set(LIBRARY_RECEIPT_KEYS.map((key) => key.id)).size).toBe(LIBRARY_RECEIPT_KEYS.length);
  });
});

describe('the receipt of the song a file is', () => {
  const from = { id: 'ZyXwVuTs_-987654', version: 1 };
  it('is the one inside publishedAs when there is one', () => {
    const library = { downloadedFrom: from, publishedAs: { id: RECEIPT_VECTOR.song.id, receipt: RECEIPT_VECTOR } };
    expect(songReceipt({ library })).toBe(RECEIPT_VECTOR);
  });
  it('is the one it was taken with otherwise', () => {
    const published = { id: 'ZyXwVuTs_-987654' };
    expect(songReceipt({ library: { receipt: RECEIPT_VECTOR, publishedAs: published } })).toBe(RECEIPT_VECTOR);
    expect(songReceipt({ library: { receipt: RECEIPT_VECTOR } })).toBe(RECEIPT_VECTOR);
  });
  it('is nothing for a song that holds none', () => {
    expect(songReceipt({})).toBeUndefined();
    expect(songReceipt({ library: { publishedAs: { id: RECEIPT_VECTOR.song.id } } })).toBeUndefined();
    expect(songReceipt({ library: { downloadedFrom: from } })).toBeUndefined();
  });
});

describe('the Published Song a file was taken from', () => {
  const from = { id: 'ZyXwVuTs_-987654', version: 7 };
  it("is its receipt's", () => {
    expect(songSource({ library: { receipt: RECEIPT_VECTOR } })).toEqual({ id: RECEIPT_VECTOR.song.id, version: 3 });
  });
  it('is the bare one left where it has no receipt', () => {
    expect(songSource({ library: { downloadedFrom: from } })).toEqual(from);
  });
  it('is not the song it was published as', () => {
    expect(songSource({ library: { publishedAs: { id: RECEIPT_VECTOR.song.id, receipt: RECEIPT_VECTOR } } })).toBeUndefined();
    expect(songSource({})).toBeUndefined();
  });
});

describe('the Last Editor against the notes', () => {
  const editor = { id: 'profile_0123456789', handle: 'bob', name: 'Bob' };
  it('is none for a song that names nobody', async () => {
    expect(await lastEditorCheck(published())).toBe('none');
  });
  it('is current while the notes are as that person left them', async () => {
    const song = fixtureSong('Sky', 'composed-song-v5', 'serialized');
    const notes = await notesFingerprint(read(song));
    expect(await lastEditorCheck(read({ ...song, editedBy: { ...editor, notes } }))).toBe('current');
    expect(await lastEditorCheck(read({ ...song, name: 'Renamed', editedBy: { id: editor.id, notes } }))).toBe('current');
  });
  it('is changed since once the notes have another fingerprint', async () => {
    const song = fixtureSong('Sky', 'composed-song-v5', 'serialized');
    const notes = await notesFingerprint(another());
    expect(await lastEditorCheck(read({ ...song, editedBy: { ...editor, notes } }))).toBe('changed-since');
  });
});
