/**
 * What an import finds already on the device, so that importing the same backup again, or one that
 * overlaps what is here, adds only what is new (FileService.importUnknownFile):
 *  - a song is already here when a song on the device holds the same content (songContentKey),
 *    whatever its ID, name, folder and Song Library details: an import gives every song it adds a
 *    new ID, so a song from an earlier import of the same backup has another one, and a song
 *    renamed after the backup was made is still the same song. Both sides are compared in the
 *    current format (inCurrentFormat), so a backup from an older app, or one converted from
 *    another game, still matches what its first import added. A song under the same ID with other
 *    content changed after the backup was made; nothing says which of the two is newer, so it is
 *    added beside the one here, as a copy, and nothing is lost;
 *  - a folder is already here by its ID, else by its name;
 *  - a theme is already here when one on the device is the same in everything but its ID.
 * What an import adds is matched too (`added…`), so a backup holding the same song twice adds it once.
 * A kind the device cannot be read for matches nothing: the import adds all of it, as it did before
 * anything was matched, rather than leave out what may not be here.
 */
import type { SerializedSong } from '../Songs/Song.svelte'
import type { SerializedFolder } from '../Folder'
import type { SerializedTheme } from '../theme/ThemeProvider.svelte'
import { canonicalJson } from '../utils/canonicalJson'
import { songContentKey } from '$lib/sync/songFile'
import { inCurrentFormat } from '$lib/sync/serviceSong'

/** Reads what is on the device, each kind only once an import has something of that kind. */
export type DeviceItems = {
    /**
     * Visits every song on the device, one at a time, so that matching never holds the whole
     * library. A song it leaves out matches nothing, so the import adds it: what it answers is not read.
     */
    eachSong(visit: (song: SerializedSong) => void | Promise<void>): Promise<unknown>
    folders(): Promise<readonly SerializedFolder[]>
    /** As the theme service returns them: sanitized. */
    themes(): Promise<readonly SerializedTheme[]>
}

function themeContentKey(theme: SerializedTheme): string {
    return canonicalJson({ ...theme, id: null })
}

/**
 * A short stand-in for a long key, so that the index of a large library does not hold every song's
 * whole content. Where the browser gives no digest (an insecure origin), the key itself.
 */
function readOrNone<T>(read: () => Promise<readonly T[]>): Promise<readonly T[]> {
    return read().catch((e) => {
        console.error(e)
        return []
    })
}

async function digest(key: string): Promise<string> {
    const subtle = globalThis.crypto?.subtle
    if (subtle === undefined) return key
    const bytes = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(key)))
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export class ImportMatcher {
    private songs: Promise<Map<string, string>> | null = null
    private folders: Promise<{ byId: Map<string, string>, byName: Map<string, string> }> | null = null
    private themes: Promise<Map<string, string>> | null = null

    constructor(private readonly device: DeviceItems) {
    }

    private songIndex() {
        this.songs ??= this.readSongIndex()
        return this.songs
    }

    // A read that fails matches nothing, as for the other kinds; a song read that cannot be keyed
    // fails the matching instead, as it did when every song was read before any was keyed. The
    // visit catches its own failure so that the two stay apart.
    private async readSongIndex(): Promise<Map<string, string>> {
        const index = new Map<string, string>()
        const unkeyed: unknown[] = []
        try {
            await this.device.eachSong(async (song) => {
                if (song.id === null || unkeyed.length > 0) return
                try {
                    const key = await digest(songContentKey(inCurrentFormat(song)))
                    if (!index.has(key)) index.set(key, song.id)
                } catch (e) {
                    unkeyed.push(e)
                }
            })
        } catch (e) {
            console.error(e)
            return new Map()
        }
        if (unkeyed.length > 0) throw unkeyed[0]
        return index
    }

    private folderIndex() {
        this.folders ??= readOrNone(() => this.device.folders()).then((folders) => {
            const byId = new Map<string, string>()
            const byName = new Map<string, string>()
            for (const folder of folders) {
                if (folder.id === null) continue
                byId.set(folder.id, folder.id)
                if (!byName.has(folder.name)) byName.set(folder.name, folder.id)
            }
            return { byId, byName }
        })
        return this.folders
    }

    private themeIndex() {
        this.themes ??= readOrNone(() => this.device.themes()).then(async (themes) => {
            const index = new Map<string, string>()
            for (const theme of themes) {
                if (theme.id === null) continue
                const key = await digest(themeContentKey(theme))
                if (!index.has(key)) index.set(key, theme.id)
            }
            return index
        })
        return this.themes
    }

    /** The key `song` is matched by: its content in the current format, as the device's songs are. */
    private songKey(song: SerializedSong) {
        return digest(songContentKey(inCurrentFormat(song)))
    }

    /** The ID of a song on the device with the same content as `song`, or null when there is none. */
    async song(song: SerializedSong): Promise<string | null> {
        const [index, key] = await Promise.all([this.songIndex(), this.songKey(song)])
        return index.get(key) ?? null
    }

    /** Records that `song` was just added under `id`, so a later song in the same import matches it. */
    async addedSong(song: SerializedSong, id: string): Promise<void> {
        const [index, key] = await Promise.all([this.songIndex(), this.songKey(song)])
        if (!index.has(key)) index.set(key, id)
    }

    /** The ID of the folder on the device that `folder` is: the one with its ID, else its name. */
    async folder(folder: SerializedFolder): Promise<string | null> {
        const { byId, byName } = await this.folderIndex()
        return (folder.id !== null ? byId.get(folder.id) : undefined) ?? byName.get(folder.name) ?? null
    }

    /** The ID of a theme on the device the same as `theme` (sanitized) but for its ID, or null. */
    async theme(theme: SerializedTheme): Promise<string | null> {
        const [index, key] = await Promise.all([this.themeIndex(), digest(themeContentKey(theme))])
        return index.get(key) ?? null
    }

    /** Records that `theme` was just added under `id`, so a later theme in the same import matches it. */
    async addedTheme(theme: SerializedTheme, id: string): Promise<void> {
        const [index, key] = await Promise.all([this.themeIndex(), digest(themeContentKey(theme))])
        if (!index.has(key)) index.set(key, id)
    }
}
