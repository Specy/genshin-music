// One Library Receipt with everything needed to check an implementation against this package: the
// public half of the key that signed it, the receipt, and the bytes its signature covers as text.
// The key pair was made for this vector alone and its private half was thrown away, so nothing
// else can ever be signed with it. The package's own tests check it, the music App Service's check
// it, and a reader written in another language can.
import type { LibraryReceipt } from './schema.ts';
import type { ReceiptKey } from './receipt.ts';

export const RECEIPT_VECTOR_KEY: ReceiptKey = {
  id: 'test-1',
  origin: 'https://vector.invalid',
  jwk: {
    kty: 'EC',
    crv: 'P-256',
    x: 'Cd3sJLBt6LAUKxRmU0d2FgLdsQB4rs-v8kVgh4SjUzQ',
    y: '7UXJ5nHI-nrW396CA22E9V_RRJwu0AD1U-Iv0tZC4-Q',
  },
};

/**
 * A receipt whose texts need both escapes and hold characters beyond ASCII. Its `notes` is the
 * Notes Fingerprint of the App's fixture `test/fixtures/Sky/composed-song-v5.json` ("serialized").
 */
export const RECEIPT_VECTOR: LibraryReceipt = {
  song: {
    id: 'AbCdEfGh_-012345',
    version: 3,
    title: 'A "quoted" title \\ with a slash, é and 音',
  },
  author: { id: 'profile_0123456789', handle: 'bob.the-builder_1', name: 'Bob "B" Böb' },
  remixOf: {
    id: 'ZyXwVuTs_-987654',
    title: '原曲',
    author: { id: 'profile_9876543210', handle: 'alice', name: null },
  },
  publishedAt: 1765411200000,
  updatedAt: 1765497600000,
  signedAt: 1765500000000,
  notes: 'notes-v1:aHvz5VIJa-Ht24ZFCBp7MxhAD4AqPKqec93RhAWxRfk',
  key: 'test-1',
  signature:
    'hgNStQOfOfC49SULGLJOB3zfMD6faMwg9ETWEAOPiAQbmB7M5t4JvKK1K8ia0-hsusZa2VX3eE-4ZYeRC1APOg',
};

/** The bytes RECEIPT_VECTOR's signature covers, as the text they are the UTF-8 of. */
export const RECEIPT_VECTOR_SIGNED_TEXT =
  'specy-library-receipt-v1\n' +
  '["AbCdEfGh_-012345",3,"A \\"quoted\\" title \\\\ with a slash, é and 音",' +
  '"profile_0123456789","bob.the-builder_1","Bob \\"B\\" Böb",' +
  '["ZyXwVuTs_-987654","原曲","profile_9876543210","alice",null],' +
  '1765411200000,1765497600000,1765500000000,' +
  '"notes-v1:aHvz5VIJa-Ht24ZFCBp7MxhAD4AqPKqec93RhAWxRfk","test-1"]';
