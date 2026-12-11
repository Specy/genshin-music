// The v4 copy: the stores zangodb made (`songs`, `folders`), kept as they were after the move, read
// to restore a song from and to download as a file (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.6, and "What the reviews changed", 10, 11
// and 18). It holds players' songs: read the plan's task before changing anything here.
//
// R1: NOTHING HERE WRITES OR DELETES A V4 RECORD. Only a deletion that must leave the copy too
// ever does, in its own transaction (dexieStorage.ts, DELETION), for D2.
//
// READING THE COPY, one record at a time, never a whole store in one array (the keys are read
// first, then each record on its own):
// - through the Dexie tables when the database is open;
// - otherwise through a raw open with no version (rawReader.ts), and only once an open has failed:
//   that is when "Download my songs" is offered. A raw open never changes the version or a store,
//   and closes itself when another connection asks for a version change.
// What a deletion removed from the copy (D2) is not in it any more, so it is in neither the file
// nor a restore. A record the browser can no longer read (appDatabase.ts isUnreadable, F23) is
// left out of the file and named, and restores nothing; its key is still read, so it is counted.
//
// RESTORING is not an import: no new id, no conversion, nothing parsed. A damaged song (one whose
// notes are missing or can no longer be read, integrity.ts) is restored in place, under its own id,
// from the v4 record its `stored.fromV4` names, and no song is added. Never written since the move
// (`stored.revision` 0), it gets ONLY its notes record back: its details are still the move's.
// Written since, its details may belong to notes that are gone, so it gets the whole song as it
// was in the copy, with its current name, folder and `library` (restoreDamaged). Whether the notes
// can be read is found first, in a read of their own: a failed read aborts its transaction (F25),
// so the one that writes never reads them. That one checks the song was not written since, reads
// the v4 record, and writes: a song deleted since is not brought back, and a song that is not
// damaged is not touched.
//
// A SONG THE MOVE SKIPPED (MoveRecord.skipped) is only counted here. Nothing reads its record
// again and nothing restores it (plan docs/superpowers/plans/2026-12-11-local-song-storage-cuts.md,
// cut 3): the record that made the move skip it is, in practice, one that cannot be read. One
// listed with its id leaves the copy with the song of that id (takeSkippedSongsOf).
//
// R3: inside a transaction only Dexie calls are awaited. R7: nothing here knows the build; the game
// and the known games are passed in.
import {isUnreadable, type AppDatabase} from "./appDatabase"
import {checkIntegrity, type IntegrityReport} from "./integrity"
import {MOVE_KEY, v4SongParts, type MoveRecord, type SkippedSong} from "./moveFromV4"
import {openRawReader, type RawReader} from "./rawReader"
import type {SongDetailsRecord, StoredFields} from "./songRecords"

/** The v4 stores the copy's file and its counts are made of. Themes and locales are not songs. */
export type CopyList = "folders" | "songs"
/** In the file: the folders first, then the songs, as the App's own backup writes them. */
export const COPY_LISTS: readonly CopyList[] = ["folders", "songs"]

/** One record of the copy, for the file: its JSON as it is stored, without `_id`. */
export type CopyPiece = {
    readonly list: CopyList
    /** Its key in the v4 store. */
    readonly key: IDBValidKey
    /**
     * `JSON.stringify` of the record without `_id`; null when it has no JSON, or when the browser
     * can no longer read the record (it is then left out of the file).
     */
    readonly json: string | null
}

/** A damaged song, as the backup page lists it. */
export type DamagedSong = {readonly id: string, readonly name: string | null}

/** Everything the backup page shows of the copy (task 2.7), in one answer. */
export type CopySummary = {
    /** How it was read: through Dexie, or raw after an open failed. */
    readonly read: "dexie" | "raw"
    /** The v4 songs in the copy now; zero when it holds none. */
    readonly songs: number
    /** The v4 folders in the copy now. */
    readonly folders: number
    /** When the move finished (ms); null when it has not. */
    readonly movedAt: number | null
    /** How many songs the move could not copy and left in the copy (MoveRecord.skipped). */
    readonly skipped: number
    /**
     * The damaged songs, by a check run for this answer; null when that is not known: the move is not
     * done, or the database was read raw (a check is one transaction over both stores, through Dexie).
     */
    readonly damaged: readonly DamagedSong[] | null
}

/** Why a restore did not restore. */
export type NotRestored =
    /** No song has this id (it was deleted, or never was). */
    | "noSuchSong"
    /** The song has its notes: it is not damaged, and is left as it is. */
    | "notDamaged"
    /** The song was not moved from the v4 stores (made after the move): the copy has nothing of it. */
    | "noFromV4"
    /** Its v4 record is gone from the copy (removed by sync or by "Delete all"), or can no longer be read there. */
    | "notInCopy"

/**
 * What a restore wrote, under `id`: `notes`, only the notes record (a damaged song never written
 * since the move); `song`, the whole song as it was in the copy (a damaged song written since the
 * move, which keeps its current name, folder and `library`: the page says "as it was before the
 * update").
 */
export type RestoredWhat = "notes" | "song"

export type Restored =
    | {readonly restored: true, readonly id: string, readonly what: RestoredWhat}
    | {readonly restored: false, readonly reason: NotRestored}

/** What the App calls on the copy; the Dexie library has it as `copy` (dexieStorage.ts). */
export type LegacyCopy = {
    /** Everything the backup page shows of the copy. Waits for the open, or reads raw once it has failed. */
    summary(): Promise<CopySummary>
    /**
     * Every v4 folder, then every v4 song, as it is stored, one record in memory at a time; the
     * unreadable ones too, as nothing is parsed. Works raw once an open has failed. For the file
     * (`downloadCopy`, src/lib/core/Services/legacyCopyDownload.ts).
     */
    pieces(): AsyncGenerator<CopyPiece>
    /**
     * Gives a damaged song its notes back from the copy, or the whole song as it was there when it
     * was written since the move (restoreDamaged), then checks the library again. Waits for the move.
     */
    restoreDamaged(id: string): Promise<Restored>
}

/** Whether `value` is a key IndexedDB takes (F16: a record written by hand may hold anything). */
export function isKey(value: unknown): value is IDBValidKey {
    try {
        indexedDB.cmp(value, value)
        return true
    } catch {
        return false
    }
}

function notRestored(reason: NotRestored): Restored {
    return {restored: false, reason}
}

function nameIn(value: unknown): string | null {
    if (typeof value !== "object" || value === null) return null
    const name = (value as {name?: unknown}).name
    return typeof name === "string" ? name : null
}

// --- Reading the copy ----------------------------------------------------------------------------

/** Where the copy is read from: Dexie's tables, or a raw connection. */
type CopySource = {
    readonly read: "dexie" | "raw"
    count(list: CopyList): Promise<number>
    /** Every key of the store, in key order, without reading a record. */
    keys(list: CopyList): Promise<IDBValidKey[]>
    /** One record, as it is stored (`_id` included), or undefined when there is none (any more). */
    get(list: CopyList, key: IDBValidKey): Promise<unknown>
    /** The move's record, or undefined when there is none (or no `meta` store). */
    moveRecord(): Promise<MoveRecord | undefined>
    close(): void
}

/**
 * "open" once the database is open, "failed" once an open has failed (or the database was closed and
 * the state is `failed`); waits for either. Rejects with StorageNewer.
 */
function openOrFailed(db: AppDatabase): Promise<"open" | "failed"> {
    if (db.isOpen()) return Promise.resolve("open")
    if (db.status.state === "failed") return Promise.resolve("failed")
    return new Promise((resolve, reject) => {
        const stop = db.status.watch(state => {
            if (state !== "failed" || db.isOpen()) return
            stop()
            resolve("failed")
        })
        db.opened().then(() => {
            stop()
            resolve("open")
        }, error => {
            stop()
            reject(error)
        })
    })
}

function dexieSource(db: AppDatabase): CopySource {
    const table = (database: AppDatabase, list: CopyList) => list === "songs" ? database.songs : database.folders
    return {
        read: "dexie",
        count: list => db.call(database => table(database, list).count()),
        keys: list => db.call(database => table(database, list).toCollection().primaryKeys()),
        get: (list, key) => db.call(database => table(database, list).get(key)),
        moveRecord: () => db.call(async database => await database.meta.get(MOVE_KEY) as MoveRecord | undefined),
        close: () => {},
    }
}

function rawSource(reader: RawReader | undefined): CopySource {
    const has = (store: string) => reader !== undefined && reader.has(store)
    return {
        read: "raw",
        count: async list => has(list) ? (await reader!.keys(list)).length : 0,
        keys: async list => has(list) ? reader!.keys(list) : [],
        get: async (list, key) => has(list) ? reader!.get(list, key) : undefined,
        moveRecord: async () => has("meta") ? await reader!.get("meta", MOVE_KEY) as MoveRecord | undefined : undefined,
        close: () => reader?.close(),
    }
}

/** Through Dexie when the database opens; raw, with no version, once an open has failed. */
async function openCopySource(db: AppDatabase): Promise<CopySource> {
    if (await openOrFailed(db) === "open") return dexieSource(db)
    // No such database: an empty copy. Nothing is created (rawReader.ts).
    return rawSource(await openRawReader(db.name, {factory: db.factory}))
}

/** The record's JSON without `_id`, as it is: nothing parsed, nothing else dropped. Null when it has none. */
function jsonOf(record: unknown): string | null {
    if (typeof record !== "object" || record === null || Array.isArray(record)) return null
    const {_id, ...rest} = record as Record<string, unknown>
    try {
        const json = JSON.stringify(rest)
        return typeof json === "string" ? json : null
    } catch (error) {
        console.error("A record of the v4 copy has no JSON; it is left out of the file", error)
        return null
    }
}

/** LegacyCopy.pieces: every v4 folder, then every v4 song, one at a time. Closes what it opened, also when stopped early. */
export async function* copyPieces(db: AppDatabase): AsyncGenerator<CopyPiece> {
    const source = await openCopySource(db)
    try {
        for (const list of COPY_LISTS) {
            for (const key of await source.keys(list)) {
                let record: unknown
                try {
                    record = await source.get(list, key)
                } catch (error) {
                    if (!isUnreadable(error)) throw error
                    // Its key is read and its record is not (F23, F24): left out, and named.
                    console.error("A record of the v4 copy can no longer be read; it is left out of the file", error)
                    yield {list, key, json: null}
                    continue
                }
                // removed from the copy since the keys were read
                if (record === undefined) continue
                yield {list, key, json: jsonOf(record)}
            }
        }
    } finally {
        source.close()
    }
}

/**
 * LegacyCopy.summary. `checked` hears the integrity check run for it (the library keeps it as its
 * last answer), and answers the report to list: the library's, with the songs a read found
 * unreadable, which the check cannot see.
 */
export async function copySummary(
    db: AppDatabase,
    checked: (report: IntegrityReport) => IntegrityReport | Promise<IntegrityReport>
): Promise<CopySummary> {
    const source = await openCopySource(db)
    try {
        const songs = await source.count("songs")
        const folders = await source.count("folders")
        const move = await source.moveRecord()
        // Counted only: a skipped song's record is never read again (it is what could not be read).
        const skipped = skippedOf(move).length
        let damaged: DamagedSong[] | null = null
        if (source.read === "dexie" && move?.done === true) {
            const report = await checked(await db.call(checkIntegrity))
            const ids = [...report.damaged]
            const details = ids.length === 0 ? [] : await db.call(database => database.songDetails.bulkGet(ids))
            damaged = ids.map((id, index) => ({id, name: nameIn(details[index]?.song)}))
        }
        const movedAt = move?.done === true && typeof move.finishedAt === "number" ? move.finishedAt : null
        return {read: source.read, songs, folders, movedAt, skipped, damaged}
    } finally {
        source.close()
    }
}

// --- Restoring -----------------------------------------------------------------------------------

/** The fields of the song a restore of a damaged song keeps from the details as they are now. */
const KEPT_ON_RESTORE = ["name", "folderId", "library"] as const

/**
 * The details of a damaged song written since the move, restored as the song was in the copy:
 * the v4 record's light fields, made as the move makes them (v4SongParts), with the current
 * `id`, `name`, `folderId` and `library` (a field the current details lack is left out); the
 * record's `id`, `order`, `game`, `createdAt` and `fromV4` kept, `revision` raised and `writtenAt`
 * set as every write does (dexieStorage.ts), and `derived` reset.
 */
function restoredDetails(details: SongDetailsRecord, light: SongDetailsRecord["song"], now: number): SongDetailsRecord {
    const current = details.song as Record<string, unknown>
    const song = {...light} as Record<string, unknown>
    for (const field of KEPT_ON_RESTORE) {
        if (field in current) song[field] = current[field]
        else delete song[field]
    }
    song.id = details.id
    const stored: Partial<StoredFields> = details.stored ?? {}
    const revision = typeof stored.revision === "number" && Number.isFinite(stored.revision) ? stored.revision : 0
    return {
        id: details.id,
        order: details.order,
        game: details.game,
        song: song as SongDetailsRecord["song"],
        stored: {createdAt: stored.createdAt ?? null, writtenAt: now, revision: revision + 1, fromV4: stored.fromV4 ?? null},
        derived: {version: 0},
    }
}

/** How many times a restore reads the song again when it was written between its read and its write. */
const RESTORE_TRIES = 3

/**
 * What a restore finds of `id` before it writes, each in a read of its own: the details as they
 * are, and whether the notes are whole. Notes the browser cannot read (F23) are damaged, and their
 * failed read aborts only its own transaction (F25).
 */
async function probe(db: AppDatabase, id: string): Promise<{details: SongDetailsRecord, damaged: boolean} | null> {
    const details = await db.songDetails.get(id)
    if (details === undefined) return null
    try {
        return {details, damaged: await db.songNotes.get(id) === undefined}
    } catch (error) {
        if (!isUnreadable(error)) throw error
        return {details, damaged: true}
    }
}

/** Whether two reads of a song's details are of the same write: every write raises `revision`. */
function sameWrite(a: SongDetailsRecord, b: SongDetailsRecord): boolean {
    const was = a.stored ?? {}
    const now = b.stored ?? {}
    return was.revision === now.revision && was.writtenAt === now.writtenAt
}

/**
 * LegacyCopy.restoreDamaged. First the song is read (probe), then one transaction writes, which
 * never reads the notes: it reads the details again, and goes on only when they are the ones the
 * probe read (otherwise the song was written since, maybe whole, and it is read again), then the
 * v4 record under the song's `stored.fromV4`. Then, under `id`, in place:
 * - never written since the move (`stored.revision` 0): the details are still the ones the move
 *   wrote from that v4 record, and ONLY the notes record is written, from it;
 * - written since (a save, a rename, a folder change, a change of `library`): the details may
 *   belong to notes that are gone (a newer format, other instruments), and old notes under them
 *   could make a song that cannot be read, or reads wrong. The whole song is written as it was in
 *   the copy, with the current name, folder and `library` (restoredDetails).
 * A put over notes the browser could not read makes them whole (F24).
 */
export async function restoreDamaged(db: AppDatabase, id: string): Promise<Restored> {
    for (let tried = 0; tried < RESTORE_TRIES; tried++) {
        const found = await probe(db, id)
        if (found === null) return notRestored("noSuchSong")
        if (!found.damaged) return notRestored("notDamaged")
        let answer: Restored | "written since"
        try {
            answer = await restoreFromCopy(db, id, found.details)
        } catch (error) {
            // The v4 record cannot be read either. The read aborted the transaction (F25): nothing was written.
            if (isUnreadable(error)) return notRestored("notInCopy")
            throw error
        }
        if (answer !== "written since") return answer
    }
    throw new Error(`The song ${id} was written while it was being restored, ${RESTORE_TRIES} times`)
}

function restoreFromCopy(db: AppDatabase, id: string, probed: SongDetailsRecord): Promise<Restored | "written since"> {
    return db.transaction("rw", [db.songDetails, db.songNotes, db.songs], async (): Promise<Restored | "written since"> => {
        const details = await db.songDetails.get(id)
        if (details === undefined) return notRestored("noSuchSong")
        if (!sameWrite(probed, details)) return "written since"
        const key = (details.stored as {fromV4?: unknown} | undefined)?.fromV4
        if (!isKey(key)) return notRestored("noFromV4")
        const record = await db.songs.get(key)
        if (record === undefined) return notRestored("notInCopy")
        const parts = v4SongParts(record, id)
        if (details.stored?.revision === 0) {
            await db.songNotes.put({id, fields: parts.fields})
            return {restored: true, id, what: "notes"}
        }
        await db.songDetails.put(restoredDetails(details, parts.song, Date.now()))
        await db.songNotes.put({id, fields: parts.fields})
        return {restored: true, id, what: "song"}
    })
}

/** The songs the move skipped, as its record lists them. */
function skippedOf(move: MoveRecord | undefined): SkippedSong[] {
    return Array.isArray(move?.skipped) ? move.skipped.filter(each => isKey(each?.key)) : []
}

/**
 * The song `id` is being removed from the device and from the copy (a sign-out, a deletion made on
 * another device): takes off the move's `skipped` the songs listed with that id (SkippedSong.id),
 * and answers their keys, which the caller deletes from the v4 store in the same transaction
 * (dexieStorage.ts, DELETION). Such a song comes back from the account as a song moved from
 * nothing, so its own `fromV4` cannot name its v4 record. Call it inside a transaction over `meta`
 * and the v4 songs store: it awaits only Dexie calls (R3).
 */
export async function takeSkippedSongsOf(db: AppDatabase, id: string): Promise<IDBValidKey[]> {
    const move = await db.meta.get(MOVE_KEY) as MoveRecord | undefined
    const skipped = skippedOf(move)
    const taken = skipped.filter(song => song.id === id)
    if (move === undefined || taken.length === 0) return []
    move.skipped = move.skipped.filter(song => !taken.includes(song))
    await db.meta.put(move)
    return taken.map(song => song.key)
}

/**
 * The v4 songs store is being emptied ("Delete all"): no skipped song is left in it, so none is
 * counted any more. Call it inside the transaction that empties the store, which must take `meta`:
 * it awaits only Dexie calls (R3).
 */
export async function forgetSkippedSongs(db: AppDatabase): Promise<void> {
    const move = await db.meta.get(MOVE_KEY) as MoveRecord | undefined
    if (move === undefined || skippedOf(move).length === 0) return
    move.skipped = []
    await db.meta.put(move)
}
