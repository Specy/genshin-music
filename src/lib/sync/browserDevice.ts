/**
 * The device's songs and folders for the sync engine: the app's own database, written as the app
 * writes it, around the stores so that what sync writes is not taken for a person's edit.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import type { SerializedFolder } from '$core/Folder';
import { songService } from '$core/Services/SongService';
import { _folderService } from '$core/Services/FolderService';
import { songsStore } from '$stores/SongsStore.svelte';
import { folderStore } from '$stores/FoldersStore.svelte';
import type { DeviceLibrary } from './device';

export function browserDevice(): DeviceLibrary {
  const songs = songService.songCollection;
  const folders = _folderService.foldersCollection;
  return {
    song: (id) => songService.getSongById(id),
    songs: () => songService.getSongs(),
    async writeSong(song) {
      const { id } = song;
      if (id === null) return;
      const stored = await songService.getSongById(id);
      if (stored === null) {
        await songs.insert(song);
        return;
      }
      // The database merges what it is given into what it holds, so a field the song no longer
      // has is written as undefined: the stored song is then the song received, whole.
      const gone = Object.fromEntries(
        Object.keys(stored)
          .filter((key) => !(key in song))
          .map((key) => [key, undefined])
      );
      await songs.updateById(id, { ...gone, ...song });
    },
    async copySong(song: SerializedSong) {
      return songService.addSong({ ...song, id: null });
    },
    removeSong: (id) => songService.removeSong(id),
    folders: () => _folderService.getFolders(),
    async writeFolder({ id, name, sortOrder }) {
      const folder: SerializedFolder = { type: 'folder', id, name, filterType: sortOrder };
      // The database answers undefined, not null, for a folder it does not hold.
      const stored = (await folders.findOneById(id)) ?? null;
      if (stored === null) await folders.insert(folder);
      else await folders.updateById(id, folder);
    },
    async removeFolder(id) {
      await _folderService.removeFolder(id);
      for (const song of await songService.getSongs())
        if (song.id !== null && song.folderId === id)
          await songs.updateById(song.id, { ...song, folderId: null });
    },
    refreshed() {
      void songsStore.sync();
      void folderStore.sync();
    },
  };
}
