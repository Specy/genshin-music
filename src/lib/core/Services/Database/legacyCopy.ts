// The v4 copy: the stores zangodb made (`songs`, `folders`), kept as they were after the move, read
// to restore a song from and to download as a file (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.6, and "What the reviews changed", 10, 11
// and 18). It holds players' songs: read the plan's task before changing anything here.
//
// R1: NOTHING HERE WRITES OR DELETES A V4 RECORD. Only copyRemoval.ts ever does, for D2.
//
// READING THE COPY, one record at a time, never a whole store in one array (the keys are read
// first, then each record on its own):
// - through the Dexie tables when the database is open;
// - otherwise through a raw open with no version (rawReader.ts), and only once an open has failed:
//   that is when "Download my songs" is offered. A raw open never changes the version or a store,
//   and closes itself when another connection asks for a version change.
// What a deletion removed from the copy (D2) is not in it any more, so it is in neither the file
// nor a restore.
//
// RESTORING is not an import: no new id, no conversion, nothing parsed.
// - A damaged song (details with no notes, integrity.ts) is restored in place, under its own id,
//   from the v4 record its `stored.fromV4` names, and no song is added. Never written since the
//   move (`stored.revision` 0), it gets ONLY its notes record back: its details are still the
//   move's. Written since, its details may belong to notes that are gone, so it gets the whole
//   song as it was in the copy, with its current name, folder and `library` (restoreDamaged).
// - A song the move skipped (MoveRecord.skipped) is copied as the move's step B copies a song
//   (copyV4Song), at the place saved with it, and taken off `skipped`.
// Each is one transaction, which reads what it needs first: a song deleted since is not brought
// back, a song that is not damaged is not touched, and a skipped song is never copied twice.
//
// R3: inside a transaction only Dexie calls are awaited. R7: nothing here knows the build; the game
// and the known games are passed in.
import {cmp} from "dexie"
import type {AppDatabase} from "./appDatabase"
import {isKey} from "./copyRemoval"
import {checkIntegrity, type IntegrityReport} from "./integrity"
import {copyV4Song, MOVE_KEY, v4SongParts, type MoveRecord, type SkippedSong} from "./moveFromV4"
import {openRawReader, type RawReader} from "./rawReader"
import {join, type SongDetailsRecord, type StoredFields} from "./songRecords"
import type {SerializedSong} from "../../Songs/Song.svelte"
import {canonicalJson} from "../../utils/canonicalJson"

/** The v4 stores the copy's file and its counts are made of. Themes and locales are not songs. */
export type CopyList = "folders" | "songs"
/** In the file: the folders first, then the songs, as the App's own backup writes them. */
export const COPY_LISTS: readonly CopyList[] = ["folders", "songs"]

/** One record of the copy, for the file: its JSON as it is stored, without `_id`. */
export type CopyPiece = {
    readonly list: CopyList
    /** Its key in the v4 store. */
    readonly key: IDBValidKey
    /** `JSON.stringify` of the record without `_id`; null when it has no JSON (it is then left out of the file). */
    readonly json: string | null
}

/** A song the move skipped, as the backup page lists it. */
export type SkippedInCopy = SkippedSong & {
    /** Its name in its v4 record; null when it has none, or the record is gone. */
    readonly name: string | null
    /** Whether its v4 record is still in the copy: if not ("Delete all" emptied it), it cannot be restored. */
    readonly inCopy: boolean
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
    /** The songs the move skipped and that are not restored yet. */
    readonly skipped: readonly SkippedInCopy[]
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
    /** Its v4 record is gone from the copy (removed by sync or by "Delete all"). A skipped song is taken off `skipped`. */
    | "notInCopy"
    /** The key is not among the songs the move skipped (any more): restored already, or never skipped. */
    | "notSkipped"

/**
 * What a restore wrote, under `id`: `notes`, only the notes record (a damaged song never written
 * since the move); `song`, the whole song as it was in the copy (a skipped song, or a damaged song
 * written since the move, which keeps its current name, folder and `library`: the page says "as it
 * was before the update").
 */
export type RestoredWhat = "notes" | "song"

export type Restored =
    | {readonly restored: true, readonly id: string, readonly what: RestoredWhat}
    | {readonly restored: false, readonly reason: NotRestored}
    /**
     * A skipped song whose own id is taken by a song with the same content (it came back from the
     * person's account, say): nothing is added, and it is no longer listed as skipped.
     */
    | {readonly restored: false, readonly reason: "alreadyThere", readonly id: string}

/**
 * Whether the song a skipped v4 record makes (`copy`) has the content of the song stored under its
 * id (`stored`). Their id, name, folder and Song Library details are not content. May be async: it
 * runs outside any transaction (R3).
 */
export type SameContent = (copy: SerializedSong, stored: SerializedSong) => boolean | Promise<boolean>

/** The content of a song as it is stored, without reading it in another format. */
function contentKey(song: SerializedSong): string {
    return canonicalJson({...song, id: null, name: "", folderId: null, library: undefined})
}

/** SameContent as the songs are stored: the default, for a caller that cannot read songs. */
export const sameStoredContent: SameContent = (copy, stored) => contentKey(copy) === contentKey(stored)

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
    /**
     * Copies a song the move skipped into its own place, by its v4 key; when its id is taken by a
     * song with the same content (`same`, sameStoredContent by default), adds nothing and answers
     * `alreadyThere`. Waits for the move.
     */
    restoreSkipped(key: IDBValidKey, same?: SameContent): Promise<Restored>
    /**
     * The ids the songs the move skipped carry, while listed as skipped: read once, and again after
     * a restore or a removal of one. Sync reads a song that is not in the library and has one of
     * them as not here yet (src/lib/sync/device.ts SkippedSong). Waits for the move.
     */
    skippedIds(): Promise<ReadonlySet<string>>
}

function notRestored(reason: NotRestored): Restored {
    return {restored: false, reason}
}

function sameKey(a: IDBValidKey, b: IDBValidKey): boolean {
    // F20: equal dates or arrays are not ===
    return cmp(a, b) === 0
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
                const record = await source.get(list, key)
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
 * last answer).
 */
export async function copySummary(db: AppDatabase, checked: (report: IntegrityReport) => void): Promise<CopySummary> {
    const source = await openCopySource(db)
    try {
        const songs = await source.count("songs")
        const folders = await source.count("folders")
        const move = await source.moveRecord()
        const skipped: SkippedInCopy[] = []
        for (const {key, position} of Array.isArray(move?.skipped) ? move.skipped : []) {
            const record = await source.get("songs", key)
            skipped.push({key, position, name: nameIn(record), inCopy: record !== undefined})
        }
        let damaged: DamagedSong[] | null = null
        if (source.read === "dexie" && move?.done === true) {
            const report = await db.call(checkIntegrity)
            checked(report)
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

/**
 * LegacyCopy.restoreDamaged's one transaction: reads the details of `id`, whether it has notes, and
 * the v4 record under its `stored.fromV4`. Then, under `id`, in place:
 * - never written since the move (`stored.revision` 0): the details are still the ones the move
 *   wrote from that v4 record, and ONLY the notes record is written, from it;
 * - written since (a save, a rename, a folder change, a change of `library`): the details may
 *   belong to notes that are gone (a newer format, other instruments), and old notes under them
 *   could make a song that cannot be read, or reads wrong. The whole song is written as it was in
 *   the copy, with the current name, folder and `library` (restoredDetails).
 */
export function restoreDamaged(db: AppDatabase, id: string): Promise<Restored> {
    return db.transaction("rw", [db.songDetails, db.songNotes, db.songs], async (): Promise<Restored> => {
        const details = await db.songDetails.get(id)
        if (details === undefined) return notRestored("noSuchSong")
        // keys only: the notes themselves are not read
        if (await db.songNotes.where(":id").equals(id).count() > 0) return notRestored("notDamaged")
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

/** The song stored under `id` when a skipped record's id is taken, as read before the restore's write. */
type TakenBy = {id: string, stored: StoredFields | undefined}

/**
 * Whether the skipped v4 record under `key` carries an id a whole song has taken, with the same
 * content: read in one transaction, compared outside it (`same` may read songs, R3).
 */
async function takenBySame(db: AppDatabase, key: IDBValidKey, same: SameContent): Promise<TakenBy | null> {
    const read = await db.transaction("r", [db.meta, db.songs, db.songDetails, db.songNotes], async () => {
        const move = await db.meta.get(MOVE_KEY) as MoveRecord | undefined
        const skipped = Array.isArray(move?.skipped) ? move.skipped : []
        if (!skipped.some(each => isKey(each?.key) && sameKey(each.key, key))) return null
        const record = await db.songs.get(key)
        const id = record?.id
        if (record === undefined || typeof id !== "string" || id === "") return null
        const details = await db.songDetails.get(id)
        if (details === undefined) return null
        const notes = await db.songNotes.get(id)
        if (notes === undefined) return null
        return {record, id, details, notes}
    })
    if (read === null) return null
    const parts = v4SongParts(read.record, read.id)
    const copy = join(parts.song, parts.fields)
    const {_light, ...light} = read.details.song as Record<string, unknown>
    const stored = join(light as SongDetailsRecord["song"], read.notes.fields)
    return await same(copy, stored) ? {id: read.id, stored: read.details.stored} : null
}

function sameStored(a: StoredFields | undefined, b: StoredFields | undefined): boolean {
    return a?.revision === b?.revision && a?.writtenAt === b?.writtenAt && a?.createdAt === b?.createdAt
}

/**
 * LegacyCopy.restoreSkipped: reads the move's record; when `key` is still in `skipped`, copies its
 * v4 record as step B does (copyV4Song), with the `position` saved with it as its `order`, and takes
 * it off `skipped`. A v4 record that is gone is taken off `skipped` too.
 *
 * When the record's own id is taken by a song with the same content (`same`, read first, outside
 * the write: takenBySame), nothing is added: the key is taken off `skipped`, and the answer is
 * `alreadyThere`. Only if that song is still as it was read; otherwise the restore goes on as
 * before, and a song taken meanwhile under the id makes this one a song of its own.
 */
export async function restoreSkipped(
    db: AppDatabase,
    key: IDBValidKey,
    place: {game: string, knownGames: readonly string[]},
    same: SameContent = sameStoredContent
): Promise<Restored> {
    const taken = await takenBySame(db, key, same)
    return db.transaction("rw", [db.meta, db.songs, db.songDetails, db.songNotes], async (): Promise<Restored> => {
        const move = await db.meta.get(MOVE_KEY) as MoveRecord | undefined
        const skipped = Array.isArray(move?.skipped) ? move.skipped : []
        const index = skipped.findIndex(each => isKey(each?.key) && sameKey(each.key, key))
        if (move === undefined || index === -1) return notRestored("notSkipped")
        const {position} = skipped[index]
        const record = await db.songs.get(key)
        move.skipped = skipped.filter((_, at) => at !== index)
        if (record === undefined) {
            await db.meta.put(move)
            return notRestored("notInCopy")
        }
        if (taken !== null && record.id === taken.id) {
            const now = await db.songDetails.get(taken.id)
            if (now !== undefined && sameStored(now.stored, taken.stored)) {
                await db.meta.put(move)
                return {restored: false, reason: "alreadyThere", id: taken.id}
            }
        }
        const copied = await copyV4Song(db, record, {order: position, game: place.game, knownGames: place.knownGames})
        await db.meta.put(move)
        return {restored: true, id: copied.id, what: "song"}
    })
}
