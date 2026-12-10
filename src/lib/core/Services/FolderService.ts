import type {SerializedFolder} from "../Folder"
import {library} from "./library"


class FolderService {
    private readonly storage = library.folders

    /** Every stored folder in list order, as it is stored: one with no id included. */
    getFolders(): Promise<SerializedFolder[]> {
        return this.storage.all()
    }

    async addFolder(data: SerializedFolder): Promise<string> {
        const id = await this.storage.add(data)
        // Callers read the new id off the folder they handed in.
        data.id = id
        return id
    }

    /**
     * Writes `data` over the stored folder `id`, a field of the stored folder that `data` does not
     * have staying as it is; nothing when no folder has that id. Not one transaction: a folder
     * removed between the read and the write is written again.
     */
    async updateFolder(id: string, data: SerializedFolder) {
        const stored = await this.storage.get(id)
        if (stored === null) return
        await this.storage.put({...stored, ...data, id})
    }

    /** Writes the folder under the id it brings, replacing the stored one or adding it last. */
    putFolder(folder: SerializedFolder) {
        return this.storage.put(folder)
    }

    // A person's own deletion: the copy of the v4 stores keeps the folder (plan D2).
    removeFolder(id: string) {
        return this.storage.remove(id)
    }

    /** "Delete all": every folder, and what the copy of the v4 stores holds of them too (plan D2). */
    _deleteAllFolders() {
        return this.storage.clear({copyToo: true})
    }
}

export const _folderService = new FolderService()
