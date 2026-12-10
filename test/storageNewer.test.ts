// A tab of this build after a newer one has changed the songs' database (plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 1.8, fact F4):
// zangodb's open then fails on every call, with an error whose name it threw away. The storage reads
// the installed version instead: above 4, the library is `newer` and every call rejects with
// StorageNewer, for good, without reaching zangodb again. Any other failure comes out as it was.
//
// Isolation, as test/storageZango.test.ts: each test gets an IndexedDB of its own.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {IDBFactory} from 'fake-indexeddb'
import {DbInstance} from './zango/Database'
import {StorageNewer, type Library} from '$core/Services/Database/songStorage'
import {openZangoLibrary} from './zango/zangoStorage'
import {installedVersion, InstalledVersionUnknown} from '$core/Services/Database/installedVersion'
import {storageNameOf} from '$lib/music/demoChoice'
import {gamesMeta} from '$lib/games/registry'
import {APP_NAME} from './imports'
import {readFixture} from './golden'
import {buildV4Database, V4_NATIVE_VERSION, V4_STORES} from './storageV4Fixture'

// The real reading, unless a test says it could not tell.
vi.mock('$core/Services/Database/installedVersion', async original => {
    const real = await original<typeof import('$core/Services/Database/installedVersion')>()
    return {...real, installedVersion: vi.fn(real.installedVersion)}
})

const sharedFactory = globalThis.indexedDB

beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
})

afterEach(() => {
    vi.restoreAllMocks()
    globalThis.indexedDB = sharedFactory
})

const NAME = storageNameOf(APP_NAME)
const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
/** The native version Dexie's version(1) of phase 2 gives the database. */
const PHASE_2_NATIVE = 10

type AnyRecord = Record<string, any>
const collections = DbInstance.collections as unknown as Record<'songs' | 'folders' | 'themes', any>

function openBuildLibrary(): Library {
    return openZangoLibrary(NAME, {game: APP_NAME, knownGames: KNOWN_GAMES})
}

/** Spies on every zangodb call of the three collections. */
function spyOnZango() {
    const spies: any[] = []
    for (const store of ['songs', 'folders', 'themes'] as const) {
        for (const method of ['find', 'findOne', 'findOneById', 'insert', 'update', 'updateById', 'updateWith', 'remove', 'removeById']) {
            spies.push(vi.spyOn(collections[store], method))
        }
    }
    return {
        calls: () => spies.reduce((total, spy) => total + spy.mock.calls.length, 0),
        reset: () => spies.forEach(spy => spy.mockClear()),
    }
}

function openRaw(version?: number): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = version === undefined ? indexedDB.open(NAME) : indexedDB.open(NAME, version)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
        request.onblocked = () => reject(new Error('the version change was blocked by an open connection'))
    })
}

/** What a newer build does first: raises the native version, here without changing a store. */
async function raiseVersion(version = PHASE_2_NATIVE) {
    const db = await openRaw(version)
    db.close()
}

async function nativeVersion(): Promise<number> {
    const db = await openRaw()
    const version = db.version
    db.close()
    return version
}

/** Every record of the four v4 stores, as stored. */
async function rawStores(): Promise<Record<string, AnyRecord[]>> {
    const db = await openRaw()
    try {
        const read: Record<string, AnyRecord[]> = {}
        for (const store of V4_STORES) {
            read[store] = await new Promise((resolve, reject) => {
                const request = db.transaction(store).objectStore(store).getAll()
                request.onsuccess = () => resolve(request.result)
                request.onerror = () => reject(request.error)
            })
        }
        return read
    } finally {
        db.close()
    }
}

async function rejectionOf(call: () => Promise<unknown>): Promise<any> {
    try {
        await call()
    } catch (error) {
        return error
    }
    throw new Error('it resolved')
}

function wholeSong(name: string): AnyRecord {
    return {...structuredClone(readFixture('composed-song-v5').serialized), id: 'whole-song-id', name}
}

/** Every storage method, each with an argument that makes it reach the database. */
function everyCall(library: Library): [string, () => Promise<unknown>][] {
    const song = wholeSong('Written by the old tab')
    const folder = {id: 'folder-id', name: 'Folder', _id: undefined} as any
    const theme = {id: 'theme-id', other: {name: 'Theme'}} as any
    return [
        ['songs.get', () => library.songs.get('some-id')],
        ['songs.info', () => library.songs.info('some-id')],
        ['songs.allInfo', () => library.songs.allInfo()],
        ['songs.add', () => library.songs.add(song as any)],
        ['songs.put', () => library.songs.put(song as any)],
        ['songs.patch', () => library.songs.patch('some-id', light => ({...light, name: 'Renamed'}))],
        ['songs.remove', () => library.songs.remove('some-id')],
        ['songs.clear', () => library.songs.clear()],
        ['songs.each', () => library.songs.each(() => {})],
        ['folders.all', () => library.folders.all()],
        ['folders.get', () => library.folders.get('folder-id')],
        ['folders.add', () => library.folders.add(folder)],
        ['folders.put', () => library.folders.put(folder)],
        ['folders.remove', () => library.folders.remove('folder-id')],
        ['folders.clear', () => library.folders.clear()],
        ['themes.all', () => library.themes.all()],
        ['themes.get', () => library.themes.get('theme-id')],
        ['themes.add', () => library.themes.add(theme)],
        ['themes.put', () => library.themes.put(theme)],
        ['themes.remove', () => library.themes.remove('theme-id')],
        ['themes.clear', () => library.themes.clear()],
    ]
}

describe('a database a newer build changed', () => {
    it('makes the first call that fails reject with StorageNewer, the library `newer`, and zangodb\'s error its cause', async () => {
        await buildV4Database(NAME)
        await raiseVersion()
        const library = openBuildLibrary()
        expect(library.status.state).toBe('ready')
        const heard: string[] = []
        library.status.watch(state => heard.push(state))

        const error = await rejectionOf(() => library.songs.allInfo())

        expect(error).toBeInstanceOf(StorageNewer)
        expect(error.name).toBe('StorageNewer')
        expect(String(error.cause?.message)).toContain('lower version')
        expect(library.status.state).toBe('newer')
        expect(heard).toEqual(['newer'])
    })

    it('rejects every storage method with StorageNewer, writes nothing, and reaches zangodb no more once it knows', async () => {
        const built = await buildV4Database(NAME)
        const before = await rawStores()
        expect(before.songs.length).toBeGreaterThan(0)
        await raiseVersion()
        const library = openBuildLibrary()
        const zango = spyOnZango()

        for (const [method, call] of everyCall(library)) {
            const error = await rejectionOf(call)
            expect(error, method).toBeInstanceOf(StorageNewer)
        }
        // Only the first call reached zangodb: every later one was refused at once.
        expect(zango.calls()).toBe(1)
        expect(library.status.state).toBe('newer')

        zango.reset()
        for (const [method, call] of everyCall(library)) {
            expect(await rejectionOf(call), method).toBeInstanceOf(StorageNewer)
        }
        expect(zango.calls()).toBe(0)

        expect(await nativeVersion()).toBe(PHASE_2_NATIVE)
        expect(await rawStores()).toStrictEqual(before)
        expect(before.songs.length).toBe(built.songs.length)
    })

    it('refuses a write that is the first call the same way', async () => {
        await buildV4Database(NAME)
        const before = await rawStores()
        await raiseVersion()
        const library = openBuildLibrary()

        const error = await rejectionOf(() => library.folders.add({id: null, name: 'New folder'} as any))

        expect(error).toBeInstanceOf(StorageNewer)
        expect(library.status.state).toBe('newer')
        expect(await rawStores()).toStrictEqual(before)
    })

    it('reads the version a newer build left even when it added a store', async () => {
        await buildV4Database(NAME)
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(NAME, PHASE_2_NATIVE)
            request.onupgradeneeded = () => request.result.createObjectStore('songDetails', {keyPath: 'id'})
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
        })
        db.close()
        const library = openBuildLibrary()

        expect(await rejectionOf(() => library.songs.get('some-id'))).toBeInstanceOf(StorageNewer)
        expect(library.status.state).toBe('newer')
    })
})

describe('any other failure', () => {
    it('comes out as it was with the database at version 4, and the library stays `ready`', async () => {
        await buildV4Database(NAME)
        expect(await nativeVersion()).toBe(V4_NATIVE_VERSION)
        const library = openBuildLibrary()
        const original = new Error('The disk is on fire')
        vi.spyOn(collections.songs, 'find').mockRejectedValueOnce(original)

        expect(await rejectionOf(() => library.songs.allInfo())).toBe(original)
        expect(library.status.state).toBe('ready')
        // and the next call works
        expect((await library.songs.allInfo()).length).toBeGreaterThan(0)
    })

    it('comes out as it was with no database at all', async () => {
        const library = openBuildLibrary()
        const original = new DOMException('Not now', 'UnknownError')
        vi.spyOn(collections.folders, 'find').mockRejectedValueOnce(original)

        expect(await rejectionOf(() => library.folders.all())).toBe(original)
        expect(library.status.state).toBe('ready')
    })

    it('comes out as it was when the installed version could not be read, even over a newer database', async () => {
        await buildV4Database(NAME)
        await raiseVersion()
        const library = openBuildLibrary()
        vi.mocked(installedVersion).mockRejectedValueOnce(new InstalledVersionUnknown(NAME, new Error('no answer within 3000 ms')))

        const error = await rejectionOf(() => library.songs.allInfo())

        expect(error).not.toBeInstanceOf(StorageNewer)
        expect(String(error.message)).toContain('lower version')
        expect(library.status.state).toBe('ready')
        // Asked again on the next failure, and this time it can tell.
        expect(await rejectionOf(() => library.songs.allInfo())).toBeInstanceOf(StorageNewer)
        expect(library.status.state).toBe('newer')
    })
})
