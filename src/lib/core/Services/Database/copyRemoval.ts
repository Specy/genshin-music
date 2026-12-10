// Removing from the v4 copy what a deletion removed on purpose (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, D2, R1, R18, and task 2.2, "Removing from the
// v4 copy", steps 1 to 5). This is THE ONE PLACE that ever writes to the v4 stores (`songs`,
// `folders`, `themes`): it deletes records from them, and nothing else does (R1's one exception).
// It never decides whether a deletion happens: dexieStorage.ts runs these steps around it
// (Core.deleting), and a failure of any of them is logged and told, never reported as a failed
// deletion.
//
// WHAT `meta` KEEPS (each change in a transaction that reads it first):
// - COPY_TO_REMOVE: per v4 store, the keys still to remove from it. Step 2 adds a key before the
//   deletion; step 4 takes it off once the v4 record is gone; step 5 empties the list at a start.
// - COPY_TO_CLEAR: per v4 store, whether it is still to be emptied (`clear` with `copyToo`).
//
// STEP 5'S RULE (retryRemoval), at every start once the move is done, never before: the move reads
// the v4 stores, and a key removed before its song was copied would lose the song. A listed key is
// removed from the copy only when no record of the new store still has it as `fromV4`: when one
// does, the deletion of step 3 never happened, the copy keeps the record, and the key is taken off
// the list. A store flagged to be emptied is emptied only when no record of the new store has a
// `fromV4` at all; otherwise the flag is dropped and the copy stays. Keys and flags noted by a
// deletion of this page load that has not settled yet are left listed, untouched (InFlight): that
// deletion's own step 4 removes them, and if it fails they are still listed for the next start.
// A deletion in flight in ANOTHER tab is not known here (plan, "Risks that remain").
//
// A SONG THE MOVE SKIPPED (MoveRecord.skipped) is in the copy and not in the library, until the
// person restores it. A deletion of a song by sync (`fromCopyToo`) removes from the copy the skipped
// v4 records that carry its id too (skippedCarrying, read at step 1), and takes them off the move's
// `skipped` list as it removes them (steps 4 and 5): a song that left the device by sync must not
// come back from the copy. Step 4 removes such a key only while it is still listed as skipped (a
// restore made meanwhile took it off, and the song it made keeps it); step 5's rule above is the same
// for it, since a restored song holds its key as `fromV4`.
//
// R3: each step is one transaction whose body awaits Dexie calls only. Keys are compared with
// Dexie's `cmp` (F20: equal dates or arrays are not ===).
import {cmp, type Table} from "dexie"
import type {AppDatabase, MetaRecord, V4StoredRecord} from "./appDatabase"
import {MOVE_KEY, type MoveRecord} from "./moveFromV4"

/** The three lists a library keeps, each with a v4 store of the same name. */
export type ListName = "songs" | "folders" | "themes"
export const LISTS: readonly ListName[] = ["songs", "folders", "themes"]

/** The key of the list of v4 keys still to remove from the copy, in `meta`. */
export const COPY_TO_REMOVE = "copyToRemove"
/** The key of the v4 stores still to empty, in `meta`. */
export const COPY_TO_CLEAR = "copyToClear"

export type CopyToRemove = {key: typeof COPY_TO_REMOVE} & Record<ListName, IDBValidKey[]>
export type CopyToClear = {key: typeof COPY_TO_CLEAR} & Record<ListName, boolean>

/** What is still waiting to be removed from the copy: listed keys, and stores to empty. */
export type CopyLeft = {records: number, stores: number}

/** A `fromV4` that names a v4 record: anything but null or undefined (a record written by hand may lack it). */
export function isKey(value: unknown): value is IDBValidKey {
    return value !== null && value !== undefined
}

/** The `fromV4` keys of what is deleted, as a list: none for a song made after the move. */
export function keysOf(fromV4: unknown): IDBValidKey[] {
    return isKey(fromV4) ? [fromV4] : []
}

function includesKey(keys: readonly IDBValidKey[], key: IDBValidKey): boolean {
    return keys.some(each => cmp(each, key) === 0)
}

// A record written by an earlier build or by hand may lack a list or a flag: read each defensively.
function toRemoveOf(record: MetaRecord | undefined): CopyToRemove {
    const found = (record ?? {}) as Partial<Record<ListName, unknown>>
    const listOf = (list: ListName) => Array.isArray(found[list]) ? (found[list] as unknown[]).filter(isKey) : []
    return {key: COPY_TO_REMOVE, songs: listOf("songs"), folders: listOf("folders"), themes: listOf("themes")}
}

function toClearOf(record: MetaRecord | undefined): CopyToClear {
    const found = (record ?? {}) as Partial<Record<ListName, unknown>>
    return {key: COPY_TO_CLEAR, songs: found.songs === true, folders: found.folders === true, themes: found.themes === true}
}

function v4Table(db: AppDatabase, list: ListName): Table<V4StoredRecord, IDBValidKey> {
    return list === "songs" ? db.songs : list === "folders" ? db.folders : db.themes
}

/** The new store of a list, and how to read the v4 key a record of it was moved from. */
function newStore(db: AppDatabase, list: ListName): {table: Table<object, string>, fromV4: (record: object) => unknown} {
    if (list === "songs") {
        return {table: db.songDetails, fromV4: record => (record as {stored?: {fromV4?: unknown}}).stored?.fromV4}
    }
    return {
        table: list === "folders" ? db.folderRecords : db.themeRecords,
        fromV4: record => (record as {fromV4?: unknown}).fromV4,
    }
}

// --- Songs the move skipped ------------------------------------------------------------------------

/** A v4 record the move skipped, by its key, with the id it carries (a non-empty string), if any. */
export type SkippedCarrier = {key: IDBValidKey, id: string | null}

/**
 * The songs the move skipped and that are still listed (MoveRecord.skipped), each with the id its
 * v4 record carries, in one read transaction over `meta` and the v4 `songs` store. A record that
 * is gone from the copy is left out.
 */
export function skippedCarriers(db: AppDatabase): Promise<SkippedCarrier[]> {
    return db.transaction("r", [db.meta, db.songs], async () => {
        const move = await db.meta.get(MOVE_KEY) as MoveRecord | undefined
        const listed = Array.isArray(move?.skipped) ? move.skipped : []
        const carriers: SkippedCarrier[] = []
        for (const each of listed) {
            if (!isKey(each?.key)) continue
            const record = await db.songs.get(each.key)
            if (record === undefined) continue
            const id = record.id
            carriers.push({key: each.key, id: typeof id === "string" && id !== "" ? id : null})
        }
        return carriers
    })
}

/** The keys of the skipped v4 records that carry `id` (step 1 of a deletion by sync of that song). */
export async function skippedCarrying(db: AppDatabase, id: string): Promise<IDBValidKey[]> {
    return (await skippedCarriers(db)).filter(carrier => carrier.id === id).map(carrier => carrier.key)
}

/**
 * Inside the caller's read-write transaction over `meta`: takes `keys` off the move's `skipped`
 * list, and answers those of them that were on it.
 */
async function takeOffSkipped(db: AppDatabase, keys: readonly IDBValidKey[]): Promise<IDBValidKey[]> {
    if (keys.length === 0) return []
    const move = await db.meta.get(MOVE_KEY) as MoveRecord | undefined
    if (move === undefined || !Array.isArray(move.skipped)) return []
    const listed = keys.filter(key => move.skipped.some(each => isKey(each?.key) && cmp(each.key, key) === 0))
    if (listed.length === 0) return []
    move.skipped = move.skipped.filter(each => !(isKey(each?.key) && includesKey(listed, each.key)))
    await db.meta.put(move)
    return listed
}

// --- Step 2: note the intent, before the deletion ------------------------------------------------

/** Adds `keys` to the list of `list`'s v4 keys to remove. */
export function noteRemoval(db: AppDatabase, list: ListName, keys: readonly IDBValidKey[]): Promise<void> {
    return db.transaction("rw", db.meta, async () => {
        const listed = toRemoveOf(await db.meta.get(COPY_TO_REMOVE))
        const added = keys.filter(key => !includesKey(listed[list], key))
        if (added.length === 0) return
        listed[list] = [...listed[list], ...added]
        await db.meta.put(listed)
    })
}

/** Flags `list`'s v4 store to be emptied. */
export function noteClearing(db: AppDatabase, list: ListName): Promise<void> {
    return db.transaction("rw", db.meta, async () => {
        const flags = toClearOf(await db.meta.get(COPY_TO_CLEAR))
        if (flags[list]) return
        flags[list] = true
        await db.meta.put(flags)
    })
}

// --- Step 4: after the deletion has committed ----------------------------------------------------

/**
 * Deletes the v4 records `keys` of `list` and takes them off the list, in one transaction. Their
 * deletion from the library has committed: no record of the new store has them any more (the move
 * gives each v4 key to one record only, and nothing else writes a `fromV4`), so they are not looked
 * for. The keys are removed even when step 2 could not list them.
 *
 * `skipped`: keys of songs the move skipped that carry the deleted song's id (skippedCarrying).
 * Each is removed only while the move still lists it as skipped, and taken off that list; one a
 * restore took off meanwhile stays in the copy. Either way it is taken off the list to remove.
 */
export function removeFromCopy(
    db: AppDatabase,
    list: ListName,
    keys: readonly IDBValidKey[],
    skipped: readonly IDBValidKey[] = []
): Promise<void> {
    const v4 = v4Table(db, list)
    return db.transaction("rw", [db.meta, v4], async () => {
        const stillSkipped = await takeOffSkipped(db, skipped)
        await v4.bulkDelete([...keys, ...stillSkipped])
        const done = [...keys, ...skipped]
        const listed = toRemoveOf(await db.meta.get(COPY_TO_REMOVE))
        const left = listed[list].filter(key => !includesKey(done, key))
        if (left.length === listed[list].length) return
        listed[list] = left
        await db.meta.put(listed)
    })
}

/**
 * Empties `list`'s v4 store, and drops its flag and its listed keys, in one transaction. The WHOLE
 * store is emptied: the records the move skipped (MoveRecord.skipped) go too, as "Delete all" asks.
 * Task 2.6's restore of a skipped song must then find no v4 record, and say so.
 */
export function emptyCopy(db: AppDatabase, list: ListName): Promise<void> {
    const v4 = v4Table(db, list)
    return db.transaction("rw", [db.meta, v4], async () => {
        await v4.clear()
        const flags = toClearOf(await db.meta.get(COPY_TO_CLEAR))
        if (flags[list]) {
            flags[list] = false
            await db.meta.put(flags)
        }
        const listed = toRemoveOf(await db.meta.get(COPY_TO_REMOVE))
        if (listed[list].length > 0) {
            listed[list] = []
            await db.meta.put(listed)
        }
    })
}

// --- Step 5: at every start, once the move is done -----------------------------------------------

/** What is listed now, for every list: read before step 5, so that a start with nothing listed reads nothing more. */
export function readCopyLists(db: AppDatabase): Promise<{toRemove: CopyToRemove, toClear: CopyToClear}> {
    return db.transaction("r", db.meta, async () => ({
        toRemove: toRemoveOf(await db.meta.get(COPY_TO_REMOVE)),
        toClear: toClearOf(await db.meta.get(COPY_TO_CLEAR)),
    }))
}

/** Whether `list` has anything listed in `lists`. */
export function hasWork(lists: {toRemove: CopyToRemove, toClear: CopyToClear}, list: ListName): boolean {
    return lists.toRemove[list].length > 0 || lists.toClear[list]
}

/** What step 5 did for one list. */
export type Retried = {removed: number, kept: number, emptied: boolean}

/**
 * What deletions of this page load have noted for one list (step 2) and not yet settled (their
 * step 4, or their own failure): their keys, and whether one flagged the store to be emptied.
 * Step 5 leaves these as they are listed: the deletion that noted them deals with them itself.
 */
export type InFlight = {keys: readonly IDBValidKey[], clearing: boolean}

const NOTHING_IN_FLIGHT: InFlight = {keys: [], clearing: false}

/**
 * Step 5 for `list`, in one transaction over `meta`, its v4 store and its new store: goes through
 * what is listed by the rule of this file's header, and takes it off the list and the flag.
 *
 * What `inFlight` names is left out of the pass and left listed, untouched. It is asked inside
 * the transaction, after the list is read: a deletion that noted a key before that read and has
 * not settled cannot settle while this transaction runs (its step 4 writes `meta` too), so it is
 * still named. Without this, a key noted while the deletion has not committed yet would be found
 * still held by its record, kept in the copy and taken off the list; if that deletion's step 4
 * then failed, the copy would keep the record for good.
 */
export function retryRemoval(db: AppDatabase, list: ListName, inFlight: () => InFlight = () => NOTHING_IN_FLIGHT): Promise<Retried> {
    const v4 = v4Table(db, list)
    const store = newStore(db, list)
    return db.transaction("rw", [db.meta, v4, store.table], async (): Promise<Retried> => {
        const toRemove = toRemoveOf(await db.meta.get(COPY_TO_REMOVE))
        const toClear = toClearOf(await db.meta.get(COPY_TO_CLEAR))
        const busy = inFlight()
        const listed = toRemove[list]
        const left = listed.filter(key => includesKey(busy.keys, key))
        const keys = listed.filter(key => !includesKey(busy.keys, key))
        const clearing = toClear[list] && !busy.clearing
        const retried: Retried = {removed: 0, kept: 0, emptied: false}
        if (keys.length === 0 && !clearing) return retried
        const held = (await store.table.toArray()).map(store.fromV4).filter(isKey)
        if (clearing) {
            if (held.length === 0) {
                await v4.clear()
                retried.emptied = true
            }
            toClear[list] = false
            await db.meta.put(toClear)
        }
        if (keys.length === 0) return retried
        if (!retried.emptied) {
            const gone = keys.filter(key => !includesKey(held, key))
            retried.kept = keys.length - gone.length
            retried.removed = gone.length
            await v4.bulkDelete(gone)
            // A song the move skipped, removed by sync: off the move's list too.
            if (list === "songs") await takeOffSkipped(db, gone)
        }
        toRemove[list] = left
        await db.meta.put(toRemove)
        return retried
    })
}

/**
 * What is still listed after a start's step 5: the keys, and the stores still flagged, but for
 * what `inFlight` names for each list (a deletion of this page load deals with it itself).
 */
export async function copyLeft(db: AppDatabase, inFlight: (list: ListName) => InFlight = () => NOTHING_IN_FLIGHT): Promise<CopyLeft> {
    const {toRemove, toClear} = await readCopyLists(db)
    let records = 0
    let stores = 0
    for (const list of LISTS) {
        const busy = inFlight(list)
        records += toRemove[list].filter(key => !includesKey(busy.keys, key)).length
        if (toClear[list] && !busy.clearing) stores++
    }
    return {records, stores}
}
