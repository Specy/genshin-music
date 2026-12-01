/**
 * What the app tells sync when a person changes a song or a folder. Inert until sync starts:
 * with no service configured, nothing listens and every song stays as it is.
 */
import type { SongPlace } from './memory';

export interface SyncListener {
  songAdded(id: string, place?: SongPlace): Promise<void>;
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

export const syncHooks = {
  /** `place` is the place a prompt asked for; with none, the song follows the last choice. */
  songAdded: (id: string, place?: SongPlace) => tell((to) => to.songAdded(id, place)),
  songSaved: (id: string) => tell((to) => to.songSaved(id)),
  songRemoved: (id: string) => tell((to) => to.songRemoved(id)),
  folderSaved: (id: string) => tell((to) => to.folderSaved(id)),
  folderRemoved: (id: string) => tell((to) => to.folderRemoved(id)),
};
