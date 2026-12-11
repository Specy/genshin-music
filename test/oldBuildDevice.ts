// The device as the builds before the move gave it to sync, over the v4 stores zangodb keeps (plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md): for the tests of what
// sync does after the move (test/storageSyncSharedId.test.ts, test/storageSyncSkipped.test.ts).
// It works on the App's own database name (test/zango/Database.ts), in the IndexedDB the global
// `indexedDB` is when it is called: a test builds the v4 fixture under that name on a device of its
// own (test/appDevice.ts), and runs everything that touches zangodb inside
// `closingZangoConnections` (R6). Deleted with test/zango/ in phase 5.
import type {DeviceLibrary} from '../src/lib/sync/device'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import type {SerializedFolder} from '$core/Folder'
import {storageNameOf} from '$lib/music/demoChoice'
import {APP_NAME} from '$core/legacyConfig'
import {gamesMeta} from '$lib/games/registry'
import {DbInstance} from './zango/Database'
import {openZangoLibrary} from './zango/zangoStorage'
import type {V4Record} from './storageV4Fixture'

const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)

/** The two builds before the move, told apart by how they wrote a song under its id. */
export const OLD_BUILDS = ['the build before phase 1', 'phase 1'] as const
export type OldBuild = typeof OLD_BUILDS[number]

/** Every record of the v4 `songs` store as it is now, `_id` included, in key order. */
export async function v4Songs(): Promise<V4Record[]> {
    return await (DbInstance.collections.songs as unknown as {find(query: object): Promise<V4Record[]>}).find({})
}

/**
 * The device sync had in `build`. Reads are the same in both builds: zangodb's `findOne({id})`, which
 * walks the store (no index) in key order and answers the record with the lowest key. Writes differ:
 * phase 1 puts through zangoStorage, which changes the one record it read (by its key); the build
 * before phase 1 wrote as its browserDevice.writeSong did (ed6263af^), with `updateById`, which
 * zangodb applies to every record of the id, as it did an editor's save (SongService.updateSong).
 */
export function oldBuildDevice(build: OldBuild): DeviceLibrary {
    const library = openZangoLibrary(storageNameOf(APP_NAME), {game: APP_NAME, knownGames: KNOWN_GAMES})
    const collection = DbInstance.collections.songs
    return {
        song: id => library.songs.get(id),
        infos: async () => (await library.songs.allInfo()).map(info => info.song),
        async writeSong(song) {
            const {id} = song
            if (id === null) return
            if (build === 'phase 1') {
                await library.songs.put({...song, id})
                return
            }
            const stored = await library.songs.get(id)
            if (stored === null) {
                await collection.insert(song as SerializedSong)
                return
            }
            const gone = Object.fromEntries(Object.keys(stored).filter(key => !(key in song)).map(key => [key, undefined]))
            await collection.updateById(id, {...gone, ...song} as SerializedSong)
        },
        copySong: song => library.songs.add({...song, id: null}),
        patchSong: (id, change) => library.songs.patch(id, change),
        // Every record of the id, in both builds.
        removeSong: id => library.songs.remove(id),
        // These builds kept no copy from before an update: the same removal.
        dropSong: id => library.songs.remove(id),
        folders: async () => (await library.folders.all() as SerializedFolder[]).filter(folder => typeof folder.id === 'string'),
        async writeFolder({id, name, sortOrder}) {
            await library.folders.put({type: 'folder', id, name, filterType: sortOrder} as SerializedFolder)
        },
        async removeFolder(id) {
            await library.folders.remove(id)
        },
        refreshed() {},
    }
}
