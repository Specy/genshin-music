// "Download the copy" and "Download my songs" (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, tasks 2.6 and 2.7): the v4 copy as one backup
// file, every folder and song as it is stored, without `_id` and NOT parsed, so that a song the App
// cannot read is in it too. downloadSongsBackup (playerSongFiles.ts) parses every song and cannot be
// used for this.
//
// The file is the shape the App's own backup has, and its import page reads (FilePicker as JSON,
// then FileService.importAndLog): one JSON array, the folders first, then the songs. It is made of
// one Blob per record, so that the whole library is never one string in memory.
//
// It needs nothing but the v4 stores: the Dexie library's `copy` reads them raw once an open has
// failed (legacyCopy.ts). Until the App's library is the Dexie one (task 2.11) the caller passes the
// library's `copy`. The messages to the person are the page's (task 2.7); this only answers what it did.
import {APP_NAME} from "$core/legacyConfig"
import {FileDownloader} from "../utils/Utilities"
import type {CopyList, LegacyCopy} from "./Database/legacyCopy"

/** What a download of the copy held. */
export type CopyFile = {
    /** The file; null when the copy holds no folder and no song. */
    readonly file: Blob | null
    readonly songs: number
    readonly folders: number
    /**
     * The records left out: those the browser can no longer read (F23), and those with no JSON
     * (none in any library seen so far). The songs among them are said (downloadCopyAndSay).
     */
    readonly leftOut: readonly {readonly list: CopyList, readonly key: IDBValidKey}[]
}

/** The file of the copy, made one record at a time. Rejects when the copy cannot be read. */
export async function copyFile(copy: Pick<LegacyCopy, "pieces">): Promise<CopyFile> {
    const parts: Blob[] = []
    const leftOut: {list: CopyList, key: IDBValidKey}[] = []
    const counts: Record<CopyList, number> = {folders: 0, songs: 0}
    for await (const piece of copy.pieces()) {
        if (piece.json === null) {
            leftOut.push({list: piece.list, key: piece.key})
            continue
        }
        parts.push(new Blob([parts.length === 0 ? "[" : ",", piece.json]))
        counts[piece.list]++
    }
    if (parts.length === 0) return {file: null, songs: 0, folders: 0, leftOut}
    parts.push(new Blob(["]"]))
    return {file: new Blob(parts, {type: "application/json"}), songs: counts.songs, folders: counts.folders, leftOut}
}

/** The backup's file name, as downloadSongsBackup names its own, with `Copy` for `Backup`. */
export function copyFileName(date = new Date()): string {
    return `${APP_NAME}_Copy_${date.toISOString().split("T")[0]}.${APP_NAME.toLowerCase()}backup`
}

/**
 * Hands the copy to the person as a backup file, as the App hands every file (FileDownloader).
 * Answers what it held; with nothing in the copy, nothing is handed (`file` null). Rejects when the
 * copy cannot be read; nothing is handed then.
 */
export async function downloadCopy(
    copy: Pick<LegacyCopy, "pieces">,
    hand: (file: Blob, name: string) => void = (file, name) => FileDownloader.download(file, name)
): Promise<CopyFile> {
    const made = await copyFile(copy)
    if (made.file !== null) hand(made.file, copyFileName())
    return made
}
