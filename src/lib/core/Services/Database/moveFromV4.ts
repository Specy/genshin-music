// The one-time copy of a library out of the v4 stores zangodb made (`songs`, `folders`, `themes`)
// into the stores of version 1 (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.3). It touches players' data: read the
// plan's task before changing anything here.
//
// HOW IT RUNS. Progress lives in `meta` under MOVE_KEY (MoveRecord). Step A copies every folder and
// theme and counts the songs, in one transaction. Step B copies one song per transaction, the
// next one after `cursor` in the v4 store's key order, until none is left and `done` is set. Each
// step reads the move's record first, inside its own transaction, and writes it back there: a step
// interrupted at any point has written nothing, and a page closed halfway goes on from the cursor
// the next time. IndexedDB runs read-write transactions over the same stores one after another, in
// every tab, so two tabs moving at once copy each song exactly once. No lock is taken around the
// loop: a suspended tab holding one would stall every other tab.
//
// WHEN A STEP FAILS, by the error's `name` and its `inner?.name` (F19), in this order:
// 1. QuotaExceededError in either: stop at `failed`, with the quota error as the failure. Nothing is
//    skipped; Try again goes on from the cursor.
// 2. DatabaseClosedError, or an abort with no quota error inside (a suspended tab, F15), or a write
//    refused because the transaction was already aborted (isInterruption): go on, through
//    `db.call()`, which reopens. Five in a row with no step done between them: `failed`.
// 3. A song whose record can no longer be read (NotReadableError: the browser lost the file it kept
//    the value in, F23): skipped at once. Its KEY is read first, by a read of keys alone, which
//    still works (F24); the read of the record that then fails aborts the step's transaction (F25),
//    which has written nothing. Without this the move would stop for good at such a song, and the
//    builds before it cannot list such a library at all (F26).
// 4. Anything else, while a song was being copied: a transaction of its own raises `tries`, if the
//    cursor is still the one the failed step started from. At 3 the song is skipped. Anything else
//    before a song's key was read (the move's record, step A, the last step that sets `done`):
//    `failed`.
//
// A SKIPPED SONG is listed in `skipped` with its place and left in the v4 store, and the move goes
// on. Nothing reads its record again: not the steps after it (a read of it would fail each of
// them, F25), and no restore. When its record was read (rule 4) and it would have kept its own id,
// that id is listed with it, from the try that failed: no later song is given it. A later v4 song
// that shares it would otherwise be taken, by sync, for the skipped one, whose record in sync is
// under that id (the zangodb build read and synced the first of two songs that share an id). A
// deletion of the song of that id that must leave the copy too removes its v4 record as well
// (dexieStorage.ts, DELETION). The id of a record that could not be read (rule 3) is not known. It is told once and counted (plan
// docs/superpowers/plans/2026-12-11-local-song-storage-cuts.md, cut 3): a song that is in the
// person's account comes back from there, as any song the device does not hold, and one that can
// still be read is in the download of the copy.
//
// STATES (db.status; the guard of appDatabase.ts never sets these): a move already `done` is
// `ready` with no `moving` before it, and so is a library with no v4 song at all; otherwise
// `moving` with `{position, total}` after every step, `failed` when it stops, `ready` once `done`.
//
// R1: the v4 stores are only read here. R3: inside a transaction only Dexie calls are awaited.
// R7: the game and the known games are passed in, and nothing here knows the build.
import {cmp} from "dexie"
import {isUnreadable, type AppDatabase, type V4StoredRecord} from "./appDatabase"
import {StorageNewer} from "./songStorage"
import {newId, split, type FolderRecord, type ThemeRecord, type WholeSong} from "./songRecords"
import {storedSongType} from "../../Songs/songType"
import type {SerializedFolder} from "../../Folder"
import type {SerializedTheme} from "../../theme/ThemeProvider.svelte"

/** The key of the move's record in `meta`. */
export const MOVE_KEY = "moveFromV4"
/** A song that failed this many times, the cursor unchanged, is skipped. */
export const TRIES_BEFORE_SKIP = 3
/** Interruptions in a row, with no step done between them, before the move stops at `failed`. */
export const INTERRUPTIONS_BEFORE_FAILED = 5

/**
 * A v4 song the move left in the v4 store: its key, the place it had there (1 for the first), and
 * whether it was left because the browser could no longer read its record (F23), for telemetry. A
 * record written before that was known has no `unreadable`. `id`: the song's own id, when its
 * record was read and it would have kept that id; no later song is given it. None for a record that
 * could not be read, for a song that would have had a new id, and in a record written before.
 */
export type SkippedSong = {key: IDBValidKey, position: number, unreadable?: boolean, id?: string}

/** How far the move has got, as `meta` keeps it. */
export type MoveRecord = {
    key: typeof MOVE_KEY
    /** When the record was made (ms). */
    startedAt: number
    /** Page loads that ran the move, counted in step A. */
    visits: number
    /** Step A is done: folders, themes and `total`. */
    small: boolean
    /** The key of the last v4 song dealt with, copied or skipped; null before the first. */
    cursor: IDBValidKey | null
    /** The v4 songs dealt with, copied or skipped: each song's place in the v4 store. */
    position: number
    copied: number
    /** The v4 songs counted in step A. */
    total: number
    /** Songs whose `id` was not a non-empty string, given a new one. */
    generatedIds: number
    /** Songs whose `id` an earlier song already had, given a new one. */
    repairedIds: number
    skipped: SkippedSong[]
    /** Failures of the song after `cursor` so far (rule 4 above). */
    tries: number
    done: boolean
    /** When `done` was set (ms). */
    finishedAt: number | null
}

/**
 * What happened in this page load, for telemetry (task 2.8). Nothing is told of a move that had no
 * song to move.
 * - `started`: this page load made the move's record, with `songs` v4 songs to move. Once per device.
 * - `finished`: this page load finished it. `songs` copied, `seconds` since it started, over
 *   `visits` page loads. `skipped` (with how many of those songs could not be read) and
 *   `idsRepaired` follow it when there is something to tell.
 * - `failed`: the move stopped at `failed`, with the error's name (QuotaExceededError when the
 *   quota error came inside an abort) and the songs copied so far.
 */
export type MoveEvent =
    | {type: "started", songs: number}
    | {type: "finished", songs: number, seconds: number, visits: number}
    | {type: "failed", name: string, copied: number}
    | {type: "skipped", songs: number, unreadable: number}
    | {type: "idsRepaired", generated: number, repaired: number}

export type MoveOptions = {
    /** The library's game: the `game` of every folder and theme, and of a song with no known appName. */
    game: string
    /** Every game a song's `data.appName` may name. */
    knownGames: readonly string[]
    onEvent?: (event: MoveEvent) => void
    /**
     * For tests: awaited before each try of step A or B, outside any transaction, with the number of
     * tries made before it in this page load. A test stops a page load by never resolving it.
     */
    beforeStep?: (tried: number) => void | Promise<void>
}

/** Where a copied song went: its id, and whether that is a new one (and why). */
export type CopiedSong = {id: string, generated: boolean, repaired: boolean}

// --- One song ------------------------------------------------------------------------------------

function usableId(id: unknown): string | null {
    return typeof id === "string" && id !== "" ? id : null
}

function gameOf(song: Record<string, unknown>, game: string, knownGames: readonly string[]): string {
    const data = song.data
    const appName = typeof data === "object" && data !== null ? (data as {appName?: unknown}).appName : undefined
    return typeof appName === "string" && knownGames.includes(appName) ? appName : game
}

/**
 * The song of a v4 record as the move stores it, under `id`, split into its light fields and its
 * notes. Pure: nothing is read or written, and the record is not changed.
 * - As the zangodb build read it (`ensureMigration`): a missing `folderId` is null, and a missing
 *   `type` is what Song.getSongType reads (null for the oldest format). `_id` and a stray `_light`
 *   are dropped; every other field, odd or unreadable, is kept as it is.
 * The move's copyV4Song and the restore of a damaged song (legacyCopy.ts) both make it here.
 */
export function v4SongParts(record: V4StoredRecord, id: string): ReturnType<typeof split> {
    const {_id, _light, ...song} = record
    if (song.folderId === undefined) song.folderId = null
    if (!song.type) song.type = storedSongType(song)
    song.id = id
    return split(song as unknown as WholeSong & {id: string})
}

/** Where copyV4Song puts a song, and the ids it must not give it. */
export type CopyPlace = {
    order: number
    game: string
    knownGames: readonly string[]
    /** Ids no stored song has that the song must not take all the same: the skipped songs' (SkippedSong.id). */
    reserved?: ReadonlySet<string>
}

/**
 * The id copyV4Song gives the song of a v4 record: its own when it is a non-empty string that no
 * stored song has and that is not `reserved`; otherwise a new one. Reads `songDetails` (R3).
 */
export async function v4SongId(db: AppDatabase, record: V4StoredRecord, reserved: ReadonlySet<string> = new Set()): Promise<CopiedSong> {
    const own = usableId(record.id)
    if (own !== null && !reserved.has(own) && await db.songDetails.get(own) === undefined) {
        return {id: own, generated: false, repaired: false}
    }
    // Awaited here, not in an async function of its own: one more of them between a caller's
    // transaction and this read made Dexie commit that transaction before the song's write (R3).
    for (;;) {
        const id = newId()
        if (!reserved.has(id) && await db.songDetails.get(id) === undefined) return {id, generated: own === null, repaired: own !== null}
    }
}

/**
 * Copies one v4 song record into `songDetails` and `songNotes` (steps 3 to 5 of step B), and
 * answers its id. Call it inside a read-write transaction over both stores: it awaits only Dexie
 * calls (R3), and reads `songDetails` to tell a taken id.
 * - The id: v4SongId's, or `chosen` when the caller worked it out already in the same transaction.
 * - The song: v4SongParts.
 * - `game`: the song's `data.appName` when it is a known game, otherwise `game`.
 */
export async function copyV4Song(
    db: AppDatabase,
    record: V4StoredRecord,
    place: CopyPlace,
    chosen?: CopiedSong
): Promise<CopiedSong> {
    if (!Number.isFinite(place.order)) throw new TypeError("copyV4Song: the order must be a finite number")
    const copied = chosen ?? await v4SongId(db, record, place.reserved)
    const id = copied.id
    const parts = v4SongParts(record, id)
    await db.songDetails.put({
        id,
        order: place.order,
        game: gameOf(parts.song as unknown as Record<string, unknown>, place.game, place.knownGames),
        song: parts.song,
        stored: {createdAt: null, writtenAt: null, revision: 0, fromV4: record._id},
        derived: {version: 0},
    })
    await db.songNotes.put({id, fields: parts.fields})
    return copied
}

// --- The steps -----------------------------------------------------------------------------------

function newRecord(): MoveRecord {
    return {
        key: MOVE_KEY,
        startedAt: Date.now(),
        visits: 0,
        small: false,
        cursor: null,
        position: 0,
        copied: 0,
        total: 0,
        generatedIds: 0,
        repairedIds: 0,
        skipped: [],
        tries: 0,
        done: false,
        finishedAt: null,
    }
}

async function readRecord(db: AppDatabase): Promise<MoveRecord | undefined> {
    return await db.meta.get(MOVE_KEY) as MoveRecord | undefined
}

/** `id` when it is free, otherwise a new id; either way taken from now on. */
function claim(id: string | null, taken: Set<string>): string {
    let claimed = id
    while (claimed === null || taken.has(claimed)) claimed = newId()
    taken.add(claimed)
    return claimed
}

function themeIdOf(theme: Record<string, unknown>): string | null {
    const other = theme.other
    const legacy = typeof other === "object" && other !== null ? (other as {id?: unknown}).id : undefined
    return usableId(theme.id) ?? usableId(legacy)
}

type Begun = {record: MoveRecord, created: boolean}

/**
 * Step A. Makes the move's record when there is none, counts this page load's visit, and once per
 * library copies every folder and theme, in key order, and counts the v4 songs.
 */
function stepA(db: AppDatabase, game: string, countVisit: boolean): Promise<Begun> {
    return db.transaction("rw", [db.meta, db.folders, db.themes, db.songs, db.folderRecords, db.themeRecords], async () => {
        const found = await readRecord(db)
        if (found?.done) return {record: found, created: false}
        const record = found ?? newRecord()
        if (countVisit) record.visits++
        if (!record.small) {
            const folderIds = new Set(await db.folderRecords.toCollection().primaryKeys())
            const folders: FolderRecord[] = (await db.folders.toArray()).map(({_id, ...folder}, index) => {
                const id = claim(usableId(folder.id), folderIds)
                return {id, order: index + 1, game, fromV4: _id, folder: {...folder, id} as unknown as SerializedFolder}
            })
            const themeIds = new Set(await db.themeRecords.toCollection().primaryKeys())
            const themes: ThemeRecord[] = (await db.themes.toArray()).map(({_id, ...theme}, index) => {
                const id = claim(themeIdOf(theme), themeIds)
                return {id, order: index + 1, game, fromV4: _id, theme: {...theme, id} as unknown as SerializedTheme}
            })
            await db.folderRecords.bulkPut(folders)
            await db.themeRecords.bulkPut(themes)
            record.total = await db.songs.count()
            record.small = true
        }
        if (found === undefined || countVisit || !found.small) await db.meta.put(record)
        return {record, created: found === undefined}
    })
}

type Stepped = {record: MoveRecord, finished: boolean}

/**
 * What a step of step B had read when it failed: the cursor it started from, the next song's key,
 * and the song's own id once it was found to keep it (SkippedSong.id).
 */
type Seen = {cursor?: IDBValidKey | null, key?: IDBValidKey, id?: string}

function forget(seen: Seen) {
    seen.cursor = undefined
    seen.key = undefined
    seen.id = undefined
}

/** The ids of the songs the move skipped whose id is known: no later song takes one. */
function skippedIds(record: MoveRecord): Set<string> {
    const ids = new Set<string>()
    for (const song of record.skipped) {
        const id = usableId(song?.id)
        if (id !== null) ids.add(id)
    }
    return ids
}

/**
 * Step B: copies the v4 song after the cursor, or sets `done` when there is none. `seen` is what
 * this try has read: a try after an interruption starts with nothing seen, or a failure before it
 * reads the song's key would be held against the song of the try before it. It is cleared before
 * the transaction (whose body may never run) and again at the top of its body.
 *
 * The next song's key is read by itself, before its record: a record that can no longer be read
 * still has its key (F24), and the failure of the read that follows is then that song's (rule 3).
 */
function stepB(db: AppDatabase, options: MoveOptions, seen: Seen): Promise<Stepped> {
    forget(seen)
    return db.transaction("rw", [db.meta, db.songs, db.songDetails, db.songNotes], async () => {
        forget(seen)
        const record = await readRecord(db)
        if (record === undefined || !record.small) throw new Error("moveFromV4: a song step before step A")
        seen.cursor = record.cursor
        if (record.done) return {record, finished: false}
        const after = record.cursor === null ? db.songs.toCollection() : db.songs.where(":id").above(record.cursor)
        const [key] = await after.limit(1).primaryKeys()
        if (key === undefined) {
            record.done = true
            record.finishedAt = Date.now()
            await db.meta.put(record)
            return {record, finished: true}
        }
        seen.key = key
        const next = await db.songs.get(key)
        // Read in this same transaction, right after its key: it is there.
        if (next === undefined) throw new Error("moveFromV4: a song's key with no record")
        const reserved = skippedIds(record)
        const chosen = await v4SongId(db, next, reserved)
        // Known before the write that may fail: the id a skip lists with the song.
        if (!chosen.generated && !chosen.repaired) seen.id = chosen.id
        const copied = await copyV4Song(db, next, {order: record.position + 1, game: options.game, knownGames: options.knownGames, reserved}, chosen)
        record.cursor = key
        record.position++
        record.copied++
        record.tries = 0
        if (copied.generated) record.generatedIds++
        if (copied.repaired) record.repairedIds++
        await db.meta.put(record)
        return {record, finished: false}
    })
}

function sameKey(a: IDBValidKey | null, b: IDBValidKey | null): boolean {
    if (a === null || b === null) return a === b
    // F20: equal dates or arrays are not ===. Dexie's cmp is IndexedDB's key order.
    return cmp(a, b) === 0
}

type Counted = {record: MoveRecord | null, outcome: "counted" | "skipped" | "movedOn"}

/**
 * Rules 3 and 4: the step of the song `key` failed for a reason of its own. Raises `tries` only if
 * the cursor is still `from`, the one the failed step started from (another tab may have moved on
 * meanwhile), and skips the song at TRIES_BEFORE_SKIP, or at once when its record is `unreadable`.
 * A skipped song is listed with `id`, its own id as the failed try found it would keep it, when
 * that try read its record (never for an unreadable one).
 */
function countFailure(
    db: AppDatabase,
    from: IDBValidKey | null,
    key: IDBValidKey,
    unreadable: boolean,
    id: string | undefined
): Promise<Counted> {
    return db.transaction("rw", [db.meta], async (): Promise<Counted> => {
        const record = await readRecord(db)
        if (record === undefined || record.done || !sameKey(record.cursor, from)) {
            return {record: record ?? null, outcome: "movedOn"}
        }
        record.tries++
        let outcome: Counted["outcome"] = "counted"
        if (unreadable || record.tries >= TRIES_BEFORE_SKIP) {
            const skipped: SkippedSong = {key, position: record.position + 1, unreadable}
            if (!unreadable && id !== undefined) skipped.id = id
            record.skipped = [...record.skipped, skipped]
            record.cursor = key
            record.position++
            record.tries = 0
            outcome = "skipped"
        }
        await db.meta.put(record)
        return {record, outcome}
    })
}

// --- Errors --------------------------------------------------------------------------------------

function nameOf(error: unknown): unknown {
    return typeof error === "object" && error !== null ? (error as {name?: unknown}).name : undefined
}

/**
 * The quota error, whether it came itself or inside an abort (F19), or as one of the failures of a
 * bulk write (Dexie's BulkError, step A's); null when there is none.
 */
function quotaErrorOf(error: unknown): unknown {
    if (nameOf(error) === "QuotaExceededError") return error
    if (typeof error !== "object" || error === null) return null
    const {inner, failures} = error as {inner?: unknown, failures?: unknown}
    if (nameOf(inner) === "QuotaExceededError") return inner
    if (Array.isArray(failures)) return failures.find(failure => nameOf(failure) === "QuotaExceededError") ?? null
    return null
}

/**
 * The connection or the transaction went away under the step, which says nothing of the song:
 * Dexie's DatabaseClosedError, or an abort (F15). A write the step makes after its transaction was
 * aborted, before Dexie has heard of the abort, fails with InvalidStateError or
 * TransactionInactiveError instead, so those are the same. (A transaction body that awaits
 * something else, F6, fails the same way for every song: it then stops at `failed` after five, and
 * skips nothing.)
 */
function isInterruption(error: unknown): boolean {
    const name = nameOf(error)
    return name === "DatabaseClosedError" || name === "AbortError"
        || name === "InvalidStateError" || name === "TransactionInactiveError"
}

/** The move stops at `failed` with `failure`. */
class MoveStopped {
    constructor(readonly failure: unknown) {
    }
}

type Deferred = {promise: Promise<void>, resolve: () => void, reject: (error: unknown) => void}

function deferred(): Deferred {
    let resolve!: () => void
    let reject!: (error: unknown) => void
    const promise = new Promise<void>((yes, no) => {
        resolve = yes
        reject = no
    })
    // A rejection nobody asked for is not an unhandled one; those who ask still get it.
    promise.catch(() => {})
    return {promise, resolve, reject}
}

// --- The move of one library ---------------------------------------------------------------------

/**
 * The move of one library's database, run once per page load, from the first ask. The storages
 * wait on its two promises; neither rejects for a failure of the move (R17): while it has failed
 * they stay pending, and they resolve when a retry finishes. They reject only with StorageNewer.
 */
export class MoveFromV4 {
    readonly #db: AppDatabase
    readonly #options: MoveOptions
    readonly #stepA = deferred()
    readonly #moved = deferred()
    #started = false
    #tryAgain: (() => void) | null = null
    #interruptions = 0
    #tried = 0
    #visitCounted = false
    /** The move's record as last read by this page load. */
    #record: MoveRecord | null = null
    /** What the move shows while it runs, put back after Try again. */
    #shown: "opening" | "moving" = "opening"

    constructor(db: AppDatabase, options: MoveOptions) {
        this.#db = db
        this.#options = options
        db.status.watch(state => {
            if (state === "newer") this.#becomeNewer()
        })
    }

    /** Starts the move, once per page load. The two promises below start it too. */
    start(): void {
        if (this.#started) return
        this.#started = true
        if (this.#isNewer()) {
            this.#becomeNewer()
            return
        }
        void this.#run()
    }

    /** Resolves once step A is done: folders and themes can be used. */
    foldersAndThemesMoved(): Promise<void> {
        this.start()
        return this.#stepA.promise
    }

    /** Resolves once the move is done: songs can be used. */
    moved(): Promise<void> {
        this.start()
        return this.#moved.promise
    }

    /**
     * Try again, after the move stopped at `failed`: goes on from the cursor and answers true;
     * answers false, and does nothing, otherwise. A failed open is `db.retry()`'s.
     */
    retry(): boolean {
        const tryAgain = this.#tryAgain
        if (tryAgain === null) return false
        this.#tryAgain = null
        tryAgain()
        return true
    }

    /** The move's record as it is stored now, or null before step A made it. Waits for the open. */
    async record(): Promise<MoveRecord | null> {
        return await this.#db.call(db => readRecord(db)) ?? null
    }

    #isNewer(): boolean {
        return this.#db.status.state === "newer"
    }

    #becomeNewer() {
        const newer = new StorageNewer()
        this.#stepA.reject(newer)
        this.#moved.reject(newer)
        this.retry()
    }

    #emit(event: MoveEvent) {
        try {
            this.#options.onEvent?.(event)
        } catch (error) {
            // telemetry must never stop a move
            console.error(error)
        }
    }

    #show(state: "opening" | "moving" | "ready") {
        if (this.#isNewer()) return
        if (state !== "moving") {
            this.#db.status.set(state)
            return
        }
        const record = this.#record
        this.#db.status.set("moving", {progress: {position: record?.position ?? 0, total: record?.total ?? 0}})
    }

    async #run() {
        for (;;) {
            try {
                await this.#runMove()
                return
            } catch (error) {
                if (error instanceof StorageNewer || this.#isNewer()) {
                    this.#becomeNewer()
                    return
                }
                await this.#stop(error instanceof MoveStopped ? error.failure : error)
            }
        }
    }

    /** `failed` with `failure` until Try again, then the state from before, with the count of interruptions cleared. */
    async #stop(failure: unknown) {
        if (this.#isNewer()) return
        console.error("The move from the v4 stores stopped", failure)
        this.#db.status.set("failed", {failure})
        const name = nameOf(failure)
        this.#emit({type: "failed", name: typeof name === "string" ? name : "unknown", copied: this.#record?.copied ?? 0})
        await new Promise<void>(resolve => {
            this.#tryAgain = resolve
        })
        this.#interruptions = 0
        this.#show(this.#shown)
    }

    /**
     * Runs `work` through `db.call()` until it works. A quota error stops the move; an interruption
     * goes on, up to INTERRUPTIONS_BEFORE_FAILED in a row; any other error is thrown as it is.
     */
    async #attempt<T>(work: (db: AppDatabase) => Promise<T>, isStep: boolean): Promise<T> {
        for (;;) {
            if (isStep) await this.#options.beforeStep?.(this.#tried++)
            try {
                return await this.#db.call(work)
            } catch (error) {
                if (error instanceof StorageNewer || this.#isNewer()) throw error
                const quota = quotaErrorOf(error)
                if (quota !== null) throw new MoveStopped(quota)
                // An abort that carries an unreadable record is that song's failure, not an interruption.
                if (!isInterruption(error) || isUnreadable(error)) throw error
                this.#interruptions++
                if (this.#interruptions >= INTERRUPTIONS_BEFORE_FAILED) throw new MoveStopped(error)
            }
        }
    }

    async #runMove() {
        const found = await this.#attempt(db => readRecord(db), false)
        // Kept at once: a step A that fails on a page load that resumes tells the songs copied before.
        if (found !== undefined) this.#record = found
        if (found?.done) {
            this.#finish(found, false)
            return
        }

        const begun = await this.#attempt(db => stepA(db, this.#options.game, !this.#visitCounted), true)
        this.#visitCounted = true
        this.#interruptions = 0
        this.#record = begun.record
        if (begun.created && begun.record.total > 0) this.#emit({type: "started", songs: begun.record.total})
        this.#stepA.resolve()
        if (begun.record.done) {
            this.#finish(begun.record, false)
            return
        }
        if (begun.record.total > 0) {
            this.#shown = "moving"
            this.#show("moving")
        }

        for (;;) {
            const seen: Seen = {}
            let stepped: Stepped
            try {
                stepped = await this.#attempt(db => stepB(db, this.#options, seen), true)
            } catch (error) {
                if (error instanceof MoveStopped || error instanceof StorageNewer) throw error
                // Only a failure once a song's key was read is held against that song: one before
                // it (the record, the store) would otherwise skip the whole library.
                const {cursor, key, id} = seen
                if (cursor === undefined || key === undefined) throw new MoveStopped(error)
                const counted = await this.#attempt(db => countFailure(db, cursor, key, isUnreadable(error), id), false)
                console.warn("The move from the v4 stores: a song failed", error)
                if (counted.record !== null) this.#record = counted.record
                if (counted.outcome === "skipped") {
                    this.#interruptions = 0
                    if (this.#shown === "moving") this.#show("moving")
                }
                continue
            }
            this.#interruptions = 0
            this.#record = stepped.record
            if (stepped.record.done) {
                this.#finish(stepped.record, stepped.finished)
                return
            }
            if (this.#shown === "moving") this.#show("moving")
        }
    }

    /** `done`: `ready`, both promises resolved, and, from the page load that set it, what to tell. */
    #finish(record: MoveRecord, byThisPageLoad: boolean) {
        this.#record = record
        this.#show("ready")
        this.#stepA.resolve()
        this.#moved.resolve()
        if (!byThisPageLoad || record.position === 0) return
        const seconds = ((record.finishedAt ?? Date.now()) - record.startedAt) / 1000
        this.#emit({type: "finished", songs: record.copied, seconds, visits: record.visits})
        if (record.skipped.length > 0) {
            const unreadable = record.skipped.filter(song => song.unreadable === true).length
            this.#emit({type: "skipped", songs: record.skipped.length, unreadable})
        }
        if (record.generatedIds + record.repairedIds > 0) {
            this.#emit({type: "idsRepaired", generated: record.generatedIds, repaired: record.repairedIds})
        }
    }
}
