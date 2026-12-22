/**
 * What the App keeps of sync outside sync's own database (./indexedDbMemory.ts), in localStorage,
 * which answers at once, for a start whose database does not answer: whether nobody was signed in
 * when the database was last read, and the songs written since with sync not listening. Both are
 * kept under the name the App keeps its databases under (storageNameOf), and shared by every tab.
 */

/** What was written of a song: its content, or only its name or folder. */
export type Written = 'content' | 'details';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps `value` under `key`, or nothing for null; with no storage, nothing is kept. */
function keep(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // No storage, or none left: the caller goes on without what it says.
  }
}

/** Whether nobody was signed in when a tab last read who is; false when no tab has said. */
export interface SignedOutMark {
  holds(): boolean;
  set(signedOut: boolean): void;
}

export function signedOutMark(storageId: string): SignedOutMark {
  const key = `${storageId}-sync-signed-out`;
  const holds = () => read(key) === '1';
  return {
    holds,
    set(signedOut) {
      if (signedOut !== holds()) keep(key, signedOut ? '1' : null);
    },
  };
}

/**
 * The songs the App wrote while sync did not listen (it had not started, or its start failed):
 * sync's next start notes each as written before it reads or sends anything, so that a version of
 * the Account's never goes over such an edit unseen (SyncEngine.start).
 */
export interface MissedWrites {
  note(id: string, what: Written): void;
  all(): ReadonlyMap<string, Written>;
  /** Sync noted the writes of the song `id`. */
  forget(id: string): void;
}

export function missedWrites(storageId: string): MissedWrites {
  const key = `${storageId}-sync-missed-writes`;
  function all(): Map<string, Written> {
    const stored = read(key);
    if (stored === null) return new Map();
    try {
      const songs: unknown = JSON.parse(stored);
      if (typeof songs !== 'object' || songs === null) return new Map();
      return new Map(
        Object.entries(songs).map(([id, what]) => [id, what === 'details' ? what : 'content'])
      );
    } catch {
      return new Map();
    }
  }
  const write = (songs: ReadonlyMap<string, Written>) =>
    keep(key, songs.size === 0 ? null : JSON.stringify(Object.fromEntries(songs)));
  return {
    all,
    note(id, what) {
      const songs = all();
      const before = songs.get(id);
      if (before === what || before === 'content') return;
      write(songs.set(id, what));
    },
    forget(id) {
      const songs = all();
      if (songs.delete(id)) write(songs);
    },
  };
}
