// The few Web APIs the package uses for a Notes Fingerprint and a Library Receipt: WebCrypto, the
// text encoder, and base64. The browser, a Worker and Node all have them as globals, but the
// package compiles with neither DOM nor Node types (tsconfig.src.json), so they are described here
// by their shape and read from the global object, with no declaration another build could clash
// with.

/** A key as WebCrypto hands it back: opaque here, and only ever passed back to WebCrypto. */
export type WebKey = { readonly type: string };

type KeyAlgorithm = { name: 'ECDSA'; namedCurve: 'P-256' };
type SignAlgorithm = { name: 'ECDSA'; hash: 'SHA-256' };

type Subtle = {
  digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer>;
  importKey(
    format: 'jwk',
    key: object,
    algorithm: KeyAlgorithm,
    extractable: boolean,
    usages: readonly ('sign' | 'verify')[]
  ): Promise<WebKey>;
  generateKey(
    algorithm: KeyAlgorithm,
    extractable: boolean,
    usages: readonly ('sign' | 'verify')[]
  ): Promise<{ publicKey: WebKey; privateKey: WebKey }>;
  exportKey(format: 'jwk', key: WebKey): Promise<Record<string, unknown>>;
  sign(algorithm: SignAlgorithm, key: WebKey, data: Uint8Array): Promise<ArrayBuffer>;
  verify(
    algorithm: SignAlgorithm,
    key: WebKey,
    signature: Uint8Array,
    data: Uint8Array
  ): Promise<boolean>;
};

type Web = {
  crypto: { subtle: Subtle };
  TextEncoder: new () => { encode(text: string): Uint8Array };
  btoa(data: string): string;
  atob(data: string): string;
};

function isWeb(value: unknown): value is Web {
  if (typeof value !== 'object' || value === null) return false;
  if (!('crypto' in value) || typeof value.crypto !== 'object' || value.crypto === null) {
    return false;
  }
  if (!('subtle' in value.crypto) || typeof value.crypto.subtle !== 'object') return false;
  if (!('TextEncoder' in value) || typeof value.TextEncoder !== 'function') return false;
  if (!('btoa' in value) || typeof value.btoa !== 'function') return false;
  return 'atob' in value && typeof value.atob === 'function';
}

/** The Web APIs of wherever this runs. Throws where there are none, which is nowhere the package is used. */
export function web(): Web {
  const here: unknown = globalThis;
  if (!isWeb(here)) {
    throw new Error('@specy/song-format needs WebCrypto, TextEncoder, btoa and atob');
  }
  return here;
}

/** A text as its UTF-8 bytes. */
export function utf8(text: string): Uint8Array {
  return new (web().TextEncoder)().encode(text);
}

/** Bytes in base64url with no padding. */
export function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return web().btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** The bytes of a base64url text with no padding, or null when it is not one. */
export function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const padded =
    text.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (text.length % 4)) % 4);
  let binary: string;
  try {
    binary = web().atob(padded);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** The SHA-256 of a text's UTF-8 bytes, in base64url with no padding: 43 characters. */
export async function sha256Base64Url(text: string): Promise<string> {
  return base64Url(new Uint8Array(await web().crypto.subtle.digest('SHA-256', utf8(text))));
}
