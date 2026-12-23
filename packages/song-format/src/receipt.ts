// The Library Receipt and the Last Editor as rules: the bytes a receipt signs, signing one,
// checking one against a song with no network, and telling whether a song's notes are still as
// its Last Editor left them (the App's ADR 0027). The shapes themselves are in schema.ts.
import { NOTES_FINGERPRINT_TAG, notesFingerprint } from './fingerprint.ts';
import type { LibraryReceipt, SongFile, SongLibrary } from './schema.ts';
import { base64Url, fromBase64Url, utf8, web, type WebKey } from './web.ts';

/** The public half of a key a Song Library signs receipts with: a P-256 key as a JWK. */
export type ReceiptPublicJwk = { kty: 'EC'; crv: 'P-256'; x: string; y: string };
/** The private half, which only a Song Library holds. */
export type ReceiptPrivateJwk = ReceiptPublicJwk & { d: string };

/** A key a reader may trust: its ID, the music App Service that signs with it, and its public half. */
export type ReceiptKey = {
  /** The ID a receipt names it by. It never repeats, across beta and production. */
  id: string;
  /** The address of the music App Service that signs with this key, such as https://music.specy.app. */
  origin: string;
  jwk: ReceiptPublicJwk;
};

/**
 * The public half of every key a Song Library signs or has signed receipts with. A new key is added
 * beside the old ones, so that receipts handed out before still check. A key that leaked is taken
 * out: its receipts then read `unknown-key`, and an App fetches them again, signed with the new one.
 *
 * Each is made on the owner's machine (specy-services, `receipt:keys`), its private half kept only
 * as that environment's Worker secret. A receipt signed with a key that is not listed reads
 * `unknown-key`, never `verified`.
 */
export const LIBRARY_RECEIPT_KEYS: readonly ReceiptKey[] = [
  {
    id: 'beta-1',
    origin: 'https://beta.nightchime-api.specy.app',
    jwk: {
      kty: 'EC',
      crv: 'P-256',
      x: '1I76nI3S46XUisBhxzjsaOtgNGzO5I9vLKjy79kn5yU',
      y: 'SIlSexX8_aaT8-tk2u7lIkGxkWJ4_Z2v6362B1OByVA',
    },
  },
  {
    id: 'prod-1',
    origin: 'https://nightchime-api.specy.app',
    jwk: {
      kty: 'EC',
      crv: 'P-256',
      x: 'FMw7c_svQg3UnP2iw0M3fpqrGudrOSiFq4Z0gpvQQ-s',
      y: 'iEpb3_g8EuB2QIj024PLRtu5VnGUXO-y5ffeaIY69pU',
    },
  },
];

/** A receipt with no signature yet: what a Song Library builds before it signs. */
export type UnsignedLibraryReceipt = Omit<LibraryReceipt, 'signature'>;

const SIGNED_PREFIX = 'specy-library-receipt-v1\n';
const KEY_ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN_ALGORITHM = { name: 'ECDSA', hash: 'SHA-256' } as const;

/**
 * The bytes a receipt's signature covers: a first line that keeps the signature from being valid
 * for anything else, then one JSON array of every field but `signature`, in this order, with no
 * white space. The array holds only text, whole numbers and null, and the schema refuses the
 * characters a text would need an escape for beyond `"` and `\`, so a reader written in any
 * language produces the same bytes: numbers in decimal digits, `null`, and text between double
 * quotes with `"` as `\"`, `\` as `\\` and every other character as it is, in UTF-8, with no
 * Unicode normalisation.
 */
export function libraryReceiptBytes(receipt: UnsignedLibraryReceipt): Uint8Array {
  const { song, author, remixOf } = receipt;
  return utf8(
    SIGNED_PREFIX +
      JSON.stringify([
        song.id,
        song.version,
        song.title,
        author.id,
        author.handle,
        author.name,
        remixOf === null
          ? null
          : [
              remixOf.id,
              remixOf.title,
              remixOf.author.id,
              remixOf.author.handle,
              remixOf.author.name,
            ],
        receipt.publishedAt,
        receipt.updatedAt,
        receipt.signedAt,
        receipt.notes,
        receipt.key,
      ])
  );
}

const imported = new Map<string, Promise<WebKey>>();

function keyOf(
  jwk: ReceiptPublicJwk | ReceiptPrivateJwk,
  usage: 'sign' | 'verify'
): Promise<WebKey> {
  const name = `${usage}:${jwk.x}:${jwk.y}`;
  let key = imported.get(name);
  if (key === undefined) {
    // Only the fields of the key itself: a JWK from elsewhere may carry `key_ops` or `alg` that
    // would make the import refuse this use.
    const plain =
      usage === 'sign' && 'd' in jwk
        ? { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }
        : { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
    key = web().crypto.subtle.importKey('jwk', plain, KEY_ALGORITHM, false, [usage]);
    imported.set(name, key);
    key.catch(() => imported.delete(name));
  }
  return key;
}

/** Signs a receipt with a Song Library's private key: ECDSA on P-256 with SHA-256, in base64url. */
export async function signLibraryReceipt(
  receipt: UnsignedLibraryReceipt,
  privateJwk: ReceiptPrivateJwk
): Promise<LibraryReceipt> {
  const key = await keyOf(privateJwk, 'sign');
  const signature = await web().crypto.subtle.sign(
    SIGN_ALGORITHM,
    key,
    libraryReceiptBytes(receipt)
  );
  return { ...receipt, signature: base64Url(new Uint8Array(signature)) };
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** A new key pair for signing receipts, as the two JWKs: for a Song Library's setup, and for tests. */
export async function makeReceiptKeyPair(): Promise<{
  publicJwk: ReceiptPublicJwk;
  privateJwk: ReceiptPrivateJwk;
}> {
  const subtle = web().crypto.subtle;
  const pair = await subtle.generateKey(KEY_ALGORITHM, true, ['sign', 'verify']);
  const made = await subtle.exportKey('jwk', pair.privateKey);
  const x = text(made['x']);
  const y = text(made['y']);
  const d = text(made['d']);
  if (x === null || y === null || d === null)
    throw new Error('The key pair did not export as a JWK');
  const publicJwk: ReceiptPublicJwk = { kty: 'EC', crv: 'P-256', x, y };
  return { publicJwk, privateJwk: { ...publicJwk, d } };
}

/**
 * The receipt of the Published Song a file is: the one inside `publishedAs` when the song was
 * published, else the one it was taken with. Undefined for a song that holds none.
 */
export function songReceipt(song: {
  library?: SongLibrary | undefined;
}): LibraryReceipt | undefined {
  return song.library?.publishedAs?.receipt ?? song.library?.receipt;
}

/**
 * The Published Song and version a file was taken from: its receipt's, or the bare ones left
 * where it has no receipt. Undefined for a song that was taken from none.
 */
export function songSource(song: {
  library?: SongLibrary | undefined;
}): { id: string; version: number } | undefined {
  const receipt = song.library?.receipt;
  if (receipt !== undefined) return { id: receipt.song.id, version: receipt.song.version };
  return song.library?.downloadedFrom;
}

/** What a check of a receipt against a song says. */
export const RECEIPT_CHECKS = [
  /** No trusted key has the receipt's key ID: it names a song this file came from, as a claim. */
  'unknown-key',
  /** The signature holds, and its Notes Fingerprint has a tag this package does not know: to be read as an unknown key is. */
  'unknown-notes',
  /** The signature does not match the receipt's fields. Nothing in it is to be shown. */
  'forged',
  /** The signature holds and the song's notes have another fingerprint: edited from that song, as a claim. */
  'edited',
  /** The signature holds and the song's notes have the receipt's fingerprint: published in the Song Library by its author. */
  'verified',
] as const;
export type ReceiptCheck = (typeof RECEIPT_CHECKS)[number];

/**
 * Checks a receipt against the song that holds it, with no network: the key, the signature, and
 * the song's own Notes Fingerprint. A reader says "published by", never "made by": a receipt names
 * whoever published.
 */
export async function checkLibraryReceipt(
  receipt: LibraryReceipt,
  song: SongFile,
  keys: readonly ReceiptKey[]
): Promise<ReceiptCheck> {
  const key = keys.find((known) => known.id === receipt.key);
  if (key === undefined) return 'unknown-key';
  const signature = fromBase64Url(receipt.signature);
  if (signature === null) return 'forged';
  const { signature: _, ...signed } = receipt;
  let holds: boolean;
  try {
    holds = await web().crypto.subtle.verify(
      SIGN_ALGORITHM,
      await keyOf(key.jwk, 'verify'),
      signature,
      libraryReceiptBytes(signed)
    );
  } catch {
    holds = false;
  }
  if (!holds) return 'forged';
  // Only once the signature holds: with a key that is known, a receipt nobody signed is forged
  // whatever its fingerprint's tag, and nothing of it is to be shown.
  if (!receipt.notes.startsWith(NOTES_FINGERPRINT_TAG)) return 'unknown-notes';
  return (await notesFingerprint(song)) === receipt.notes ? 'verified' : 'edited';
}

/** What a song's Last Editor is to its notes. */
export const LAST_EDITOR_CHECKS = [
  /** The song names no Last Editor. */
  'none',
  /** The notes are as the Last Editor left them: "last edited by". */
  'current',
  /** The notes have another fingerprint: "edited by, changed since". */
  'changed-since',
] as const;
export type LastEditorCheck = (typeof LAST_EDITOR_CHECKS)[number];

/** Whether a song's notes are still as its Last Editor left them. */
export async function lastEditorCheck(song: SongFile): Promise<LastEditorCheck> {
  if (song.editedBy === undefined) return 'none';
  return (await notesFingerprint(song)) === song.editedBy.notes ? 'current' : 'changed-since';
}
