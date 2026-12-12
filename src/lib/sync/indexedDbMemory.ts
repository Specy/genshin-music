/**
 * The device's memory of sync, stored in an IndexedDB database of its own beside the app's
 * database of songs: apart from the songs' files, which stay exactly as they are; in IndexedDB
 * because it holds whole songs (a version changed on another device) and every tab shares it,
 * and a change to one record is one transaction; and in a database of its own so that the songs'
 * database, its version and the tabs still open on an older build are never touched.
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
import { MemoryReplaced } from './replaced';

/**
 * The database's version. Every store is made in one step, at the first version a build for people
 * has; versions 1 and 2 were only ever in developers' browsers, before anything was published, and
 * a database of theirs is made anew, its stores dropped (onupgradeneeded below). A later version
 * changes the database in place, and a tab still open on an older build lets it go and writes no
 * more songs through sync (MemoryReplaced).
 */
const VERSION = 3;
const DEVICE_KEY = 'device';
type StoreName = 'songs' | 'writes' | 'folders' | 'accounts' | 'device';

/** The name of a game's database of sync: one for each game, as each has its own sign-in. */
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
}

export function indexedDbSyncMemory(
  name: string,
  { factory = indexedDB, replaced: onReplaced }: IndexedDbMemoryOptions = {}
): SyncMemory & WatchedMemory {
  let opened: Promise<IDBDatabase> | null = null;
  let replaced = false;
  /** What was asked of the database and is not answered yet, with when it was asked (waiting). */
  const asked = new Set<{ readonly what: string; readonly since: number }>();
  /** Whether the open under way was told that another connection holds the database. */
  let held = false;

  /** `ask`, noted as `what` until the database answers it, well or not. */
  function noted<T>(what: string, ask: Promise<T>): Promise<T> {
    const entry = { what, since: Date.now() };
    asked.add(entry);
    const answered = () => void asked.delete(entry);
    ask.then(answered, answered);
    return ask;
  }

  function replace(): MemoryReplaced {
    replaced = true;
    onReplaced?.();
    return new MemoryReplaced();
  }

  function open(): Promise<IDBDatabase> {
    if (replaced) return Promise.reject(replace());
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
          // A later build asks for another version: this tab lets go, and writes nothing more.
          db.onversionchange = () => {
            replace();
            db.close();
            opened = null;
          };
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

  /** A transaction of `store`, or MemoryReplaced once the database was let go. */
  function transaction(db: IDBDatabase, store: StoreName, mode: IDBTransactionMode) {
    if (replaced) throw replace();
    return db.transaction(store, mode);
  }

  async function readAll<T>(store: StoreName, parse: (value: unknown) => T | undefined) {
    const db = await open();
    const values = await noted(
      `read all ${store}`,
      new Promise<unknown[]>((resolve, reject) => {
        const request = transaction(db, store, 'readonly').objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })
    );
    return values.flatMap((value) => parse(value) ?? []);
  }

  async function read<T>(store: StoreName, key: string, parse: (value: unknown) => T | undefined) {
    const db = await open();
    const value = await noted(
      `read ${store}`,
      new Promise<unknown>((resolve, reject) => {
        const request = transaction(db, store, 'readonly').objectStore(store).get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })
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
    const db = await open();
    return noted(
      `write ${store}`,
      new Promise<T | undefined>((resolve, reject) => {
        const changing = transaction(db, store, 'readwrite');
        const objects = changing.objectStore(store);
        let next: T | undefined;
        const request = objects.get(key);
        request.onsuccess = () => {
          next = changeOf(parse(request.result));
          if (next === undefined) objects.delete(key);
          else if (store === 'device') objects.put(next, key);
          else objects.put(next);
        };
        changing.oncomplete = () => resolve(next);
        changing.onerror = () => reject(changing.error);
        changing.onabort = () => reject(changing.error);
      })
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
  };
}
