// installedVersion (src/lib/core/Services/Database/installedVersion.ts): the native version of a
// database as installed now, read without changing it (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 1.8). An old build reads it when its
// zangodb open fails (F4); a newer build reads it before Dexie touches the database (F13).
//
// Every case runs twice: through `indexedDB.databases()`, and through the raw open the function
// falls back to where a browser has no such call (the list is taken away for the test, and put
// back after). What must hold either way: the right answer, nothing created for a missing name,
// and no connection left open (a version change straight after is not blocked, F11).
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import Dexie from 'dexie'
import {buildV4Database, freshV4Name, V4_NATIVE_VERSION} from './storageV4Fixture'
import {installedVersion, InstalledVersionUnknown} from '$core/Services/Database/installedVersion'

const V4_DECLARED = {songs: '++_id', folders: '++_id', themes: '++_id', translation: '++_id'}
const PLAN_V1 = {...V4_DECLARED, songDetails: 'id, order', songNotes: 'id', folderRecords: 'id, order', themeRecords: 'id, order', meta: 'key'}

const made: Dexie[] = []
afterEach(() => {
    for (const db of made.splice(0)) db.close()
    vi.restoreAllMocks()
})

async function listedNames(): Promise<(string | undefined)[]> {
    return (await indexedDB.databases()).map(database => database.name)
}

/** Runs `work` with `indexedDB.databases` gone, as in a browser that does not have it; puts it back after. */
async function withoutDatabasesList<T>(work: () => Promise<T>): Promise<T> {
    const own = Object.getOwnPropertyDescriptor(indexedDB, 'databases')
    Object.defineProperty(indexedDB, 'databases', {value: undefined, configurable: true, writable: true})
    try {
        return await work()
    } finally {
        if (own) Object.defineProperty(indexedDB, 'databases', own)
        else delete (indexedDB as {databases?: unknown}).databases
    }
}

/** Runs `work` with `indexedDB.databases` rejecting; puts it back after. */
async function withRejectingList<T>(work: () => Promise<T>): Promise<T> {
    const own = Object.getOwnPropertyDescriptor(indexedDB, 'databases')
    Object.defineProperty(indexedDB, 'databases', {
        value: () => Promise.reject(new DOMException('refused', 'UnknownError')),
        configurable: true,
        writable: true,
    })
    try {
        return await work()
    } finally {
        if (own) Object.defineProperty(indexedDB, 'databases', own)
        else delete (indexedDB as {databases?: unknown}).databases
    }
}

/**
 * Raises the database's version by one with a raw open, and says whether anything blocked it. A
 * connection left open by installedVersion would fire `blocked` and keep the open pending.
 */
function raiseVersion(name: string, from: number): Promise<{blocked: boolean}> {
    return new Promise((resolve, reject) => {
        let blocked = false
        const request = indexedDB.open(name, from + 1)
        const timer = setTimeout(() => reject(new Error(`raising ${name} to ${from + 1}: still pending (blocked: ${blocked})`)), 2000)
        request.onblocked = () => {
            blocked = true
        }
        request.onsuccess = () => {
            clearTimeout(timer)
            request.result.close()
            resolve({blocked})
        }
        request.onerror = () => {
            clearTimeout(timer)
            reject(request.error)
        }
    })
}

async function v4(label: string): Promise<string> {
    const built = await buildV4Database(freshV4Name(`installed-${label}`))
    return built.name
}

async function upgradedToPlan(label: string): Promise<string> {
    const name = await v4(label)
    const db = new Dexie(name, {autoOpen: false})
    made.push(db)
    db.version(1).stores(PLAN_V1)
    await db.open()
    db.close()
    return name
}

const ways = [
    {way: 'indexedDB.databases()', around: <T>(work: () => Promise<T>) => work(), opens: false},
    {way: 'the raw open (no databases())', around: withoutDatabasesList, opens: true},
    {way: 'the raw open (databases() rejects)', around: withRejectingList, opens: true},
]

describe.each(ways)('installedVersion through $way', ({around, opens}) => {
    it('answers 4 for a database zangodb made, and leaves no connection open', async () => {
        const name = await v4('zango')
        const open = vi.spyOn(indexedDB, 'open')
        expect(await around(() => installedVersion(name))).toBe(V4_NATIVE_VERSION)
        expect(open.mock.calls.length > 0).toBe(opens)
        open.mockRestore()
        expect(await raiseVersion(name, V4_NATIVE_VERSION)).toEqual({blocked: false})
    })

    it('answers 10 after Dexie opened version 1, and leaves no connection open', async () => {
        const name = await upgradedToPlan('dexie')
        expect(await around(() => installedVersion(name))).toBe(10)
        expect(await raiseVersion(name, 10)).toEqual({blocked: false})
    })

    it('answers undefined for a missing database, and does not create it', async () => {
        const name = freshV4Name('installed-missing')
        expect(await around(() => installedVersion(name))).toBeUndefined()
        expect(await listedNames()).not.toContain(name)
        //asked again, still missing: the first ask left nothing behind that the second could find
        expect(await around(() => installedVersion(name))).toBeUndefined()
        expect(await listedNames()).not.toContain(name)
    })

    it('answers each call on its own when several ask at once', async () => {
        const four = await v4('together')
        const ten = await upgradedToPlan('together-dexie')
        const missing = freshV4Name('installed-together-missing')
        const answers = await around(() => Promise.all([installedVersion(four), installedVersion(ten), installedVersion(missing)]))
        expect(answers).toEqual([4, 10, undefined])
        expect(await listedNames()).not.toContain(missing)
    })
})

describe('installedVersion when IndexedDB does not answer', () => {
    /** An open request that the test settles by hand, or never. */
    function stubRequest() {
        return {
            result: undefined as any,
            error: null as any,
            transaction: {abort: vi.fn()},
            onupgradeneeded: null as any,
            onsuccess: null as any,
            onerror: null as any,
        }
    }

    it('rejects with InstalledVersionUnknown when databases() never settles', async () => {
        const factory = {databases: () => new Promise(() => {}), open: vi.fn()} as unknown as IDBFactory
        const error = await installedVersion('anything', {factory, limitMs: 50}).catch(error => error)
        expect(error).toBeInstanceOf(InstalledVersionUnknown)
        expect(factory.open).not.toHaveBeenCalled()
    })

    it('rejects with InstalledVersionUnknown when the raw open never settles, and closes the connection if it opens later', async () => {
        const request = stubRequest()
        const factory = {open: vi.fn(() => request)} as unknown as IDBFactory
        const error = await installedVersion('late', {factory, limitMs: 50}).catch(error => error)
        expect(error).toBeInstanceOf(InstalledVersionUnknown)
        //the open succeeds after the answer was given up: the connection is still closed
        const close = vi.fn()
        request.result = {version: 4, close}
        request.onsuccess()
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('rejects with InstalledVersionUnknown, the cause kept, when the raw open fails', async () => {
        const request = stubRequest()
        const factory = {open: vi.fn(() => request)} as unknown as IDBFactory
        const answer = installedVersion('failing', {factory, limitMs: 1000}).catch(error => error)
        await vi.waitFor(() => expect(request.onerror).toBeTypeOf('function'))
        request.error = new DOMException('disk full', 'UnknownError')
        request.onerror({preventDefault() {}})
        const error = await answer
        expect(error).toBeInstanceOf(InstalledVersionUnknown)
        expect(error.cause).toBe(request.error)
    })

    it('rejects with InstalledVersionUnknown when the raw open throws, or there is no IndexedDB', async () => {
        const throwing = {open: () => { throw new DOMException('no', 'InvalidStateError') }} as unknown as IDBFactory
        expect(await installedVersion('throws', {factory: throwing}).catch(error => error)).toBeInstanceOf(InstalledVersionUnknown)
        vi.stubGlobal('indexedDB', undefined)
        try {
            expect(await installedVersion('absent').catch(error => error)).toBeInstanceOf(InstalledVersionUnknown)
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it('a raw open behind another connection\'s pending version change settles within its limit', async () => {
        //F12's situation: a connection held open blocks an upgrade, and a later open may queue
        //behind that upgrade. Whatever the IndexedDB does, installedVersion answers or gives up.
        const name = await v4('pending')
        const held = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(name)
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
        })
        held.onversionchange = () => {}
        const upgrade = indexedDB.open(name, 10)
        upgrade.onupgradeneeded = () => upgrade.transaction!.abort()
        upgrade.onerror = event => event.preventDefault()
        upgrade.onsuccess = () => upgrade.result.close()
        try {
            const answer = await withoutDatabasesList(() => installedVersion(name, {limitMs: 200}).catch(error => error))
            expect(answer === V4_NATIVE_VERSION || answer instanceof InstalledVersionUnknown).toBe(true)
        } finally {
            held.close()
        }
    })
})
