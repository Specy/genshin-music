// The storage interfaces of songStorage.ts over the App's database through Dexie (appDatabase.ts):
// each song is two records, its details (`songDetails`, what lists read) and its notes
// (`songNotes`), and folders and themes are envelopes in `folderRecords` and `themeRecords` (plan:
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, "Target shape" and task
// 2.2). It holds players' songs: read the plan's task before changing anything here. It passes the
// same contract as phase 1's zangoStorage.ts, now under test/zango/ (test/storageContract.ts), and
// behaves like it call for call where the plan does not say otherwise
// (test/storageDifferential.test.ts).
//
// WAITING (R17). Every song method waits for the move from the v4 stores to be done
// (MoveFromV4.moved()), every folder and theme method for its step A only; then it runs inside
// `db.call()`, which opens the database and reopens it when it was closed under the call (F15).
// Neither ever rejects for a failure of the open or of the move: they wait for Try again
// (`retry()`). A call rejects only for an error of its own, or with StorageNewer. A missing or empty
// id is answered at once, before anything is waited for or read (F16: Dexie refuses one).
//
// WHO SETS THE STATE: never this file. The guard of appDatabase.ts and the move set `status`.
//
// TRANSACTIONS (R3, F6). Each read or write is one Dexie transaction, and its body awaits Dexie
// calls only. What is worked out from the song (`split`, the game) is worked out before it; what
// needs the stored record (the order, `keepLibrary`) is worked out inside it, synchronously.
// `each` is not one transaction: it reads the ids first, then each song in a call of its own.
//
// DELETION (R18). `remove` and `clear` delete in one transaction that touches the song stores (or
// the one folder or theme store) and nothing else. Removing what was deleted from the v4 copy
// (`fromCopyToo`, `copyToo`, D2) is done around it by `Core.deleting`, with the steps of
// copyRemoval.ts: the intent is noted before (a failure there does not stop the deletion), the
// copy is dealt with after, not awaited by the caller, and a failure of either is logged and told
// (`copyFailed`), never reported as a failed deletion. At every start, once the move is done, what
// is still listed is gone through again (`startPass`), but for what a deletion of this page load
// noted and has not settled yet (`#inFlight`), and `purged()` answers once all of it has settled.
// No deletion ever waits for that pass (R18).
//
// INTEGRITY AND THE V4 COPY (tasks 2.5 and 2.6). The start's pass runs the integrity check
// (integrity.ts) after step 5. It only reports; the library keeps its last answer (`integrity.last`) and
// tells `integrity` when it found anything. `copy` reads the v4 copy, restores from it and makes the
// file of it (legacyCopy.ts); `copy.summary()` and `copy.pieces()` do not wait for the move, and
// read raw once an open has failed.
//
// R4: only files of this folder import dexie. R7: the game and the known games are passed in;
// nothing here knows the build, and nothing branches on a game's id.
import type {Table} from "dexie"
import {AppDatabase, type AppDatabaseOptions} from "./appDatabase"
import {MoveFromV4, type MoveEvent, type MoveOptions} from "./moveFromV4"
import {
    join,
    newId,
    NOTE_FIELDS,
    split,
    type DerivedFields,
    type FolderRecord,
    type LightSong,
    type SongDetailsRecord,
    type SongNotesRecord,
    type StoredFields,
    type ThemeRecord,
    type WholeSong,
} from "./songRecords"
import {SongDamaged, StorageNewer} from "./songStorage"
import {
    copyLeft,
    emptyCopy,
    hasWork,
    keysOf,
    LISTS,
    noteClearing,
    noteRemoval,
    readCopyLists,
    removeFromCopy,
    retryRemoval,
    skippedCarriers,
    skippedCarrying,
    type InFlight,
    type ListName,
} from "./copyRemoval"
import {copyV4Locales, type LocaleDatabase, type LocaleRecord} from "./localeDatabase"
import {checkIntegrity, IntegrityKeeper, orphanNotes, type IntegrityReport} from "./integrity"
import {
    copyPieces,
    copySummary,
    restoreDamaged,
    restoreSkipped,
    type LegacyCopy,
    type Restored,
} from "./legacyCopy"
import type {
    ClearOptions,
    Id,
    Library,
    LibraryOptions,
    PutOptions,
    RemoveOptions,
    SongInfo,
    SongStorage,
    ValueStorage,
} from "./songStorage"
import type {SerializedSong} from "../../Songs/Song.svelte"
import type {SerializedFolder} from "../../Folder"
import type {SerializedTheme} from "../../theme/ThemeProvider.svelte"
import {readSongLibrary, sameSongLibrary} from "../../Songs/songLibrary"
import {storedSongType} from "../../Songs/songType"

/** The three lists a library keeps. */
export type {ListName}

/** A step of the removal from the v4 copy (copyRemoval.ts): 2, 4, or the start's 5. */
export type CopyStep = "note" | "remove" | "retry"

/**
 * What a library tells, for telemetry (task 2.8 wires it; nothing here imports telemetry):
 * - the move's own events (MoveEvent), as the move tells them;
 * - `invalidOrder`: a list was read with `records` records whose `order` is not a finite number.
 *   They are listed all the same, last (F16). Told when such records are first seen in this page
 *   load, and again only if their count changes.
 * - `copyFailed`: a step of the removal from the v4 copy failed for `list` (null when the start's
 *   pass could not read what is listed), with the error's name. The deletion itself is not
 *   concerned: it happened, or failed on its own. Told for each failure.
 * - `copyUnremoved`: after this start's step 5, `records` v4 keys are still listed to be removed
 *   from the copy, and `stores` v4 stores still flagged to be emptied (telemetry's
 *   `app.storage.copy.unremoved`). Told once per page load, only when either is above zero, and
 *   not at all when what is left cannot be read.
 * - `integrity`: the start's integrity check found `damaged` songs (details with no notes) or
 *   `orphanNotes` (notes with no details): telemetry's `app.storage.integrity`. Told once per page
 *   load, by the start's check only, when either is above zero; a check run again (a restore) does
 *   not tell.
 * - `restored`: one song was restored from the v4 copy, damaged or skipped (`app.storage.restore`).
 */
export type LibraryEvent =
    | MoveEvent
    | {type: "invalidOrder", list: ListName, records: number}
    | {type: "copyFailed", step: CopyStep, list: ListName | null, name: string}
    | {type: "copyUnremoved", records: number, stores: number}
    | {type: "integrity", damaged: number, orphanNotes: number}
    | {type: "restored", from: "damaged" | "skipped"}

/** The integrity check of a library's songs (integrity.ts): it only reports. */
export type LibraryIntegrity = {
    /** The last answer in this page load (the start's check, or one run since); null before the first. */
    readonly last: IntegrityReport | null
    /** Runs the check again, once the move is done, and answers it (it is then `last`). */
    check(): Promise<IntegrityReport>
    /** Calls `listener` with every later answer; the function it answers stops that. */
    watch(listener: (report: IntegrityReport) => void): () => void
    /** The notes records with no details, as they are, one at a time (for a download). Waits for the move. */
    orphanNotes(): AsyncGenerator<SongNotesRecord>
}

/**
 * LibraryOptions, and for tests: what AppDatabase takes (the IndexedDB to open, the installed
 * version's reader, the wait for other tabs) and the move's `beforeStep`, passed through as they
 * are; `onEvent`, the one listener for everything telemetry wants; `locales`, the locale database
 * the start's pass copies the v4 locales into (copyV4Locales; none, no copy); and three seams for
 * tests, each awaited outside any transaction (a test stops a page load there by never resolving
 * it): `beforeCopyRemoval`, before each step 4; `afterCopyNoted`, after a deletion's step 2 and
 * before the deletion itself (step 3); `beforeCopyPass`, before the start's pass reads anything.
 */
export type DexieLibraryOptions = LibraryOptions
    & Omit<AppDatabaseOptions, "appBase">
    & Pick<MoveOptions, "beforeStep">
    & {
        onEvent?: (event: LibraryEvent) => void
        locales?: LocaleDatabase<LocaleRecord>
        beforeCopyRemoval?: () => void | Promise<void>
        afterCopyNoted?: () => void | Promise<void>
        beforeCopyPass?: () => void | Promise<void>
    }

/** A library over Dexie, with what the App's start (task 2.11), later tasks and tests need. */
export type DexieLibrary = Library & {
    readonly db: AppDatabase
    readonly move: MoveFromV4
    /**
     * Opens the database and starts the move, without waiting for a storage call; once the move is
     * done, the start's pass (step 5 of the removal from the copy, then the copy of the v4 locales).
     */
    start(): void
    /** Try again: true when the open or the move had failed and runs again. */
    retry(): boolean
    /**
     * Resolves once every step after a deletion (removal from the copy), and the start's pass once
     * it was started, have settled: so it waits for the move too. Never rejects. For tests, and for
     * sign-out's own "done".
     */
    purged(): Promise<void>
    /** Closes the database (for tests). A later call opens it again; steps not yet begun are left. */
    close(): void
    /** The integrity check (task 2.5). */
    readonly integrity: LibraryIntegrity
    /** The v4 copy: what the backup page shows, the restores, and the file (task 2.6). */
    readonly copy: LegacyCopy
}

// --- Small rules ---------------------------------------------------------------------------------

/** An id a record can be stored and found under. Anything else is "no such item" (F16). */
function usableId(id: unknown): id is string {
    return typeof id === "string" && id !== ""
}

function refuseLight(song: unknown, method: string) {
    if (typeof song !== "object" || song === null) throw new TypeError(`${method}: not a song`)
    if ("_light" in song) {
        throw new TypeError(`${method}: a light song has no notes; change its light fields with patch`)
    }
}

function isThenable(value: unknown): boolean {
    return (typeof value === "object" || typeof value === "function")
        && value !== null
        && typeof (value as {then?: unknown}).then === "function"
}

/** The value without `_id`: zangodb's key, never part of a song, folder or theme (as zangoStorage.ts). */
function withoutKey<T>(value: T): T {
    const {_id, ...rest} = value as Record<string, unknown>
    return rest as T
}

function compareIds(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0
}

/**
 * The records in list order: by `order`, then by id. A record whose `order` is not a finite number
 * is still listed, after every other, by id (F16: the index would leave it out), and counted.
 */
function inListOrder<R extends {id: string, order: number}>(records: R[]): {sorted: R[], invalid: number} {
    let invalid = 0
    for (const record of records) if (!Number.isFinite(record.order)) invalid++
    const sorted = [...records].sort((a, b) => {
        const aValid = Number.isFinite(a.order)
        const bValid = Number.isFinite(b.order)
        if (aValid !== bValid) return aValid ? -1 : 1
        if (aValid && a.order !== b.order) return a.order - b.order
        return compareIds(a.id, b.id)
    })
    return {sorted, invalid}
}

/**
 * The place of a record that is not stored yet: `max(Date.now(), highest + 1)`, the highest read
 * through the index inside the caller's transaction. Only a finite order counts as the highest: an
 * `order` of Infinity is a valid index key, and must not make every later one Infinity too.
 */
async function nextOrder(table: Table<{order: number}, string>): Promise<number> {
    const highest = await table.where("order").below(Infinity).lastKey() as number | undefined
    const order = Math.max(Date.now(), (highest ?? 0) + 1)
    if (!Number.isFinite(order)) throw new Error("The next place in the list is not a finite number")
    return order
}

/** The place a stored record keeps: its own, unless it has none that is valid. */
async function keptOrder(table: Table<{order: number}, string>, stored: {order: number} | undefined): Promise<number> {
    return stored !== undefined && Number.isFinite(stored.order) ? stored.order : nextOrder(table)
}

/** `stored` as handed out: a copy, with each field a record written by hand may lack. */
function storedOf(record: SongDetailsRecord): StoredFields {
    const stored: Partial<StoredFields> = record.stored ?? {}
    return {createdAt: null, writtenAt: null, revision: 0, fromV4: null, ...stored}
}

function derivedOf(record: SongDetailsRecord): DerivedFields {
    const derived: Partial<DerivedFields> = record.derived ?? {}
    return {version: 0, ...derived}
}

/** `stored` after a write of a stored song: `createdAt` and `fromV4` kept, `revision` raised. */
function rewritten(record: SongDetailsRecord, now: number): StoredFields {
    const stored = storedOf(record)
    const revision = Number.isFinite(stored.revision) ? stored.revision : 0
    return {createdAt: stored.createdAt, writtenAt: now, revision: revision + 1, fromV4: stored.fromV4}
}

function created(now: number): StoredFields {
    return {createdAt: now, writtenAt: now, revision: 1, fromV4: null}
}

/**
 * A song as zangoStorage.ts lists it (allInfo, each): a missing `folderId` is null and a missing
 * `type` is what Song.getSongType reads, in memory only. The move wrote both on every moved song;
 * this keeps a song written without them listed as the zangodb build listed it.
 */
function asListed<T extends Record<string, unknown>>(song: T): T {
    const listed: Record<string, unknown> = {...song}
    if (listed.folderId === undefined) listed.folderId = null
    if (!listed.type) listed.type = storedSongType(listed)
    return listed as T
}

/** A note field the answer of `patch`'s `change` has, or undefined. */
function noteFieldOf(value: object): string | undefined {
    return NOTE_FIELDS.find(field => field in value)
}

// --- The library's shared parts -------------------------------------------------------------------

/**
 * What a deletion asks of the v4 copy: null for nothing; otherwise the list, and either `keys`,
 * which reads the `fromV4` keys of what will be deleted (step 1), or `all`, for a store emptied
 * with `copyToo`. With `keys`, `skipped` reads at step 1 too the keys of the songs the move skipped
 * that carry the deleted song's id (copyRemoval.ts skippedCarrying): removed from the copy with it.
 */
type FromCopy =
    | {list: ListName, keys: () => Promise<IDBValidKey[]>, skipped?: () => Promise<IDBValidKey[]>}
    | {list: ListName, all: true}
    | null

/** What the library does around its deletions, apart from them. */
type CopyOptions = Pick<DexieLibraryOptions, "locales" | "beforeCopyRemoval" | "afterCopyNoted" | "beforeCopyPass">

function nameOf(error: unknown): string {
    const name = typeof error === "object" && error !== null ? (error as {name?: unknown}).name : undefined
    return typeof name === "string" ? name : "unknown"
}

class Core {
    readonly #told = new Map<ListName, number>()
    /** The integrity check's last answer. */
    readonly integrity = new IntegrityKeeper()
    /** The steps after deletions, and the start's pass, not settled yet: what `purged()` waits for. */
    readonly #pending = new Set<Promise<void>>()
    /** Per list, what each deletion of this page load noted for the copy and has not settled (#inFlight). */
    readonly #noted = new Map<ListName, Set<{keys: IDBValidKey[], clearing: boolean}>>()
    #passStarted = false
    #closed = false

    constructor(
        readonly db: AppDatabase,
        readonly move: MoveFromV4,
        readonly game: string,
        readonly knownGames: ReadonlySet<string>,
        readonly emit: (event: LibraryEvent) => void,
        readonly copy: CopyOptions = {}
    ) {
    }

    /** Runs `work` once the songs have been moved (R17). */
    async songs<T>(work: (db: AppDatabase) => Promise<T>): Promise<T> {
        this.#closed = false
        this.startPass()
        await this.move.moved()
        return this.db.call(work)
    }

    /** Runs `work` once the folders and themes have been moved (step A). */
    async values<T>(work: (db: AppDatabase) => Promise<T>): Promise<T> {
        this.#closed = false
        this.startPass()
        await this.move.foldersAndThemesMoved()
        return this.db.call(work)
    }

    /** Runs `work` once the list's own part of the move is done. */
    #forList<T>(list: ListName, work: (db: AppDatabase) => Promise<T>): Promise<T> {
        return list === "songs" ? this.songs(work) : this.values(work)
    }

    /** The song's `data.appName` when it is a known game, otherwise null. */
    appGameOf(song: Record<string, unknown>): string | null {
        const data = song.data
        const appName = typeof data === "object" && data !== null ? (data as {appName?: unknown}).appName : undefined
        return typeof appName === "string" && this.knownGames.has(appName) ? appName : null
    }

    /** A record's `game`; null for no record, or one written by hand with none. */
    gameOf(record: {game?: unknown} | undefined): string | null {
        return typeof record?.game === "string" ? record.game : null
    }

    /** Tells of records listed with an invalid order, once per count per page load. */
    countInvalid(list: ListName, records: number) {
        if (records === 0 || this.#told.get(list) === records) return
        this.#told.set(list, records)
        this.emit({type: "invalidOrder", list, records})
    }

    /**
     * Runs a deletion, and removes from the v4 copy what it asks (plan task 2.2, "Removing from the
     * v4 copy", steps 1 to 4; D2, R18). `deletion` is one transaction over the library's own stores
     * and nothing else; it answers the `fromV4` keys of the records it deleted (read inside it, so
     * that step 4 removes what was really deleted), or none when nothing is asked of the copy.
     * - Step 2, the intent, in a transaction of its own: if it (or step 1's read) fails, it is
     *   logged and told, and the deletion goes on.
     * - Step 3, the deletion: its failure is the caller's, as without the option. Once it has
     *   committed, this resolves.
     * - Step 4, after it, not awaited: `purged()` waits for it. Its failure is logged and told; the
     *   start's pass tries again what is still listed.
     */
    async deleting(fromCopy: FromCopy, deletion: () => Promise<readonly IDBValidKey[]>): Promise<void> {
        if (fromCopy === null) {
            await deletion()
            return
        }
        const {list} = fromCopy
        // What this deletion notes is in flight from before step 2 until its step 4 has settled (or
        // the deletion failed): the start's step 5 leaves it listed meanwhile (InFlight).
        let settle = () => {}
        // The skipped songs that carry the deleted song's id: not in the library, so the deletion
        // cannot answer them; removed from the copy at step 4 all the same.
        let skipped: IDBValidKey[] = []
        try {
            if ("all" in fromCopy) {
                settle = this.#inFlight(list, "all")
                await this.#forList(list, db => noteClearing(db, list))
            } else {
                const keys = await fromCopy.keys()
                const carried = fromCopy.skipped === undefined ? [] : await fromCopy.skipped()
                const noted = [...keys, ...carried]
                // a song made after the move: nothing in the copy, nothing written to `meta`
                if (noted.length > 0) {
                    settle = this.#inFlight(list, noted)
                    await this.#forList(list, db => noteRemoval(db, list, noted))
                    skipped = carried
                }
            }
        } catch (error) {
            this.#copyFailed("note", list, error)
        }
        let deleted: readonly IDBValidKey[]
        try {
            await this.copy.afterCopyNoted?.()
            deleted = await deletion()
        } catch (error) {
            settle()
            throw error
        }
        if ("all" in fromCopy) this.#track(this.#removeFromCopy(list, db => emptyCopy(db, list)).then(settle))
        else if (deleted.length > 0 || skipped.length > 0) {
            this.#track(this.#removeFromCopy(list, db => removeFromCopy(db, list, deleted, skipped)).then(() => {
                if (skipped.length > 0) this.forgetSkipped()
                settle()
            }))
        } else settle()
    }

    /**
     * Marks `keys` of `list` (or, with "all", the flag to empty its v4 store) as noted by a deletion
     * of this page load that has not settled; answers what unmarks them, once, however often called.
     * A key noted by two deletions at once stays marked until both have settled.
     */
    #inFlight(list: ListName, keys: readonly IDBValidKey[] | "all"): () => void {
        const entry = {keys: keys === "all" ? [] : [...keys], clearing: keys === "all"}
        let marked = this.#noted.get(list)
        if (marked === undefined) this.#noted.set(list, marked = new Set())
        marked.add(entry)
        return () => {
            marked.delete(entry)
        }
    }

    /** What deletions of this page load have noted for `list` and not settled (copyRemoval.ts InFlight). */
    #inFlightOf(list: ListName): InFlight {
        const entries = [...this.#noted.get(list) ?? []]
        return {keys: entries.flatMap(entry => entry.keys), clearing: entries.some(entry => entry.clearing)}
    }

    /** Step 4: one transaction, after `beforeCopyRemoval`. Never rejects. */
    async #removeFromCopy(list: ListName, work: (db: AppDatabase) => Promise<void>): Promise<void> {
        try {
            await this.copy.beforeCopyRemoval?.()
            if (this.#closed) return
            await this.db.call(work)
        } catch (error) {
            this.#copyFailed("remove", list, error)
        }
    }

    #copyFailed(step: CopyStep, list: ListName | null, error: unknown) {
        // a newer build has the database: nothing more is written, and that is no failure of the copy
        if (error instanceof StorageNewer) return
        console.error(`Removing from the v4 copy (${list}, step ${step}) failed; the deletion is not concerned`, error)
        this.emit({type: "copyFailed", step, list, name: nameOf(error)})
    }

    /** Keeps `work` for `purged()`. */
    #track(work: Promise<void>) {
        const settled = work.then(() => {}, error => console.error(error))
        this.#pending.add(settled)
        void settled.then(() => this.#pending.delete(settled))
    }

    /** Resolves once nothing tracked is pending any more, what was tracked meanwhile included. */
    async purged(): Promise<void> {
        while (this.#pending.size > 0) await Promise.all([...this.#pending])
    }

    /**
     * The start's pass, once per page load, after the move is done (never before: the move reads the
     * v4 stores, and step 5 would remove a v4 record whose song is not copied yet): step 5 for each
     * list, `copyUnremoved` when something is left, the integrity check, then the copy of the v4
     * locales.
     */
    startPass() {
        if (this.#passStarted) return
        this.#passStarted = true
        this.#track(this.move.moved().then(() => this.#pass(), error => {
            if (!(error instanceof StorageNewer)) console.error(error)
        }))
    }

    async #pass(): Promise<void> {
        if (this.#closed) return
        await this.copy.beforeCopyPass?.()
        if (this.#closed) return
        const lists = await this.db.call(readCopyLists).catch(error => {
            this.#copyFailed("retry", null, error)
            return null
        })
        if (lists !== null && LISTS.some(list => hasWork(lists, list))) {
            for (const list of LISTS) {
                if (!hasWork(lists, list) || this.#closed) continue
                try {
                    const retried = await this.db.call(db => retryRemoval(db, list, () => this.#inFlightOf(list)))
                    // A key it removed may have been a skipped song's, taken off that list.
                    if (list === "songs" && retried.removed > 0) this.forgetSkipped()
                } catch (error) {
                    this.#copyFailed("retry", list, error)
                }
            }
            try {
                const left = await this.db.call(db => copyLeft(db, list => this.#inFlightOf(list)))
                if (left.records > 0 || left.stores > 0) this.emit({type: "copyUnremoved", ...left})
            } catch (error) {
                console.error("What is left to remove from the v4 copy could not be read", error)
            }
        }
        // After step 5, not before: step 5 reads what is listed first, as it did before this check
        // was added, so that a deletion made meanwhile is not half seen by it.
        if (this.#closed) return
        await this.#checkAtStart()
        const locales = this.copy.locales
        if (locales === undefined || this.#closed) return
        try {
            await copyV4Locales(this.db, locales)
        } catch (error) {
            console.error("The v4 locales were not copied; the next start tries again", error)
        }
    }

    /** The start's integrity check: kept as the last answer, and told when it found anything. Never rejects. */
    async #checkAtStart(): Promise<void> {
        try {
            const report = await this.db.call(checkIntegrity)
            this.integrity.set(report)
            if (report.damaged.length > 0 || report.orphanNotes > 0) {
                this.emit({type: "integrity", damaged: report.damaged.length, orphanNotes: report.orphanNotes})
            }
        } catch (error) {
            if (!(error instanceof StorageNewer)) console.error("The integrity check failed", error)
        }
    }

    /** The integrity check run again, once the move is done; kept as the last answer, not told. */
    async checkIntegrity(): Promise<IntegrityReport> {
        const report = await this.songs(checkIntegrity)
        this.integrity.set(report)
        return report
    }

    #skippedIds: Promise<ReadonlySet<string>> | null = null

    /**
     * The ids the songs the move skipped carry, while they are listed as skipped: read once, once the
     * move is done, and again after a restore of one or a removal of one from the copy.
     */
    skippedIds(): Promise<ReadonlySet<string>> {
        if (this.#skippedIds === null) {
            const read = this.songs(skippedCarriers).then(carriers =>
                new Set(carriers.flatMap(carrier => carrier.id === null ? [] : [carrier.id])))
            this.#skippedIds = read
            read.catch(() => {
                if (this.#skippedIds === read) this.#skippedIds = null
            })
        }
        return this.#skippedIds
    }

    /** What skippedIds read may have changed: it reads again at the next call. */
    forgetSkipped() {
        this.#skippedIds = null
    }

    /** The library was closed: steps not yet begun are left, until a later call opens it again. */
    close() {
        this.#closed = true
    }
}

// --- Songs ---------------------------------------------------------------------------------------

class DexieSongStorage implements SongStorage {
    constructor(private readonly core: Core) {
    }

    #infoOf(record: SongDetailsRecord, listed: boolean): SongInfo {
        // A stray `_light` on a stored record is never handed out (put and patch never store one).
        const {_light, ...song} = record.song as Record<string, unknown>
        return {
            game: this.core.gameOf(record) ?? this.core.game,
            song: {...(listed ? asListed(song) : song), _light: true} as unknown as LightSong,
            stored: storedOf(record),
            derived: derivedOf(record),
        }
    }

    /** Both records of `id`, read in one transaction: the song, null, or SongDamaged. */
    async #whole(db: AppDatabase, id: string): Promise<SerializedSong | null> {
        const [details, notes] = await db.transaction("r", db.songDetails, db.songNotes, async () => {
            const found = await db.songDetails.get(id)
            if (found === undefined) return [undefined, undefined] as const
            return [found, await db.songNotes.get(id)] as const
        })
        if (details === undefined) return null
        if (notes === undefined) throw new SongDamaged(id)
        const {_light, ...song} = details.song as Record<string, unknown>
        return join(song as SongDetailsRecord["song"], notes.fields)
    }

    async get(id: Id): Promise<SerializedSong | null> {
        if (!usableId(id)) return null
        return this.core.songs(db => this.#whole(db, id))
    }

    async info(id: Id): Promise<SongInfo | null> {
        if (!usableId(id)) return null
        const record = await this.core.songs(db => db.songDetails.get(id))
        return record === undefined ? null : this.#infoOf(record, false)
    }

    async allInfo(): Promise<SongInfo[]> {
        const records = await this.core.songs(db => db.songDetails.toArray())
        const {sorted, invalid} = inListOrder(records)
        this.core.countInvalid("songs", invalid)
        return sorted.map(record => this.#infoOf(record, true))
    }

    async add(song: WholeSong): Promise<string> {
        refuseLight(song, "add")
        // Made before the transaction, so that a repeat of it (db.call after a close) writes the same song.
        const id = newId()
        const parts = split({...withoutKey(song), id} as WholeSong & {id: string})
        const game = this.core.appGameOf(parts.song) ?? this.core.game
        await this.core.songs(db => db.transaction("rw", db.songDetails, db.songNotes, async () => {
            if (await db.songDetails.get(id) !== undefined) throw new Error("add: the new id is taken")
            const order = await nextOrder(db.songDetails)
            const now = Date.now()
            await db.songDetails.put({id, order, game, song: parts.song, stored: created(now), derived: {version: 0}})
            await db.songNotes.put({id, fields: parts.fields})
        }))
        return id
    }

    async put(song: WholeSong & {id: string}, options: PutOptions = {}): Promise<boolean> {
        refuseLight(song, "put")
        if (!usableId(song.id)) throw new TypeError("put: a song with no id; add it instead")
        const id = song.id
        const parts = split(withoutKey(song))
        const appGame = this.core.appGameOf(parts.song)
        return this.core.songs(db => db.transaction("rw", db.songDetails, db.songNotes, async () => {
            const stored = await db.songDetails.get(id)
            if (stored === undefined && options.onlyIfStored) return false
            let light = parts.song
            if (stored !== undefined && options.keepLibrary) {
                // As an editor's save always did (SongService.updateEditedSong, zangoStorage.ts): a
                // save that remembers the same of the Song Library is written as it is; otherwise the
                // stored song's memory, read as the App reads it, replaces the save's, maybe with none.
                const library = readSongLibrary(stored.song.library)
                if (!sameSongLibrary(readSongLibrary(light.library), library)) light = {...light, library}
            }
            const order = await keptOrder(db.songDetails, stored)
            const now = Date.now()
            await db.songDetails.put({
                id,
                order,
                game: appGame ?? this.core.gameOf(stored) ?? this.core.game,
                song: light,
                stored: stored === undefined ? created(now) : rewritten(stored, now),
                derived: {version: 0},
            })
            await db.songNotes.put({id, fields: parts.fields})
            return true
        }))
    }

    // `change` runs inside the transaction, between the read and the write: it must be synchronous
    // (F6), and is checked before anything is written. Run again if db.call repeats the transaction.
    async patch(id: Id, change: (song: LightSong) => LightSong | undefined): Promise<boolean> {
        if (!usableId(id)) return false
        return this.core.songs(db => db.transaction("rw", db.songDetails, async () => {
            const stored = await db.songDetails.get(id)
            if (stored === undefined) return false
            const {_light: _stray, ...light} = stored.song as Record<string, unknown>
            const answer: unknown = change({...light, _light: true} as unknown as LightSong)
            if (answer === undefined) return true
            if (isThenable(answer)) throw new TypeError("patch: change must answer synchronously")
            if (typeof answer !== "object" || answer === null) throw new TypeError("patch: change must answer a song")
            const changed = answer as Record<string, unknown>
            if (changed.id !== id) throw new TypeError("patch: change must not change the song's id")
            const noteField = noteFieldOf(changed)
            if (noteField !== undefined) throw new TypeError(`patch: change must not write the notes (${noteField})`)
            if ("_id" in changed) throw new TypeError("patch: change must not write the record's key")
            const {_light, ...next} = changed
            await db.songDetails.put({
                ...stored,
                song: next as SongDetailsRecord["song"],
                stored: rewritten(stored, Date.now()),
                // `derived` is a cache of facts about the song at one revision, and some will come
                // from the light fields a patch changes (the name, the format): every write resets
                // it, as `put` does, and the refresher (phase 5) works it out again.
                derived: {version: 0},
            })
            return true
        }))
    }

    async remove(id: Id, options: RemoveOptions = {}): Promise<void> {
        if (!usableId(id)) return
        const fromCopyToo = options.fromCopyToo === true
        const fromCopy: FromCopy = fromCopyToo
            ? {
                list: "songs",
                keys: async () => keysOf((await this.core.songs(db => db.songDetails.get(id)))?.stored?.fromV4),
                skipped: () => this.core.songs(db => skippedCarrying(db, id)),
            }
            : null
        await this.core.deleting(fromCopy, () => this.core.songs(db =>
            db.transaction("rw", db.songDetails, db.songNotes, async () => {
                const details = fromCopyToo ? await db.songDetails.get(id) : undefined
                await db.songDetails.delete(id)
                await db.songNotes.delete(id)
                return keysOf(details?.stored?.fromV4)
            })))
    }

    async clear(options: ClearOptions = {}): Promise<void> {
        const fromCopy: FromCopy = options.copyToo ? {list: "songs", all: true} : null
        await this.core.deleting(fromCopy, () => this.core.songs(db =>
            db.transaction("rw", db.songDetails, db.songNotes, async () => {
                await db.songDetails.clear()
                await db.songNotes.clear()
                return []
            })))
    }

    async each(visit: (song: SerializedSong) => void | Promise<void>): Promise<{damaged: string[]}> {
        const records = await this.core.songs(db => db.songDetails.toArray())
        const ids = inListOrder(records).sorted.map(record => record.id)
        const damaged: string[] = []
        for (const id of ids) {
            let song: SerializedSong | null
            try {
                // one call per song: a close under it repeats this read, never the visit
                song = await this.core.songs(db => this.#whole(db, id))
            } catch (error) {
                if (!(error instanceof SongDamaged)) throw error
                damaged.push(id)
                continue
            }
            // removed since the ids were read
            if (song === null) continue
            await visit(asListed(song as unknown as Record<string, unknown>) as unknown as SerializedSong)
        }
        return {damaged}
    }
}

// --- Folders and themes --------------------------------------------------------------------------

type Envelope = {id: string, order: number, game: string, fromV4: IDBValidKey | null}

/**
 * Folders and themes in their envelopes. The value is handed in and out as it is, without `_id`;
 * inside the envelope its own `id` is always the envelope's.
 */
class DexieValueStorage<T extends {id: string | null}, R extends Envelope> implements ValueStorage<T> {
    constructor(
        private readonly core: Core,
        private readonly list: "folders" | "themes",
        private readonly table: (db: AppDatabase) => Table<R, string>,
        private readonly field: "folder" | "theme"
    ) {
    }

    #valueOf(record: R): T {
        const value = (record as unknown as Record<string, unknown>)[this.field]
        return {...withoutKey(value as T), id: record.id}
    }

    #envelope(id: string, order: number, game: string, fromV4: IDBValidKey | null, value: T): R {
        return {id, order, game, fromV4, [this.field]: {...withoutKey(value), id}} as unknown as R
    }

    async all(): Promise<T[]> {
        const records = await this.core.values(db => this.table(db).toArray())
        const {sorted, invalid} = inListOrder(records)
        this.core.countInvalid(this.list, invalid)
        return sorted.map(record => this.#valueOf(record))
    }

    async get(id: Id): Promise<T | null> {
        if (!usableId(id)) return null
        const record = await this.core.values(db => this.table(db).get(id))
        return record === undefined ? null : this.#valueOf(record)
    }

    async add(value: T): Promise<string> {
        if (typeof value !== "object" || value === null) throw new TypeError("add: not a value")
        const id = newId()
        await this.core.values(db => {
            const table = this.table(db)
            return db.transaction("rw", table, async () => {
                if (await table.get(id) !== undefined) throw new Error("add: the new id is taken")
                const order = await nextOrder(table as unknown as Table<{order: number}, string>)
                await table.put(this.#envelope(id, order, this.core.game, null, value))
            })
        })
        return id
    }

    async put(value: T): Promise<void> {
        if (typeof value !== "object" || value === null || !usableId(value.id)) {
            throw new TypeError("put: a value with no id; add it instead")
        }
        const id = value.id
        await this.core.values(db => {
            const table = this.table(db)
            return db.transaction("rw", table, async () => {
                const stored = await table.get(id)
                const order = await keptOrder(table as unknown as Table<{order: number}, string>, stored)
                const game = this.core.gameOf(stored) ?? this.core.game
                await table.put(this.#envelope(id, order, game, stored?.fromV4 ?? null, value))
            })
        })
    }

    async remove(id: Id, options: RemoveOptions = {}): Promise<void> {
        if (!usableId(id)) return
        const fromCopyToo = options.fromCopyToo === true
        const fromCopy: FromCopy = fromCopyToo
            ? {list: this.list, keys: async () => keysOf((await this.core.values(db => this.table(db).get(id)))?.fromV4)}
            : null
        await this.core.deleting(fromCopy, () => this.core.values(db => {
            const table = this.table(db)
            return db.transaction("rw", table, async () => {
                const stored = fromCopyToo ? await table.get(id) : undefined
                await table.delete(id)
                return keysOf(stored?.fromV4)
            })
        }))
    }

    async clear(options: ClearOptions = {}): Promise<void> {
        const fromCopy: FromCopy = options.copyToo ? {list: this.list, all: true} : null
        await this.core.deleting(fromCopy, () => this.core.values(db => {
            const table = this.table(db)
            return db.transaction("rw", table, async () => {
                await table.clear()
                return []
            })
        }))
    }
}

// --- The library ---------------------------------------------------------------------------------

/**
 * The library of the database `databaseName`, over one AppDatabase and one MoveFromV4. Nothing is
 * opened until `start()` or the first call. Two libraries of two names can be open at once.
 */
export function openDexieLibrary(databaseName: string, options: DexieLibraryOptions): DexieLibrary {
    const {game, knownGames, appBase, onEvent, beforeStep, indexedDB, IDBKeyRange, installedVersion, waitForOtherTabs, locales, beforeCopyRemoval, afterCopyNoted, beforeCopyPass} = options
    const db = new AppDatabase(databaseName, {indexedDB, IDBKeyRange, installedVersion, waitForOtherTabs, appBase})
    const emit = (event: LibraryEvent) => {
        try {
            onEvent?.(event)
        } catch (error) {
            // telemetry must never stop a storage call
            console.error(error)
        }
    }
    const move = new MoveFromV4(db, {game, knownGames, onEvent: emit, beforeStep})
    const core = new Core(db, move, game, new Set(knownGames), emit, {locales, beforeCopyRemoval, afterCopyNoted, beforeCopyPass})
    const restored = (answer: Restored, from: "damaged" | "skipped") => {
        if (answer.restored) emit({type: "restored", from})
        return answer
    }
    const integrity: LibraryIntegrity = {
        get last() {
            return core.integrity.last
        },
        check: () => core.checkIntegrity(),
        watch: listener => core.integrity.watch(listener),
        orphanNotes: () => orphanNotes(work => core.songs(work)),
    }
    const copy: LegacyCopy = {
        summary: () => copySummary(db, report => core.integrity.set(report)),
        pieces: () => copyPieces(db),
        restoreDamaged: async id => {
            if (!usableId(id)) return {restored: false, reason: "noSuchSong"}
            const answer = await core.songs(database => restoreDamaged(database, id))
            await core.checkIntegrity()
            return restored(answer, "damaged")
        },
        restoreSkipped: async (key, same) => {
            try {
                return restored(
                    await core.songs(database => restoreSkipped(database, key, {game, knownGames}, same)),
                    "skipped"
                )
            } finally {
                core.forgetSkipped()
            }
        },
        skippedIds: () => core.skippedIds(),
    }
    return {
        name: databaseName,
        game,
        songs: new DexieSongStorage(core),
        folders: new DexieValueStorage<SerializedFolder, FolderRecord>(core, "folders", database => database.folderRecords, "folder"),
        themes: new DexieValueStorage<SerializedTheme, ThemeRecord>(core, "themes", database => database.themeRecords, "theme"),
        status: db.status,
        db,
        move,
        start: () => {
            move.start()
            core.startPass()
        },
        retry: () => db.retry() || move.retry(),
        purged: () => core.purged(),
        close: () => {
            core.close()
            db.close()
        },
        integrity,
        copy,
    }
}
