/**
 * The songs and folders on this device, as the sync engine reads and writes them: an interface,
 * so that the engine runs against the app's database (./browserDevice.ts) or, in the tests, a
 * device held in memory.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import type { SerializedFolder } from '$core/Folder';
import type { FolderSortOrder } from './service';

export interface DeviceFolder {
  readonly id: string;
  readonly name: string;
  readonly sortOrder: FolderSortOrder;
}

export interface DeviceLibrary {
  song(id: string): Promise<SerializedSong | null>;
  /** Every song on the device, in the order they were added. */
  songs(): Promise<SerializedSong[]>;
  /** Writes a song under its own ID, whole, replacing what the device held under it. */
  writeSong(song: SerializedSong): Promise<void>;
  /** Adds a copy of a song as a new song, under a new ID, which it answers. */
  copySong(song: SerializedSong): Promise<string>;
  removeSong(id: string): Promise<void>;
  folders(): Promise<SerializedFolder[]>;
  writeFolder(folder: DeviceFolder): Promise<void>;
  /** Removes a folder and takes its songs out of it, as the app does when a person removes one. */
  removeFolder(id: string): Promise<void>;
  /** Tells what shows the songs and folders that sync changed them. */
  refreshed(): void;
}

/** A device held in memory, for the tests. */
export function inMemoryDevice(): DeviceLibrary & {
  readonly songsById: Map<string, SerializedSong>;
  readonly foldersById: Map<string, SerializedFolder>;
} {
  const songsById = new Map<string, SerializedSong>();
  const foldersById = new Map<string, SerializedFolder>();
  let made = 0;
  return {
    songsById,
    foldersById,
    song: async (id) => {
      const song = songsById.get(id);
      return song === undefined ? null : structuredClone(song);
    },
    songs: async () => [...songsById.values()].map((song) => structuredClone(song)),
    async writeSong(song) {
      if (song.id !== null) songsById.set(song.id, structuredClone(song));
    },
    async copySong(song) {
      made += 1;
      const id = `copy-${made}`;
      songsById.set(id, { ...structuredClone(song), id });
      return id;
    },
    async removeSong(id) {
      songsById.delete(id);
    },
    folders: async () => [...foldersById.values()].map((folder) => ({ ...folder })),
    async writeFolder(folder) {
      foldersById.set(folder.id, {
        type: 'folder',
        id: folder.id,
        name: folder.name,
        filterType: folder.sortOrder,
      });
    },
    async removeFolder(id) {
      foldersById.delete(id);
      for (const song of songsById.values()) if (song.folderId === id) song.folderId = null;
    },
    refreshed() {},
  };
}
