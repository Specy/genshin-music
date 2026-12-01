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
  type RecordChange,
  type SyncMemory,
} from './memory';

const VERSION = 1;
const DEVICE_KEY = 'device';
type StoreName = 'songs' | 'folders' | 'accounts' | 'device';

/** The name of a game's database of sync: one for each game, as each has its own sign-in. */
export function syncDatabaseName(storageId: string): string {
  return `${storageId}_sync`;
}

export function indexedDbSyncMemory(name: string, factory: IDBFactory = indexedDB): SyncMemory {
  let opened: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore('songs', { keyPath: 'id' });
        db.createObjectStore('folders', { keyPath: 'id' });
        db.createObjectStore('accounts', { keyPath: 'profile' });
        db.createObjectStore('device');
      };
      request.onsuccess = () => {
        const db = request.result;
        // A later build that needs another version asks; this tab lets go and opens it again.
        db.onversionchange = () => {
          db.close();
          opened = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        opened = null;
        reject(request.error);
      };
    });
    return opened;
  }

  async function readAll<T>(store: StoreName, parse: (value: unknown) => T | undefined) {
    const db = await open();
    const values = await new Promise<unknown[]>((resolve, reject) => {
      const request = db.transaction(store, 'readonly').objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return values.flatMap((value) => parse(value) ?? []);
  }

  async function read<T>(store: StoreName, key: string, parse: (value: unknown) => T | undefined) {
    const db = await open();
    const value = await new Promise<unknown>((resolve, reject) => {
      const request = db.transaction(store, 'readonly').objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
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
    return new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction(store, 'readwrite');
      const objects = transaction.objectStore(store);
      let next: T | undefined;
      const request = objects.get(key);
      request.onsuccess = () => {
        next = changeOf(parse(request.result));
        if (next === undefined) objects.delete(key);
        else if (store === 'device') objects.put(next, key);
        else objects.put(next);
      };
      transaction.oncomplete = () => resolve(next);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  return {
    song: (id) => read('songs', id, parseSongRecord),
    songs: () => readAll('songs', parseSongRecord),
    changeSong: (id, changeOf) => change('songs', id, parseSongRecord, changeOf),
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
  };
}
