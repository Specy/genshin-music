/**
 * What the Song Library keeps on this device for reading with no connection (the interface study,
 * 3.15, addition A9): the last lists of songs a person saw on the library's page, the pages of the
 * last songs they opened, and the files of the last songs they opened or listened to. The service
 * worker keeps none of the music service's answers, on purpose; they are kept here instead, in an
 * IndexedDB database of their own, bounded in number and in size, and the pages show them only when the
 * service gives no answer, marked as seen earlier. Each is an answer a page took, as it came, kept
 * for whoever was signed in when it was asked for; the one kept last replaces the one before. What
 * was seen while someone was signed in is theirs alone: it is shown to nobody else, and goes when
 * their session ends, however it ends (forgetAllBut, called by MusicShell.svelte).
 */
import { APP_NAME } from '$core/legacyConfig';
import { readLibraryReceipt, type LibraryReceipt } from '$core/Songs/songLibrary';
import { accountStore } from '$stores/AccountStore.svelte';
import { decodeSongFileInWorker } from '$lib/sync/songFileWorker';
import {
  COMPLEXITY_LEVELS,
  GAMES,
  PROFILE_PICTURES,
  PUBLISHED_KINDS,
  SONG_CATEGORIES,
  type LibrarySong,
  type LibrarySongPage,
  type MusicError,
  type PublicAuthor,
  type PublishedFacts,
  type ReviewSpread,
  type ReviewSummary,
} from '../contract';
import { storageNameOf } from '../demoChoice';
import type { MusicAppService } from '../service';
import { music } from '../switch.svelte';
import type { FileAnswer } from './download';
import { readerPasses, type ReaderPassKeeper } from './readerPass';
import { language, t } from '$i18n/binding.svelte';

/** The most lists of songs kept, the last seen first, the most songs of each, and the most bytes of them all. */
export const KEPT_LISTS_MAX = 8;
export const KEPT_LIST_SONGS_MAX = 60;
export const KEPT_LISTS_BYTES_MAX = 512 * 1024;
/** The most songs' pages kept, and the most bytes of them all: a page holds its Remixes' rows. */
export const KEPT_SONGS_MAX = 20;
export const KEPT_SONGS_BYTES_MAX = 512 * 1024;
/** The most songs' files kept, the largest one kept, and the most bytes of them all. */
export const KEPT_FILES_MAX = 20;
export const KEPT_FILE_BYTES_MAX = 256 * 1024;
export const KEPT_FILES_BYTES_MAX = 2 * 1024 * 1024;
/**
 * The longest the database is waited for, to open or to answer: past it, nothing is kept, and the
 * next ask tries again. Another tab can hold an open back for as long as it is open.
 */
export const KEPT_WAIT_MS = 3000;
/** How long an open that was given up on and never ended holds the next one back. */
export const KEPT_RETRY_MS = 30_000;

/**
 * Whose what is kept is: the Account that was signed in when it was asked for, or null for nobody.
 * It is part of what each thing is stored under, so that what one saw never replaces what another
 * saw of the same list or song.
 */
export type Owner = string | null;

/** A list of songs as the library's page showed it, under its view's address (view.ts, viewKey). */
export interface KeptList {
  readonly view: string;
  /** When it was seen, in milliseconds since 1970. */
  readonly at: number;
  readonly songs: readonly LibrarySong[];
}

/** A song's page as it was last seen. */
export interface KeptSong {
  readonly at: number;
  readonly page: LibrarySongPage;
}

/** A song's file as it was last read. */
export interface KeptFile {
  readonly at: number;
  readonly bytes: Uint8Array;
  /** Whose it is: the Account it was kept for, shown to them alone, or null, shown to anyone. */
  readonly account: Owner;
}

/**
 * Each `keep` keeps for the owner its caller read as its request began, and only while that is
 * still who is signed in; with `undefined`, not known yet, nothing is kept. Each read gives what
 * `owner` may see: what they saw, and what was seen signed out, the one seen last of each.
 */
export interface LibraryKeeper {
  /** Who is signed in now, as `keep` takes it: undefined while it is not known yet. */
  owner(): Owner | undefined;
  keepList(owner: Owner | undefined, view: string, songs: readonly LibrarySong[]): Promise<void>;
  /** The lists `owner` may see, the last seen first. */
  lists(owner: Owner | undefined): Promise<readonly KeptList[]>;
  keepSong(owner: Owner | undefined, page: LibrarySongPage): Promise<void>;
  song(owner: Owner | undefined, id: string): Promise<KeptSong | null>;
  keepFile(
    owner: Owner | undefined,
    song: Pick<LibrarySong, 'id' | 'version'>,
    bytes: Uint8Array
  ): Promise<void>;
  file(
    owner: Owner | undefined,
    song: Pick<LibrarySong, 'id' | 'version'>
  ): Promise<KeptFile | null>;
  /** Forgets a song that is no longer in the library: its page, its files, and its place in every list. */
  forgetSong(id: string): Promise<void>;
  /**
   * Forgets what every Account but `owner` saw, unless who is signed in is no longer `owner`:
   * then the call for the session after it does.
   */
  forgetAllBut(owner: Owner): Promise<void>;
}

export interface KeeperOptions {
  readonly name: string;
  /** The browser's IndexedDB when left out. */
  readonly factory?: IDBFactory;
  /** Who is signed in: their Account, null for nobody, or undefined while it is not known yet. */
  readonly account: () => Owner | undefined;
  readonly now?: () => number;
}

/** 2: each record under its owner and its key, with its size and the counter of its keeping. */
const VERSION = 2;
const STORE_NAMES = ['lists', 'songs', 'files'] as const;
type StoreName = (typeof STORE_NAMES)[number];

// ---- What is stored, and how it is read back: dates as numbers, everything checked. ----

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function nullable<T>(
  value: unknown,
  parse: (value: unknown) => T | undefined
): T | null | undefined {
  return value === null ? null : parse(value);
}

function oneOf<T>(known: readonly T[]): (value: unknown) => T | undefined {
  return (value) => known.find((one) => one === value);
}

function listOf<T>(value: unknown, parse: (value: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: readonly unknown[] = value;
  const parsed: T[] = [];
  for (const item of items) {
    const one = parse(item);
    if (one === undefined) return undefined;
    parsed.push(one);
  }
  return parsed;
}

function storedSong(song: LibrarySong) {
  return {
    id: song.id,
    version: song.version,
    title: song.title,
    artist: song.artist,
    author: { ...song.author },
    facts: { ...song.facts, instruments: [...song.facts.instruments] },
    downloads: song.downloads,
    reviews: { ...song.reviews },
    publishedAt: song.publishedAt.getTime(),
    updatedAt: song.updatedAt.getTime(),
  };
}

function parseAuthor(value: unknown): PublicAuthor | undefined {
  if (!isObject(value)) return undefined;
  const id = text(value.id);
  const handle = text(value.handle);
  const displayName = nullable(value.displayName, text);
  const picture = nullable(value.picture, oneOf(PROFILE_PICTURES));
  if (id === undefined || handle === undefined || displayName === undefined) return undefined;
  if (picture === undefined) return undefined;
  return { id, handle, displayName, picture };
}

function parseFacts(value: unknown): PublishedFacts | undefined {
  if (!isObject(value)) return undefined;
  const game = oneOf(GAMES)(value.game);
  const kind = oneOf(PUBLISHED_KINDS)(value.kind);
  const complexity = oneOf(COMPLEXITY_LEVELS)(value.complexity);
  const instruments = listOf(value.instruments, text);
  const lengthMs = count(value.lengthMs);
  const noteCount = count(value.noteCount);
  const bpm = count(value.bpm);
  const keyboardFit = count(value.keyboardFit);
  if (game === undefined || kind === undefined || complexity === undefined) return undefined;
  if (instruments === undefined || lengthMs === undefined) return undefined;
  if (noteCount === undefined || bpm === undefined || keyboardFit === undefined) return undefined;
  return { game, kind, instruments, lengthMs, noteCount, bpm, complexity, keyboardFit };
}

function parseReviews(value: unknown): ReviewSummary | undefined {
  if (!isObject(value)) return undefined;
  const reviews = count(value.count);
  const overall = nullable(value.overall, count);
  const accuracy = nullable(value.accuracy, count);
  const playability = nullable(value.playability, count);
  if (reviews === undefined || overall === undefined) return undefined;
  if (accuracy === undefined || playability === undefined) return undefined;
  return { count: reviews, overall, accuracy, playability };
}

function parseSong(value: unknown): LibrarySong | undefined {
  if (!isObject(value)) return undefined;
  const id = text(value.id);
  const version = count(value.version);
  const title = text(value.title);
  const artist = nullable(value.artist, text);
  const author = parseAuthor(value.author);
  const facts = parseFacts(value.facts);
  const downloads = count(value.downloads);
  const reviews = parseReviews(value.reviews);
  const publishedAt = count(value.publishedAt);
  const updatedAt = count(value.updatedAt);
  if (id === undefined || version === undefined || title === undefined) return undefined;
  if (artist === undefined || author === undefined || facts === undefined) return undefined;
  if (downloads === undefined || reviews === undefined) return undefined;
  if (publishedAt === undefined || updatedAt === undefined) return undefined;
  return {
    id,
    version,
    title,
    artist,
    author,
    facts,
    downloads,
    reviews,
    publishedAt: new Date(publishedAt),
    updatedAt: new Date(updatedAt),
  };
}

function parseSpread(value: unknown): ReviewSpread | undefined {
  const counts = listOf(value, count);
  if (counts === undefined || counts.length !== 5) return undefined;
  const [one, two, three, four, five] = counts;
  return [one, two, three, four, five];
}

function storedPage(page: LibrarySongPage) {
  return {
    song: {
      ...storedSong(page.song),
      description: page.song.description,
      categories: [...page.song.categories],
    },
    reviewSpread: page.reviewSpread === null ? null : [...page.reviewSpread],
    editedFrom: page.editedFrom === null ? null : storedSong(page.editedFrom),
    remixes: { songs: page.remixes.songs.map(storedSong), count: page.remixes.count },
  };
}

function parsePage(value: unknown): LibrarySongPage | undefined {
  if (!isObject(value) || !isObject(value.song) || !isObject(value.remixes)) return undefined;
  const song = parseSong(value.song);
  const description = nullable(value.song.description, text);
  const categories = listOf(value.song.categories, oneOf(SONG_CATEGORIES));
  const reviewSpread = nullable(value.reviewSpread, parseSpread);
  const editedFrom = nullable(value.editedFrom, parseSong);
  const remixes = listOf(value.remixes.songs, parseSong);
  const remixCount = count(value.remixes.count);
  if (song === undefined || description === undefined || categories === undefined) return undefined;
  if (reviewSpread === undefined || editedFrom === undefined) return undefined;
  if (remixes === undefined || remixCount === undefined) return undefined;
  return {
    song: { ...song, description, categories },
    reviewSpread,
    editedFrom,
    remixes: { songs: remixes, count: remixCount },
  };
}

/**
 * What every record has: where it is stored (its owner and its key), its key, whose it is, when it
 * was seen, its size in bytes, and the counter of its keeping, which only goes up: what goes first
 * past the bounds is what was kept first, whatever the clock said.
 */
interface RecordMeta {
  readonly slot: string;
  readonly key: string;
  readonly account: Owner;
  readonly at: number;
  readonly size: number;
  readonly order: number;
}

function metaOf(value: unknown): RecordMeta | undefined {
  if (!isObject(value)) return undefined;
  const slot = text(value.slot);
  const key = text(value.key);
  const account = nullable(value.account, text);
  const at = count(value.at);
  const size = count(value.size);
  const order = count(value.order);
  if (slot === undefined || key === undefined || account === undefined) return undefined;
  if (at === undefined || size === undefined || order === undefined) return undefined;
  return { slot, key, account, at, size, order };
}

const slotOf = (account: Owner, key: string) => `${account ?? ''}\n${key}`;

/** What `owner` may see of what is stored: theirs, and what was seen signed out; for each key, the one kept last. */
function seenBy(owner: Owner, values: readonly unknown[]) {
  const found = new Map<
    string,
    { readonly meta: RecordMeta; readonly value: Record<string, unknown> }
  >();
  for (const value of values) {
    const meta = metaOf(value);
    if (meta === undefined || !isObject(value)) continue;
    if (meta.account !== null && meta.account !== owner) continue;
    const other = found.get(meta.key);
    if (other === undefined || other.meta.order < meta.order) found.set(meta.key, { meta, value });
  }
  return [...found.values()];
}

/** The size of what a record holds: a file's bytes, or the rest as the text it is stored as. */
function sizeOf(record: Record<string, unknown>): number {
  if (ArrayBuffer.isView(record.bytes)) return record.bytes.byteLength;
  return new TextEncoder().encode(JSON.stringify(record)).byteLength;
}

const fileKey = (song: Pick<LibrarySong, 'id' | 'version'>) => `${song.id}:${song.version}`;

// ---- The database ----

function request<T>(asked: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error);
  });
}

/** Settles as `transaction` ends; awaited by whoever started it, and never left unhandled. */
function finished(transaction: IDBTransaction): Promise<void> {
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
  done.catch(() => {});
  return done;
}

export function libraryKeeperOf(options: KeeperOptions): LibraryKeeper {
  const now = options.now ?? Date.now;
  const factory = () => options.factory ?? indexedDB;
  let opened: Promise<IDBDatabase> | null = null;
  /**
   * An open given up on that the database has not ended yet: the opens after it would wait behind
   * it, so none is asked until it ends, or for KEPT_RETRY_MS, should it never end.
   */
  let stalled: ReturnType<typeof setTimeout> | null = null;
  const unstall = () => {
    if (stalled !== null) clearTimeout(stalled);
    stalled = null;
  };

  /**
   * The database, opened once and kept open. An open that fails, is blocked by another tab or takes
   * too long ends in an error, so that what asked finds nothing kept, and an ask once it has ended
   * opens it again; a connection that opens after that is closed at once.
   */
  function open(): Promise<IDBDatabase> {
    if (opened !== null) return opened;
    if (stalled !== null) return Promise.reject(new Error('the database is still held'));
    const attempt = new Promise<IDBDatabase>((resolve, reject) => {
      let settled = false;
      let asked: IDBOpenDBRequest | null = null;
      const give = (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (asked !== null) stalled = setTimeout(unstall, KEPT_RETRY_MS);
        reject(error);
      };
      const timer = setTimeout(() => give(new Error('the database did not open')), KEPT_WAIT_MS);
      let opening: IDBOpenDBRequest;
      try {
        opening = factory().open(options.name, VERSION);
      } catch (error) {
        give(error);
        return;
      }
      asked = opening;
      opening.onupgradeneeded = () => {
        const db = opening.result;
        // Nothing of the first version is read back: its records had no owner in their key.
        for (const store of [...db.objectStoreNames]) db.deleteObjectStore(store);
        for (const store of STORE_NAMES) db.createObjectStore(store, { keyPath: 'slot' });
      };
      opening.onblocked = () => give(new Error('the database is held by another tab'));
      opening.onerror = () => {
        give(opening.error);
        unstall();
      };
      opening.onsuccess = () => {
        const db = opening.result;
        if (settled) {
          db.close();
          unstall();
          return;
        }
        settled = true;
        clearTimeout(timer);
        const letGo = () => {
          if (opened === attempt) opened = null;
        };
        // A later build asks for another version: this tab lets go, and opens it again when asked.
        db.onversionchange = () => {
          db.close();
          letGo();
        };
        db.onclose = letGo;
        resolve(db);
      };
    });
    opened = attempt;
    attempt.catch(() => {
      if (opened === attempt) opened = null;
    });
    return attempt;
  }

  /**
   * Keeps `record` under `key` for `owner`, in the place of what they had kept under it, unless
   * `owner` is no longer who is signed in; then forgets what is past the store's bounds, what was
   * kept first going first. The owner is looked at as the transaction starts: IndexedDB runs the
   * transactions of a store one after the other in the order they start, in every tab, so that a
   * forgetting started once the session changed runs after this one, and this one, started after,
   * keeps nothing.
   */
  async function keep(
    store: StoreName,
    owner: Owner | undefined,
    key: string,
    record: Record<string, unknown>,
    bounds: { readonly count: number; readonly bytes: number }
  ): Promise<void> {
    if (owner === undefined) return;
    const db = await open();
    if (options.account() !== owner) return;
    const writing = db.transaction(store, 'readwrite');
    const objects = writing.objectStore(store);
    const done = finished(writing);
    const stored = (await request(objects.getAll())).flatMap((value) => metaOf(value) ?? []);
    const slot = slotOf(owner, key);
    const order = Math.max(0, ...stored.map((meta) => meta.order)) + 1;
    const size = sizeOf(record);
    const kept = stored.filter((meta) => meta.slot !== slot);
    if (size <= bounds.bytes) {
      const meta = { slot, key, account: owner, at: now(), size, order };
      objects.put({ ...record, ...meta });
      kept.unshift(meta);
    } else objects.delete(slot);
    kept.sort((one, other) => other.order - one.order);
    let bytes = 0;
    for (const [index, meta] of kept.entries()) {
      bytes += meta.size;
      if (index >= bounds.count || bytes > bounds.bytes) objects.delete(meta.slot);
    }
    return done;
  }

  /** What `owner` may see in `store`; nothing while who is signed in is not known. */
  async function readAll(store: StoreName, owner: Owner | undefined) {
    if (owner === undefined) return [];
    const db = await open();
    const values: readonly unknown[] = await request(
      db.transaction(store, 'readonly').objectStore(store).getAll()
    );
    return seenBy(owner, values);
  }

  /** Changes, in every store in one transaction, each record `change` names: null forgets it. */
  async function change(
    changes: (
      store: StoreName,
      value: Record<string, unknown>,
      meta: RecordMeta
    ) => Record<string, unknown> | null | undefined,
    still: () => boolean = () => true
  ): Promise<void> {
    const db = await open();
    if (!still()) return;
    const writing = db.transaction([...STORE_NAMES], 'readwrite');
    const done = finished(writing);
    for (const store of STORE_NAMES) {
      const objects = writing.objectStore(store);
      const values: readonly unknown[] = await request(objects.getAll());
      for (const value of values) {
        const meta = metaOf(value);
        if (meta === undefined || !isObject(value)) continue;
        const next = changes(store, value, meta);
        if (next === null) objects.delete(meta.slot);
        else if (next !== undefined) objects.put(next);
      }
    }
    return done;
  }

  /**
   * What the keeping does is never in the way of a page: a failure is told and passed over, and
   * nothing is waited for longer than KEPT_WAIT_MS.
   */
  async function safely<T>(what: string, work: () => Promise<T>, otherwise: T): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<T>((resolve) => {
      timer = setTimeout(() => {
        console.warn(`library: ${what}: the database did not answer`);
        resolve(otherwise);
      }, KEPT_WAIT_MS);
    });
    const working = work().catch((error: unknown) => {
      console.warn(`library: ${what}`, error);
      return otherwise;
    });
    try {
      return await Promise.race([working, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    owner: options.account,
    keepList: (owner, view, songs) =>
      safely(
        'the list was not kept',
        () =>
          keep(
            'lists',
            owner,
            view,
            { songs: songs.slice(0, KEPT_LIST_SONGS_MAX).map(storedSong) },
            { count: KEPT_LISTS_MAX, bytes: KEPT_LISTS_BYTES_MAX }
          ),
        undefined
      ),
    lists: (owner) =>
      safely(
        'the lists kept were not read',
        async () =>
          (await readAll('lists', owner))
            .sort((one, other) => other.meta.order - one.meta.order)
            .flatMap(({ meta, value }): KeptList[] => {
              const songs = listOf(value.songs, parseSong);
              return songs === undefined ? [] : [{ view: meta.key, at: meta.at, songs }];
            }),
        []
      ),
    keepSong: (owner, page) =>
      safely(
        'the page was not kept',
        () =>
          keep(
            'songs',
            owner,
            page.song.id,
            { id: page.song.id, page: storedPage(page) },
            { count: KEPT_SONGS_MAX, bytes: KEPT_SONGS_BYTES_MAX }
          ),
        undefined
      ),
    song: (owner, id) =>
      safely(
        'the page kept was not read',
        async () => {
          const found = (await readAll('songs', owner)).find(({ meta }) => meta.key === id);
          const page = found === undefined ? undefined : parsePage(found.value.page);
          return found === undefined || page === undefined ? null : { at: found.meta.at, page };
        },
        null
      ),
    keepFile: (owner, song, bytes) =>
      safely(
        'the file was not kept',
        async () => {
          if (bytes.byteLength > KEPT_FILE_BYTES_MAX) return;
          await keep(
            'files',
            owner,
            fileKey(song),
            { id: song.id, bytes: bytes.slice() },
            { count: KEPT_FILES_MAX, bytes: KEPT_FILES_BYTES_MAX }
          );
        },
        undefined
      ),
    file: (owner, song) =>
      safely(
        'the file kept was not read',
        async () => {
          const found = (await readAll('files', owner)).find(
            ({ meta }) => meta.key === fileKey(song)
          );
          const bytes = found?.value.bytes;
          if (found === undefined || !ArrayBuffer.isView(bytes)) return null;
          return {
            at: found.meta.at,
            bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
            account: found.meta.account,
          };
        },
        null
      ),
    forgetSong: (id) =>
      safely(
        'the song was not forgotten',
        () =>
          change((store, value) => {
            if (store !== 'lists') return value.id === id ? null : undefined;
            const songs: readonly unknown[] = Array.isArray(value.songs) ? value.songs : [];
            const left = songs.filter((song) => !isObject(song) || song.id !== id);
            return left.length === songs.length ? undefined : { ...value, songs: left };
          }),
        undefined
      ),
    forgetAllBut: (owner) =>
      safely(
        'what another Account saw was not forgotten',
        () =>
          change(
            (_store, _value, meta) =>
              meta.account !== null && meta.account !== owner ? null : undefined,
            () => options.account() === owner
          ),
        undefined
      ),
  };
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Says when something kept was seen: "Seen 5 minutes ago", "Seen yesterday", or the day after a week. */
export function seenWords(at: number, now: number = Date.now()): string {
  const ago = Math.max(0, now - at);
  if (ago >= 7 * DAY_MS) {
    const date = new Intl.DateTimeFormat(language(), { dateStyle: 'medium' }).format(at);
    return t('library_reading:seen_on', { date });
  }
  const relative = new Intl.RelativeTimeFormat(language(), { numeric: 'auto' });
  const when =
    ago < HOUR_MS
      ? relative.format(-Math.max(1, Math.floor(ago / MINUTE_MS)), 'minute')
      : ago < DAY_MS
        ? relative.format(-Math.floor(ago / HOUR_MS), 'hour')
        : relative.format(-Math.floor(ago / DAY_MS), 'day');
  return t('library_reading:seen', { when });
}

/**
 * The App's own, kept under the App's name (the demo's while it runs), and for whoever the account
 * store says is signed in once sync has read it. An Account the service refuses (suspended, closed
 * or removed) has ended its session here: what is seen then is nobody's.
 */
export const libraryKeeper = libraryKeeperOf({
  name: `${storageNameOf(APP_NAME)}_library`,
  account: () => {
    if (!music.sessionRead) return undefined;
    const state = accountStore.state;
    return state.kind === 'signed-in' ? state.profile.id : null;
  },
});

/**
 * The copy kept of a Published Song's file, with no call to the service: null when none is kept
 * for who is signed in, or it is no song. What reads files for a list's rows reads only this
 * (./unedited.svelte.ts): a list never fetches files under the Listening Limit. A copy read while
 * who is signed in changed is none: it was looked for for whoever was signed in before.
 */
export async function readKeptSongFile(
  song: Pick<LibrarySong, 'id' | 'version'>,
  keeper: LibraryKeeper = libraryKeeper
): Promise<Extract<FileRead, { ok: true }> | null> {
  const owner = keeper.owner();
  const kept = await keeper.file(owner, song);
  if (kept === null || keeper.owner() !== owner) return null;
  const decoded = await decodeSongFileInWorker(kept.bytes, song.id);
  if (decoded === null || keeper.owner() !== owner) return null;
  return {
    ok: true,
    song: decoded,
    seen: null,
    kept: { account: kept.account },
    receipt: undefined,
  };
}

/**
 * A Published Song's file as readSongFile reads it: `seen`, when it is the one kept, and when it was;
 * `kept`, when it is the copy kept on this device, whose it is: one kept for an Account is theirs
 * alone, and is not used once they are no longer signed in.
 */
export type FileRead =
  | {
      readonly ok: true;
      readonly song: FileSong;
      readonly seen: number | null;
      readonly kept: { readonly account: Owner } | null;
      /**
       * The Library Receipt the service answered with the file (ADR 0027): none with the copy kept,
       * which keeps the bytes alone, since a receipt is taken fresh each time one is wanted.
       */
      readonly receipt: LibraryReceipt | undefined;
    }
  | { readonly ok: false; readonly error: MusicError | null };
type FileSong = Extract<FileAnswer, { ok: true }>['song'];

/**
 * A Published Song's file, kept once read. A file of one version never changes, so the copy kept of
 * that version is read first: a replay asks the service nothing, costs nothing under the Listening
 * Limit [0042], and plays with no connection. With none kept, the service is asked, the Reader Pass
 * carried and renewed (./readerPass.ts); with no answer from the service, whether or not the browser
 * says it is offline, there is nothing more to read.
 */
export async function readSongFile(
  service: MusicAppService,
  song: Pick<LibrarySong, 'id' | 'version'>,
  keeper: LibraryKeeper = libraryKeeper,
  passes: ReaderPassKeeper = readerPasses
): Promise<FileRead> {
  const owner = keeper.owner();
  const kept = await readKeptSongFile(song, keeper);
  if (kept !== null) return kept;
  const answer = await passes.readFile(service, song);
  if (!answer.ok) return { ok: false, error: answer.error };
  const bytes = new Uint8Array(await answer.value.file.arrayBuffer());
  const decoded = await decodeSongFileInWorker(bytes, song.id);
  if (decoded === null) return { ok: false, error: null };
  void keeper.keepFile(owner, song, bytes);
  return {
    ok: true,
    song: decoded,
    seen: null,
    kept: null,
    receipt: readLibraryReceipt(answer.value.receipt),
  };
}
