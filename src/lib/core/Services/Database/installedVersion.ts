// The native version of an IndexedDB database as it is installed now, read without changing it.
//
// An older build learns from it that a newer one has changed the database (the newer build's
// open fails it with an error whose name zangodb throws away), and a newer build checks it before
// Dexie touches the database, because a stale Dexie re-creates what its schema misses and raises
// the version (plan: docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md,
// F4, F13, task 1.8).
//
// It never creates, upgrades or deletes a database (R2), and closes every connection it opens:
// an open connection would block the other build's version change (F11, F12). It imports nothing
// from the App, so a database of any name, of any game, can be asked about (R7).
//
// Its callers are error paths, so it always settles: within `limitMs` it answers, or rejects with
// InstalledVersionUnknown. "No such database" (undefined) is only answered when that is known,
// never as a guess: a caller may decide differently for "missing" and for "could not tell".

/** Long enough for a busy device; a raw open that waits behind another tab's pending upgrade (F12) would never end. */
const LIMIT_MS = 3000

export type InstalledVersionOptions = {
    /** The IndexedDB to ask; the page's own by default. */
    factory?: IDBFactory
    /** How long to wait before rejecting with InstalledVersionUnknown. */
    limitMs?: number
}

/** The installed version could not be read: IndexedDB failed, is missing, or did not answer in time. */
export class InstalledVersionUnknown extends Error {
    constructor(databaseName: string, cause?: unknown) {
        super(`The installed version of the database "${databaseName}" could not be read`, {cause})
        this.name = 'InstalledVersionUnknown'
    }
}

/**
 * The native version of the database `name` as installed now (Dexie's `version(n)` is native
 * `n * 10`), or undefined when there is no database of that name.
 *
 * Asks `databases()` where the browser has it. When it does not, or when that call fails, opens
 * the database with no version: an existing database opens at its own version and is closed at
 * once; for a missing one `upgradeneeded` fires, and aborting that upgrade leaves nothing behind
 * (or, in a browser that does not clean up, an empty database that the next real open fills).
 *
 * Rejects with InstalledVersionUnknown when neither way answers within the limit.
 */
export function installedVersion(name: string, options: InstalledVersionOptions = {}): Promise<number | undefined> {
    const limitMs = options.limitMs ?? LIMIT_MS
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new InstalledVersionUnknown(name, new Error(`no answer within ${limitMs} ms`))), limitMs)
        read(name, options.factory).then(
            version => {
                clearTimeout(timer)
                resolve(version)
            },
            error => {
                clearTimeout(timer)
                reject(new InstalledVersionUnknown(name, error))
            }
        )
    })
}

async function read(name: string, factory = globalThis.indexedDB): Promise<number | undefined> {
    if (!factory) throw new Error('IndexedDB is not available')
    const listed = await fromList(factory, name)
    if (listed !== null) return listed.version
    return await fromOpen(factory, name)
}

/** The answer of `databases()`, or null when the browser has no such call, it failed, or it left the version out. */
async function fromList(factory: IDBFactory, name: string): Promise<{version: number | undefined} | null> {
    if (typeof factory.databases !== 'function') return null
    let databases: IDBDatabaseInfo[]
    try {
        databases = await factory.databases()
    } catch {
        //some browsers refuse the list in a private window; the raw open still answers there
        return null
    }
    const found = databases.find(database => database.name === name)
    if (found === undefined) return {version: undefined}
    return typeof found.version === 'number' ? {version: found.version} : null
}

function fromOpen(factory: IDBFactory, name: string): Promise<number | undefined> {
    return new Promise((resolve, reject) => {
        // With no version, an existing database opens at the version it has: nothing changes,
        // and no other connection is asked to close, so this open is never blocked by itself.
        // It can still wait behind another tab's pending version change; the caller's limit ends that.
        const request = factory.open(name)
        let missing = false
        request.onupgradeneeded = () => {
            missing = true
            request.transaction?.abort()
        }
        request.onsuccess = () => {
            const database = request.result
            const version = database.version
            database.close()
            resolve(version)
        }
        request.onerror = event => {
            //the aborted upgrade is the expected answer, not an error to report
            event.preventDefault()
            if (missing) resolve(undefined)
            else reject(request.error)
        }
    })
}
