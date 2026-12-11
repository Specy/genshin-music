// The App's own database (`Genshin` / `Sky`) through Dexie, and the guard that keeps a build off a
// database a newer build has changed (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, "The schema", F5, F11 to F15, task 2.1).
//
// WHY THE GUARD RUNS BEFORE DEXIE: Dexie adapts to whatever version is installed and writes to it
// (F5), and a stale Dexie re-creates the stores and indexes its schema names but finds missing,
// raising the native version, before `open()` returns (F13). So `opened()` reads the installed
// version first, with raw IndexedDB (installedVersion.ts), and a sticky `ready` subscriber checks it
// again on every open, Dexie's own reopens included (F14). A database is "newer" when
// `Math.floor(native / 10) > VERSION`: Dexie's `version(n)` is native `n * 10`, and a stale build of
// the same major can only raise the native version by one at a time (F13).
//
// WHO SETS WHICH STATE (`status`, a StorageStatusCell). The guard sets:
// - `newer`, at any time, for good: every call then rejects with StorageNewer;
// - `waiting`, `blocked` and `failed`, only while one of its opens runs (`failed` until Try again);
// - and when that open has worked, it puts back the state it found when the open began, if it left
//   one of its own in its place. The first open therefore leaves `opening`; a reopen after the
//   database was closed under it (F15) leaves `ready` as `ready` and `moving` as `moving`, with the
//   same `failure` and `progress`. While a reopen runs the state is left as it was (calls wait in
//   `opened()`). A reopen that fails is `failed`, and Try again puts the state from before back
//   while it opens again.
// The guard never sets `opening` on its own, `moving` or `ready`: those belong to the caller (the
// move, task 2.3), which sets them on `status` after `opened()` has answered. A state the caller
// set while an open ran is left as it is, except that `newer` overrides everything.
//
// R17: `opened()` and `call()` reject only with StorageNewer. Any other failure of the open sets
// `failed` with that error as `status.failure`, and every caller, earlier and later, waits until
// `retry()` opens it.
//
// R2: nothing here deletes a database, and the v4 stores are named in the schema only so that Dexie
// keeps them (F1). R7: nothing here knows the build; the name, and the App's base address that the
// wait for other tabs needs, are passed in.
import Dexie, {type Table} from 'dexie'
import {installedVersion} from './installedVersion'
import {noOtherTabs} from './otherTabs'
import {StorageNewer, StorageStatusCell, type StorageProgress, type StorageState} from './songStorage'
import type {FolderRecord, SongDetailsRecord, SongNotesRecord, ThemeRecord} from './songRecords'

/** The schema version of this build: `db.version(VERSION)`, native `VERSION * 10`. */
export const VERSION = 1

/**
 * Version 1. No upgrade function: the version change only creates the new, empty stores (F3, F7).
 * R13: a later version only adds stores and indexes, and never removes, renames or re-keys one.
 */
export const SCHEMA = {
    // The v4 stores, made by zangodb. Named here because Dexie deletes any store its schema does not
    // name (F1), and they stay named in every later version (R13). This build never writes them,
    // but for what D2 removes from the copy.
    songs: '++_id',
    folders: '++_id',
    themes: '++_id',
    translation: '++_id',
    songDetails: 'id, order',
    songNotes: 'id',
    folderRecords: 'id, order',
    themeRecords: 'id, order',
    meta: 'key',
} as const satisfies Record<string, string>

/** A record of a v4 store as zangodb stored it: the value, plus the key `_id` the store gave it. */
export type V4StoredRecord = {_id: IDBValidKey} & Record<string, unknown>

/** A record of `meta`: its key, and whatever the task that owns it keeps there. */
export type MetaRecord = {key: IDBValidKey} & Record<string, unknown>

/**
 * Whether `error` says the browser can no longer read a stored record (F23): its own
 * NotReadableError ("Data lost due to missing file. Affected record should be considered
 * irrecoverable": Chromium keeps a large value in a file of its own, and the file is gone), or an
 * abort that carries it. Keys are still read (F24), every other record too, and the read that
 * failed has aborted its transaction, caught or not (F25). No later try reads it.
 */
export function isUnreadable(error: unknown): boolean {
    // Dexie wraps what a transaction was aborted for, sometimes twice: its `inner`, a few deep.
    let at = error
    for (let depth = 0; depth < 4 && typeof at === "object" && at !== null; depth++) {
        if ((at as {name?: unknown}).name === "NotReadableError") return true
        at = (at as {inner?: unknown}).inner
    }
    return false
}

export type AppDatabaseOptions = {
    /** The IndexedDB Dexie opens and the installed version is read from; Dexie's own by default. */
    indexedDB?: IDBFactory
    /** The IDBKeyRange that goes with it; Dexie's own by default. */
    IDBKeyRange?: typeof IDBKeyRange
    /**
     * Reads the native version installed now, or undefined when there is no such database
     * (installedVersion.ts over `indexedDB` by default). A rejection, InstalledVersionUnknown
     * included, is a failed open: never "newer", and never "go ahead".
     */
    installedVersion?: (name: string) => Promise<number | undefined>
    /**
     * Resolves once no other tab of the App is open, calling `onWaiting` if it has to wait
     * (otherTabs.ts's noOtherTabs by default, with `appBase`). Asked only before an open that would
     * change the version of a database that exists.
     */
    waitForOtherTabs?: (onWaiting: () => void) => Promise<void>
    /** The App's base address, for the default wait: see LibraryOptions.appBase. */
    appBase?: string
}

type Snapshot = {state: StorageState, failure: unknown, progress: StorageProgress | null}

/** The states only the guard's own open sets, and puts back the earlier state over once it worked. */
const OPENING_STATES: readonly StorageState[] = ['waiting', 'blocked']

function isDatabaseClosed(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as {name?: unknown}).name === 'DatabaseClosedError'
}

/** IndexedDB's refusal to open at a version below the installed one, as Dexie passes it on. */
function isVersionError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const {name, inner} = error as {name?: unknown, inner?: unknown}
    return name === 'VersionError'
        || (typeof inner === 'object' && inner !== null && (inner as {name?: unknown}).name === 'VersionError')
}

function isNewerThanThisBuild(native: number): boolean {
    return Math.floor(native / 10) > VERSION
}

export class AppDatabase extends Dexie {
    // `declare`: Dexie puts the tables on the instance in `stores()`; a class field would overwrite them.
    declare songs: Table<V4StoredRecord, IDBValidKey>
    declare folders: Table<V4StoredRecord, IDBValidKey>
    declare themes: Table<V4StoredRecord, IDBValidKey>
    declare translation: Table<V4StoredRecord, IDBValidKey>
    declare songDetails: Table<SongDetailsRecord, string>
    declare songNotes: Table<SongNotesRecord, string>
    declare folderRecords: Table<FolderRecord, string>
    declare themeRecords: Table<ThemeRecord, string>
    declare meta: Table<MetaRecord, IDBValidKey>

    /** Where this database stands. The guard's part of it is said in the file's header. */
    readonly status = new StorageStatusCell('opening')
    /**
     * The IndexedDB this database is opened from: the v4 copy is read raw from it after an open has
     * failed (legacyCopy.ts).
     */
    readonly factory: IDBFactory

    readonly #installedVersion: (name: string) => Promise<number | undefined>
    readonly #waitForOtherTabs: (onWaiting: () => void) => Promise<void>
    /** The open that is running, shared by every call made while it runs. */
    #run: Promise<this> | null = null
    /** Set while the running open has failed: Try again calls it. */
    #tryAgain: (() => void) | null = null

    constructor(name: string, options: AppDatabaseOptions = {}) {
        const factory = options.indexedDB ?? Dexie.dependencies.indexedDB
        super(name, {
            autoOpen: false,
            indexedDB: factory,
            IDBKeyRange: options.IDBKeyRange ?? Dexie.dependencies.IDBKeyRange,
        })
        this.version(VERSION).stores(SCHEMA)
        this.factory = factory
        this.#installedVersion = options.installedVersion ?? (databaseName => installedVersion(databaseName, {factory}))
        const appBase = options.appBase
        this.#waitForOtherTabs = options.waitForOtherTabs ?? (onWaiting => noOtherTabs({appBase, onWaiting}))

        // Every open, Dexie's own reopens included (F14). The subscriber is handed Dexie's "vip" proxy,
        // on which the private fields are not: `this` is used instead.
        this.on('ready', () => {
            const connection = this.backendDB()
            if (connection && isNewerThanThisBuild(connection.version)) {
                this.#becomeNewer()
                throw new StorageNewer()
            }
        }, true)
        // Another connection asks for a version change (or a deletion). Returning false keeps Dexie's
        // own handler, which would close with auto-open kept, from running (F5's second case).
        this.on('versionchange', event => {
            this.close({disableAutoOpen: true})
            const next = event.newVersion
            // A change within this build's major (only a build breaking R13 makes one, F13) is not a
            // newer build: the next call reopens through opened(), which reads the version again.
            // A deletion is treated as newer: nothing more is read or written in this tab.
            if (next === null || isNewerThanThisBuild(next)) this.#becomeNewer()
            return false
        })
        // Only ever fired for this instance's own open (or delete, which is never called).
        this.on('blocked', () => {
            if (this.#run !== null && !this.#isNewer()) this.status.set('blocked')
        })
    }

    /**
     * The database, open. Every storage call starts here. One run at a time: calls made while an open
     * runs share it.
     * 1. `newer`: rejects with StorageNewer.
     * 2. Open: answers it.
     * 3. Reads the installed version. Newer than this build: `newer`, and rejects; Dexie has not
     *    touched the database (F13).
     * 4. A database that exists at a lower version would have its version changed by the open: waits
     *    for no other tab of the App to be open first (F12), then reads the version again.
     * 5. Dexie's open. A failure for any reason but StorageNewer (the installed version unknown
     *    included) is `failed`, and every caller waits for `retry()` (R17). A VersionError after
     *    which the installed version reads newer than this build is `newer`: a newer build's
     *    upgrade came between step 4 and the open.
     */
    opened(): Promise<this> {
        if (this.#isNewer()) return Promise.reject(new StorageNewer())
        if (this.#run !== null) return this.#run
        if (this.isOpen()) return Promise.resolve(this)
        const run = this.#openRun()
        this.#run = run
        const forget = () => {
            if (this.#run === run) this.#run = null
        }
        run.then(forget, forget)
        return run
    }

    /**
     * Try again: opens again when the running open has failed, and answers true; answers false, and
     * does nothing, otherwise.
     */
    retry(): boolean {
        const tryAgain = this.#tryAgain
        if (tryAgain === null) return false
        this.#tryAgain = null
        tryAgain()
        return true
    }

    /**
     * Runs `work` on the open database. When it fails because the database was closed under it (F15:
     * the back/forward cache, a suspended tab), it waits for `opened()` again and runs `work` once
     * more: each storage call is one transaction, so running it again is safe. Rejects with
     * StorageNewer once the database is `newer`, and otherwise with `work`'s own error.
     */
    async call<T>(work: (db: this) => Promise<T>): Promise<T> {
        const db = await this.opened()
        try {
            return await work(db)
        } catch (error) {
            if (this.#isNewer() || !isDatabaseClosed(error)) throw this.#newerOr(error)
        }
        const again = await this.opened()
        try {
            return await work(again)
        } catch (error) {
            throw this.#newerOr(error)
        }
    }

    #isNewer(): boolean {
        return this.status.state === 'newer'
    }

    /** `newer`, for good. Callers waiting on a failed open are let go, to be rejected. */
    #becomeNewer() {
        this.status.set('newer')
        this.retry()
    }

    #newerOr(error: unknown): unknown {
        if (!this.#isNewer()) return error
        return error instanceof StorageNewer ? error : new StorageNewer(undefined, {cause: error})
    }

    #snapshot(): Snapshot {
        return {state: this.status.state, failure: this.status.failure, progress: this.status.progress}
    }

    #restore(before: Snapshot) {
        this.status.set(before.state, {failure: before.failure, progress: before.progress})
    }

    async #openRun(): Promise<this> {
        const before = this.#snapshot()
        for (;;) {
            try {
                await this.#openOnce(before)
            } catch (error) {
                if (this.#isNewer() || error instanceof StorageNewer) {
                    this.#becomeNewer()
                    throw error instanceof StorageNewer ? error : new StorageNewer(undefined, {cause: error})
                }
                this.status.set('failed', {failure: error})
                await new Promise<void>(resolve => {
                    this.#tryAgain = resolve
                })
                if (this.#isNewer()) throw new StorageNewer()
                this.#restore(before)
                continue
            }
            if (this.#isNewer()) throw new StorageNewer()
            if (OPENING_STATES.includes(this.status.state)) this.#restore(before)
            return this
        }
    }

    async #openOnce(before: Snapshot): Promise<void> {
        for (;;) {
            const installed = await this.#installedVersion(this.name)
            if (installed !== undefined && isNewerThanThisBuild(installed)) {
                this.#becomeNewer()
                throw new StorageNewer()
            }
            // A database that does not exist yet has no other tab holding it: no wait.
            if (installed === undefined || installed >= VERSION * 10) break
            let waited = false
            await this.#waitForOtherTabs(() => {
                waited = true
                if (!this.#isNewer()) this.status.set('waiting')
            })
            if (!waited) break
            if (this.status.state === 'waiting') this.#restore(before)
            // Another tab may have changed the database while this one waited.
        }
        if (this.#isNewer()) throw new StorageNewer()
        try {
            await this.open()
        } catch (error) {
            // A newer build raised the version after the read above (another tab's upgrade in that
            // moment): the open asked for a lower version than the one now installed.
            if (isVersionError(error) && await this.#installedIsNewer()) {
                this.#becomeNewer()
                throw new StorageNewer(undefined, {cause: error})
            }
            throw error
        }
    }

    /** Whether the installed version is now newer than this build; false when it cannot be read. */
    async #installedIsNewer(): Promise<boolean> {
        try {
            const installed = await this.#installedVersion(this.name)
            return installed !== undefined && isNewerThanThisBuild(installed)
        } catch {
            // unknown: the open stays a failed one, with its own error
            return false
        }
    }
}
