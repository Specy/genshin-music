/**
 * The public reads of the music App Service for the pages the App's Worker renders on the server
 * (./library/serverPages.ts): the Contract's typed client (@specy/specy-client/music/client), given
 * the load's own fetch, so that on the server each read goes to the music service through
 * src/hooks.server.ts (the Worker's MUSIC binding, $lib/server/musicPages.ts), and in the browser,
 * as it takes the page over, SvelteKit's fetch answers it with what the server read. The client
 * sends a public read as the browser's client does, a plain GET at /public/<procedure> with its
 * input in the address, so that both are one address and share the edge's kept answer.
 */
import { createMusicClient, isDefinedError, safe } from '@specy/specy-client/music/client';
import { MUSIC_PUBLIC_PATH, musicPublicContract } from '@specy/specy-client/music';
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';
import type { AuthorPageInput, LibraryQuery } from './contract';

export { MUSIC_PUBLIC_PATH, musicPublicContract };

/** A schema of a procedure's answer, as the Contract holds it (Standard Schema). */
interface OutputSchema {
  readonly '~standard': { validate(value: unknown): unknown };
}

/** What of a procedure's Contract an answer is checked against: the schemas of its output. */
export interface ContractProcedure {
  readonly '~orpc': { readonly outputSchemas?: readonly OutputSchema[] | undefined };
}

/**
 * Whether `value` is an answer the procedure's Contract allows: the client reads an answer back as
 * it came, with no check of its own, so that an answer with a field missing, or a date the client
 * could not put back, would reach the App as if it were one.
 */
export async function answersContract(
  value: unknown,
  procedure: ContractProcedure
): Promise<boolean> {
  const schemas = procedure['~orpc'].outputSchemas ?? [];
  for (const schema of schemas) {
    const result: unknown = await schema['~standard'].validate(value);
    if (!isRecord(result) || result['issues'] !== undefined) return false;
  }
  return true;
}

/**
 * The origin the pages' reads are addressed to: the service's own, or, where none is configured
 * (the development server's demo), a name that is no host. On the server every read to it goes
 * through the Worker's MUSIC binding (src/hooks.server.ts), which takes any host.
 */
export const MUSIC_PAGES_ORIGIN =
  MUSIC_SERVICE_ORIGIN === '' ? 'https://music.internal' : MUSIC_SERVICE_ORIGIN;

/**
 * A code no service sends: the server's answer to a read where no music service is there for this
 * request (the development server with the demo off), for the page to be drawn as with the switch
 * off.
 */
export const MUSIC_OFF = 'MUSIC_OFF';

/** What a read gave: the value, none (404), the service saying no for now, or no service at all. */
export type PublicRead<T> =
  | { readonly kind: 'found'; readonly value: T }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'limited'; readonly retryAfterSeconds: number | null }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'off' };

/**
 * The headers of an answer that the Contract's client reads by name (oRPC's fetch adapter): the
 * server's page keeps only these of each read (src/hooks.server.ts), and SvelteKit's fetch in a load
 * throws when any other is read by name, so the client must never need another one, such as the
 * Retry-After of a limit: the error's own data says how long to wait (readPublic).
 */
const CLIENT_READS: ReadonlySet<string> = new Set([
  'content-type',
  'content-length',
  'content-disposition',
]);

/** Whether the page keeps `name` of a read's answer (src/hooks.server.ts, filterSerializedResponseHeaders). */
export function clientReadsHeader(name: string): boolean {
  return CLIENT_READS.has(name.toLowerCase());
}

/** The public reads, as the pages' loads read them with `fetch` (SvelteKit's, in a load). */
export function pagesReader(fetch: typeof globalThis.fetch) {
  return createMusicClient({ origin: MUSIC_PAGES_ORIGIN, fetch: (url, init) => fetch(url, init) })
    .public;
}

/** A list as the client takes it, from one the App holds read-only. */
export function listOf<T>(list: readonly T[]): T[];
export function listOf<T>(list: readonly T[] | undefined): T[] | undefined;
export function listOf<T>(list: readonly T[] | undefined): T[] | undefined {
  return list === undefined ? undefined : [...list];
}

/** A query of the library as the client takes it. */
export function listInput(query: LibraryQuery) {
  return {
    ...query,
    kinds: listOf(query.kinds),
    complexity: listOf(query.complexity),
    lengths: listOf(query.lengths),
    instruments: listOf(query.instruments),
    categories: listOf(query.categories),
  };
}

/**
 * A query of an author's songs as the client takes it: its filters are the library's, lists
 * included, which the client that carries them takes as lists it may change (listInput).
 */
export function authorInput(query: AuthorPageInput) {
  return {
    ...query,
    kinds: listOf(query.kinds),
    complexity: listOf(query.complexity),
    lengths: listOf(query.lengths),
    instruments: listOf(query.instruments),
    categories: listOf(query.categories),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlainObject(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The codes by which a read says that what it names is not there (or not shown). */
const NOT_FOUND_CODES: ReadonlySet<unknown> = new Set([
  'PUBLISHED_SONG_NOT_FOUND',
  'AUTHOR_NOT_FOUND',
  'SHARE_LINK_NOT_FOUND',
]);

/**
 * One public read of `procedure`, as a page is drawn from it. Never throws: no answer, or one the
 * client cannot read or the Contract does not allow, is 'unavailable'.
 */
export async function readPublic<T, E>(
  read: Promise<T> & { readonly __error?: { readonly type: E } },
  procedure: ContractProcedure
): Promise<PublicRead<T>> {
  const result = await safe(read);
  // Every answer of the Contract is a plain object of its output's shape; anything else, such as a
  // page put in the service's place, is no answer.
  if (result.isSuccess) {
    if (isPlainObject(result.data) && (await answersContract(result.data, procedure)))
      return { kind: 'found', value: result.data };
    console.error('music: a public read gave an answer the Contract does not allow');
    return { kind: 'unavailable' };
  }
  const thrown: unknown = result.error;
  const code = isRecord(thrown) ? thrown['code'] : null;
  if (code === MUSIC_OFF) return { kind: 'off' };
  if (isDefinedError(thrown) && NOT_FOUND_CODES.has(code)) return { kind: 'not-found' };
  if (code === 'RATE_LIMITED') {
    const data = isRecord(thrown) ? thrown['data'] : null;
    const after = isRecord(data) ? data['retryAfterSeconds'] : null;
    return {
      kind: 'limited',
      retryAfterSeconds:
        typeof after === 'number' && Number.isFinite(after) && after > 0 ? after : null,
    };
  }
  console.error('music: a public read gave no answer', thrown);
  return { kind: 'unavailable' };
}
