// Who removes from the v4 copy, and who does not (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, D2, and the callers of task 2.6, built in task
// 2.11). What sync removes from the device (at sign-out) and what "Delete all" removes is removed
// from the copy too, in the same transaction (2026-12-11-local-song-storage-cuts.md, cut 1): the
// copy has let go of it as the caller answers, and nothing is waited for here. What the person
// deletes by hand stays in it, until the copy is emptied.
//
// Each test runs on a device of its own (test/appDevice.ts) holding the v4 database the zangodb
// build left (test/storageV4Fixture.ts), with the App's modules loaded anew over it: the App's own
// library moves it at its first call, and every caller below is the App's own.
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import type {DBCore, Middleware} from 'dexie'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import {storageNameOf} from '$lib/music/demoChoice'
import {APP_NAME} from '$core/legacyConfig'
import {buildV4Database, closingZangoConnections, type V4Database, type V4Record} from './storageV4Fixture'
import {newDevice, type Device} from './appDevice'
import {oldBuildDevice} from './oldBuildDevice'

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}

let device: Device
let v4: V4Database

beforeEach(async () => {
    device = newDevice()
    v4 = await buildV4Database(storageNameOf(APP_NAME))
})

afterEach(() => {
    device.leave()
})

async function app() {
    const {library} = await device.load(() => import('$core/Services/library'))
    const {browserDevice} = await device.load(() => import('$lib/sync/browserDevice'))
    const {AccountStore} = await device.load(() => import('$lib/stores/AccountStore.svelte'))
    const {songsStore} = await device.load(() => import('$lib/stores/SongsStore.svelte'))
    const {folderStore} = await device.load(() => import('$lib/stores/FoldersStore.svelte'))
    const {themeStore} = await device.load(() => import('$lib/stores/ThemeStore.svelte'))
    const {Folder} = await device.load(() => import('$core/Folder'))
    return {library, browserDevice, AccountStore, songsStore, folderStore, themeStore, Folder}
}

type App = Awaited<ReturnType<typeof app>>
type ListName = 'songs' | 'folders' | 'themes'

/**
 * Each item of a list in the library, by its id, with the key of the v4 record it was moved from:
 * read once the move is done, from the records themselves.
 */
async function moved({library}: App, list: ListName): Promise<Map<string, IDBValidKey>> {
    await library.move.moved()
    const db = await library.db.opened()
    if (list === 'songs') return new Map((await db.songDetails.toArray()).map(record => [record.id, record.stored.fromV4!]))
    const records = list === 'folders' ? await db.folderRecords.toArray() : await db.themeRecords.toArray()
    return new Map(records.map(record => [record.id, record.fromV4!]))
}

/** The keys of a v4 store as they are now (the copy). */
async function copyKeys({library}: App, list: ListName): Promise<IDBValidKey[]> {
    const db = await library.db.opened()
    return db[list].toCollection().primaryKeys()
}

const has = (keys: IDBValidKey[], key: IDBValidKey) => keys.some(each => indexedDB.cmp(each, key) === 0)

/** The ids `list` holds now. */
async function ids({library}: App, list: ListName): Promise<string[]> {
    if (list === 'songs') return (await library.songs.allInfo()).map(info => info.song.id)
    return (await library[list].all()).map(value => value.id as string)
}

describe('sign-out', () => {
    it('removes the Synced Songs and their folders from the library and the copy, and keeps the songs only on this device in both', async () => {
        const parts = await app()
        const {library, browserDevice, AccountStore} = parts
        const songsBefore = await moved(parts, 'songs')
        const foldersBefore = await moved(parts, 'folders')
        expect(await copyKeys(parts, 'songs')).toHaveLength(v4.songs.length)

        let now = 1_700_000_000_000
        const clock: SyncClock = {now: () => now, after: () => () => {}}
        const standIn = musicServiceStandIn(clock)
        standIn.signInAs(PROFILE)
        const engine = new SyncEngine({
            service: standIn.service,
            memory: inMemorySyncMemory(),
            device: browserDevice(),
            lock: inTabLock(),
            songLock: inTabLock(),
            clock,
            tabs: inMemoryTabs().channel(),
        })
        await engine.start()
        expect(engine.state.session.kind).toBe('signed-in')

        // The two songs of Folder A go to the Account: the folder goes with them.
        const folderA = v4.special.folderA.id as string
        const chosen = v4.special.inFolderA.map(song => song.id as string)
        expect(chosen.length).toBeGreaterThan(0)
        const outcome = await engine.moveToAccount(chosen)
        expect(outcome.kind).toBe('moved')
        const synced = outcome.kind === 'moved' ? [...outcome.done] : []
        expect(synced).toEqual(expect.arrayContaining(chosen))
        await engine.syncNow()
        now += 1000

        const store = new AccountStore({get state() { return engine.state }, engine})
        // Each removal lets go of the copy in its own transaction: nothing is awaited after it here.
        expect(await store.signOut()).toEqual({kind: 'signed-out', kept: []})

        const songsLeft = await ids(parts, 'songs')
        const songCopy = await copyKeys(parts, 'songs')
        for (const id of synced) {
            expect(songsLeft, id).not.toContain(id)
            expect(has(songCopy, songsBefore.get(id)!), id).toBe(false)
        }
        const local = [...songsBefore.keys()].filter(id => !synced.includes(id))
        expect(local.length).toBeGreaterThan(0)
        expect(songsLeft.slice().sort()).toEqual(local.slice().sort())
        for (const id of local) expect(has(songCopy, songsBefore.get(id)!), id).toBe(true)
        expect(songCopy).toHaveLength(v4.songs.length - synced.length)

        const foldersLeft = await ids(parts, 'folders')
        const folderCopy = await copyKeys(parts, 'folders')
        expect(foldersLeft).not.toContain(folderA)
        expect(has(folderCopy, foldersBefore.get(folderA)!)).toBe(false)
        for (const [id, key] of foldersBefore) {
            if (id === folderA) continue
            expect(foldersLeft, id).toContain(id)
            expect(has(folderCopy, key), id).toBe(true)
        }
        // Nothing is left to remove from the copy.
        expect(await copyKeys(parts, 'songs')).toEqual(songCopy)
        engine.stop()
    })
})

// Review of the cuts, finding 2: a Synced Song whose copy failed at every write is skipped, and
// comes back from the Account as a new record that was moved from nothing. Its v4 record must still
// leave the copy at sign-out, or "Download the copy" hands the person's song to whoever is next.
describe('sign-out, with a Synced Song the update skipped', () => {
    /** Fails every write of the details of the song moved from `record`: the move skips it after three tries. */
    function failingCopy(record: V4Record): Middleware<DBCore> {
        return {
            stack: 'dbcore',
            name: 'failing copy',
            create: down => ({
                ...down,
                table(name: string) {
                    const table = down.table(name)
                    if (name !== 'songDetails') return table
                    return {
                        ...table,
                        mutate: (request: any) => {
                            const from = request.type === 'put' ? request.values?.[0]?.stored?.fromV4 : undefined
                            if (from !== undefined && from !== null && indexedDB.cmp(from, record._id) === 0) {
                                return Promise.reject(new Error('this song cannot be moved'))
                            }
                            return table.mutate(request)
                        },
                    }
                },
            }),
        }
    }

    it('removes the v4 record of the skipped song with the song that came back from the Account under its id, and counts it skipped no more', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        let now = 1_700_000_000_000
        const clock: SyncClock = {now: () => now, after: () => () => {}}
        const standIn = musicServiceStandIn(clock)
        standIn.signInAs(PROFILE)
        const memory = inMemorySyncMemory()
        const engineOver = (device: ConstructorParameters<typeof SyncEngine>[0]['device']) => new SyncEngine({
            service: standIn.service,
            memory,
            device,
            lock: inTabLock(),
            songLock: inTabLock(),
            clock,
            tabs: inMemoryTabs().channel(),
        })

        // Before the update, the build before phase 1 sends the song to the Account.
        await closingZangoConnections(async () => {
            const old = engineOver(oldBuildDevice('the build before phase 1'))
            await old.start()
            expect((await old.moveToAccount([id])).kind).toBe('moved')
            await old.syncNow()
            expect(old.state.songs.get(id)?.status).toBe('up-to-date')
            old.stop()
        })
        now += 60 * 60_000

        const parts = await app()
        const {library, browserDevice, AccountStore} = parts
        library.db.use(failingCopy(song))
        await library.move.moved()
        expect((await library.move.record())!.skipped).toEqual([expect.objectContaining({key: song._id, id})])
        expect(await library.songs.info(id)).toBeNull()

        const engine = engineOver(browserDevice())
        await engine.start()
        await engine.syncNow()
        // It came back from the Account, as a song made after the move.
        expect((await library.songs.info(id))?.stored.fromV4).toBeNull()
        expect(has(await copyKeys(parts, 'songs'), song._id)).toBe(true)
        now += 1000

        const store = new AccountStore({get state() { return engine.state }, engine})
        expect(await store.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(await library.songs.info(id)).toBeNull()
        expect(has(await copyKeys(parts, 'songs'), song._id), 'the skipped song\'s v4 record').toBe(false)
        expect((await library.move.record())!.skipped).toEqual([])
        expect((await library.copy.summary()).skipped).toBe(0)
        // Every song that was only on this device is still in the copy.
        expect(await copyKeys(parts, 'songs')).toHaveLength(v4.songs.length - 1)
        engine.stop()
        await library.settled()
    })
})

describe('a deletion by hand', () => {
    it('removes a song from the library and leaves it in the copy', async () => {
        const parts = await app()
        const {library, songsStore} = parts
        const before = await moved(parts, 'songs')
        const id = v4.versions.composedV4.id as string
        expect(await songsStore.removeAsked(id, 'Composed v4', async () => true)).toBe(true)
        expect(await ids(parts, 'songs')).not.toContain(id)
        expect(has(await copyKeys(parts, 'songs'), before.get(id)!)).toBe(true)
        expect(await copyKeys(parts, 'songs')).toHaveLength(v4.songs.length)
    })

    it('removes several songs, a folder and a theme from the library and leaves them in the copy', async () => {
        const parts = await app()
        const {library, songsStore, folderStore, themeStore, Folder} = parts
        const songs = await moved(parts, 'songs')
        const folders = await moved(parts, 'folders')
        const themes = await moved(parts, 'themes')
        const songIds = [v4.versions.recordedV3.id as string, v4.versions.vsrgV3.id as string]
        expect(await songsStore.removeManyAsked(songIds.map(id => ({id, name: id})), async () => true)).toBe(2)
        const folderId = v4.special.folderB.id as string
        const folder = Folder.deserialize((await library.folders.get(folderId))!)
        await folderStore.removeFolder(folder)
        const themeId = v4.special.theme.id as string
        await themeStore.removeThemeById(themeId)

        expect(await ids(parts, 'songs')).toEqual(expect.not.arrayContaining(songIds))
        expect(await ids(parts, 'folders')).not.toContain(folderId)
        expect(await ids(parts, 'themes')).not.toContain(themeId)
        for (const id of songIds) expect(has(await copyKeys(parts, 'songs'), songs.get(id)!), id).toBe(true)
        expect(has(await copyKeys(parts, 'folders'), folders.get(folderId)!)).toBe(true)
        expect(has(await copyKeys(parts, 'themes'), themes.get(themeId)!)).toBe(true)
        expect(await copyKeys(parts, 'songs')).toHaveLength(v4.songs.length)
        expect(await copyKeys(parts, 'folders')).toHaveLength(v4.folders.length)
        expect(await copyKeys(parts, 'themes')).toHaveLength(v4.themes.length)
    })
})

describe('"Delete all"', () => {
    it('"Delete all songs and folders" and "Delete all themes" leave the library and the copy empty, and the locales as they were', async () => {
        const parts = await app()
        const {library, songsStore, folderStore, themeStore} = parts
        await moved(parts, 'songs')
        expect(await copyKeys(parts, 'songs')).toHaveLength(v4.songs.length)
        const translation = await (await library.db.opened()).translation.toArray()

        // As the backup page's two buttons call them.
        await songsStore._DANGEROUS_CLEAR_ALL_SONGS()
        await folderStore._DANGEROUS_CLEAR_ALL_FOLDERS()
        await themeStore._DANGEROUS_CLEAR_ALL_THEMES()

        for (const list of ['songs', 'folders', 'themes'] as const) {
            expect(await ids(parts, list), list).toEqual([])
            expect(await copyKeys(parts, list), list).toEqual([])
        }
        // Not part of what "Delete all" removes (R1).
        expect(await (await library.db.opened()).translation.toArray()).toEqual(translation)
    })
})
