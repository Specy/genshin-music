import { Folder } from '$core/Folder';
import { _folderService } from '$core/Services/FolderService';
import { syncHooks } from '$lib/sync/hooks';
import { songsStore } from './SongsStore.svelte';

class FolderStore {
  folders: Folder[] = $state([]);

  sync = async () => {
    const folders = await _folderService.getFolders();
    this.folders.splice(
      0,
      this.folders.length,
      ...folders.map((folder) => Folder.deserialize(folder))
    );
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
