/**
 * What the app tells sync when a person changes a song or a folder. Inert until sync starts:
 * with no service configured, nothing listens and every song stays as it is.
 */
import type { AddedSong, ChosenPlace } from './engine';
import type { SongPlace } from './memory';

export interface SyncListener {
  /** Answers where the song went, or null when nobody is signed in. */
  songAdded(id: string, place?: ChosenPlace): Promise<AddedSong | null>;
  songSaved(id: string): Promise<void>;
  songRemoved(id: string): Promise<void>;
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
   * `place` is the place a prompt asked for; with none, the song follows the last choice. Answers
   * where sync put it, once it has: null when nobody was signed in, or sync was not listening.
   */
  songAdded: (id: string, place?: ChosenPlace): Promise<AddedSong | null> => {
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
  songRemoved: (id: string) => tell((to) => to.songRemoved(id)),
  folderSaved: (id: string) => tell((to) => to.folderSaved(id)),
  folderRemoved: (id: string) => tell((to) => to.folderRemoved(id)),
};
