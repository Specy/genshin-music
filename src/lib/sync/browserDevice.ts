/**
 * The device's songs and folders for the sync engine: the app's own database. Writes go to the
 * library's storages, around the services and the stores, so that what sync writes is not taken
 * for a person's edit (it sets no reminder to back up).
 */
import { songService } from '$core/Services/SongService';
import { _folderService } from '$core/Services/FolderService';
import { library } from '$core/Services/library';
import { SongDamaged } from '$core/Services/Database/songStorage';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { songsStore } from '$stores/SongsStore.svelte';
import { folderStore } from '$stores/FoldersStore.svelte';
import { damagedSong, skippedSong, type DeviceLibrary } from './device';
import { inCurrentFormat } from './serviceSong';
import { sameContent } from './songFile';

/**
 * Whether a song the update skipped (`copy`, as the restore would make it) has the content of the
 * song stored under its id, both read in the current format, as sync compares what it sends: the
 * Backup page's restore of a skipped song then adds nothing for a song already back (from the
 * person's account, say). Its name, folder and Song Library details are not content.
 */
export function sameSongContent(copy: SerializedSong, stored: SerializedSong): boolean {
  return sameContent(inCurrentFormat(copy), inCurrentFormat(stored));
}

export function browserDevice(): DeviceLibrary {
  return {
    async song(id) {
      try {
        const song = await songService.getSongById(id);
        if (song !== null) return song;
        // Not in the library: one the update skipped that carries this id is not here yet, until
        // the person restores it. Their ids are read once, and again after a restore.
        return (await library.copy.skippedIds()).has(id) ? skippedSong(id) : null;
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
