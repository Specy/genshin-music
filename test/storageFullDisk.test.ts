// A full disk, through the storage the App writes with. The browser accepts every request of a write
// and undoes the transaction when it commits it, with QuotaExceededError and no `error` event
// (fake-indexeddb's `_abort` does the same, as in storageFacts.test.ts, F19). A write must then fail,
// and leave what was stored: zangodb alone answered an update that was undone, and never answered an
// insert.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {IDBFactory} from 'fake-indexeddb'
import {openLibrary, type Library} from '$core/Services/Database/songStorage'
import {songsStore} from '$stores/SongsStore.svelte'
import {storageNameOf} from '$lib/music/demoChoice'
import {APP_NAME} from './imports'
import {buildComposedSong} from './builders'

const sharedFactory = globalThis.indexedDB
const transaction = IDBDatabase.prototype.transaction

let library: Library

beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
    library = openLibrary(storageNameOf(APP_NAME), {game: APP_NAME, knownGames: [APP_NAME]})
})

afterEach(() => {
    IDBDatabase.prototype.transaction = transaction
    globalThis.indexedDB = sharedFactory
})

/**
 * From here on, `ending` runs once the requests of each write of the App's database are done, before
 * it is committed.
 */
function beforeCommit(ending: (native: IDBTransaction) => void) {
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
        const native = transaction.apply(this, args)
        if (args[1] !== 'readwrite') return native
        const objectStore = native.objectStore.bind(native)
        native.objectStore = name => {
            const store = objectStore(name)
            const add = store.add.bind(store)
            store.add = (...given) => {
                const request = add(...given)
                request.addEventListener('success', () => ending(native))
                return request
            }
            const openCursor = store.openCursor.bind(store)
            store.openCursor = (...given) => {
                const request = openCursor(...given)
                // The cursor's last answer, with no record: everything it changes is asked for.
                request.addEventListener('success', () => {
                    if (request.result === null) ending(native)
                })
                return request
            }
            return store
        }
        return native
    }
}

function fillTheDisk() {
    beforeCommit(native => {
        const engine: any = native
        engine._abort('QuotaExceededError')
    })
}

/** How `write` ended: a write that never answers shows as 'pending', not as a timeout. */
function outcomeOf(write: Promise<unknown>): Promise<string> {
    return Promise.race([
        write.then(() => 'done', error => String(error?.name)),
        new Promise<string>(resolve => setTimeout(() => resolve('pending'), 1000)),
    ])
}

function song(name: string): any {
    const composed = buildComposedSong()
    composed.name = name
    return structuredClone(composed.serialize())
}

describe('a write on a full disk fails, and what was stored stays', () => {
    it.each<[string, (id: string) => Promise<unknown>]>([
        ['a new song', () => library.songs.add(song('New'))],
        ['a save of a stored song', id => library.songs.put({...song('Saved'), id})],
        ['a rename', id => library.songs.patch(id, light => ({...light, name: 'Renamed'}))],
        ['a deletion', id => library.songs.remove(id)],
        ['a new folder', () => library.folders.add({id: null, name: 'Folder'} as any)],
    ])('%s', async (_, write) => {
        const id = await library.songs.add(song('Before'))
        const before = await library.songs.get(id)
        fillTheDisk()
        expect(await outcomeOf(write(id))).toBe('QuotaExceededError')
        IDBDatabase.prototype.transaction = transaction
        expect(await library.songs.get(id)).toEqual(before)
        expect(await library.songs.allInfo()).toHaveLength(1)
        expect(await library.folders.all()).toEqual([])
    })
})

it('a save answers only once it is on disk', async () => {
    const id = await library.songs.add(song('Before'))
    const ended: string[] = []
    beforeCommit(native => native.addEventListener('complete', () => ended.push('on disk')))
    await library.songs.put({...song('After'), id} as any)
    expect(ended).toEqual(['on disk'])
})

it('the list of songs does not show a save that failed', async () => {
    const composed = buildComposedSong()
    composed.name = 'Before'
    composed.id = await songsStore.addSong(composed)
    await vi.waitFor(() => expect(songsStore.songs.map(({name}) => name)).toEqual(['Before']))
    composed.name = 'After'
    fillTheDisk()
    expect(await outcomeOf(songsStore.updateSong(composed))).toBe('QuotaExceededError')
    expect(songsStore.songs.map(({name}) => name)).toEqual(['Before'])
})
