// Reads the records of an IndexedDB database as they are, without changing anything: the storage
// survey reads the v4 stores with it, and the move's v4 copy can read them with it after an open
// has failed (plan: docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, tasks
// 1.9 and 2.6).
//
// Why not zangodb or the services: their reads run the id migration, which writes ids into id-less
// songs (F17), and they hide `_id`. This opens with no version, so nothing is created or upgraded,
// uses read-only transactions only, and hands out one record per transaction, so a caller can
// await anything between two records (a cursor's transaction would end at the first such await).
//
// The connection closes itself when another tab asks for a version change, and when the browser
// closes it: left open it would block that change (F11, F12). After that every read rejects with
// RawReaderClosed. It imports nothing from the App, so a database of any name can be read (R7).

import {installedVersion} from './installedVersion'

/** Long enough for a busy device; an open that waits behind another tab's pending upgrade (F12) gives up here. */
const OPEN_LIMIT_MS = 3000

export type RawReaderOptions = {
    /** The IndexedDB to read; the page's own by default. */
    factory?: IDBFactory
    /** How long the open may take before it rejects. */
    limitMs?: number
}

/** The connection was closed (by `close()`, another tab's version change, or the browser) before a read. */
export class RawReaderClosed extends Error {
    constructor(databaseName: string) {
        super(`The connection to the database "${databaseName}" is closed`)
        this.name = 'RawReaderClosed'
    }
}

export type RawReader = {
    readonly name: string
    /** The native version the database is at; reading never changes it. */
    readonly version: number
    /** Whether the connection is closed, by `close()` or from outside. */
    readonly closed: boolean
    /** Whether the database has an object store of this name. */
    has(store: string): boolean
    /** Every key of the store, in key order, without reading a record. */
    keys(store: string): Promise<IDBValidKey[]>
    /** The record under `key`, or undefined when there is none (any more). */
    get(store: string, key: IDBValidKey): Promise<unknown>
    /** Closes the connection; safe to call more than once. */
    close(): void
}

/**
 * Opens the database `name` for reading, or answers undefined when there is no such database. It
 * is never created: a missing database is learnt from `databases()` where the browser has it, and
 * otherwise from the open's `upgradeneeded`, whose upgrade is aborted.
 *
 * Rejects when the open fails or takes longer than the limit; an open that succeeds after that is
 * closed at once.
 */
export async function openRawReader(name: string, options: RawReaderOptions = {}): Promise<RawReader | undefined> {
    const factory = options.factory ?? globalThis.indexedDB
    if (!factory) throw new Error('IndexedDB is not available')
    if (await installedVersion(name, {factory, limitMs: options.limitMs}) === undefined) return undefined
    const database = await openWithoutVersion(factory, name, options.limitMs ?? OPEN_LIMIT_MS)
    if (database === undefined) return undefined
    return reader(name, database)
}

function openWithoutVersion(factory: IDBFactory, name: string, limitMs: number): Promise<IDBDatabase | undefined> {
    return new Promise((resolve, reject) => {
        let settled = false
        let missing = false
        let request: IDBOpenDBRequest
        try {
            request = factory.open(name)
        } catch (error) {
            reject(error)
            return
        }
        const timer = setTimeout(() => {
            settled = true
            reject(new Error(`The database "${name}" did not open within ${limitMs} ms`))
        }, limitMs)
        request.onupgradeneeded = () => {
            // Removed since installedVersion looked: nothing to read, and nothing may be created.
            missing = true
            request.transaction?.abort()
        }
        request.onsuccess = () => {
            const database = request.result
            if (settled) {
                database.close()
                return
            }
            settled = true
            clearTimeout(timer)
            resolve(database)
        }
        request.onerror = event => {
            //the aborted upgrade is the expected answer, not an error to report
            event.preventDefault()
            if (settled) return
            settled = true
            clearTimeout(timer)
            if (missing) resolve(undefined)
            else reject(request.error)
        }
    })
}

function reader(name: string, database: IDBDatabase): RawReader {
    let closed = false
    const close = () => {
        if (closed) return
        closed = true
        database.close()
    }
    database.onversionchange = close
    // The browser closed it (storage cleared, a suspended tab): there is nothing left to close.
    database.onclose = () => {
        closed = true
    }

    function request<T>(store: string, ask: (objects: IDBObjectStore) => IDBRequest<T>): Promise<T> {
        return new Promise((resolve, reject) => {
            if (closed) {
                reject(new RawReaderClosed(name))
                return
            }
            let transaction: IDBTransaction
            let asked: IDBRequest<T>
            try {
                transaction = database.transaction(store, 'readonly')
                asked = ask(transaction.objectStore(store))
            } catch (error) {
                reject(closed ? new RawReaderClosed(name) : error)
                return
            }
            let result: T
            asked.onsuccess = () => {
                result = asked.result
            }
            // Answered once the transaction is over, so that nothing of it outlives the read.
            transaction.oncomplete = () => resolve(result)
            transaction.onabort = () => reject(transaction.error ?? asked.error ?? new RawReaderClosed(name))
        })
    }

    return {
        name,
        version: database.version,
        get closed() {
            return closed
        },
        has: store => database.objectStoreNames.contains(store),
        keys: store => request(store, objects => objects.getAllKeys()),
        get: (store, key) => request(store, objects => objects.get(key)),
        close,
    }
}
