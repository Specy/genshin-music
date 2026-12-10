// The App's library since the switch (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.11): library.ts binds the Dexie library to
// the build's database and game, making it opens nothing, its events go to one listener that can be
// replaced, the App's start waits for `ready` (onceReady) before sync and the survey, Try again runs
// the library's own failed work again, and a sign-out is done once the copy has let go of what it
// removed (library.purged()).
//
// Each test that needs the App's library runs on a device of its own (test/appDevice.ts).
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {StorageStatusCell} from '$core/Services/Database/songStorage'
import {StorageStore} from '$stores/StorageStore.svelte'
import {SIGNED_OUT_STATE} from '../src/lib/sync/engine'
import {storageNameOf} from '$lib/music/demoChoice'
import {gamesMeta} from '$lib/games/registry'
import {APP_NAME} from '$core/legacyConfig'
import {buildComposedSong} from './builders'
import {buildV4Database} from './storageV4Fixture'
import {newDevice, type Device} from './appDevice'

let device: Device | null = null

afterEach(() => {
    vi.restoreAllMocks()
    device?.leave()
    device = null
})

function onDevice(): Device {
    device = newDevice()
    return device
}

async function databaseNames(factory: IDBFactory): Promise<string[]> {
    return (await factory.databases()).flatMap(database => database.name ?? [])
}

describe('the build\'s library (library.ts)', () => {
    it('is the Dexie library of the build\'s database and game, and making it opens nothing', async () => {
        const here = onDevice()
        const {library} = await here.load(() => import('$core/Services/library'))
        expect(library.name).toBe(storageNameOf(APP_NAME))
        expect(library.game).toBe(APP_NAME)
        for (const part of ['start', 'retry', 'purged', 'close'] as const) expect(typeof library[part], part).toBe('function')
        for (const part of ['move', 'copy', 'integrity', 'db'] as const) expect(library[part], part).toBeTruthy()
        // Imported, never called: no database (the server renders pages with no IndexedDB).
        expect(await databaseNames(here.factory)).toEqual([])
        expect(library.status.state).toBe('opening')

        library.start()
        const {libraryReady} = await here.load(() => import('$core/Services/library'))
        await libraryReady()
        expect(library.status.state).toBe('ready')
        expect(await databaseNames(here.factory)).toContain(storageNameOf(APP_NAME))
    })

    it('knows every game of the registry, and tells a song of another known game by its own appName', async () => {
        const here = onDevice()
        const {library} = await here.load(() => import('$core/Services/library'))
        const knownGames = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
        for (const game of knownGames) {
            const song = buildComposedSong()
            const id = await library.songs.add({...song.serialize(), data: {...song.serialize().data, appName: game}})
            expect((await library.songs.info(id))?.game).toBe(game)
        }
        const id = await library.songs.add({...buildComposedSong().serialize(), data: {appName: 'NotAGame'}} as any)
        expect((await library.songs.info(id))?.game).toBe(APP_NAME)
    })

    it('hands every event it tells to the listener set last, and to no other', async () => {
        const here = onDevice()
        await buildV4Database(storageNameOf(APP_NAME))
        const {library, hearLibraryEvents, libraryReady} = await here.load(() => import('$core/Services/library'))
        const first = vi.fn()
        const second = vi.fn()
        hearLibraryEvents(first)
        hearLibraryEvents(second)
        library.start()
        await libraryReady()
        await library.purged()
        expect(first).not.toHaveBeenCalled()
        const types = second.mock.calls.map(([event]) => event.type)
        expect(types).toContain('started')
        expect(types).toContain('finished')
        // A listener that throws stops nothing.
        hearLibraryEvents(() => {
            throw new Error('telemetry broke')
        })
        vi.spyOn(console, 'error').mockImplementation(() => {})
        expect((await library.songs.allInfo()).length).toBeGreaterThan(0)
    })
})

describe('onceReady', () => {
    it('runs at once when the library is ready, and answers a stop that does nothing', async () => {
        const {onceReady} = await import('$core/Services/library')
        const status = new StorageStatusCell('ready')
        const run = vi.fn()
        const stop = onceReady(run, status)
        expect(run).toHaveBeenCalledTimes(1)
        stop()
        status.set('opening')
        status.set('ready')
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('waits through opening, waiting, moving and a failure, runs once at `ready`, and never again', async () => {
        const {onceReady} = await import('$core/Services/library')
        const status = new StorageStatusCell('opening')
        const run = vi.fn()
        onceReady(run, status)
        status.set('waiting')
        status.set('moving', {progress: {position: 0, total: 3}})
        status.set('failed', {failure: new Error('disk')})
        status.set('moving', {progress: {position: 1, total: 3}})
        expect(run).not.toHaveBeenCalled()
        status.set('ready')
        expect(run).toHaveBeenCalledTimes(1)
        status.set('moving', {progress: {position: 0, total: 1}})
        status.set('ready')
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('never runs for a library that becomes `newer`, nor once stopped', async () => {
        const {onceReady, libraryReady} = await import('$core/Services/library')
        const newer = new StorageStatusCell('opening')
        const run = vi.fn()
        onceReady(run, newer)
        newer.set('newer')
        expect(run).not.toHaveBeenCalled()
        let settled = false
        void libraryReady(newer).then(() => {
            settled = true
        })
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(settled).toBe(false)

        const stopped = new StorageStatusCell('opening')
        const stop = onceReady(run, stopped)
        stop()
        stopped.set('ready')
        expect(run).not.toHaveBeenCalled()
    })
})

describe('Try again', () => {
    it('runs the library\'s own failed work again while its state is `failed`, and only then', async () => {
        const status = new StorageStatusCell('ready')
        const retryLibrary = vi.fn()
        const store = new StorageStore(status, {send: vi.fn(), reload: vi.fn(), retryLibrary})
        await store.retry()
        expect(retryLibrary).not.toHaveBeenCalled()
        status.set('failed', {failure: new Error('the open failed')})
        expect(store.state).toBe('failed')
        await store.retry()
        expect(retryLibrary).toHaveBeenCalledTimes(1)
    })

    it('keeps running a list\'s failed read again, the library being ready', async () => {
        const status = new StorageStatusCell('ready')
        const retryLibrary = vi.fn()
        const store = new StorageStore(status, {send: vi.fn(), reload: vi.fn(), retryLibrary})
        const again = vi.fn(async () => {})
        store.readFailed(new Error('read'), again)
        await store.retry()
        expect(again).toHaveBeenCalledTimes(1)
        expect(retryLibrary).not.toHaveBeenCalled()
        expect(store.state).toBe('ready')
    })

    it('on the App\'s library: an open that failed opens on Try again, and a read made before it completes', async () => {
        const here = onDevice()
        const {library, libraryReady} = await here.load(() => import('$core/Services/library'))
        const {storageStore} = await here.load(() => import('$stores/StorageStore.svelte'))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        vi.spyOn(library.db, 'open').mockRejectedValueOnce(new DOMException('The disk is gone', 'UnknownError'))
        const read = library.songs.allInfo()
        await vi.waitFor(() => expect(library.status.state).toBe('failed'))
        expect(storageStore.state).toBe('failed')
        await storageStore.retry()
        await libraryReady()
        expect(await read).toEqual([])
        expect(storageStore.state).toBe('ready')
    })
    it('on the App\'s library: reaches the library on every press while it is failed, though an earlier press\'s reads still wait for it', async () => {
        // A list read failed; the connection then closed (F15), and its reopen fails twice. The first
        // press runs the read again, which waits for the open; the second and the third must still
        // retry the library, and once it opens, the read completes and the state is ready.
        const here = onDevice()
        const {library, libraryReady} = await here.load(() => import('$core/Services/library'))
        const {storageStore} = await here.load(() => import('$stores/StorageStore.svelte'))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        library.start()
        await libraryReady()
        const again = vi.fn(() => library.songs.allInfo())
        storageStore.readFailed(new Error('the list could not be read'), again)
        expect(storageStore.state).toBe('failed')
        library.db.close({disableAutoOpen: false})
        const gone = new DOMException('The disk is gone', 'UnknownError')
        const open = vi.spyOn(library.db, 'open').mockRejectedValueOnce(gone).mockRejectedValueOnce(gone)

        const first = storageStore.retry()
        await vi.waitFor(() => expect(library.status.state).toBe('failed'))
        expect(storageStore.retrying).toBe(true)
        expect(storageStore.libraryFailed).toBe(true)

        const second = storageStore.retry()
        await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
        await vi.waitFor(() => expect(library.status.state).toBe('failed'))
        expect(storageStore.retrying).toBe(true)

        const third = storageStore.retry()
        await Promise.all([first, second, third])
        expect(open).toHaveBeenCalledTimes(3)
        expect(again).toHaveBeenCalledTimes(1)
        expect(library.status.state).toBe('ready')
        expect(storageStore.retrying).toBe(false)
        expect(storageStore.state).toBe('ready')
    })
})

describe('sign-out', () => {
    it('is done only once the library has let go of what it removed from the copy (purged)', async () => {
        const here = onDevice()
        const {library} = await here.load(() => import('$core/Services/library'))
        const {AccountStore} = await here.load(() => import('$stores/AccountStore.svelte'))
        let release = () => {}
        const purged = vi.spyOn(library, 'purged').mockImplementation(() => new Promise<void>(resolve => {
            release = resolve
        }))
        const engine = {signOut: vi.fn(async () => ({kind: 'signed-out', kept: []})), finishSignOut: vi.fn(async () => ({kind: 'signed-out', kept: []}))}
        const store = new AccountStore({state: SIGNED_OUT_STATE, engine: engine as any})
        let done = false
        const signingOut = store.signOut().then(outcome => {
            done = true
            return outcome
        })
        await vi.waitFor(() => expect(purged).toHaveBeenCalledTimes(1))
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(done).toBe(false)
        release()
        expect(await signingOut).toEqual({kind: 'signed-out', kept: []})

        done = false
        const finishing = store.finishSignOut(true).then(outcome => {
            done = true
            return outcome
        })
        await vi.waitFor(() => expect(purged).toHaveBeenCalledTimes(2))
        expect(done).toBe(false)
        release()
        expect(await finishing).toEqual({kind: 'signed-out', kept: []})
    })
})
