import { Folder } from '$core/Folder';
import { _folderService } from '$core/Services/FolderService';
import { songService } from '$core/Services/SongService';
import { syncHooks } from '$lib/sync/hooks';
import type { SongSeen } from '$lib/sync/engine';
import { sayFolderNotRemoved } from '$lib/music/songPlaces.svelte';
import { songsStore } from './SongsStore.svelte';
import { storageStore } from './StorageStore.svelte';

class FolderStore {
  folders: Folder[] = $state([]);
  /** True while an IndexedDB sync of folders is actively in flight. */
  syncing = $state(false);
  /** True once a read of the stored folders has finished: until then, an empty list is not known to be empty. */
  loaded = $state(false);
  #syncsInFlight = 0;

  sync = async () => {
    this.#syncsInFlight += 1;
    this.syncing = true;
    try {
      const folders = await _folderService.getFolders();
      this.folders.splice(
        0,
        this.folders.length,
        ...folders.map((folder) => Folder.deserialize(folder))
      );
      this.loaded = true;
    } catch (error) {
      // Folders that were not read leave their songs looking unfiled: the shell says the library
      // could not be read, and the caller still gets the failure.
      storageStore.readFailed(error, this.sync);
      throw error;
    } finally {
      this.#syncsInFlight -= 1;
      if (this.#syncsInFlight === 0) this.syncing = false;
    }
  };
  createFolder = async (name: string) => {
    if (name === '_None') name = 'None';
    const folder = new Folder(name);
    const id = await _folderService.addFolder(folder.serialize());
    syncHooks.folderSaved(id);
    this.sync();
  };
  removeFolder = async (folder: Folder) => {
    await _folderService.removeFolder(folder.id!);
    if (folder.id !== null) syncHooks.folderRemoved(folder.id);
    this.sync();
    songsStore.clearSongsInFolder(folder.id!);
  };
  /**
   * Removes `folder` once `ask` answers yes, its songs taken out of it, and answers whether it did.
   * While sync runs, each song leaves it only as it was when the person was asked: not once it was
   * written since or changed on another device, nor a song put in the folder since, which the
   * person was not asked about. The folder then stays, with those songs, and the person is told.
   */
  removeFolderAsked = async (folder: Folder, ask: () => Promise<boolean>) => {
    const { id } = folder;
    if (id === null) return false;
    const inIt = () => songsStore.songs.filter((song) => song.folderId === id);
    const seen: { readonly id: string; readonly seen: SongSeen | null }[] = [];
    for (const { id: songId } of inIt())
      if (songId !== null) seen.push({ id: songId, seen: await syncHooks.seen(songId) });
    if (!(await ask())) return false;
    // Sync not running: as before it.
    if (seen.every((one) => one.seen === null)) {
      void this.removeFolder(folder);
      return true;
    }
    const changed: string[] = [];
    for (const song of inIt()) {
      const songId = song.id;
      if (songId === null) continue;
      const asked = seen.find((one) => one.id === songId)?.seen;
      const done =
        asked === undefined
          ? { written: false }
          : await syncHooks.replacing(
              songId,
              asked,
              () => songService.setSongFolder(songId, null, (now) => now.folderId === id),
              'details'
            );
      // Named as it is now, as the person will find it in the list: the list read above may hold
      // the name it had before it changed, or the new one, whichever was read last.
      if (!done.written)
        changed.push((await songService.getSongInfo(songId))?.song.name ?? song.name);
    }
    songsStore.sync();
    if (changed.length > 0) {
      sayFolderNotRemoved(folder.name, changed);
      return false;
    }
    await _folderService.removeFolder(id);
    syncHooks.folderRemoved(id);
    this.sync();
    return true;
  };
  addFolder = async (folder: Folder) => {
    const id = await _folderService.addFolder(folder.serialize());
    syncHooks.folderSaved(id);
    this.sync();
    return id;
  };
  renameFolder = async (folder: Folder, name: string) => {
    folder.name = name || 'Unnamed';
    await _folderService.updateFolder(folder.id!, folder.serialize());
    if (folder.id !== null) syncHooks.folderSaved(folder.id);
    this.sync();
  };
  updateFolder = async (folder: Folder) => {
    await _folderService.updateFolder(folder.id!, folder.serialize());
    if (folder.id !== null) syncHooks.folderSaved(folder.id);
    this.sync();
  };
  _DANGEROUS_CLEAR_ALL_FOLDERS = async () => {
    await _folderService._deleteAllFolders();
    this.sync();
  };
}

export const folderStore = new FolderStore();
