/**
 * The device's memory of sync, stored in an IndexedDB database of its own beside the app's
 * database of songs: apart from the songs' files, which stay exactly as they are; in IndexedDB
 * because it holds whole songs (a version changed on another device) and every tab shares it,
 * and a change to one record is one transaction; and in a database of its own so that the songs'
 * database, its version and the tabs still open on an older build are never touched.
 *
 * ITS SHAPE NEVER CHANGES IN PLACE. Records that the readers in ./memory.ts can still read may gain
 * fields; anything more (another store, key or meaning) goes into a database of a NEW NAME
 * (syncDatabaseName), never into a higher VERSION of this one. A browser keeps a version change
 * waiting until every other page of the site has closed the database, and every later open waits
 * behind it: one tab stopped in the background, which cannot close it, would leave the App with no
 * sync, and songs of signed-in people that do not open (docs/bugs-backlog.md), for as long as that tab
 * is there. A new database is read again from the Account; the edits not sent yet have to be carried
 * over from the old one, those included that a tab on the older build still notes there.
 */
import {
  NEW_DEVICE_RECORD,
  newAccountRecord,
  parseAccountRecord,
  parseDeviceRecord,
  parseFolderRecord,
  parseSongRecord,
  parseSongWrites,
  type RecordChange,
  type SyncMemory,
} from './memory';
import { MemoryGivenUp, MemoryReplaced } from './replaced';

/**
 * The database's version, which stays as it is (above). Every store is made in one step, at the first
 * version a build for people has; versions 1 and 2 were only ever in developers' browsers, before
 * anything was published, and a database of theirs is made anew, its stores dropped (onupgradeneeded
 * below). Should a later build raise it all the same, a tab still open on this one lets the database
 * go and writes no more songs through sync (MemoryReplaced).
 */
const VERSION = 3;
const DEVICE_KEY = 'device';
type StoreName = 'songs' | 'writes' | 'folders' | 'accounts' | 'device';

/** A transaction refused because the browser closed the connection: asked again on a new one. */
class ConnectionClosed extends Error {
  constructor(readonly cause: DOMException) {
    super(cause.message);
    this.name = 'ConnectionClosed';
  }
}

/**
 * The name of a game's database of sync: one for each game, as each has its own sign-in.
 *
 * A build takes a NEW NAME, and so reads the Account from the start, when it is the first
 * - to know a kind of change that builds before it pass over (service.ts UnknownChange): the place
 *   noted in this database is already past such changes, and what they were about would never arrive;
 * - to note an intent, a refusal or a session that builds before it do not know: a tab still open on
 *   one of them drops the record that holds it (./memory.ts), and its song is then a Local Song.
 */
export function syncDatabaseName(storageId: string): string {
  return `${storageId}_sync`;
}

export interface IndexedDbMemoryOptions {
  readonly factory?: IDBFactory;
  /**
   * Called when a newer build took the database over, in this tab or before it opened, and again at
   * each call refused since: every call of the memory fails with MemoryReplaced from then on.
   */
  readonly replaced?: () => void;
}

/** What the memory says of itself, beside what sync asks of it. */
export interface WatchedMemory {
  /**
   * What was asked of the database and has no answer yet, each with the seconds it has waited
   * ("open 12 s", "read device 3 s"): for a start that does not read the device, so that it can
   * say what it waits on (./firstReadWatch.ts). `now` is the time to count from, Date.now's.
   */
  waiting(now?: number): string[];
  /**
   * Waits for the database no longer: what was asked of it, and every call from now on, fails with
   * MemoryGivenUp, and a write not begun yet is not made. Resolves once the database has answered
   * after all, for a new memory to be made.
   */
  giveUp(): Promise<void>;
}

/** Something asked of the database that has no answer yet. */
interface Asked {
  readonly what: string;
  /** When it was asked. */
  readonly since: number;
  readonly answer: Promise<unknown>;
  readonly fail: (reason: Error) => void;
}

export function indexedDbSyncMemory(
  name: string,
  { factory = indexedDB, replaced: onReplaced }: IndexedDbMemoryOptions = {}
): SyncMemory & WatchedMemory {
  let opened: Promise<IDBDatabase> | null = null;
  /** The connection `opened` gave, once it has: the one a close by the browser lets go of. */
  let connection: IDBDatabase | null = null;
  let replaced = false;
  let givenUp = false;
  /** What was asked of the database and is not answered yet (waiting, giveUp). */
  const asked = new Set<Asked>();
  /** Whether the open under way was told that another connection holds the database. */
  let held = false;

  /** `ask`, noted as `what` until the database answers it, well or not. */
  function noted<T>(what: string, ask: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const entry: Asked = { what, since: Date.now(), answer: ask, fail: reject };
      asked.add(entry);
      const answered = () => void asked.delete(entry);
      ask.then(answered, answered);
      ask.then(resolve, reject);
    });
  }

  function replace(): MemoryReplaced {
    replaced = true;
    onReplaced?.();
    return new MemoryReplaced();
  }

  function open(): Promise<IDBDatabase> {
    if (replaced) return Promise.reject(replace());
    if (givenUp) return Promise.reject(new MemoryGivenUp());
    opened ??= noted(
      'open',
      new Promise<IDBDatabase>((resolve, reject) => {
        const request = factory.open(name, VERSION);
        held = false;
        // Only noted, for waiting(): the open waits on as it did, until the other connection closes.
        request.onblocked = () => {
          held = true;
        };
        request.onupgradeneeded = () => {
          const db = request.result;
          // Any older database is a developer's, from before the first published version: made anew.
          for (const store of [...db.objectStoreNames]) db.deleteObjectStore(store);
          db.createObjectStore('songs', { keyPath: 'id' });
          db.createObjectStore('writes', { keyPath: 'id' });
          db.createObjectStore('folders', { keyPath: 'id' });
          db.createObjectStore('accounts', { keyPath: 'profile' });
          db.createObjectStore('device');
        };
        request.onsuccess = () => {
          const db = request.result;
          connection = db;
          // A later build asks for another version: this tab lets go, and writes nothing more.
          db.onversionchange = () => {
            replace();
            db.close();
            opened = null;
          };
          // The browser closed it (Safari can, as a page is hidden or kept to go back to): the next
          // call opens the database again rather than failing on this connection for good.
          db.onclose = () => forget(db);
          resolve(db);
        };
        request.onerror = () => {
          opened = null;
          // The database is of a later version already: a newer build opened it first.
          if (request.error?.name === 'VersionError') reject(replace());
          else reject(request.error);
        };
      })
    );
    return opened;
  }

  /** Lets go of `db`, if it is still the connection held, for the next call to open another. */
  function forget(db: IDBDatabase) {
    if (connection !== db) return;
    connection = null;
    opened = null;
  }

  /**
   * A transaction of `store`, MemoryReplaced once the database was let go, or ConnectionClosed when
   * the browser closed the connection before telling it (no close event yet).
   */
  function transaction(db: IDBDatabase, store: StoreName, mode: IDBTransactionMode) {
    if (replaced) throw replace();
    try {
      return db.transaction(store, mode);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'InvalidStateError')
        throw new ConnectionClosed(error);
      throw error;
    }
  }

  /**
   * What `ask` answers, asked of the database: once more on a connection opened anew if the one
   * held was closed under it. `ask` starts its transaction at once, so a closed connection fails it
   * before anything is read or written, and asking again changes nothing twice. A second close in a
   * row fails with the browser's own error.
   */
  async function withDatabase<T>(ask: (db: IDBDatabase) => Promise<T>): Promise<T> {
    const db = await open();
    try {
      return await ask(db);
    } catch (error) {
      if (!(error instanceof ConnectionClosed)) throw error;
      forget(db);
    }
    try {
      return await ask(await open());
    } catch (error) {
      throw error instanceof ConnectionClosed ? error.cause : error;
    }
  }

  async function readAll<T>(store: StoreName, parse: (value: unknown) => T | undefined) {
    const values = await withDatabase((db) =>
      noted(
        `read all ${store}`,
        new Promise<unknown[]>((resolve, reject) => {
          const request = transaction(db, store, 'readonly').objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        })
      )
    );
    return values.flatMap((value) => parse(value) ?? []);
  }

  async function read<T>(store: StoreName, key: string, parse: (value: unknown) => T | undefined) {
    const value = await withDatabase((db) =>
      noted(
        `read ${store}`,
        new Promise<unknown>((resolve, reject) => {
          const request = transaction(db, store, 'readonly').objectStore(store).get(key);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        })
      )
    );
    return parse(value);
  }

  /** Reads one record and writes what `changeOf` makes of it, in one transaction. */
  async function change<T>(
    store: StoreName,
    key: string,
    parse: (value: unknown) => T | undefined,
    changeOf: RecordChange<T>
  ): Promise<T | undefined> {
    return withDatabase((db) =>
      noted(
        `write ${store}`,
        new Promise<T | undefined>((resolve, reject) => {
          const changing = transaction(db, store, 'readwrite');
          const objects = changing.objectStore(store);
          let next: T | undefined;
          const request = objects.get(key);
          request.onsuccess = () => {
            if (givenUp) return changing.abort();
            next = changeOf(parse(request.result));
            if (next === undefined) objects.delete(key);
            else if (store === 'device') objects.put(next, key);
            else objects.put(next);
          };
          changing.oncomplete = () => resolve(next);
          changing.onerror = () => reject(changing.error);
          changing.onabort = () => reject(changing.error);
        })
      )
    );
  }

  return {
    song: (id) => read('songs', id, parseSongRecord),
    songs: () => readAll('songs', parseSongRecord),
    changeSong: (id, changeOf) => change('songs', id, parseSongRecord, changeOf),
    writes: (id) => read('writes', id, parseSongWrites),
    changeWrites: (id, changeOf) => change('writes', id, parseSongWrites, changeOf),
    folder: (id) => read('folders', id, parseFolderRecord),
    folders: () => readAll('folders', parseFolderRecord),
    changeFolder: (id, changeOf) => change('folders', id, parseFolderRecord, changeOf),
    account: async (profile) =>
      (await read('accounts', profile, parseAccountRecord)) ?? newAccountRecord(profile),
    async changeAccount(profile, changeOf) {
      const next = await change('accounts', profile, parseAccountRecord, (stored) =>
        changeOf(stored ?? newAccountRecord(profile))
      );
      return next ?? newAccountRecord(profile);
    },
    device: async () => (await read('device', DEVICE_KEY, parseDeviceRecord)) ?? NEW_DEVICE_RECORD,
    async changeDevice(changeOf) {
      const next = await change('device', DEVICE_KEY, parseDeviceRecord, (stored) =>
        changeOf(stored ?? NEW_DEVICE_RECORD)
      );
      return next ?? NEW_DEVICE_RECORD;
    },
    waiting: (now = Date.now()) =>
      [...asked].map(({ what, since }) => {
        const step = what === 'open' && held ? 'open, held by another connection' : what;
        return `${step} ${Math.max(0, Math.round((now - since) / 1000))} s`;
      }),
    async giveUp() {
      givenUp = true;
      const unanswered = [...asked];
      for (const { fail } of unanswered) fail(new MemoryGivenUp());
      await Promise.allSettled(unanswered.map(({ answer }) => answer));
      connection?.close();
    },
  };
}
