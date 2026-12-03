/**
 * The public reads of the music App Service as they travel (specy-services, packages/specy-client/
 * src/music: wire.ts and the oRPC link client.ts builds), for the pages the App's Worker renders on
 * the server: a GET at /public/<procedure>, its input in the address as oRPC's `data` ({"json": …}),
 * and an answer of oRPC's RPC form, {"json": …, "meta": [["date", …path], …]}, an error being
 * {"json": {"code", "status", …}} with its HTTP status. The App's own client for the browser is still
 * to come (src/lib/music/start.ts); until then this is the one place that reads the wire, and only
 * what the three pages read: a song's page, a page of the library, an author's page.
 *
 * Every answer is read into the Contract's shapes (./contract.ts) field by field, so that one of
 * another shape is "no answer", never a page drawn from something it is not.
 */
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';
import {
  COMPLEXITY_LEVELS,
  GAMES,
  LINK_SERVICES,
  PROFILE_PICTURES,
  PUBLISHED_KINDS,
  SONG_CATEGORIES,
  type AuthorPage,
  type AuthorPageInput,
  type LibraryPage,
  type LibraryQuery,
  type LibrarySong,
  type LibrarySongInput,
  type LibrarySongPage,
  type ProfileLink,
  type PublicAuthor,
  type PublishedFacts,
  type ReviewSpread,
  type ReviewSummary,
} from './contract';

/** Where the public reads are served on the service, as wire.ts's MUSIC_PUBLIC_PATH. */
export const MUSIC_PUBLIC_PATH = '/public';

/**
 * The origin the pages' reads are addressed to: the service's own, or, where none is configured
 * (the development server's demo), a name that is no host. On the server every read to it goes
 * through the Worker's MUSIC binding (src/hooks.server.ts), which takes any host.
 */
export const MUSIC_PAGES_ORIGIN =
  MUSIC_SERVICE_ORIGIN === '' ? 'https://music.internal' : MUSIC_SERVICE_ORIGIN;

/** The procedures the pages read, by their path under MUSIC_PUBLIC_PATH. */
export type PublicProcedure = 'songs/get' | 'songs/list' | 'authors/get';

/**
 * A code no service sends: the server's answer to a read where no music service is there for this
 * request (the development server with the demo off), for the page to be drawn as with the switch
 * off.
 */
export const MUSIC_OFF = 'MUSIC_OFF';

/** The address of a public read, the same one the Contract's client sends, so that both share the edge's kept answer. */
export function publicReadAddress(
  procedure: PublicProcedure,
  input: LibrarySongInput | LibraryQuery | AuthorPageInput,
  origin: string = MUSIC_PAGES_ORIGIN
): string {
  const query = new URLSearchParams();
  query.append('data', JSON.stringify({ json: input }));
  return `${origin}${MUSIC_PUBLIC_PATH}/${procedure}?${query}`;
}

/** What a read gave: the value, none (404), the service saying no for now, or no service at all. */
export type PublicRead<T> =
  | { readonly kind: 'found'; readonly value: T }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'limited'; readonly retryAfterSeconds: number | null }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'off' };

type Segment = string | number;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The value an RPC answer carries, with what its meta names put back: dates, and `undefined` for a
 * value left out. Null for a body of another form, or meta of a kind these answers never carry.
 */
export function decodeRpc(body: unknown): { readonly value: unknown } | null {
  if (!isRecord(body) || !('json' in body)) return null;
  const meta = body['meta'];
  if (meta !== undefined && !Array.isArray(meta)) return null;
  const root: { json: unknown } = { json: body['json'] };
  for (const item of meta ?? []) {
    if (!Array.isArray(item) || item.length < 1) return null;
    const [kind, ...path] = item;
    if (
      !path.every(
        (segment): segment is Segment => typeof segment === 'string' || typeof segment === 'number'
      )
    )
      return null;
    if (kind !== 'date' && kind !== 'undefined') return null;
    if (
      !replaceAt(root, ['json', ...path], (found) => (kind === 'date' ? dateOf(found) : undefined))
    )
      return null;
  }
  return { value: root.json };
}

function dateOf(found: unknown): Date {
  return new Date(typeof found === 'string' ? found : Number.NaN);
}

function replaceAt(
  root: unknown,
  path: readonly Segment[],
  change: (found: unknown) => unknown
): boolean {
  let at: unknown = root;
  for (const [index, segment] of path.entries()) {
    const last = index === path.length - 1;
    if (Array.isArray(at) && typeof segment === 'number' && segment >= 0 && segment < at.length) {
      if (last) at[segment] = change(at[segment]);
      else at = at[segment];
    } else if (isRecord(at) && typeof segment === 'string' && Object.hasOwn(at, segment)) {
      if (last) at[segment] = change(at[segment]);
      else at = at[segment];
    } else return false;
  }
  return true;
}

/**
 * A value in the RPC form, as the service answers one: what the tests and the development
 * server's demo answer with. Dates go to the meta; a property left undefined is left out.
 */
export function encodeRpc(value: unknown): { json: unknown; meta?: (Segment | 'date')[][] } {
  const meta: (Segment | 'date')[][] = [];
  const walk = (at: unknown, path: Segment[]): unknown => {
    if (at instanceof Date) {
      meta.push(['date', ...path]);
      return Number.isNaN(at.getTime()) ? null : at.toISOString();
    }
    if (Array.isArray(at)) return at.map((item, index) => walk(item, [...path, index]));
    if (isRecord(at)) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(at))
        if (item !== undefined) out[key] = walk(item, [...path, key]);
      return out;
    }
    return at;
  };
  const json = walk(value, []);
  return meta.length === 0 ? { json } : { json, meta };
}

/** The error an answer of a failed call carries: its code, from the RPC form or AppPages' own. */
function errorCodeOf(body: unknown): string | null {
  const decoded = decodeRpc(body);
  const json = decoded === null ? body : decoded.value;
  return isRecord(json) && typeof json['code'] === 'string' ? json['code'] : null;
}

/** The codes by which a read says that what it names is not there (or not shown). */
const NOT_FOUND_CODES = new Set(['PUBLISHED_SONG_NOT_FOUND', 'AUTHOR_NOT_FOUND', 'NOT_FOUND']);

/**
 * Reads one public read with `fetch` (SvelteKit's, in a load) and reads its answer with `read`.
 * Never throws: no answer, or one of another shape, is 'unavailable'.
 */
export async function readPublic<T>(
  fetch: typeof globalThis.fetch,
  address: string,
  read: (value: unknown) => T | null
): Promise<PublicRead<T>> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(address);
    body = await response.json();
  } catch {
    return { kind: 'unavailable' };
  }
  if (!response.ok) {
    const code = errorCodeOf(body);
    if (code === MUSIC_OFF) return { kind: 'off' };
    if (response.status === 404 && code !== null && NOT_FOUND_CODES.has(code))
      return { kind: 'not-found' };
    if (response.status === 429 || code === 'RATE_LIMITED') {
      const after = Number(response.headers.get('retry-after'));
      return {
        kind: 'limited',
        retryAfterSeconds: Number.isFinite(after) && after > 0 ? after : null,
      };
    }
    return { kind: 'unavailable' };
  }
  const decoded = decodeRpc(body);
  const value = decoded === null ? null : read(decoded.value);
  return value === null ? { kind: 'unavailable' } : { kind: 'found', value };
}

// ---- the answers' shapes, read field by field ----

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const date = (value: unknown): Date | null =>
  value instanceof Date && !Number.isNaN(value.getTime()) ? value : null;

function oneOf<T>(known: readonly T[], value: unknown): T | null {
  return known.find((one) => one === value) ?? null;
}

/** Each item read, or null when one of them is not of its shape. */
function listOf<T>(value: unknown, item: (one: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const out: T[] = [];
  for (const one of value) {
    const read = item(one);
    if (read === null) return null;
    out.push(read);
  }
  return out;
}

/** A field that may be null: `undefined` when it is neither null nor of its shape. */
function nullable<T>(value: unknown, read: (value: unknown) => T | null): T | null | undefined {
  if (value === null) return null;
  const got = read(value);
  return got === null ? undefined : got;
}

function readAuthor(value: unknown): PublicAuthor | null {
  if (!isRecord(value)) return null;
  const id = text(value['id']);
  const handle = text(value['handle']);
  const displayName = nullable(value['displayName'], text);
  const picture = nullable(value['picture'], (one) => oneOf(PROFILE_PICTURES, one));
  if (id === null || handle === null || displayName === undefined || picture === undefined)
    return null;
  return { id, handle, displayName, picture };
}

function readFacts(value: unknown): PublishedFacts | null {
  if (!isRecord(value)) return null;
  const game = oneOf(GAMES, value['game']);
  const kind = oneOf(PUBLISHED_KINDS, value['kind']);
  const instruments = listOf(value['instruments'], text);
  const lengthMs = finite(value['lengthMs']);
  const noteCount = count(value['noteCount']);
  const bpm = finite(value['bpm']);
  const complexity = oneOf(COMPLEXITY_LEVELS, value['complexity']);
  if (game === null || kind === null || instruments === null || lengthMs === null) return null;
  if (noteCount === null || bpm === null || complexity === null) return null;
  return { game, kind, instruments, lengthMs, noteCount, bpm, complexity };
}

function readReviews(value: unknown): ReviewSummary | null {
  if (!isRecord(value)) return null;
  const reviews = count(value['count']);
  const overall = nullable(value['overall'], finite);
  const accuracy = nullable(value['accuracy'], finite);
  const playability = nullable(value['playability'], finite);
  if (
    reviews === null ||
    overall === undefined ||
    accuracy === undefined ||
    playability === undefined
  )
    return null;
  return { count: reviews, overall, accuracy, playability };
}

export function readLibrarySong(value: unknown): LibrarySong | null {
  if (!isRecord(value)) return null;
  const id = text(value['id']);
  const version = count(value['version']);
  const title = text(value['title']);
  const artist = nullable(value['artist'], text);
  const author = readAuthor(value['author']);
  const facts = readFacts(value['facts']);
  const downloads = count(value['downloads']);
  const reviews = readReviews(value['reviews']);
  const publishedAt = date(value['publishedAt']);
  const updatedAt = date(value['updatedAt']);
  if (id === null || version === null || title === null || artist === undefined) return null;
  if (author === null || facts === null || downloads === null || reviews === null) return null;
  if (publishedAt === null || updatedAt === null) return null;
  return { id, version, title, artist, author, facts, downloads, reviews, publishedAt, updatedAt };
}

function readSpread(value: unknown): ReviewSpread | null {
  const counts = listOf(value, count);
  if (counts === null || counts.length !== 5) return null;
  const [one, two, three, four, five] = counts;
  return [one, two, three, four, five];
}

export function readSongPage(value: unknown): LibrarySongPage | null {
  if (!isRecord(value) || !isRecord(value['song']) || !isRecord(value['remixes'])) return null;
  const song = readLibrarySong(value['song']);
  const description = nullable(value['song']['description'], text);
  const categories = listOf(value['song']['categories'], (one) => oneOf(SONG_CATEGORIES, one));
  const reviewSpread = nullable(value['reviewSpread'], readSpread);
  const editedFrom = nullable(value['editedFrom'], readLibrarySong);
  const remixes = listOf(value['remixes']['songs'], readLibrarySong);
  const remixCount = count(value['remixes']['count']);
  if (song === null || description === undefined || categories === null) return null;
  if (
    reviewSpread === undefined ||
    editedFrom === undefined ||
    remixes === null ||
    remixCount === null
  )
    return null;
  return {
    song: { ...song, description, categories },
    reviewSpread,
    editedFrom,
    remixes: { songs: remixes, count: remixCount },
  };
}

export function readLibraryPage(value: unknown): LibraryPage | null {
  if (!isRecord(value)) return null;
  const songs = listOf(value['songs'], readLibrarySong);
  const next = nullable(value['next'], text);
  if (songs === null || next === undefined) return null;
  return { songs, next };
}

function readLink(value: unknown): ProfileLink | null {
  if (!isRecord(value)) return null;
  const service = oneOf(LINK_SERVICES, value['service']);
  const name = text(value['name']);
  return service === null || name === null ? null : { service, name };
}

export function readAuthorPage(value: unknown): AuthorPage | null {
  const page = readLibraryPage(value);
  if (page === null || !isRecord(value)) return null;
  const author = readAuthor(value['author']);
  const raw = value['author'];
  if (author === null || !isRecord(raw)) return null;
  const songs = count(raw['songs']);
  const downloads = count(raw['downloads']);
  const description = nullable(raw['description'], text);
  const links = listOf(raw['links'], readLink);
  if (songs === null || downloads === null || description === undefined || links === null)
    return null;
  return { ...page, author: { ...author, songs, downloads, description, links } };
}
