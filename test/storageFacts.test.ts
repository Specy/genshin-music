// What Dexie, zangodb and IndexedDB really do, as the local song storage plan relies on it (plan:
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, "What was tested", task
// 0.1). Each test is named with the fact's number in the plan's table and says, in a comment, what
// the plan does because of it. A test here that fails after a Dexie (or fake-indexeddb, or zangodb)
// update means the rule it names is in danger: read the plan's row before changing anything.
//
// The dangerous facts (F5, F6, F13, F14) are asserted AS THEY ARE: the old build does write, the
// half transaction does stay written. The plan's guards exist because of them; if one of these
// stops happening, the guard is not wrong, but the plan's reasoning has to be read again.
//
// Covered: F1, F2, F5, F6, F8, F9, F13, F14, F15, F16, F19, F20 (task 0.1's list), and F3, F4, F11
// (beyond the list: tasks 1.8 and 2.1 rely on them, and they run in node).
// Not here: F7, F10, F12 and F21 are measurements in Chromium; F17 is zangodb's own behaviour,
// asserted in test/storageHazards.test.ts; F18 (`__dbnames`) needs a browser without
// `indexedDB.databases()`, and fake-indexeddb has it.
//
// How it runs: fake-indexeddb (test/setup.ts) is installed before Dexie is imported, so Dexie
// captured it; this file never swaps `indexedDB`. Every test has its own database name
// (freshV4Name) and closes every Dexie it made (afterEach), so the order does not matter. Native
// versions are read with raw IndexedDB, never through Dexie: Dexie multiplies its version by 10
// (`db.version(1)` is native 10). Anything that could hang is raced against a timer, so a change
// shows as a failed assertion with a message, not as vitest's timeout.
import {afterEach, describe, expect, it} from 'vite-plus/test'
import Dexie from 'dexie'
import {forceCloseDatabase} from 'fake-indexeddb'
import {
    buildV4Database,
    closingZangoConnections,
    freshV4Name,
    openV4WithZango,
    V4_NATIVE_VERSION,
    V4_STORES,
    type V4Database,
    type V4Record,
} from './storageV4Fixture'

// --- Schemas ------------------------------------------------------------------------------------

/** The v4 stores as the plan's schema names them, so Dexie keeps them (F1). */
const V4_DECLARED = {songs: '++_id', folders: '++_id', themes: '++_id', translation: '++_id'}

/** The plan's version 1 ("The schema" under "Target shape"). */
const PLAN_V1: Record<string, string> = {
    ...V4_DECLARED,
    songDetails: 'id, order',
    songNotes: 'id',
    folderRecords: 'id, order',
    themeRecords: 'id, order',
    meta: 'key',
}

/** The plan's new stores alone, the v4 stores left out (what F1 is about). */
const NEW_ONLY: Record<string, string> = {
    songDetails: 'id, order',
    songNotes: 'id',
    folderRecords: 'id, order',
    themeRecords: 'id, order',
    meta: 'key',
}

const PLAN_NATIVE = 10

// --- Dexie instances, closed after every test --------------------------------------------------

const made: Dexie[] = []

/** A Dexie that afterEach closes, whatever the test did. */
function dexie(name: string, options?: ConstructorParameters<typeof Dexie>[1]): Dexie {
    const db = new Dexie(name, options)
    made.push(db)
    return db
}

/** The plan's build: version 1 only, opened by hand (`autoOpen: false`, as task 2.1 has it). */
function planBuild(name: string, options: ConstructorParameters<typeof Dexie>[1] = {autoOpen: false}): Dexie {
    const db = dexie(name, options)
    db.version(1).stores(PLAN_V1)
    return db
}

/** A later build that only adds: a store and an index (what R13 allows). */
function addingBuild(name: string): Dexie {
    const db = dexie(name, {autoOpen: false})
    db.version(1).stores(PLAN_V1)
    db.version(2).stores({extra: 'id', songDetails: 'id, order, added'})
    return db
}

afterEach(() => {
    for (const db of made.splice(0)) db.close()
})

// --- Raw IndexedDB, never through Dexie ---------------------------------------------------------

/** The installed native version, from `indexedDB.databases()`; undefined when there is no such database. */
async function nativeVersion(name: string): Promise<number | undefined> {
    return (await indexedDB.databases()).find(database => database.name === name)?.version
}

/** Opens an existing database at whatever version it has; refuses (and creates nothing) when it does not exist. */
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

/** The store names, sorted. */
async function rawStores(name: string): Promise<string[]> {
    const db = await rawOpen(name)
    try {
        return [...db.objectStoreNames].sort()
    } finally {
        db.close()
    }
}

/** A store's index names, sorted. */
async function rawIndexes(name: string, store: string): Promise<string[]> {
    const db = await rawOpen(name)
    try {
        return [...db.transaction(store).objectStore(store).indexNames].sort()
    } finally {
        db.close()
    }
}

/** Every record of the given stores (all by default), each store in key order. */
async function rawRead(name: string, stores?: string[]): Promise<Record<string, any[]>> {
    const db = await rawOpen(name)
    try {
        const names = stores ?? [...db.objectStoreNames]
        const read: Record<string, any[]> = {}
        if (names.length === 0) return read
        const transaction = db.transaction(names, 'readonly')
        await Promise.all(names.map(store => new Promise<void>((resolve, reject) => {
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

/** What a store holds after the fixture's inserts: its records in IndexedDB's key order. */
function inKeyOrder(records: V4Record[]): V4Record[] {
    return [...records].sort((a, b) => indexedDB.cmp(a._id, b._id))
}

// --- Time limits ---------------------------------------------------------------------------------

/** `promise`, or a failure naming `what` when it has not settled after `ms`. */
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

/** Where `promise` stands after `ms`, without waiting for it longer. */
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

/** The rejection of `work` (sync throw or rejected promise); fails when it does not reject. */
async function rejectionOf(work: () => unknown): Promise<any> {
    try {
        await within(Promise.resolve().then(work), 'an operation expected to fail')
    } catch (error) {
        if (error instanceof Error && error.message.startsWith('an operation expected to fail')) throw error
        return error
    }
    throw new Error('expected a rejection, and it resolved')
}

// --- The fixture, opened by the plan's build ------------------------------------------------------

/** A zangodb-made v4 database (storageV4Fixture), checked to be what the fixture says before Dexie touches it. */
async function v4Database(label: string): Promise<V4Database> {
    const built = await buildV4Database(freshV4Name(`facts-${label}`))
    expect(await nativeVersion(built.name)).toBe(V4_NATIVE_VERSION)
    expect(await rawStores(built.name)).toEqual([...V4_STORES].sort())
    return built
}

/** The fixture after the plan's version change: opened once by the plan's build, then closed. */
async function upgradedV4Database(label: string): Promise<V4Database> {
    const built = await v4Database(label)
    const db = planBuild(built.name)
    await within(db.open(), 'the plan build opening the v4 database')
    db.close()
    expect(await nativeVersion(built.name)).toBe(PLAN_NATIVE)
    return built
}

/** The v4 stores' records, read raw, are exactly what the fixture stored. */
async function expectV4RecordsUntouched(built: V4Database): Promise<void> {
    const read = await rawRead(built.name, [...V4_STORES])
    for (const store of V4_STORES) expect(read[store], store).toStrictEqual(inKeyOrder(built[store]))
}

// =================================================================================================

describe('Dexie on a database zangodb made (F1, F2, F3, F4)', () => {
    // Plan: the schema names the four v4 stores ('++_id'), in every version, for good (see F13).
    it('F1: Dexie deletes every object store its schema does not name', async () => {
        const built = await v4Database('f1')
        expect(built.songs.length).toBeGreaterThan(0)
        const db = dexie(built.name, {autoOpen: false})
        db.version(1).stores(NEW_ONLY)
        await within(db.open(), 'opening with the new stores only')
        db.close()
        expect(await nativeVersion(built.name)).toBe(PLAN_NATIVE)
        expect(await rawStores(built.name)).toEqual(Object.keys(NEW_ONLY).sort())
        for (const store of V4_STORES) expect(await rawStores(built.name)).not.toContain(store)
    })

    // Plan: the version change needs no change to the old stores.
    it('F2: with the v4 stores declared, Dexie raises native 4 to 10 and leaves every old record as it was', async () => {
        const built = await v4Database('f2')
        const db = planBuild(built.name)
        await within(db.open(), 'the plan build opening the v4 database')
        //Dexie reads the old records as stored, odd keys and the undefined-valued field included
        for (const store of V4_STORES) {
            expect(await db.table(store).toArray(), `${store} through Dexie`).toStrictEqual(inKeyOrder(built[store]))
        }
        db.close()

        expect(await nativeVersion(built.name)).toBe(PLAN_NATIVE)
        expect(await rawStores(built.name)).toEqual(Object.keys(PLAN_V1).sort())
        await expectV4RecordsUntouched(built)
        //no index was added to the old stores; the new ones are there, empty
        for (const store of V4_STORES) expect(await rawIndexes(built.name, store), store).toEqual([])
        const fresh = await rawRead(built.name, Object.keys(NEW_ONLY))
        for (const store of Object.keys(NEW_ONLY)) expect(fresh[store], store).toEqual([])
        //the odd ones, said plainly
        const raw = await rawRead(built.name, ['songs'])
        const stringKey = raw.songs.find(song => song._id === 'v4-string-key')
        const dateKey = raw.songs.find(song => song._id instanceof Date)
        expect(stringKey).toStrictEqual(built.special.stringKey)
        expect(dateKey).toStrictEqual(built.special.dateKey)
        const undefinedField = raw.songs.find(song => song.name === 'Undefined field')
        expect(Object.hasOwn(undefinedField, 'library')).toBe(true)
        expect(undefinedField.library).toBeUndefined()
    })

    // Beyond task 0.1's list. Plan: there is no upgrade function in version 1 (a failed one would
    // at least leave the database as it was).
    it('F3: an upgrade function that throws leaves the database at native 4 with every store as it was', async () => {
        const built = await v4Database('f3')
        const db = dexie(built.name, {autoOpen: false})
        db.version(1).stores(PLAN_V1).upgrade(async transaction => {
            await transaction.table('songDetails').put({id: 'half', order: 1})
            throw new Error('upgrade failed half way')
        })
        const error = await rejectionOf(() => db.open())
        expect(String(error?.message ?? error)).toContain('upgrade failed half way')
        db.close()
        expect(await nativeVersion(built.name)).toBe(V4_NATIVE_VERSION)
        expect(await rawStores(built.name)).toEqual([...V4_STORES].sort())
        await expectV4RecordsUntouched(built)
    })

    // Beyond task 0.1's list. Plan: old zangodb builds cannot read or write; they detect it by
    // reading the installed version, not by the error (task 1.8).
    it('F4: zangodb fails to open the upgraded database, and its error has lost the name VersionError', async () => {
        const built = await upgradedV4Database('f4')
        const error = await closingZangoConnections(() =>
            rejectionOf(() => openV4WithZango(built.name).collection('songs').find({}).toArray()))
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toContain('An attempt was made to open a database using a lower version')
        //zangodb's getIDBError builds `Error(message)`: the DOMException's name is gone
        expect(error.name).toBe('Error')
        //what task 1.8 reads instead, and nothing changed
        expect(await nativeVersion(built.name)).toBe(PLAN_NATIVE)
        await expectV4RecordsUntouched(built)
    })
})

describe('old builds against a newer database (F5, F13, F14)', () => {
    // Plan: every build must refuse a database newer than itself (task 2.1).
    it('F5: a stale Dexie build opens a database a newer build upgraded, and writes to it', async () => {
        const built = await upgradedV4Database('f5-stale')
        const newer = addingBuild(built.name)
        await within(newer.open(), 'the newer build')
        newer.close()
        expect(await nativeVersion(built.name)).toBe(20)

        //a build that knows version 1 only, with the plan's own options: no error, it opens...
        const stale = planBuild(built.name)
        await within(stale.open(), 'the stale build')
        //...and writes
        await within(stale.table('songDetails').put({id: 'written-by-old-build', order: 1}), 'the stale write')
        stale.close()

        expect(await nativeVersion(built.name)).toBe(20)
        const read = await rawRead(built.name, ['songDetails'])
        expect(read.songDetails.map(record => record.id)).toEqual(['written-by-old-build'])
        //the newer build's additions are still there: the stale build did not need to change the shape
        expect(await rawStores(built.name)).toContain('extra')
        expect(await rawIndexes(built.name, 'songDetails')).toEqual(['added', 'order'])
    })

    // Same plan rule. A tab of the old build that was open while the newer one upgraded: Dexie's
    // default `versionchange` handler closes it with auto-open kept, and its next call reopens at
    // the newer version and writes.
    it('F5: an open tab of the old build, closed by the upgrade, reopens on its next write and writes', async () => {
        const built = await upgradedV4Database('f5-tab')
        //Dexie's defaults (autoOpen: true, its own versionchange handler), as a build without the guard has
        const oldTab = planBuild(built.name, {})
        await within(oldTab.open(), 'the old tab')
        const newer = addingBuild(built.name)
        //not blocked: the old tab's versionchange handler closed its connection
        await within(newer.open(), 'the newer build, while the old tab is open')
        expect(oldTab.isOpen()).toBe(false)

        await within(oldTab.table('songDetails').put({id: 'written-by-old-tab', order: 1}), 'the old tab writing')
        expect(oldTab.isOpen()).toBe(true)
        expect(await within(newer.table('songDetails').toArray(), 'the newer build reading'))
            .toEqual([{id: 'written-by-old-tab', order: 1}])
        expect(await nativeVersion(built.name)).toBe(20)
    })

    // Plan: check the installed version BEFORE Dexie opens; later versions only ever add (R13);
    // compare Math.floor(native / 10).
    it('F13: a stale build re-creates a store a newer version removed, raising the native version by 1, before open() returns', async () => {
        const built = await upgradedV4Database('f13-remove')
        //a newer version that removes the v4 stores, as R13 forbids
        const removing = dexie(built.name, {autoOpen: false})
        removing.version(1).stores(PLAN_V1)
        removing.version(2).stores({songs: null, folders: null, themes: null, translation: null})
        await within(removing.open(), 'the build that removes')
        removing.close()
        expect(await nativeVersion(built.name)).toBe(20)
        expect(await rawStores(built.name)).toEqual(Object.keys(NEW_ONLY).sort())

        const stale = planBuild(built.name)
        await within(stale.open(), 'the stale build')
        //read while the stale build is still open: the change was made before open() resolved
        expect(await nativeVersion(built.name)).toBe(21)
        expect(await rawStores(built.name)).toEqual(Object.keys(PLAN_V1).sort())
        const recreated = await rawRead(built.name, [...V4_STORES])
        for (const store of V4_STORES) expect(recreated[store], store).toEqual([])
        stale.close()

        //the newest build now finds a version above its own (21 > 20); Math.floor(21 / 10) is still 2
        const newest = dexie(built.name, {autoOpen: false})
        newest.version(1).stores(PLAN_V1)
        newest.version(2).stores({songs: null, folders: null, themes: null, translation: null})
        await within(newest.open(), 'the newest build again')
        expect(newest.backendDB().version).toBe(21)
        newest.close()
        expect(await nativeVersion(built.name)).toBe(21)
    })

    // Same plan rule, for an index (the plan's wording: "a store or index its schema names").
    it('F13: a stale build re-creates an index a newer version removed, raising the native version by 1', async () => {
        const built = await upgradedV4Database('f13-index')
        const removing = dexie(built.name, {autoOpen: false})
        removing.version(1).stores(PLAN_V1)
        removing.version(2).stores({songDetails: 'id'})
        await within(removing.open(), 'the build that removes an index')
        removing.close()
        expect(await nativeVersion(built.name)).toBe(20)
        expect(await rawIndexes(built.name, 'songDetails')).toEqual([])

        const stale = planBuild(built.name)
        await within(stale.open(), 'the stale build')
        expect(await nativeVersion(built.name)).toBe(21)
        expect(await rawIndexes(built.name, 'songDetails')).toEqual(['order'])
    })

    // Same plan rule, the other side: R13's "later versions only add" is safe because this does not happen.
    it('F13: a stale build against a newer version that only added stores and indexes changes neither shape nor version', async () => {
        const built = await upgradedV4Database('f13-add')
        const newer = addingBuild(built.name)
        await within(newer.open(), 'the newer build')
        newer.close()
        const stores = await rawStores(built.name)
        const indexes = await rawIndexes(built.name, 'songDetails')
        expect(await nativeVersion(built.name)).toBe(20)
        expect(stores).toEqual([...Object.keys(PLAN_V1), 'extra'].sort())
        expect(indexes).toEqual(['added', 'order'])

        const stale = planBuild(built.name)
        await within(stale.open(), 'the stale build')
        expect(await nativeVersion(built.name)).toBe(20)
        stale.close()
        expect(await nativeVersion(built.name)).toBe(20)
        expect(await rawStores(built.name)).toEqual(stores)
        expect(await rawIndexes(built.name, 'songDetails')).toEqual(indexes)
        await expectV4RecordsUntouched(built)
    })

    // Plan: the version check also lives in a `ready` subscriber, which sets the `newer` state
    // itself before it throws. This is why: a check made only around db.open() is passed by.
    //
    // Simulated: the browser closing the connection under Dexie with no event (the case Dexie's
    // "PR1398" workaround is for) is `backendDB().close()` on the raw connection; nothing is
    // delivered, so neither Dexie nor the guard hears of it. The reopen that follows is Dexie's own.
    it('F14: Dexie reopens on its own after its connection was closed under it, past any wrapper around open()', async () => {
        const name = freshV4Name('facts-f14-reopen')
        const db = planBuild(name)
        //a guard around open(), as a first draft of task 2.1 had it
        let wrapperOpens = 0
        const opened = async () => {
            if (!db.isOpen()) {
                wrapperOpens++
                await db.open()
            }
            if (db.backendDB().version > PLAN_NATIVE) throw new Error('StorageNewer')
            return db
        }
        await within((await opened()).table('songDetails').put({id: 'before', order: 1}), 'the first write')
        db.backendDB().close()

        const newer = addingBuild(name)
        //not blocked: the connection is closed, and no versionchange reached the old build
        await within(newer.open(), 'the newer build')
        newer.close()
        expect(await nativeVersion(name)).toBe(20)

        //the guard passes: Dexie still says it is open, on a dead connection that says version 10
        const guarded = await opened()
        expect(guarded.isOpen()).toBe(true)
        expect(guarded.backendDB().version).toBe(PLAN_NATIVE)
        await within(guarded.table('songDetails').put({id: 'written-by-old-build', order: 2}), 'the write after the close')
        //Dexie reopened by itself, at the newer version, and wrote; the wrapper opened once only
        expect(wrapperOpens).toBe(1)
        expect(db.backendDB().version).toBe(20)
        expect(await nativeVersion(name)).toBe(20)
        expect((await rawRead(name, ['songDetails'])).songDetails.map(record => record.id))
            .toEqual(['before', 'written-by-old-build'])
    })

    // Same plan rule, the defence: a sticky `ready` subscriber runs on Dexie's own reopen too.
    // Simulated as above: the raw connection closed with no event.
    it('F14: a sticky ready subscriber that throws stops that reopen, nothing is written, and only it can set its state', async () => {
        for (const setsState of [false, true]) {
            const name = freshV4Name(`facts-f14-ready-${setsState}`)
            const db = planBuild(name)
            const state = {newer: false}
            //the plan's versionchange handler: it would set the state, if a versionchange came
            db.on('versionchange', () => {
                state.newer = true
                db.close({disableAutoOpen: true})
                return false
            })
            class StorageNewer extends Error {
                name = 'StorageNewer'
            }
            let readyRuns = 0
            db.on('ready', () => {
                readyRuns++
                if (Math.floor(db.backendDB().version / 10) > 1) {
                    if (setsState) state.newer = true
                    throw new StorageNewer('a newer build changed the database')
                }
            }, true)

            await within(db.open(), 'the first open')
            await within(db.table('songDetails').put({id: 'before', order: 1}), 'the first write')
            db.backendDB().close()
            const newer = addingBuild(name)
            await within(newer.open(), 'the newer build')
            newer.close()

            const error = await rejectionOf(() => db.table('songDetails').put({id: 'written-by-old-build', order: 2}))
            //the subscriber ran a second time, on Dexie's own reopen, and the write gets its very error
            expect(readyRuns).toBe(2)
            expect(error, `${error?.name}: ${error?.message}`).toBeInstanceOf(StorageNewer)
            expect(db.isOpen()).toBe(false)
            //nothing written, at the newer version, and the versionchange handler never ran
            expect((await rawRead(name, ['songDetails'])).songDetails.map(record => record.id)).toEqual(['before'])
            expect(await nativeVersion(name)).toBe(20)
            expect(state.newer, `setsState ${setsState}`).toBe(setsState)
        }
    })
})

describe('Dexie inside transactions and queries (F6, F8, F9, F16, F20)', () => {
    // Plan: transaction bodies contain Dexie calls only (R3); `patch`'s `change` must be
    // synchronous, and the storage rejects one that returns a promise before writing.
    // This test is the only one in the file that awaits something else inside a transaction.
    it('F6: awaiting a timer inside a transaction makes the next put fail, and the first put stays written', async () => {
        const db = planBuild(freshV4Name('facts-f6'))
        await within(db.open(), 'open')
        const table = db.table('songDetails')
        let secondPut: any = 'not reached'
        const transaction = db.transaction('rw', table, async () => {
            await table.put({id: 'first', order: 1})
            await new Promise(resolve => setTimeout(resolve, 20))
            try {
                await table.put({id: 'second', order: 2})
                secondPut = 'written'
            } catch (error) {
                secondPut = error
                throw error
            }
        })
        const error = await rejectionOf(() => transaction)
        expect(secondPut?.name, String(secondPut)).toBe('TransactionInactiveError')
        expect(error?.name).toBe('TransactionInactiveError')
        expect(await within(table.toArray(), 'read back')).toEqual([{id: 'first', order: 1}])
    })

    // Plan: loops read the keys first, then `get` and `put` one record at a time with `await`.
    it('F8: Collection.each() does not wait for an async callback', async () => {
        const db = planBuild(freshV4Name('facts-f8'))
        await within(db.open(), 'open')
        await within(db.table('songDetails').bulkPut([{id: 'a', order: 1}, {id: 'b', order: 2}, {id: 'c', order: 3}]), 'fill')
        let release!: () => void
        const gate = new Promise<void>(resolve => release = resolve)
        const started: string[] = []
        const finished: string[] = []
        //the gate is released only after each() has resolved, so nothing here depends on timing
        await within(db.table('songDetails').each(async record => {
            started.push(record.id)
            await gate
            finished.push(record.id)
        }), 'each()')
        expect(started).toEqual(['a', 'b', 'c'])
        expect(finished).toEqual([])
        release()
        await gate
        await Promise.resolve()
        expect(finished).toEqual(['a', 'b', 'c'])
    })

    // Plan: join(split(song)) can be exact.
    it('F9: a transaction over both song stores that throws leaves both unchanged', async () => {
        const db = planBuild(freshV4Name('facts-f9-tx'))
        await within(db.open(), 'open')
        const details = db.table('songDetails')
        const notes = db.table('songNotes')
        await within(db.transaction('rw', details, notes, async () => {
            await details.put({id: 's', order: 1, song: {name: 'one'}})
            await notes.put({id: 's', fields: {tracks: [1]}})
        }), 'the first save')
        const error = await rejectionOf(() => db.transaction('rw', details, notes, async () => {
            await details.put({id: 's', order: 1, song: {name: 'two'}})
            await notes.put({id: 's', fields: {tracks: [2]}})
            await details.put({id: 'other', order: 2, song: {name: 'other'}})
            throw new Error('stop after the writes')
        }))
        expect(error?.message).toBe('stop after the writes')
        expect(await rawRead(db.name, ['songDetails', 'songNotes'])).toStrictEqual({
            songDetails: [{id: 's', order: 1, song: {name: 'one'}}],
            songNotes: [{id: 's', fields: {tracks: [1]}}],
        })
    })

    // Same plan line: fields whose value is undefined come back as own keys, through Dexie, both
    // for a record Dexie writes and for the fixture's song zangodb wrote.
    it('F9: fields whose value is undefined come back as own keys', async () => {
        const built = await upgradedV4Database('f9-undefined')
        const db = planBuild(built.name)
        await within(db.open(), 'open')
        await within(db.table('songDetails').put({id: 'u', order: 1, song: {gone: undefined, empty: null}}), 'write')
        const read = await within(db.table('songDetails').get('u'), 'read')
        expect(Object.hasOwn(read.song, 'gone')).toBe(true)
        expect(read.song.gone).toBeUndefined()
        expect(read.song.empty).toBeNull()
        const v4Song = await within(db.table('songs').get(built.special.undefinedField._id), 'read the v4 song')
        expect(Object.hasOwn(v4Song, 'library')).toBe(true)
        expect(v4Song).toStrictEqual(built.special.undefinedField)
    })

    // Plan: lists use toArray() and sort in memory; `order` is checked on every write; missing
    // ids are answered before Dexie is called.
    it('F16: orderBy(index) leaves out records whose index key is not valid', async () => {
        const db = planBuild(freshV4Name('facts-f16-order'))
        await within(db.open(), 'open')
        const table = db.table('songDetails')
        await within(table.bulkPut([
            {id: 'a', order: 1},
            {id: 'b', order: 2},
            {id: 'nan', order: NaN},
            {id: 'undefined'},
            {id: 'null', order: null},
            {id: 'string', order: 'abc1'},
        ]), 'fill')
        expect(await table.count()).toBe(6)
        expect((await table.toArray()).map(record => record.id).sort()).toEqual(['a', 'b', 'nan', 'null', 'string', 'undefined'])
        //a string is a valid key, so it stays, sorted after every number
        expect((await table.orderBy('order').toArray()).map(record => record.id)).toEqual(['a', 'b', 'string'])
        expect(await table.orderBy('order').count()).toBe(3)
        //and the highest by the index is that string, which is why `order` is checked on write
        expect((await table.orderBy('order').last())?.id).toBe('string')
    })

    // Same plan line: missing ids are answered before Dexie is called.
    it('F16: Table.get(null) and where(\':id\').above(undefined) are refused', async () => {
        const db = planBuild(freshV4Name('facts-f16-keys'))
        await within(db.open(), 'open')
        await within(db.table('songs').add({name: 'one'}), 'fill')
        //both are Dexie's own argument checks, made before IndexedDB is asked: a rejected promise
        //with a TypeError (not a synchronous throw, and not IndexedDB's DataError)
        const getNull = await rejectionOf(() => db.table('songDetails').get(null as any))
        expect(getNull?.name, String(getNull)).toBe('TypeError')
        const aboveUndefined = await rejectionOf(() => db.table('songs').where(':id').above(undefined).first())
        expect(aboveUndefined?.name, String(aboveUndefined)).toBe('TypeError')
        //the start a key walk can use instead
        expect((await db.table('songs').where(':id').above(-Infinity).first())?.name).toBe('one')
    })

    // Plan: cursors are compared with indexedDB.cmp.
    it('F20: two equal keys that are dates or arrays are not ===, and indexedDB.cmp says they are equal', async () => {
        const built = await upgradedV4Database('f20')
        const db = planBuild(built.name)
        await within(db.open(), 'open')
        //the fixture's Date `_id`, read twice from the v4 store
        const first = await db.table('songs').toCollection().primaryKeys()
        const second = await db.table('songs').toCollection().primaryKeys()
        const dateAt = first.findIndex(key => key instanceof Date)
        expect(dateAt).toBeGreaterThanOrEqual(0)
        expect(first[dateAt]).not.toBe(second[dateAt])
        expect(indexedDB.cmp(first[dateAt], second[dateAt])).toBe(0)
        expect(Dexie.cmp(first[dateAt], second[dateAt])).toBe(0)
        //an array key, read twice
        await db.table('meta').put({key: ['move', 1]})
        const [arrayA] = await db.table('meta').toCollection().primaryKeys()
        const [arrayB] = await db.table('meta').toCollection().primaryKeys()
        expect(arrayA).not.toBe(arrayB)
        expect(arrayA).toEqual(['move', 1])
        expect(indexedDB.cmp(arrayA, arrayB)).toBe(0)
        //the numbers and strings among the fixture's keys are === (the plan's comparison covers them too)
        const stringAt = first.findIndex(key => typeof key === 'string')
        expect(first[stringAt]).toBe(second[stringAt])
    })
})

describe('closes, blocks and failures from outside (F11, F15, F19)', () => {
    // Beyond task 0.1's list (task 2.1 relies on it; F12 is the part only Chromium shows). Plan:
    // the open that would upgrade is not issued while other tabs of the App are open.
    //
    // The old tab is zangodb in this test's own process: its connections are captured with a
    // local wrapper of indexedDB.open (the fixture's closingZangoConnections would close them
    // when its work ends, which is not what this needs), and closed in `finally` whatever happens.
    it('F11: an open zangodb connection blocks the version change: blocked fires and open() stays pending until it closes', async () => {
        const built = await v4Database('f11')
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

            const db = planBuild(built.name)
            let blocked = 0
            db.on('blocked', () => {
                blocked++
            })
            const opening = db.open()
            expect((await after(opening, 300)).state).toBe('pending')
            expect(blocked).toBeGreaterThan(0)
            expect(await nativeVersion(built.name)).toBe(V4_NATIVE_VERSION)

            for (const connection of oldTab.splice(0)) connection.close()
            await within(opening, 'the open, once the old tab closed')
            db.close()
            expect(await nativeVersion(built.name)).toBe(PLAN_NATIVE)
            await expectV4RecordsUntouched(built)
        } finally {
            for (const connection of oldTab) connection.close()
        }
    })

    // Plan: `opened()` reopens on the next call; the move treats it as an interruption.
    //
    // Simulated: the back/forward cache. A real PageTransitionEvent('pagehide', {persisted: true})
    // is dispatched on jsdom's window, which is where Dexie's module-level listener is; Dexie's own
    // handler does the closing. It also closes Dexie's BroadcastChannel, so `pageshow` is
    // dispatched after, as the browser would on the way back, and Dexie makes a new one.
    it('F15: Dexie closes the database on a persisted pagehide; with autoOpen false it stays closed until open()', async () => {
        const db = planBuild(freshV4Name('facts-f15-pagehide'))
        await within(db.open(), 'open')
        await within(db.table('songDetails').put({id: 'kept', order: 1}), 'write')
        try {
            //a pagehide that does not go to the back/forward cache changes nothing
            window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))
            expect(db.isOpen()).toBe(true)

            window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true}))
            expect(db.isOpen()).toBe(false)
            const error = await rejectionOf(() => db.table('songDetails').get('kept'))
            expect(error?.name).toBe('DatabaseClosedError')
            expect(db.isOpen()).toBe(false)
        } finally {
            window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}))
        }
        await within(db.open(), 'open again')
        expect(await within(db.table('songDetails').get('kept'), 'read after open')).toEqual({id: 'kept', order: 1})
    })

    // Same plan line. Simulated: a suspended iOS tab, whose connection the browser closes with a
    // `close` event. fake-indexeddb's forceCloseDatabase is the spec's forced close: it closes the
    // real connection and fires the real `close` event, which Dexie's own `onclose` handles.
    it('F15: Dexie closes the database on the connection\'s close event; with autoOpen false it stays closed until open()', async () => {
        const db = planBuild(freshV4Name('facts-f15-close'))
        await within(db.open(), 'open')
        await within(db.table('songDetails').put({id: 'kept', order: 1}), 'write')
        let closeEvents = 0
        db.on('close', () => {
            closeEvents++
        })
        forceCloseDatabase(db.backendDB() as any)
        expect(closeEvents).toBe(1)
        expect(db.isOpen()).toBe(false)
        const error = await rejectionOf(() => db.table('songDetails').get('kept'))
        expect(error?.name).toBe('DatabaseClosedError')
        expect(db.isOpen()).toBe(false)
        await within(db.open(), 'open again')
        expect(await within(db.table('songDetails').get('kept'), 'read after open')).toEqual({id: 'kept', order: 1})
    })

    // Plan: the move looks at `inner` too, and looks for the quota error first (task 2.3).
    //
    // Simulated: fake-indexeddb never runs out of space. When the body's last write has succeeded
    // and the transaction has nothing left to do (the point where it would commit), the native
    // transaction is aborted with fake-indexeddb's own engine abort, `_abort('QuotaExceededError')`
    // (the routine it uses when a request fails), which sets `transaction.error` to a
    // QuotaExceededError DOMException and fires `abort`, as a browser does when the commit hits a
    // full disk. Dexie's `onabort` handler and its error mapping are its own.
    it('F19: a full disk at commit time arrives as AbortError, with QuotaExceededError only in error.inner', async () => {
        const db = planBuild(freshV4Name('facts-f19-explicit'))
        await within(db.open(), 'open')
        const details = db.table('songDetails')
        const notes = db.table('songNotes')
        const meta = db.table('meta')
        //the move's shape: one song and the cursor, in one transaction
        const error = await rejectionOf(() => db.transaction('rw', details, notes, meta, async transaction => {
            await details.put({id: 's', order: 1})
            await notes.put({id: 's', fields: {}})
            await meta.put({key: 'move', cursor: 1})
            const native: any = transaction.idbtrans
            native._abort('QuotaExceededError')
        }))
        expect(error?.name, String(error)).toBe('AbortError')
        expect(error?.inner?.name).toBe('QuotaExceededError')
        expect(error?.inner).toBeInstanceOf(DOMException)
        //Dexie's AbortError repeats the inner error's name in its message, but a check of `name` alone misses it
        expect(error?.name).not.toBe('QuotaExceededError')
        expect(error).not.toBeInstanceOf(DOMException)
        expect(await rawRead(db.name, ['songDetails', 'songNotes', 'meta'])).toEqual({songDetails: [], songNotes: [], meta: []})
    })

    // Same plan line, for a single write outside an explicit transaction: Dexie calls the native
    // transaction's commit() itself. Simulated: while armed, the native transactions this test's
    // database makes have a commit() that aborts with fake-indexeddb's engine abort instead, as a
    // browser whose commit hit a full disk does. Dexie binds `IDBDatabase.prototype.transaction`
    // when it opens, so the patch is in place before open() and disarmed and put back in `finally`.
    it('F19: the same for a single put, whose commit Dexie asks for itself', async () => {
        const db = planBuild(freshV4Name('facts-f19-implicit'))
        const prototype = IDBDatabase.prototype
        const transaction = prototype.transaction
        let armed = false
        let commits = 0
        let error: any
        try {
            prototype.transaction = function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
                const native = transaction.apply(this, args)
                if (armed && this.name === db.name) {
                    native.commit = function () {
                        commits++
                        const engine: any = native
                        engine._abort('QuotaExceededError')
                    }
                }
                return native
            }
            await within(db.open(), 'open')
            armed = true
            error = await rejectionOf(() => db.table('songDetails').put({id: 's', order: 1}))
        } finally {
            armed = false
            prototype.transaction = transaction
        }
        expect(commits).toBe(1)
        expect(error?.name, String(error)).toBe('AbortError')
        expect(error?.inner?.name).toBe('QuotaExceededError')
        expect(await rawRead(db.name, ['songDetails'])).toEqual({songDetails: []})
    })
})
