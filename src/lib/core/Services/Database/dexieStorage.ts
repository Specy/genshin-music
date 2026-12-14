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
// KEEPING THE STORAGE. Every write the person makes (a song's add, put and patch, a folder's or a
// theme's add and put) asks the browser to keep the App's storage (keepStorage.ts), as phase 1's
// storage did: asked and not awaited, before the write waits for anything. A read, a deletion and
// the move ask nothing: the move runs at start, where nobody asked for a prompt
// (test/storageKeepAsk.test.ts).
//
// WHO SETS THE STATE: never this file. The guard of appDatabase.ts and the move set `status`.
//
// TRANSACTIONS (R3, F6). Each read or write is one Dexie transaction, and its body awaits Dexie
// calls only. What is worked out from the song (`split`, the game) is worked out before it; what
// needs the stored record (the order, `keepLibrary`) is worked out inside it, synchronously.
// `each` is not one transaction: it reads the ids first, then each song in a call of its own.
//
// DELETION. `remove` and `clear` delete in one transaction over the song stores (or the one folder
// or theme store). With `fromCopyToo` or `copyToo` (D2: what a sign-out, a deletion made on another
// device or "Delete all" removes must leave the v4 copy too), that same transaction takes the v4
// store as well, and deletes there the record the deleted one was moved from (its `fromV4`), or
// empties the store: both happen or neither does, and the copy never holds what a sign-out removed
// (D6 of docs/superpowers/plans/2026-12-11-local-song-storage-cuts.md, which replaced R18's
// separate, later steps). A song the move skipped and the account then gave back was moved from
// nothing: the v4 records of the skipped songs listed with its id (moveFromV4.ts, SkippedSong.id)
// are deleted in the same transaction, and taken off the move's `skipped` (takeSkippedSongsOf).
// This is the only place that writes or deletes in a v4 store (R1). A deletion by hand passes
// neither option and leaves the copy as it is.
//
// INTEGRITY AND THE V4 COPY (tasks 2.5 and 2.6). The start's pass, once the move is done, runs the
// integrity check (integrity.ts), then copies the v4 locales. The check only reports; the library keeps its last answer (`integrity.last`) and
// tells `integrity` when it found anything. A song whose notes a read finds unreadable (F23) is
// damaged too: `get` and `each` say so as for notes that are missing, and the library adds it to
// `integrity.last` until it reads whole again, is written whole (F24) or removed. Its id is kept in
// `meta` (integrity.ts, UNREADABLE_KEY) for later page loads, written after the read, never by it.
// The copy's summary reads those ids again and checks each (Core.freshReport): another tab may
// have found or restored a song since this page load read them. `copy` reads the v4 copy, restores from it and makes the
// file of it (legacyCopy.ts); `copy.summary()` and `copy.pieces()` do not wait for the move, and
// read raw once an open has failed.
//
// R4: only files of this folder import dexie. R7: the game and the known games are passed in;
// nothing here knows the build, and nothing branches on a game's id.
import type {Table} from "dexie"
import {AppDatabase, isUnreadable, type AppDatabaseOptions, type V4StoredRecord} from "./appDatabase"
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
import {copyV4Locales, type LocaleDatabase, type LocaleRecord} from "./localeDatabase"
import {
    changeStoredUnreadable,
    checkIntegrity,
    IntegrityKeeper,
    keptUnreadable,
    notesUnreadable,
    storedUnreadable,
    type IntegrityReport,
    type UnreadableChange,
} from "./integrity"
import {
    copyPieces,
    copySummary,
    forgetSkippedSongs,
    isKey,
    restoreDamaged,
    takeSkippedSongsOf,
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
import {keepStorage} from "./keepStorage"

/** The three lists a library keeps. */
export type ListName = "songs" | "folders" | "themes"

/**
 * What a library tells, for telemetry (task 2.8 wires it; nothing here imports telemetry):
 * - the move's own events (MoveEvent), as the move tells them;
 * - `invalidOrder`: a list was read with `records` records whose `order` is not a finite number.
 *   They are listed all the same, last (F16). Told when such records are first seen in this page
 *   load, and again only if their count changes.
 * - `integrity`: the start's integrity check found `damaged` songs (details with no notes) or
 *   `orphanNotes` (notes with no details): telemetry's `app.storage.integrity`. Told once per page
 *   load, by the start's check only, when either is above zero; a check run again (a restore) does
 *   not tell, and neither does a song found unreadable later.
 * - `restored`: one damaged song was restored from the v4 copy (`app.storage.restore`).
 * - `unreadable`: a read found a song whose notes the browser can no longer read (F23), the first
 *   time in this page load for that song (`app.storage.song.unreadable`). Nothing of the song is
 *   told: the count is what says how often the failure happens.
 */
export type LibraryEvent =
    | MoveEvent
    | {type: "invalidOrder", list: ListName, records: number}
    | {type: "integrity", damaged: number, orphanNotes: number}
    | {type: "restored", from: "damaged"}
    | {type: "unreadable"}

/**
 * The integrity check of a library's songs (integrity.ts): it only reports. Every answer lists
 * among the damaged songs those a read found unreadable in this page load (IntegrityKeeper).
 */
export type LibraryIntegrity = {
    /** The last answer in this page load (the start's check, or one run since); null before the first. */
    readonly last: IntegrityReport | null
    /** Runs the check again, once the move is done, and answers it (it is then `last`). */
    check(): Promise<IntegrityReport>
    /** Calls `listener` with every later answer; the function it answers stops that. */
    watch(listener: (report: IntegrityReport) => void): () => void
}

/**
 * LibraryOptions, and for tests: what AppDatabase takes (the IndexedDB to open, the installed
 * version's reader, the wait for other tabs) and the move's `beforeStep`, passed through as they
 * are; `onEvent`, the one listener for everything telemetry wants; and `locales`, the locale
 * database the start's pass copies the v4 locales into (copyV4Locales; none, no copy).
 */
export type DexieLibraryOptions = LibraryOptions
    & Omit<AppDatabaseOptions, "appBase">
    & Pick<MoveOptions, "beforeStep">
    & {
        onEvent?: (event: LibraryEvent) => void
        locales?: LocaleDatabase<LocaleRecord>
    }

/** A library over Dexie, with what the App's start (task 2.11), later tasks and tests need. */
export type DexieLibrary = Library & {
    readonly db: AppDatabase
    readonly move: MoveFromV4
    /**
     * Opens the database and starts the move, without waiting for a storage call; once the move is
     * done, the start's pass (the integrity check, then the copy of the v4 locales).
     */
    start(): void
    /** Try again: true when the open or the move had failed and runs again. */
    retry(): boolean
    /**
     * Resolves once the start's pass, once it was started, has settled: so it waits for the move
     * too. Never rejects. For tests.
     */
    settled(): Promise<void>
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

/** What the library's start does after the move, apart from the storage calls. */
type CopyOptions = Pick<DexieLibraryOptions, "locales">

class Core {
    readonly #told = new Map<ListName, number>()
    /** The integrity check's last answer, and the songs found unreadable (kept in `meta`). */
    readonly integrity = new IntegrityKeeper(change => this.#keepUnreadable(change))
    /** The writes of the kept unreadable ids, one after another. */
    #keeping: Promise<void> = Promise.resolve()
    /** The load of the kept unreadable ids, once per page load; null until it worked. */
    #loading: Promise<void> | null = null
    /** The songs a read found unreadable in this page load, each told once (`unreadable`). */
    readonly #foundUnreadable = new Set<string>()
    /** The start's pass while it has not settled: what `settled()` waits for. */
    readonly #pending = new Set<Promise<void>>()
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

    /** Keeps `work` for `settled()`. */
    #track(work: Promise<void>) {
        const settled = work.then(() => {}, error => console.error(error))
        this.#pending.add(settled)
        void settled.then(() => this.#pending.delete(settled))
    }

    /** Resolves once nothing tracked is pending any more, what was tracked meanwhile included. */
    async settled(): Promise<void> {
        while (this.#pending.size > 0) await Promise.all([...this.#pending])
    }

    /**
     * The start's pass, once per page load, after the move is done: the integrity check, then the
     * copy of the v4 locales.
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
        await this.#checkAtStart()
        const locales = this.copy.locales
        if (locales === undefined || this.#closed) return
        try {
            await copyV4Locales(this.db, locales)
        } catch (error) {
            console.error("The v4 locales were not copied; the next start tries again", error)
        }
    }

    /**
     * Writes one change to the unreadable ids kept in `meta`, after those before it, on its own
     * time: the read or write that made it neither waits for it nor fails with it. A change made
     * after the library was closed is not written.
     */
    #keepUnreadable(change: UnreadableChange) {
        const write = this.#keeping.then(async () => {
            if (this.#closed) return
            await this.db.call(db => changeStoredUnreadable(db, change))
        }).catch(error => {
            if (!(error instanceof StorageNewer)) console.error("The songs found unreadable were not kept", error)
        })
        this.#keeping = write
        this.#track(write)
    }

    /**
     * Lists the unreadable ids kept on the device from an earlier page load (IntegrityKeeper.load),
     * once the move is done, once per page load. Never rejects: a failed load is tried again by
     * the next caller.
     */
    loadUnreadable(): Promise<void> {
        this.#loading ??= this.db.call(storedUnreadable).then(ids => this.integrity.load(ids), error => {
            this.#loading = null
            if (!(error instanceof StorageNewer)) console.error("The songs found unreadable were not read", error)
        })
        return this.#loading
    }

    /** A read found the notes of the song `id` unreadable: listed, kept, and told once per page load. */
    foundUnreadable(id: string) {
        this.integrity.unreadable(id)
        if (this.#foundUnreadable.has(id)) return
        this.#foundUnreadable.add(id)
        this.emit({type: "unreadable"})
    }

    /** The start's integrity check: kept as the last answer, and told when it found anything. Never rejects. */
    async #checkAtStart(): Promise<void> {
        await this.loadUnreadable()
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

    /**
     * The answer the copy's summary lists, from the check's `report`: the kept ids are read again
     * and, with those this page load found, each checked in a read of its own (integrity.ts), since
     * another tab may have found or restored a song since the load. Kept as the last answer.
     */
    async freshReport(report: IntegrityReport): Promise<IntegrityReport> {
        await this.loadUnreadable()
        const kept = new Set(await this.db.call(keptUnreadable))
        const still: string[] = []
        const whole: string[] = []
        for (const id of new Set([...kept, ...this.integrity.unreadableIds])) {
            if (await this.db.call(db => notesUnreadable(db, id))) still.push(id)
            else whole.push(id)
        }
        this.integrity.refresh(report, still, whole, kept)
        return this.integrity.last ?? report
    }

    /** The integrity check run again, once the move is done; kept as the last answer, not told. */
    async checkIntegrity(): Promise<IntegrityReport> {
        const report = await this.songs(checkIntegrity)
        await this.loadUnreadable()
        this.integrity.set(report)
        return this.integrity.last ?? report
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

    /**
     * Both records of `id`, read in one transaction: the song, null, or SongDamaged, for notes that
     * are missing or that the browser can no longer read (F23). The read that failed has aborted
     * only this transaction, which writes nothing (F25). An unreadable song is kept in the
     * integrity answers for the page load; one read whole, or gone, leaves them.
     */
    async #whole(db: AppDatabase, id: string): Promise<SerializedSong | null> {
        let read: readonly [SongDetailsRecord | undefined, SongNotesRecord | undefined]
        try {
            read = await db.transaction("r", db.songDetails, db.songNotes, async () => {
                const found = await db.songDetails.get(id)
                if (found === undefined) return [undefined, undefined] as const
                return [found, await db.songNotes.get(id)] as const
            })
        } catch (error) {
            if (!isUnreadable(error)) throw error
            this.core.foundUnreadable(id)
            throw new SongDamaged(id, {cause: error})
        }
        const [details, notes] = read
        if (details !== undefined && notes === undefined) throw new SongDamaged(id)
        this.core.integrity.readable(id)
        if (details === undefined || notes === undefined) return null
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
        void keepStorage()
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
        void keepStorage()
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
        })).then(written => {
            // A write over a record the browser could not read makes it whole (F24).
            if (written) this.core.integrity.readable(id)
            return written
        })
    }

    // `change` runs inside the transaction, between the read and the write: it must be synchronous
    // (F6), and is checked before anything is written. Run again if db.call repeats the transaction.
    async patch(id: Id, change: (song: LightSong) => LightSong | undefined): Promise<boolean> {
        if (!usableId(id)) return false
        void keepStorage()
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
        await this.core.songs(db => {
            // With `fromCopyToo`, the v4 store and the move's record are in the deletion's own
            // transaction (header, DELETION).
            const stores = fromCopyToo ? [db.songDetails, db.songNotes, db.songs, db.meta] : [db.songDetails, db.songNotes]
            return db.transaction("rw", stores, async () => {
                const fromV4 = fromCopyToo ? (await db.songDetails.get(id))?.stored?.fromV4 : undefined
                await db.songDetails.delete(id)
                await db.songNotes.delete(id)
                // A song made after the move has none; a key that is no key (a record written by
                // hand) is left alone, never handed to IndexedDB, which would refuse the deletion.
                if (isKey(fromV4)) await db.songs.delete(fromV4)
                if (!fromCopyToo) return
                for (const key of await takeSkippedSongsOf(db, id)) await db.songs.delete(key)
            })
        })
        this.core.integrity.readable(id)
    }

    async clear(options: ClearOptions = {}): Promise<void> {
        const copyToo = options.copyToo === true
        await this.core.songs(db => {
            const stores = copyToo ? [db.songDetails, db.songNotes, db.songs, db.meta] : [db.songDetails, db.songNotes]
            return db.transaction("rw", stores, async () => {
                await db.songDetails.clear()
                await db.songNotes.clear()
                if (!copyToo) return
                await db.songs.clear()
                // No skipped song is left in the copy: none is counted any more.
                await forgetSkippedSongs(db)
            })
        })
        this.core.integrity.cleared()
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
        /** The v4 store its records were moved from: written only by a deletion that must leave the copy too. */
        private readonly v4Table: (db: AppDatabase) => Table<V4StoredRecord, IDBValidKey>,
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
        void keepStorage()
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
        void keepStorage()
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
        await this.core.values(db => {
            const table = this.table(db)
            const v4 = this.v4Table(db)
            return db.transaction("rw", fromCopyToo ? [table, v4] : [table], async () => {
                const fromV4 = fromCopyToo ? (await table.get(id))?.fromV4 : undefined
                await table.delete(id)
                if (isKey(fromV4)) await v4.delete(fromV4)
            })
        })
    }

    async clear(options: ClearOptions = {}): Promise<void> {
        const copyToo = options.copyToo === true
        await this.core.values(db => {
            const table = this.table(db)
            const v4 = this.v4Table(db)
            return db.transaction("rw", copyToo ? [table, v4] : [table], async () => {
                await table.clear()
                if (copyToo) await v4.clear()
            })
        })
    }
}

// --- The library ---------------------------------------------------------------------------------

/**
 * The library of the database `databaseName`, over one AppDatabase and one MoveFromV4. Nothing is
 * opened until `start()` or the first call. Two libraries of two names can be open at once.
 */
export function openDexieLibrary(databaseName: string, options: DexieLibraryOptions): DexieLibrary {
    const {game, knownGames, appBase, onEvent, beforeStep, indexedDB, IDBKeyRange, installedVersion, waitForOtherTabs, locales} = options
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
    const core = new Core(db, move, game, new Set(knownGames), emit, {locales})
    const restored = (answer: Restored) => {
        if (answer.restored) emit({type: "restored", from: "damaged"})
        return answer
    }
    const integrity: LibraryIntegrity = {
        get last() {
            return core.integrity.last
        },
        check: () => core.checkIntegrity(),
        watch: listener => core.integrity.watch(listener),
    }
    const copy: LegacyCopy = {
        // The check run for the summary is kept, and the summary lists the unreadable songs too,
        // as they are now (Core.freshReport).
        summary: () => copySummary(db, report => core.freshReport(report)),
        pieces: () => copyPieces(db),
        restoreDamaged: async id => {
            if (!usableId(id)) return {restored: false, reason: "noSuchSong"}
            const answer = await core.songs(database => restoreDamaged(database, id))
            // Its notes are written whole, or were readable: not damaged any more.
            if (answer.restored || answer.reason === "notDamaged") core.integrity.readable(id)
            await core.checkIntegrity()
            return restored(answer)
        },
    }
    return {
        name: databaseName,
        game,
        songs: new DexieSongStorage(core),
        folders: new DexieValueStorage<SerializedFolder, FolderRecord>(core, "folders", database => database.folderRecords, database => database.folders, "folder"),
        themes: new DexieValueStorage<SerializedTheme, ThemeRecord>(core, "themes", database => database.themeRecords, database => database.themes, "theme"),
        status: db.status,
        db,
        move,
        start: () => {
            move.start()
            core.startPass()
        },
        retry: () => db.retry() || move.retry(),
        settled: () => core.settled(),
        close: () => {
            core.close()
            db.close()
        },
        integrity,
        copy,
    }
}
