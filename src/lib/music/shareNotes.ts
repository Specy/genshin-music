/**
 * What this device remembers of the songs added from a Share Link (the share-links design; the
 * music Apps' decision 0023): for each link, the song "Add to my songs" made and the version of the
 * link's song it was made from, so that the link's page, opened again, offers "Open my copy", and
 * "Add the new version" once the song has moved on. Never in the song file: a link is private and
 * can end, while the file travels in exports, backups and sync; so the note stays on this device, in
 * an IndexedDB database of its own, under the App's name (the demo's while it runs). Losing a note
 * loses only that offer. A note is the link's, not an Account's: the song it names is only on this
 * device, whoever signs in. A note whose song is gone is dropped by whoever reads it
 * (./sharedSong.ts, noteOf).
 *
 * Nothing here ever throws: a database that cannot be opened (a private window, storage blocked)
 * remembers nothing, and the page offers what it offers a first visit.
 */
import { APP_NAME } from '$core/legacyConfig';
import { storageNameOf } from './demoChoice';

/** What a link's page remembers of the song it added. */
export interface ShareNote {
  /** The song "Add to my songs" made, among the person's songs. */
  readonly songId: string;
  /** The version of the link's song it was made from (ShareLinkPage.version). */
  readonly version: number;
}

export interface ShareNotes {
  /** The note kept for the link `link`, or null for none. */
  note(link: string): Promise<ShareNote | null>;
  /** Keeps `note` for the link `link`, in the place of the one before. */
  keep(link: string, note: ShareNote): Promise<void>;
  /** Forgets the note of the link `link`. */
  forget(link: string): Promise<void>;
}

export interface ShareNotesOptions {
  readonly name: string;
  /** The browser's IndexedDB when left out, read at the first call. */
  readonly factory?: () => IDBFactory | null;
}

/** 1: one store, `notes`, each note under its link's ID. */
const VERSION = 1;
const STORE = 'notes';

/** A note as it was stored, checked: null for anything else. */
export function parseShareNote(value: unknown): ShareNote | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const songId: unknown = 'songId' in value ? value.songId : undefined;
  const version: unknown = 'version' in value ? value.version : undefined;
  if (typeof songId !== 'string' || songId === '') return null;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) return null;
  return { songId, version };
}

function request<T>(asked: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error);
  });
}

function browserFactory(): IDBFactory | null {
  return typeof indexedDB === 'undefined' ? null : indexedDB;
}

export function shareNotesOf({ name, factory = browserFactory }: ShareNotesOptions): ShareNotes {
  let opened: Promise<IDBDatabase> | null = null;
  /** The connection `opened` gave, once it has: the one a close by the browser lets go of. */
  let connection: IDBDatabase | null = null;

  /** Lets go of `db`, if it is still the connection held, for the next call to open another. */
  function forget(db: IDBDatabase) {
    if (connection !== db) return;
    connection = null;
    opened = null;
  }

  function open(): Promise<IDBDatabase> {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const found = factory();
      if (found === null) {
        reject(new Error('no IndexedDB here'));
        return;
      }
      const asked = found.open(name, VERSION);
      asked.onupgradeneeded = () => {
        const db = asked.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      asked.onsuccess = () => {
        const db = asked.result;
        connection = db;
        // A later build asks for another version: this tab lets go, and opens it again next time.
        db.onversionchange = () => {
          db.close();
          forget(db);
        };
        // The browser closed it (Safari can, as a page is hidden): opened again next time.
        db.onclose = () => forget(db);
        resolve(db);
      };
      asked.onerror = () => reject(asked.error);
    });
    // A database that did not open is asked again at the next call.
    opened.catch(() => (opened = null));
    return opened;
  }

  /**
   * A transaction of the store, on a connection opened anew if the browser closed the one held
   * before saying so: the transaction is refused before anything is read or written.
   */
  async function transaction(mode: IDBTransactionMode): Promise<IDBTransaction> {
    const db = await open();
    try {
      return db.transaction(STORE, mode);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error;
      forget(db);
      return (await open()).transaction(STORE, mode);
    }
  }

  async function write(run: (store: IDBObjectStore) => IDBRequest): Promise<void> {
    try {
      await request(run((await transaction('readwrite')).objectStore(STORE)));
    } catch (error) {
      console.warn('music: a note of a shared song was not written', error);
    }
  }

  return {
    async note(link) {
      try {
        const value: unknown = await request(
          (await transaction('readonly')).objectStore(STORE).get(link)
        );
        return parseShareNote(value);
      } catch (error) {
        console.warn('music: the note of a shared song was not read', error);
        return null;
      }
    },
    keep: (link, note) =>
      write((store) => store.put({ songId: note.songId, version: note.version }, link)),
    forget: (link) => write((store) => store.delete(link)),
  };
}

/** The App's own, kept under the App's name (the demo's while it runs). */
export const shareNotes: ShareNotes = shareNotesOf({
  name: `${storageNameOf(APP_NAME)}_share_notes`,
});
