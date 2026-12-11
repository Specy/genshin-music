/**
 * The device's songs and folders for the sync engine: the app's own database. Writes go to the
 * library's storages, around the services and the stores, so that what sync writes is not taken
 * for a person's edit (it sets no reminder to back up).
 */
import { songService } from '$core/Services/SongService';
import { _folderService } from '$core/Services/FolderService';
import { library } from '$core/Services/library';
import { SongDamaged } from '$core/Services/Database/songStorage';
import { songsStore } from '$stores/SongsStore.svelte';
import { folderStore } from '$stores/FoldersStore.svelte';
import { damagedSong, type DeviceLibrary } from './device';

export function browserDevice(): DeviceLibrary {
  return {
    async song(id) {
      try {
        return await songService.getSongById(id);
      } catch (error) {
        if (!(error instanceof SongDamaged)) throw error;
        // Its notes are gone: answered as damaged, with its details, which the storage reads
        // without notes. Removed meanwhile, it is not there.
        const info = await library.songs.info(id);
        return info === null ? null : damagedSong(info.song, error);
      }
    },
    infos: async () => (await library.songs.allInfo()).map(({ song }) => song),
    async writeSong(song) {
      const { id } = song;
      if (id === null) return;
      // The song received, whole, in place of the stored one, or added when it is not stored.
      await library.songs.put({ ...song, id });
    },
    async copySong(song) {
      return songService.addSong({ ...song, id: null });
    },
    patchSong: (id, change) => library.songs.patch(id, change),
    removeSong: (id) => library.songs.remove(id, { fromCopyToo: true }),
    dropSong: (id) => library.songs.remove(id),
    folders: () => _folderService.getFolders(),
    async writeFolder({ id, name, sortOrder }) {
      await library.folders.put({ type: 'folder', id, name, filterType: sortOrder });
    },
    async removeFolder(id) {
      await library.folders.remove(id, { fromCopyToo: true });
      // Only the folder of each song is written, and only while the song is still in it.
      for (const { song } of await library.songs.allInfo())
        if (song.folderId === id)
          await library.songs.patch(song.id, (now) =>
            now.folderId === id ? { ...now, folderId: null } : undefined
          );
    },
    refreshed() {
      void songsStore.sync();
      void folderStore.sync();
    },
  };
}
