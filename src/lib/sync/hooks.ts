/**
 * What the app tells sync when a person changes a song or a folder. Inert until sync starts:
 * with no service configured, nothing listens and every song stays as it is.
 */
import type { AddedPlace, AddedSong, FetchedAgain, SongSeen } from './engine';
import type { SongPlace } from './memory';
import { music } from '$lib/music/switch.svelte';
import { library } from '$core/Services/library';

export interface SyncListener {
  /** Answers where the song went, or null when nobody is signed in. */
  songAdded(id: string, place?: AddedPlace): Promise<AddedSong | null>;
  /** Runs `write`, a write of the song `id`, and records it as an edit, as one step with sync's. */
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
  /** Fetches a damaged song again from the Account (SyncEngine.fetchAgain). */
  fetchAgain(id: string): Promise<FetchedAgain>;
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
  /**
   * Runs `write`, the App's write of an edit (`content`), a rename or a folder (`details`) of the
   * song `id`, which reads the song again itself, and tells sync it was saved, as one step that
   * sync's own writes of songs wait for, so that neither writes over the other unseen. With
   * nothing listening, it is only `write`, as before sync.
   */
  written: async (
    id: string,
    write: () => Promise<unknown>,
    what: 'content' | 'details'
  ): Promise<void> => {
    if (listener === null) {
      await write();
      return;
    }
    await listener.songWritten(id, write, what === 'content');
  },
  /**
   * Runs `write`, the App's write of what the song `id` remembers of the Song Library (publishing
   * it, taking its Published Song down), which reads the song again itself and changes nothing else,
   * as one step with sync's writes of songs, and noted as a rename is: no change of the song's
   * content. Answers false, writing nothing, while the song is changed on another device, until the
   * person picks a version (src/lib/music/songGuard.ts). With nothing listening, it is only `write`.
   */
  remembering: async (id: string, write: () => Promise<unknown>): Promise<boolean> => {
    if (listener === null) {
      await write();
      return true;
    }
    return listener.songRemembering(id, write);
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
    what: 'content' | 'details' = 'content'
  ): Promise<{ readonly written: boolean; readonly seen: SongSeen | null }> => {
    if (listener === null || seen === null) {
      await write();
      return { written: true, seen: null };
    }
    const now = await listener.replaceUnchanged(id, seen, write, what === 'content');
    return { written: now !== null, seen: now };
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
    if (listener === null) {
      await remove();
      return 'removed';
    }
    return listener.songRemoving(id, remove, seen ?? undefined);
  },
  /**
   * Runs `clear`, the person's deletion of every song on the device, as one step with sync's writes
   * of songs, and tells sync. With nothing listening, it is only `clear`, as before sync.
   */
  clearing: async (clear: () => Promise<unknown>): Promise<void> => {
    if (listener === null) {
      await clear();
      return;
    }
    await listener.songsCleared(clear);
  },
  /**
   * Fetches the damaged song `id` again from the person's account, as the Backup page asks
   * (FetchedAgain), writing the account's version whole over it and removing nothing: `whole` once
   * it reads whole; `not-in-account` when no account holds it for this device (or the account
   * answered it no longer does), or there are no accounts at all (the switch is off), and only then
   * may the page restore it from the songs from before the update; `not-now` when an account holds
   * it and it could not be fetched now, or sync failed, or sync is not running while the switch is on
   * (it may start, waits, or failed to start: the song may be in the account, newer than that copy),
   * or the songs' storage is not ready. The song is then still on the device, damaged, as it was.
   */
  fetchAgain: async (id: string): Promise<FetchedAgain> => {
    if (listener === null) return music.on ? 'not-now' : 'not-in-account';
    // Fetching again takes the locks every tab of the App shares, then reads the device; a storage
    // call waits while storage has failed (until Try again), so asked then it would hold the locks
    // and keep another tab's saves waiting. Not ready, as for sync's start (music/start.ts): not
    // now. This only narrows that window: storage can still fail between this check and the read.
    if (library.status.state !== 'ready') return 'not-now';
    try {
      return await listener.fetchAgain(id);
    } catch (error) {
      console.error('sync', error);
      return 'not-now';
    }
  },
  folderSaved: (id: string) => tell((to) => to.folderSaved(id)),
  folderRemoved: (id: string) => tell((to) => to.folderRemoved(id)),
};
