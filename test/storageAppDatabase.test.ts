// AppDatabase (src/lib/core/Services/Database/appDatabase.ts): the App's database through Dexie,
// and the guard that keeps a build off a database a newer build changed (plan: docs/superpowers/
// plans/2026-12-09-local-song-storage-implementation.md, task 2.1, facts F5, F11, F13, F14, F15).
//
// How it runs, as test/storageFacts.test.ts: fake-indexeddb (test/setup.ts) is the global IndexedDB,
// which Dexie captured when it was imported. Every test has its own database names (freshV4Name),
// and every AppDatabase and Dexie it makes is closed after it. A v4 database is built with zangodb
// itself (storageV4Fixture), which closes its connections (R6). Native versions are read with raw
// IndexedDB, never through Dexie. Anything that could hang is raced against a timer, so a change
// shows as a failed assertion with a message, not as vitest's timeout.
//
// The wait for other tabs is a stand-in (`noWait`, or a held gate) everywhere but the tests that say
// they use the default: in jsdom there is no service worker, so noOtherTabs goes on at once.
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import Dexie from 'dexie'
import {forceCloseDatabase, IDBFactory} from 'fake-indexeddb'
import {AppDatabase, SCHEMA, VERSION, type AppDatabaseOptions} from '$core/Services/Database/appDatabase'
import {installedVersion, InstalledVersionUnknown} from '$core/Services/Database/installedVersion'
import {StorageNewer, StorageStatusCell, type StorageState} from '$core/Services/Database/songStorage'
import {
    buildV4Database,
    freshV4Name,
    openV4WithZango,
    V4_NATIVE_VERSION,
    V4_STORES,
    type V4Database,
    type V4Record,
} from './storageV4Fixture'

const NATIVE = VERSION * 10

// --- Databases, closed after every test --------------------------------------------------------

const made: Dexie[] = []

afterEach(() => {
    for (const db of made.splice(0)) db.close()
    vi.restoreAllMocks()
})

const noWait = async () => {}

/** An AppDatabase that afterEach closes, with no wait for other tabs unless the test gives one. */
function appDatabase(name: string, options: AppDatabaseOptions = {}): AppDatabase {
    const db = new AppDatabase(name, {waitForOtherTabs: noWait, ...options})
    made.push(db)
    return db
}

/** A later build that only adds a store and an index (what R13 allows), opened once and closed. */
async function raiseByAdding(name: string): Promise<void> {
    const newer = new Dexie(name, {autoOpen: false})
    made.push(newer)
    newer.version(1).stores(SCHEMA)
    newer.version(2).stores({extra: 'id', songDetails: 'id, order, added'})
    await within(newer.open(), 'the newer build')
    newer.close()
}

/** A later build that removes the v4 stores, as R13 forbids: what makes a stale build change the shape (F13). */
async function raiseByRemoving(name: string): Promise<void> {
    const newer = new Dexie(name, {autoOpen: false})
    made.push(newer)
    newer.version(1).stores(SCHEMA)
    newer.version(2).stores({songs: null, folders: null, themes: null, translation: null})
    await within(newer.open(), 'the build that removes')
    newer.close()
}

/** Counts the reads of the installed version, and can make the next ones fail. */
function countingReader() {
    let failing = 0
    const reader = vi.fn(async (name: string) => {
        if (failing > 0) {
            failing--
            throw new InstalledVersionUnknown(name, new Error('made to fail'))
        }
        return installedVersion(name)
    })
    return {reader, failNext: (count = 1) => failing = count}
}

/** Every state `db` goes through from now on. */
function heardStates(db: AppDatabase): StorageState[] {
    const heard: StorageState[] = []
    db.status.watch(state => heard.push(state))
    return heard
}

// --- Raw IndexedDB, never through Dexie ---------------------------------------------------------

async function nativeVersion(name: string): Promise<number | undefined> {
    return (await indexedDB.databases()).find(database => database.name === name)?.version
}

async function exists(name: string): Promise<boolean> {
    return (await indexedDB.databases()).some(database => database.name === name)
}

function rawOpen(name: string): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onupgradeneeded = () => request.transaction!.abort()
        request.onsuccess = () => resolve(request.result)
        request.onerror = event => {
            event.preventDefault()
            reject(new Error(`rawOpen: ${name} does not exist or cannot be opened (${request.error?.name})`))
        }
    })
}

async function rawStores(name: string): Promise<string[]> {
    const db = await rawOpen(name)
    try {
        return [...db.objectStoreNames].sort()
    } finally {
        db.close()
    }
}

/** Every record of the given stores, each store in key order. */
async function rawRead(name: string, stores: readonly string[]): Promise<Record<string, any[]>> {
    const db = await rawOpen(name)
    try {
        const read: Record<string, any[]> = {}
        const transaction = db.transaction([...stores], 'readonly')
        await Promise.all(stores.map(store => new Promise<void>((resolve, reject) => {
            const request = transaction.objectStore(store).getAll()
            request.onsuccess = () => {
                read[store] = request.result
                resolve()
            }
            request.onerror = () => reject(request.error)
        })))
        return read
    } finally {
        db.close()
    }
}

/** Raises an existing database's version with a raw open, which is not blocked by a connection that closes on versionchange. */
function rawRaise(name: string, version: number): Promise<void> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(name, version)
        const timer = setTimeout(() => reject(new Error(`raising ${name} to ${version}: still pending`)), 2000)
        request.onsuccess = () => {
            clearTimeout(timer)
            request.result.close()
            resolve()
        }
        request.onerror = () => {
            clearTimeout(timer)
            reject(request.error)
        }
    })
}

function inKeyOrder(records: V4Record[]): V4Record[] {
    return [...records].sort((a, b) => indexedDB.cmp(a._id, b._id))
}

/** The v4 stores, read raw, hold record for record what the fixture stored. */
async function expectV4RecordsUntouched(built: V4Database): Promise<void> {
    const read = await rawRead(built.name, V4_STORES)
    for (const store of V4_STORES) expect(read[store], store).toStrictEqual(inKeyOrder(built[store]))
}

// --- Time limits ---------------------------------------------------------------------------------

async function within<T>(promise: PromiseLike<T>, what: string, ms = 2000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            Promise.resolve(promise),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(`${what}: not settled after ${ms} ms`)), ms)
            }),
        ])
    } finally {
        clearTimeout(timer)
    }
}

type Settled<T> = {state: 'pending'} | {state: 'fulfilled', value: T} | {state: 'rejected', error: any}

async function after<T>(promise: PromiseLike<T>, ms: number): Promise<Settled<T>> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const pending = new Promise<Settled<T>>(resolve => {
        timer = setTimeout(() => resolve({state: 'pending'}), ms)
    })
    try {
        return await Promise.race([
            Promise.resolve(promise).then(
                value => ({state: 'fulfilled', value}) as Settled<T>,
                error => ({state: 'rejected', error}) as Settled<T>,
            ),
            pending,
        ])
    } finally {
        clearTimeout(timer)
    }
}

async function rejectionOf(work: () => unknown): Promise<any> {
    try {
        await within(Promise.resolve().then(work), 'an operation expected to fail')
    } catch (error) {
        if (error instanceof Error && error.message.startsWith('an operation expected to fail')) throw error
        return error
    }
    throw new Error('expected a rejection, and it resolved')
}

/** Resolves once `check` holds, checking every few ms; fails after `ms`. */
async function until(check: () => boolean, what: string, ms = 2000): Promise<void> {
    const end = Date.now() + ms
    while (!check()) {
        if (Date.now() > end) throw new Error(`${what}: not so after ${ms} ms`)
        await new Promise(resolve => setTimeout(resolve, 5))
    }
}

/** A promise and the function that resolves it. */
function gate() {
    let open!: () => void
    const promise = new Promise<void>(resolve => open = resolve)
    return {promise, open}
}

// =================================================================================================

describe('the status a library keeps (StorageStatusCell)', () => {
    it('keeps a failure only with `failed` and a progress only with `moving`, and tells its listeners of every change', () => {
        const status = new StorageStatusCell('opening')
        const heard: [StorageState, unknown, unknown][] = []
        status.watch(state => heard.push([state, status.failure, status.progress]))
        expect([status.state, status.failure, status.progress]).toEqual(['opening', null, null])

        const quota = new DOMException('full', 'QuotaExceededError')
        status.set('failed', {failure: quota})
        expect(status.failure).toBe(quota)
        status.set('failed', {failure: quota})
        status.set('moving', {progress: {position: 1, total: 3}, failure: quota})
        expect(status.failure).toBeNull()
        status.set('moving', {progress: {position: 1, total: 3}})
        status.set('moving', {progress: {position: 2, total: 3}})
        status.set('ready', {progress: {position: 3, total: 3}})
        expect(status.progress).toBeNull()
        status.set('ready')

        // the same state, failure and progress again is not a change
        expect(heard).toEqual([
            ['failed', quota, null],
            ['moving', null, {position: 1, total: 3}],
            ['moving', null, {position: 2, total: 3}],
            ['ready', null, null],
        ])
    })

    it('tells of a new failure in the same state', () => {
        const status = new StorageStatusCell('failed')
        const heard: unknown[] = []
        status.watch(() => heard.push(status.failure))
        status.set('failed', {failure: new Error('one')})
        status.set('failed', {failure: new Error('two')})
        expect(heard.map(error => (error as Error).message)).toEqual(['one', 'two'])
    })
})

describe('opening the App\'s database', () => {
    it('opens a v4 database to native version 10 with every v4 record as it was, the new stores empty, the state left `opening`', async () => {
        const built = await buildV4Database(freshV4Name('app-v4'))
        expect(await nativeVersion(built.name)).toBe(V4_NATIVE_VERSION)
        // the default wait for other tabs: no service worker in jsdom, so it goes on
        const db = new AppDatabase(built.name)
        made.push(db)
        expect(db.status.state).toBe('opening')

        expect(await within(db.opened(), 'opened()')).toBe(db)

        expect(db.status.state).toBe('opening')
        expect(db.verno).toBe(VERSION)
        expect(await nativeVersion(built.name)).toBe(NATIVE)
        expect(await rawStores(built.name)).toEqual(Object.keys(SCHEMA).sort())
        await expectV4RecordsUntouched(built)
        // through Dexie too, odd keys and the undefined-valued field included
        for (const store of V4_STORES) {
            expect(await db.table(store).toArray(), `${store} through Dexie`).toStrictEqual(inKeyOrder(built[store]))
        }
        const fresh = await rawRead(built.name, ['songDetails', 'songNotes', 'folderRecords', 'themeRecords', 'meta'])
        for (const [store, records] of Object.entries(fresh)) expect(records, store).toEqual([])
        db.close()
        await expectV4RecordsUntouched(built)
    })

    it('creates a database that does not exist, without waiting for other tabs, and reading its version creates none', async () => {
        const name = freshV4Name('app-new')
        const wait = vi.fn(noWait)
        let existedAfterRead: boolean | undefined
        const db = appDatabase(name, {
            waitForOtherTabs: wait,
            installedVersion: async databaseName => {
                const version = await installedVersion(databaseName)
                existedAfterRead = await exists(databaseName)
                return version
            },
        })
        await within(db.opened(), 'opened()')
        expect(existedAfterRead).toBe(false)
        expect(wait).not.toHaveBeenCalled()
        expect(await nativeVersion(name)).toBe(NATIVE)
        expect(await rawStores(name)).toEqual(Object.keys(SCHEMA).sort())
        expect(db.status.state).toBe('opening')
    })

    it('does not wait for other tabs before opening a database already at this version', async () => {
        const name = freshV4Name('app-current')
        await within(appDatabase(name).opened(), 'the first open')
        made.forEach(db => db.close())
        const wait = vi.fn(noWait)
        const db = appDatabase(name, {waitForOtherTabs: wait})
        await within(db.opened(), 'the second open')
        expect(wait).not.toHaveBeenCalled()
    })

    it('waits for other tabs before changing a v4 database\'s version: `waiting`, no Dexie open, then the open once the wait ends', async () => {
        const built = await buildV4Database(freshV4Name('app-wait'))
        const held = gate()
        let asked = 0
        const {reader} = countingReader()
        const db = appDatabase(built.name, {
            installedVersion: reader,
            waitForOtherTabs: async onWaiting => {
                asked++
                // as noOtherTabs: onWaiting only when it has to wait
                if (asked === 1) {
                    onWaiting()
                    await held.promise
                }
            },
        })
        const open = vi.spyOn(db, 'open')
        const heard = heardStates(db)

        const opening = db.opened()
        await until(() => db.status.state === 'waiting', 'the state waiting')
        expect((await after(opening, 100)).state).toBe('pending')
        expect(open).not.toHaveBeenCalled()
        expect(await nativeVersion(built.name)).toBe(V4_NATIVE_VERSION)

        held.open()
        await within(opening, 'opened(), once the wait ended')
        expect(open).toHaveBeenCalledTimes(1)
        expect(heard).toEqual(['waiting', 'opening'])
        // the version is read again after a wait: another tab may have changed it meanwhile
        expect(reader).toHaveBeenCalledTimes(2)
        expect(asked).toBe(2)
        expect(await nativeVersion(built.name)).toBe(NATIVE)
        await expectV4RecordsUntouched(built)
    })

    it('shows `blocked` while another connection to the v4 database is open, and opens once it closes, the v4 records untouched (F11)', async () => {
        const built = await buildV4Database(freshV4Name('app-blocked'))
        // An old tab on zangodb: its connections are captured, and closed in `finally` whatever happens.
        const factory = indexedDB
        const ownOpen = Object.getOwnPropertyDescriptor(factory, 'open')
        const open = factory.open
        const oldTab: IDBDatabase[] = []
        try {
            factory.open = function (...args: Parameters<IDBFactory['open']>) {
                const request = open.apply(factory, args)
                request.addEventListener('success', () => oldTab.push(request.result))
                return request
            }
            try {
                const read = await within(openV4WithZango(built.name).collection('songs').find({}).toArray(), 'the old tab reading')
                expect(read).toHaveLength(built.songs.length)
            } finally {
                if (ownOpen) Object.defineProperty(factory, 'open', ownOpen)
                else delete (factory as {open?: unknown}).open
            }
            expect(oldTab.length).toBeGreaterThan(0)

            const db = appDatabase(built.name)
            const heard = heardStates(db)
            const opening = db.opened()
            await until(() => db.status.state === 'blocked', 'the state blocked')
            expect((await after(opening, 200)).state).toBe('pending')
            expect(await nativeVersion(built.name)).toBe(V4_NATIVE_VERSION)

            for (const connection of oldTab.splice(0)) connection.close()
            await within(opening, 'opened(), once the old tab closed')
            expect(db.status.state).toBe('opening')
            expect(heard).toEqual(['blocked', 'opening'])
            expect(await nativeVersion(built.name)).toBe(NATIVE)
            db.close()
            await expectV4RecordsUntouched(built)
        } finally {
            for (const connection of oldTab) connection.close()
        }
    })

    it('opens once for twenty calls made at once: one read of the installed version, one Dexie open', async () => {
        const {reader} = countingReader()
        const db = appDatabase(freshV4Name('app-twenty'), {installedVersion: reader})
        const open = vi.spyOn(db, 'open')
        const calls = Array.from({length: 20}, (_, i) => db.call(async database => {
            await database.meta.put({key: `call-${i}`})
            return i
        }))
        expect(await within(Promise.all(calls), 'twenty calls')).toEqual(Array.from({length: 20}, (_, i) => i))
        expect(reader).toHaveBeenCalledTimes(1)
        expect(open).toHaveBeenCalledTimes(1)
        expect(await db.meta.count()).toBe(20)
        // and once open, opened() answers at once
        await within(db.opened(), 'opened() again')
        expect(reader).toHaveBeenCalledTimes(1)
    })

    it('uses the IndexedDB it is given, for the open and for the installed version', async () => {
        const factory = new IDBFactory()
        const name = freshV4Name('app-factory')
        const db = appDatabase(name, {indexedDB: factory, IDBKeyRange})
        await within(db.call(database => database.meta.put({key: 'here'})), 'a write')
        expect(await exists(name)).toBe(false)
        expect((await factory.databases()).find(database => database.name === name)?.version).toBe(NATIVE)
    })

    it('keeps two databases of different names apart, each with its own state', async () => {
        const one = appDatabase(freshV4Name('app-two-a'))
        const two = appDatabase(freshV4Name('app-two-b'))
        await within(Promise.all([one.opened(), two.opened()]), 'both open')
        one.status.set('ready')
        await one.call(db => db.meta.put({key: 'only-in-one'}))
        expect(two.status.state).toBe('opening')
        expect(await two.call(db => db.meta.toArray())).toEqual([])
        expect(await one.call(db => db.meta.toArray())).toEqual([{key: 'only-in-one'}])
    })
})

describe('a failed open waits for Try again (R17)', () => {
    it('keeps the callers from before and during the failure waiting, `failed` with the error, and completes them on retry()', async () => {
        const db = appDatabase(freshV4Name('app-retry'))
        const failure = new DOMException('the disk is unwell', 'UnknownError')
        const realOpen = db.open.bind(db)
        const open = vi.spyOn(db, 'open')
            .mockImplementationOnce(() => Promise.reject(failure) as any)
            .mockImplementation(realOpen)
        const heard = heardStates(db)
        expect(db.retry()).toBe(false)

        const early = db.call(database => database.meta.put({key: 'early'}))
        await until(() => db.status.state === 'failed', 'the state failed')
        expect(db.status.failure).toBe(failure)
        const late = db.call(database => database.meta.put({key: 'late'}))
        expect((await after(early, 100)).state).toBe('pending')
        expect((await after(late, 10)).state).toBe('pending')

        expect(db.retry()).toBe(true)
        expect(db.retry()).toBe(false)
        expect(await within(Promise.all([early, late]), 'both calls, after Try again')).toEqual(['early', 'late'])
        expect(open).toHaveBeenCalledTimes(2)
        expect(heard).toEqual(['failed', 'opening'])
        expect(db.status.failure).toBeNull()
        expect(db.retry()).toBe(false)
    })

    it('treats an installed version that cannot be read as a failed open: `failed`, and Dexie opens nothing until it can be read', async () => {
        const name = freshV4Name('app-unknown')
        const {reader, failNext} = countingReader()
        failNext(1)
        const db = appDatabase(name, {installedVersion: reader})
        const open = vi.spyOn(db, 'open')

        const call = db.call(database => database.meta.put({key: 'waited'}))
        await until(() => db.status.state === 'failed', 'the state failed')
        expect(db.status.failure).toBeInstanceOf(InstalledVersionUnknown)
        expect((await after(call, 100)).state).toBe('pending')
        expect(open).not.toHaveBeenCalled()
        expect(await exists(name)).toBe(false)

        db.retry()
        expect(await within(call, 'the call, after Try again')).toBe('waited')
        expect(reader).toHaveBeenCalledTimes(2)
        expect(open).toHaveBeenCalledTimes(1)
        expect(db.status.state).toBe('opening')
    })

    it('treats an installed version that cannot be read as a failed open for a v4 database too: never newer, never opened', async () => {
        const built = await buildV4Database(freshV4Name('app-unknown-v4'))
        const db = appDatabase(built.name, {installedVersion: name => Promise.reject(new InstalledVersionUnknown(name))})
        const opening = db.opened()
        await until(() => db.status.state === 'failed', 'the state failed')
        expect((await after(opening, 100)).state).toBe('pending')
        expect(await nativeVersion(built.name)).toBe(V4_NATIVE_VERSION)
        await expectV4RecordsUntouched(built)
    })
})

describe('a database a newer build changed (F5, F13, F14)', () => {
    it('F5: a fresh instance of this build refuses a database a newer build upgraded, before Dexie opens it, and writes nothing', async () => {
        const name = freshV4Name('app-f5-fresh')
        await within(appDatabase(name).opened(), 'this build, first')
        made.forEach(db => db.close())
        await raiseByAdding(name)
        expect(await nativeVersion(name)).toBe(20)

        const db = appDatabase(name)
        const open = vi.spyOn(db, 'open')
        const heard = heardStates(db)
        expect(await rejectionOf(() => db.opened())).toBeInstanceOf(StorageNewer)
        expect(await rejectionOf(() => db.call(database => database.songDetails.put({id: 'stale'} as any)))).toBeInstanceOf(StorageNewer)
        expect(db.status.state).toBe('newer')
        expect(heard).toEqual(['newer'])
        expect(open).not.toHaveBeenCalled()
        expect((await rawRead(name, ['songDetails'])).songDetails).toEqual([])
        expect(await nativeVersion(name)).toBe(20)
    })

    it('F5: an open tab of this build, closed by a newer build\'s upgrade, is `newer` and writes nothing', async () => {
        const name = freshV4Name('app-f5-tab')
        const db = appDatabase(name)
        await within(db.call(database => database.songDetails.put({id: 'before'} as any)), 'the first write')
        db.status.set('ready')
        const heard = heardStates(db)

        // not blocked: the versionchange handler closed this tab's connection
        await raiseByAdding(name)
        expect(db.isOpen()).toBe(false)
        expect(db.status.state).toBe('newer')

        expect(await rejectionOf(() => db.call(database => database.songDetails.put({id: 'stale'} as any)))).toBeInstanceOf(StorageNewer)
        expect(await rejectionOf(() => db.opened())).toBeInstanceOf(StorageNewer)
        expect(heard).toEqual(['newer'])
        expect((await rawRead(name, ['songDetails'])).songDetails.map(record => record.id)).toEqual(['before'])
        expect(await nativeVersion(name)).toBe(20)
    })

    it('F13: refuses a newer version that removed a store before opening, leaving the native version and the stores as they were', async () => {
        const name = freshV4Name('app-f13-remove')
        await within(appDatabase(name).opened(), 'this build, first')
        made.forEach(db => db.close())
        await raiseByRemoving(name)
        const stores = await rawStores(name)
        expect(stores).not.toContain('songs')

        const db = appDatabase(name)
        expect(await rejectionOf(() => db.opened())).toBeInstanceOf(StorageNewer)
        expect(db.status.state).toBe('newer')
        expect(await nativeVersion(name)).toBe(20)
        expect(await rawStores(name)).toEqual(stores)
    })

    it('F13: refuses a newer version that only added, by the check before the open and by the ready check alike', async () => {
        const name = freshV4Name('app-f13-add')
        await within(appDatabase(name).opened(), 'this build, first')
        made.forEach(db => db.close())
        await raiseByAdding(name)
        const stores = await rawStores(name)

        // the check before the open
        const checked = appDatabase(name)
        const checkedOpen = vi.spyOn(checked, 'open')
        expect(await rejectionOf(() => checked.opened())).toBeInstanceOf(StorageNewer)
        expect(checkedOpen).not.toHaveBeenCalled()

        // the ready check, with a reading of the installed version that misses the change
        const missed = appDatabase(name, {installedVersion: async () => NATIVE})
        const missedOpen = vi.spyOn(missed, 'open')
        expect(await rejectionOf(() => missed.call(database => database.songDetails.put({id: 'stale'} as any)))).toBeInstanceOf(StorageNewer)
        expect(missedOpen).toHaveBeenCalledTimes(1)
        expect(missed.status.state).toBe('newer')
        expect(missed.isOpen()).toBe(false)

        expect(await nativeVersion(name)).toBe(20)
        expect(await rawStores(name)).toEqual(stores)
        expect((await rawRead(name, ['songDetails'])).songDetails).toEqual([])
    })

    it('F14: a raw db.open() of a stale instance, past opened(), is refused by the ready check, and the state is `newer` afterwards', async () => {
        const name = freshV4Name('app-f14-open')
        await within(appDatabase(name).call(database => database.songDetails.put({id: 'before'} as any)), 'this build, first')
        made.forEach(db => db.close())
        await raiseByAdding(name)

        const db = appDatabase(name)
        const error = await rejectionOf(() => db.open())
        expect(error, `${error?.name}: ${error?.message}`).toBeInstanceOf(StorageNewer)
        expect(db.status.state).toBe('newer')
        expect(db.isOpen()).toBe(false)
        expect(await rejectionOf(() => db.call(database => database.songDetails.put({id: 'stale'} as any)))).toBeInstanceOf(StorageNewer)
        expect((await rawRead(name, ['songDetails'])).songDetails.map(record => record.id)).toEqual(['before'])
        expect(await nativeVersion(name)).toBe(20)
    })

    // Simulated as in storageFacts: the browser closing the connection under Dexie with no event is
    // `backendDB().close()` on the raw connection; the reopen that follows is Dexie's own.
    it('F14: Dexie\'s own reopen after its connection died under it is refused by the ready check, `newer` afterwards, nothing written', async () => {
        const name = freshV4Name('app-f14-reopen')
        const db = appDatabase(name)
        await within(db.call(database => database.songDetails.put({id: 'before'} as any)), 'the first write')
        db.status.set('ready')
        db.backendDB().close()
        await raiseByAdding(name)
        expect(db.status.state).toBe('ready')

        // a table call straight to Dexie, and through call(): both meet Dexie's own reopen
        const error = await rejectionOf(() => db.songDetails.put({id: 'stale'} as any))
        expect(error, `${error?.name}: ${error?.message}`).toBeInstanceOf(StorageNewer)
        expect(db.status.state).toBe('newer')
        expect(await rejectionOf(() => db.call(database => database.songDetails.put({id: 'stale'} as any)))).toBeInstanceOf(StorageNewer)
        expect((await rawRead(name, ['songDetails'])).songDetails.map(record => record.id)).toEqual(['before'])
        expect(await nativeVersion(name)).toBe(20)
    })

    it('F14: a call() whose connection died under it is refused with StorageNewer by Dexie\'s own reopen', async () => {
        const name = freshV4Name('app-f14-call')
        const db = appDatabase(name)
        await within(db.call(database => database.songDetails.put({id: 'before'} as any)), 'the first write')
        db.status.set('ready')
        db.backendDB().close()
        await raiseByAdding(name)
        expect(await rejectionOf(() => db.call(database => database.songDetails.put({id: 'stale'} as any)))).toBeInstanceOf(StorageNewer)
        expect(db.status.state).toBe('newer')
        expect((await rawRead(name, ['songDetails'])).songDetails.map(record => record.id)).toEqual(['before'])
    })

    it('lets go of callers waiting on a failed open, with StorageNewer, once the database is newer', async () => {
        const name = freshV4Name('app-newer-while-failed')
        const {reader, failNext} = countingReader()
        failNext(1)
        const db = appDatabase(name, {installedVersion: reader})
        const call = db.call(database => database.meta.toArray())
        await until(() => db.status.state === 'failed', 'the state failed')
        // a newer build changes it meanwhile; Try again reads the version again and refuses it
        await within(appDatabase(name).opened(), 'another instance creating it')
        made.slice(1).forEach(other => other.close())
        await raiseByAdding(name)
        db.retry()
        expect(await rejectionOf(() => call)).toBeInstanceOf(StorageNewer)
        expect(db.status.state).toBe('newer')
    })

    it('is `newer`, not `failed`, when its open meets a VersionError because a newer build upgraded after the version was read', async () => {
        // The race: this tab read v4's version (4), then another tab's newer build raised it to 20
        // before this tab's open; the open asked for 10 and IndexedDB refused it (VersionError).
        const name = freshV4Name('app-version-race')
        await raiseByAdding(name)
        let reads = 0
        const reader = vi.fn(async (database: string) => (reads++ === 0 ? V4_NATIVE_VERSION : installedVersion(database)))
        const db = appDatabase(name, {installedVersion: reader})
        const refused = new DOMException('The requested version (10) is less than the existing version (20).', 'VersionError')
        vi.spyOn(db, 'open').mockImplementationOnce(() => Promise.reject(refused) as any)
        const heard = heardStates(db)
        const call = db.call(database => database.meta.toArray())
        expect(await rejectionOf(() => call)).toBeInstanceOf(StorageNewer)
        expect(db.status.state).toBe('newer')
        expect(heard).not.toContain('failed')
        expect(reader).toHaveBeenCalledTimes(2)
        expect(await nativeVersion(name)).toBe(20)
    })

    it('stays a failed open on a VersionError when the installed version then cannot be read, or is not newer', async () => {
        const refused = () => new DOMException('The requested version is less than the existing version.', 'VersionError')
        // cannot be read
        const unreadable = freshV4Name('app-version-unreadable')
        let reads = 0
        const failing = vi.fn(async (database: string) => {
            if (reads++ === 0) return installedVersion(database)
            throw new InstalledVersionUnknown(database, new Error('made to fail'))
        })
        const first = appDatabase(unreadable, {installedVersion: failing})
        const firstError = refused()
        vi.spyOn(first, 'open').mockImplementationOnce(() => Promise.reject(firstError) as any)
        void first.opened().catch(() => {})
        await until(() => first.status.state === 'failed', 'the state failed')
        expect(first.status.failure).toBe(firstError)
        expect(failing).toHaveBeenCalledTimes(2)

        // not newer: the database is still this build's
        const same = freshV4Name('app-version-same')
        const second = appDatabase(same)
        const secondError = refused()
        vi.spyOn(second, 'open').mockImplementationOnce(() => Promise.reject(secondError) as any)
        void second.opened().catch(() => {})
        await until(() => second.status.state === 'failed', 'the state failed')
        expect(second.status.failure).toBe(secondError)
    })

    it('closes and stays out on a version change within its own major, which is no newer build, and reopens on the next call', async () => {
        const name = freshV4Name('app-same-major')
        const db = appDatabase(name)
        await within(db.call(database => database.meta.put({key: 'kept'})), 'the first write')
        db.status.set('ready')
        const heard = heardStates(db)
        await within(rawRaise(name, NATIVE + 1), 'a raw version change to 11')
        expect(db.isOpen()).toBe(false)
        expect(db.status.state).toBe('ready')
        expect(await within(db.call(database => database.meta.toArray()), 'the next call')).toEqual([{key: 'kept'}])
        expect(db.backendDB().version).toBe(NATIVE + 1)
        expect(heard).toEqual([])
    })

    it('is `newer` when its database is deleted from outside: nothing more is read or written in this tab', async () => {
        const name = freshV4Name('app-deleted')
        const db = appDatabase(name)
        await within(db.opened(), 'open')
        // a throwaway database of this test's own; nothing in the App deletes its database (R2)
        await within(new Promise((resolve, reject) => {
            const request = indexedDB.deleteDatabase(name)
            request.onsuccess = resolve
            request.onerror = () => reject(request.error)
        }), 'the deletion')
        expect(db.status.state).toBe('newer')
        expect(await rejectionOf(() => db.call(database => database.meta.put({key: 'x'})))).toBeInstanceOf(StorageNewer)
        expect(await exists(name)).toBe(false)
    })
})

describe('the database closed under the App (F15)', () => {
    it('after close({disableAutoOpen: false}) the next storage call works, and the state stays what the caller left', async () => {
        const name = freshV4Name('app-f15-close')
        const {reader} = countingReader()
        const db = appDatabase(name, {installedVersion: reader})
        await within(db.call(database => database.meta.put({key: 'kept'})), 'the first write')
        db.status.set('ready')
        const heard = heardStates(db)

        db.close({disableAutoOpen: false})
        expect(db.isOpen()).toBe(false)
        expect(await within(db.call(database => database.meta.get('kept')), 'the call after the close')).toEqual({key: 'kept'})
        expect(db.isOpen()).toBe(true)
        expect(db.status.state).toBe('ready')
        expect(heard).toEqual([])
        expect(reader).toHaveBeenCalledTimes(2)
    })

    it('retries a call whose work failed with DatabaseClosedError once, after reopening, and keeps `moving` with its progress', async () => {
        const db = appDatabase(freshV4Name('app-f15-event'))
        await within(db.opened(), 'open')
        db.status.set('moving', {progress: {position: 2, total: 5}})
        const heard = heardStates(db)
        let runs = 0
        const result = await within(db.call(async database => {
            runs++
            // the connection's `close` event, as a suspended tab has it (fake-indexeddb's forced close)
            if (runs === 1) {
                forceCloseDatabase(database.backendDB() as any)
                // the event comes once the connection's transactions are over
                await until(() => !database.isOpen(), 'the close event')
            }
            await database.meta.put({key: `run-${runs}`})
            return runs
        }), 'the call')
        expect(result).toBe(2)
        expect(await db.meta.toArray()).toEqual([{key: 'run-2'}])
        expect(heard).toEqual([])
        expect(db.status.state).toBe('moving')
        expect(db.status.progress).toEqual({position: 2, total: 5})
    })

    it('does not retry a call for any other error', async () => {
        const db = appDatabase(freshV4Name('app-other-error'))
        let runs = 0
        const error = await rejectionOf(() => db.call(async () => {
            runs++
            throw new TypeError('its own fault')
        }))
        expect(error).toBeInstanceOf(TypeError)
        expect(runs).toBe(1)
    })

    it('makes a reopen that fails `failed`, and Try again puts back the state from before the close', async () => {
        const name = freshV4Name('app-f15-failed')
        const {reader, failNext} = countingReader()
        const db = appDatabase(name, {installedVersion: reader})
        await within(db.call(database => database.meta.put({key: 'kept'})), 'the first write')
        db.status.set('ready')
        const heard = heardStates(db)

        db.close({disableAutoOpen: false})
        failNext(1)
        const call = db.call(database => database.meta.get('kept'))
        await until(() => db.status.state === 'failed', 'the state failed')
        expect(db.status.failure).toBeInstanceOf(InstalledVersionUnknown)
        expect((await after(call, 100)).state).toBe('pending')

        db.retry()
        expect(await within(call, 'the call after Try again')).toEqual({key: 'kept'})
        expect(db.status.state).toBe('ready')
        expect(heard).toEqual(['failed', 'ready'])
    })
})
