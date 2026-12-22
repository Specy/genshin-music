/**
 * What the app tells sync when a person changes a song or a folder. Inert until sync starts:
 * with no service configured, nothing listens and every song stays as it is. A write is never held by
 * a sync that cannot answer: once a start gives up on its memory (MemoryGivenUp), the writes that
 * waited for it are made as with nothing listening.
 */
import type { AddedPlace, AddedSong, SongSeen } from './engine';
import type { SongPlace } from './memory';
import type { MissedWrites, Written } from './outsideMemory';
import { MemoryGivenUp } from './replaced';

export interface SyncListener {
  /** Answers where the song went, or null when nobody is signed in. */
  songAdded(id: string, place?: AddedPlace): Promise<AddedSong | null>;
  songSaved(id: string): Promise<void>;
  /** Runs `write`, a write of the song `id`, and notes it as songSaved, as one step with sync's. */
  songWritten(id: string, write: () => Promise<unknown>, content: boolean): Promise<void>;
  /**
   * Runs `write`, which writes only what the song `id` remembers of the Song Library, as one step
   * with sync's, noted as a rename is: false, writing nothing, while the song is changed on another
   * device.
   */
  songRemembering(id: string, write: () => Promise<unknown>): Promise<boolean>;
  /** The song as it is now, for a change the person is about to be asked about. */
  seen(id: string): Promise<SongSeen>;
  /**
   * Runs `write` only while the song is as it was `seen`: null, writing nothing, otherwise.
   * `content` false: `write` changes only the song's name or folder.
   */
  replaceUnchanged(
    id: string,
    seen: SongSeen,
    write: () => Promise<unknown>,
    content?: boolean
  ): Promise<SongSeen | null>;
  /** Runs `remove` and records it, unless the song changed since it was `seen`. */
  songRemoving(
    id: string,
    remove: () => Promise<unknown>,
    seen?: SongSeen
  ): Promise<'removed' | 'changed'>;
  /** Runs `clear`, which deletes every song on the device, and records it. */
  songsCleared(clear: () => Promise<unknown>): Promise<void>;
  /** Runs `clear`, which deletes every folder on the device, and records it. */
  foldersCleared(clear: () => Promise<unknown>): Promise<void>;
  folderSaved(id: string): Promise<void>;
  folderRemoved(id: string): Promise<void>;
}

let listener: SyncListener | null = null;

/** Starts telling `next`; the answer stops it. */
export function listenToLibrary(next: SyncListener): () => void {
  listener = next;
  return () => {
    if (listener === next) listener = null;
  };
}

let missed: Pick<MissedWrites, 'note'> | null = null;

/**
 * Keeps in `next` each write of a song made while nothing listens, for the start of sync that comes:
 * called where sync is meant to run (src/lib/music/switch.svelte.ts). Null keeps none.
 */
export function noteMissedWrites(next: Pick<MissedWrites, 'note'> | null): void {
  missed = next;
}

/** Runs `write`, a write of the song `id`, with sync not listening. */
async function writeUnheard(
  id: string,
  write: () => Promise<unknown>,
  what: Written
): Promise<void> {
  // Before the song, as sync's own mark of a write is.
  missed?.note(id, what);
  await write();
}

/**
 * Runs `through`, a change that sync makes with `write` as one of its steps, and answers what it
 * does; or, once sync gave up on its memory, `alone`, with `write` run as `unheard` runs it unless it
 * had run already.
 */
async function unlessGivenUp<T>(
  write: () => Promise<unknown>,
  through: (write: () => Promise<unknown>) => Promise<T>,
  unheard: (write: () => Promise<unknown>) => Promise<unknown>,
  alone: T
): Promise<T> {
  let begun = false;
  try {
    return await through(() => {
      begun = true;
      return write();
    });
  } catch (error) {
    if (!(error instanceof MemoryGivenUp)) throw error;
    if (!begun) await unheard(write);
    return alone;
  }
}

function tell(task: (to: SyncListener) => Promise<void>): void {
  if (listener === null) return;
  task(listener).catch((error: unknown) => console.error('sync', error));
}

/**
 * Where sync put each song added lately, until the message that names its place asks (placeOf).
 * Kept for the last few hundred only, so that songs added with no message do not pile up.
 */
const placed = new Map<string, Promise<AddedSong | null>>();
const PLACED_KEPT = 500;

export const syncHooks = {
  /**
   * `place` is the place a prompt asked for, or `'device'` for a song that defaults to this device
   * without changing the last choice; with none, the song follows the last choice. Answers where
   * sync put it, once it has: null when nobody was signed in, or sync was not listening.
   */
  songAdded: (id: string, place?: AddedPlace): Promise<AddedSong | null> => {
    if (listener === null) return Promise.resolve(null);
    const answer = listener.songAdded(id, place).catch((error: unknown) => {
      console.error('sync', error);
      return null;
    });
    placed.set(id, answer);
    if (placed.size > PLACED_KEPT) {
      const oldest = placed.keys().next();
      if (!oldest.done) placed.delete(oldest.value);
    }
    return answer;
  },
  /**
   * Where sync put a song just added, once it has: null when nobody was signed in, or sync was
   * not listening. Answered once for each song.
   */
  placeOf: async (id: string): Promise<SongPlace | null> => {
    const answer = placed.get(id);
    placed.delete(id);
    return (await answer)?.place ?? null;
  },
  songSaved: (id: string) => tell((to) => to.songSaved(id)),
  /**
   * Runs `write`, the App's write of an edit (`content`), a rename or a folder (`details`) of the
   * song `id`, which reads the song again itself, and tells sync it was saved, as one step that
   * sync's own writes of songs wait for, so that neither writes over the other unseen. With
   * nothing listening, it is only `write`, as before sync.
   */
  written: async (id: string, write: () => Promise<unknown>, what: Written): Promise<void> => {
    const to = listener;
    const unheard = (writing: () => Promise<unknown>) => writeUnheard(id, writing, what);
    if (to === null) return unheard(write);
    await unlessGivenUp(
      write,
      (writing) => to.songWritten(id, writing, what === 'content'),
      unheard,
      undefined
    );
  },
  /**
   * Runs `write`, the App's write of what the song `id` remembers of the Song Library (publishing
   * it, taking its Published Song down), which reads the song again itself and changes nothing else,
   * as one step with sync's writes of songs, and noted as a rename is: no change of the song's
   * content. Answers false, writing nothing, while the song is changed on another device, until the
   * person picks a version (src/lib/music/songGuard.ts). With nothing listening, it is only `write`.
   */
  remembering: async (id: string, write: () => Promise<unknown>): Promise<boolean> => {
    const to = listener;
    const unheard = (writing: () => Promise<unknown>) => writeUnheard(id, writing, 'details');
    if (to === null) {
      await unheard(write);
      return true;
    }
    return unlessGivenUp(write, (writing) => to.songRemembering(id, writing), unheard, true);
  },
  /**
   * The song `id` as it is now, before the person is asked about a change to it (removing,
   * replacing): null with nothing listening.
   */
  seen: async (id: string): Promise<SongSeen | null> => {
    if (listener === null) return null;
    try {
      return await listener.seen(id);
    } catch (error) {
      console.error('sync', error);
      return null;
    }
  },
  /**
   * Runs `write`, which writes the song `id` whole (`what`: 'details', only its name or folder),
   * only while it is as it was `seen` and not changed on another device: `written` false, writing
   * nothing, otherwise; `seen` is the song as it is once written. With nothing listening, or
   * nothing seen, it is only `write`, as before sync.
   */
  replacing: async (
    id: string,
    seen: SongSeen | null,
    write: () => Promise<unknown>,
    what: Written = 'content'
  ): Promise<{ readonly written: boolean; readonly seen: SongSeen | null }> => {
    const to = listener;
    const unheard = (writing: () => Promise<unknown>) => writeUnheard(id, writing, what);
    if (to === null || seen === null) {
      await unheard(write);
      return { written: true, seen: null };
    }
    return unlessGivenUp(
      write,
      async (writing) => {
        const now = await to.replaceUnchanged(id, seen, writing, what === 'content');
        return { written: now !== null, seen: now };
      },
      unheard,
      { written: true, seen: null }
    );
  },
  /**
   * Runs `remove`, the person's deletion of the song `id`, and tells sync, as one step with its
   * writes of songs: with `seen`, the song as it was when the person was asked, nothing is removed
   * once it changed since ('changed'). With nothing listening, it is only `remove`, as before sync.
   */
  removing: async (
    id: string,
    seen: SongSeen | null,
    remove: () => Promise<unknown>
  ): Promise<'removed' | 'changed'> => {
    const to = listener;
    if (to === null) {
      await remove();
      return 'removed';
    }
    return unlessGivenUp<'removed' | 'changed'>(
      remove,
      (removing) => to.songRemoving(id, removing, seen ?? undefined),
      (removing) => removing(),
      'removed'
    );
  },
  /**
   * Runs `clear`, the person's deletion of every song on the device, as one step with sync's writes
   * of songs, and tells sync. With nothing listening, it is only `clear`, as before sync.
   */
  clearing: async (clear: () => Promise<unknown>): Promise<void> => {
    const to = listener;
    if (to === null) {
      await clear();
      return;
    }
    await unlessGivenUp(
      clear,
      (clearing) => to.songsCleared(clearing),
      (clearing) => clearing(),
      undefined
    );
  },
  /** The same for `clear`, the person's deletion of every folder on the device. */
  clearingFolders: async (clear: () => Promise<unknown>): Promise<void> => {
    const to = listener;
    if (to === null) {
      await clear();
      return;
    }
    await unlessGivenUp(
      clear,
      (clearing) => to.foldersCleared(clearing),
      (clearing) => clearing(),
      undefined
    );
  },
  folderSaved: (id: string) => tell((to) => to.folderSaved(id)),
  folderRemoved: (id: string) => tell((to) => to.folderRemoved(id)),
};
