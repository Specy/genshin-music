// The Dexie storage asks the browser to keep the App's storage (keepStorage.ts) at every write the
// person makes, a song's add, put and patch and a folder's or a theme's add and put, as phase 1's
// zangodb storage did when beta gave it the ask; and at nothing else: a read, a deletion, and the
// move from the v4 stores, which runs at start, where a prompt nobody asked for is one people
// refuse.
//
// Git cannot carry such an ask from one storage to the other: beta wrote it into zangoStorage.ts,
// which this branch keeps only for the tests. This file is what says so when it is lost.
//
// How it runs, as test/storageDexie.test.ts: fake-indexeddb is the global IndexedDB, every test
// opens a library under a name of its own, closed after it. keepStorage itself is a stand-in.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

const asked = vi.hoisted(() => ({keep: vi.fn(async () => true)}))
vi.mock('$core/Services/Database/keepStorage', () => ({
    keepStorage: asked.keep,
    storageIsKept: async () => true,
    whenStorageNotKept: () => {},
}))

import {APP_NAME} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {openDexieLibrary, type DexieLibrary} from '$core/Services/Database/dexieStorage'
import type {WholeSong} from '$core/Services/Database/songRecords'
import {readFixture} from './golden'
import {buildComposedSong} from './builders'
import {buildV4Database, freshV4Name} from './storageV4Fixture'

const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
const made: {close(): void}[] = []

function library(name: string): DexieLibrary {
    const opened = openDexieLibrary(name, {game: APP_NAME, knownGames: KNOWN_GAMES, waitForOtherTabs: async () => {}})
    made.push(opened)
    return opened
}

const song = (name: string) => ({...buildComposedSong().serialize(), name}) as WholeSong
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))

beforeEach(() => {
    asked.keep.mockClear()
})

afterEach(() => {
    for (const each of made.splice(0)) each.close()
})

describe('the Dexie storage asks to keep the browser\'s storage', () => {
    it('at a song\'s add, put and patch, once each', async () => {
        const target = library(freshV4Name('keep-songs'))
        const id = await target.songs.add(song('First'))
        expect(asked.keep).toHaveBeenCalledTimes(1)
        await target.songs.put({...song('Second'), id})
        expect(asked.keep).toHaveBeenCalledTimes(2)
        expect(await target.songs.patch(id, light => ({...light, name: 'Third'}))).toBe(true)
        expect(asked.keep).toHaveBeenCalledTimes(3)
    })

    it('at a folder\'s and a theme\'s add and put, once each', async () => {
        const target = library(freshV4Name('keep-values'))
        const folder = await target.folders.add({type: 'folder', id: null, name: 'A', filterType: 'date-created'})
        expect(asked.keep).toHaveBeenCalledTimes(1)
        await target.folders.put({type: 'folder', id: folder, name: 'B', filterType: 'date-created'})
        expect(asked.keep).toHaveBeenCalledTimes(2)
        const theme = await target.themes.add({...copy(readFixture('theme').serialized), id: null})
        expect(asked.keep).toHaveBeenCalledTimes(3)
        await target.themes.put({...copy(readFixture('theme').serialized), id: theme})
        expect(asked.keep).toHaveBeenCalledTimes(4)
    })

    it('at no read and no deletion', async () => {
        const target = library(freshV4Name('keep-reads'))
        const id = await target.songs.add(song('Kept'))
        const folder = await target.folders.add({type: 'folder', id: null, name: 'A', filterType: 'date-created'})
        asked.keep.mockClear()
        await target.songs.get(id)
        await target.songs.info(id)
        await target.songs.allInfo()
        await target.songs.each(() => {})
        await target.folders.all()
        await target.folders.get(folder)
        await target.themes.all()
        await target.folders.remove(folder)
        await target.songs.remove(id)
        await target.songs.clear()
        await target.folders.clear()
        await target.themes.clear()
        expect(asked.keep).not.toHaveBeenCalled()
    })

    it('never for the move from the v4 stores, which runs at start', async () => {
        const built = await buildV4Database(freshV4Name('keep-move'))
        const target = library(built.name)
        const listed = await target.songs.allInfo()
        expect(listed.length).toBeGreaterThan(0)
        await target.folders.all()
        await target.themes.all()
        expect(asked.keep).not.toHaveBeenCalled()
    })
})
