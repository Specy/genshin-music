// The check that both song stores hold the same ids (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.5, and "What the reviews changed", 12).
// It ONLY REPORTS: it writes nothing, ever (R2: no repair, no orphan cleanup). What it finds is
// shown to the person, who restores a damaged song from the v4 copy (legacyCopy.ts).
//
// - Details with no notes: a damaged song. `get` already refuses one (SongDamaged), so it can be
//   neither opened nor saved over.
// - Notes with no details: counted, for telemetry. Nothing reads them: nothing could make a song of
//   notes without the song's name and the rest of it.
//
// A SONG WHOSE NOTES CAN NO LONGER BE READ (F23: the browser lost the file of a large value) is
// damaged too, and the check cannot see it: it compares keys, and the key is still there (F24).
// Reading every song's notes at each start to find one is what the split into two records avoids.
// So a read that finds one tells the library's IntegrityKeeper, which lists it with what the check
// found until the song reads whole again, is written whole or is removed (dexieStorage.ts). The
// Backup page then lists it as any damaged song. Its id is also kept on the device, in `meta` under
// UNREADABLE_KEY (one record, an array of ids), so that the next page load lists it too: the
// damaged song's message sends the person to that page, often in a page load of its own. The
// keeper starts each page load from that list (load), and tells the library every change to it,
// which the library writes on its own time: a read that found a song never waits for it.
//
// What the Backup page is told (the copy's summary) must be true when it is asked, and another tab
// may have found a song or restored one since this page load read the list. So the summary reads
// the kept ids again, and checks each of them and each this page load found, in a read of its own
// (notesUnreadable; a failed read aborts its transaction, F25): the keeper then lists those still
// unreadable, and the kept ids lose those that are not (refresh).
//
// ONE READ TRANSACTION over both stores reads their primary keys, and nothing else: a write of a
// song is one transaction over both stores too, so the check sees each song whole or not at all,
// and a song another tab adds meanwhile is never reported. Keys are compared with Dexie's `cmp`
// (F20), walking both lists in key order.
//
// R3: inside a transaction only Dexie calls are awaited. R7: nothing here knows the build.
import {cmp} from "dexie"
import {isUnreadable, type AppDatabase, type MetaRecord} from "./appDatabase"

/** What one check found. */
export type IntegrityReport = {
    /**
     * The ids of the songs whose details have no notes, in key order; in `IntegrityKeeper.last`,
     * with those whose notes a read found unreadable.
     */
    readonly damaged: readonly string[]
    /** How many notes records have no details. */
    readonly orphanNotes: number
    /** When the check ran (ms). */
    readonly checkedAt: number
}

/** The keys of both song stores, compared: the details with no notes, and the notes with no details. */
type Compared = {damaged: IDBValidKey[], orphans: IDBValidKey[]}

/** Walks two key lists, each in IndexedDB key order, and answers what each has that the other has not. */
function compare(details: readonly IDBValidKey[], notes: readonly IDBValidKey[]): Compared {
    const damaged: IDBValidKey[] = []
    const orphans: IDBValidKey[] = []
    let d = 0
    let n = 0
    while (d < details.length || n < notes.length) {
        if (n >= notes.length) {
            damaged.push(details[d++])
            continue
        }
        if (d >= details.length) {
            orphans.push(notes[n++])
            continue
        }
        const order = cmp(details[d], notes[n])
        if (order === 0) {
            d++
            n++
        } else if (order < 0) {
            damaged.push(details[d++])
        } else {
            orphans.push(notes[n++])
        }
    }
    return {damaged, orphans}
}

/** Both stores' keys, in one read transaction that reads no record. */
function compared(db: AppDatabase): Promise<Compared> {
    return db.transaction("r", db.songDetails, db.songNotes, async () => {
        const details = await db.songDetails.toCollection().primaryKeys()
        const notes = await db.songNotes.toCollection().primaryKeys()
        return compare(details, notes)
    })
}

/** The check: one read transaction over both song stores, keys only. Writes nothing. */
export async function checkIntegrity(db: AppDatabase): Promise<IntegrityReport> {
    const {damaged, orphans} = await compared(db)
    // The details' key is the song's id, a string as every write stores it.
    return {damaged: damaged.map(key => key as string), orphanNotes: orphans.length, checkedAt: Date.now()}
}

// --- The songs found unreadable, kept on the device ---------------------------------------------

/** The key in `meta` of the ids of the songs a read found unreadable (UnreadableRecord). */
export const UNREADABLE_KEY = "unreadableSongs"

/** The record under UNREADABLE_KEY. */
export type UnreadableRecord = {key: typeof UNREADABLE_KEY, ids: string[]}

/** A change to the kept ids: one found, one whole again or gone, or every song gone. */
export type UnreadableChange = {readonly add: string} | {readonly remove: string} | {readonly clear: true}

/** The ids a record under UNREADABLE_KEY holds; none for a record written by hand with anything else. */
function idsIn(record: MetaRecord | undefined): string[] {
    const ids = (record as {ids?: unknown} | undefined)?.ids
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && id !== "") : []
}

/**
 * The ids kept on the device of songs whose details are still stored, in one read transaction of
 * `meta` and the details' keys (no record of a song is read).
 */
export function storedUnreadable(db: AppDatabase): Promise<string[]> {
    return db.transaction("r", db.meta, db.songDetails, async () => {
        const ids = idsIn(await db.meta.get(UNREADABLE_KEY))
        if (ids.length === 0) return []
        return await db.songDetails.where(":id").anyOf(ids).primaryKeys() as string[]
    })
}

/** Every id kept on the device, as `meta` holds them now, stored songs or not. */
export async function keptUnreadable(db: AppDatabase): Promise<string[]> {
    return idsIn(await db.meta.get(UNREADABLE_KEY))
}

/**
 * Whether the song `id` is stored and its notes cannot be read now (F23): false when they read,
 * when the notes record is missing (the check lists that song itself) and when the song is gone.
 * The details' key, then the notes, each in a read of its own: the read that fails aborts only its
 * own transaction (F25). Call it outside any transaction.
 */
export async function notesUnreadable(db: AppDatabase, id: string): Promise<boolean> {
    if (await db.songDetails.where(":id").equals(id).count() === 0) return false
    try {
        await db.songNotes.get(id)
        return false
    } catch (error) {
        if (isUnreadable(error)) return true
        throw error
    }
}

/**
 * Writes one change to the kept ids, in one transaction of `meta` alone, over what it holds then:
 * an id another tab keeps stays. No id left, no record.
 */
export function changeStoredUnreadable(db: AppDatabase, change: UnreadableChange): Promise<void> {
    return db.transaction("rw", db.meta, async () => {
        const record = await db.meta.get(UNREADABLE_KEY)
        const before = idsIn(record)
        let ids = before
        if ("clear" in change) ids = []
        else if ("add" in change) ids = before.includes(change.add) ? before : [...before, change.add]
        else ids = before.filter(id => id !== change.remove)
        if (ids === before && record !== undefined) return
        if (ids.length === 0) {
            if (record !== undefined) await db.meta.delete(UNREADABLE_KEY)
            return
        }
        await db.meta.put({key: UNREADABLE_KEY, ids} satisfies UnreadableRecord)
    })
}

/** `report` with the ids of `unreadable` among its damaged songs, in key order, each once. */
function withUnreadable(report: IntegrityReport, unreadable: ReadonlySet<string>): IntegrityReport {
    const missing = [...unreadable].filter(id => !report.damaged.includes(id))
    if (missing.length === 0) return report
    return {...report, damaged: [...report.damaged, ...missing].sort(cmp)}
}

/**
 * The last answer of the check in this page load, for the shell (task 2.7), and who wants to hear
 * of the next; with the songs whose notes a read found unreadable, in this page load or an earlier
 * one (the file's header), which the check cannot see. `changed` hears every change to those, to
 * keep them on the device.
 */
export class IntegrityKeeper {
    /** The check's own last answer. */
    #checked: IntegrityReport | null = null
    /** `#checked` with the unreadable songs: what `last` answers. */
    #last: IntegrityReport | null = null
    readonly #unreadable = new Set<string>()
    readonly #listeners = new Set<(report: IntegrityReport) => void>()
    /** Whether the kept ids were loaded (load). */
    #loaded = false
    /** Before the load: the songs read whole or removed, whose kept ids are not to be loaded. */
    readonly #wholeBeforeLoad = new Set<string>()
    /** Before the load: every song was removed. */
    #clearedBeforeLoad = false

    constructor(private readonly changed: (change: UnreadableChange) => void = () => {}) {
    }

    /**
     * The last answer, with the songs found unreadable since the page loaded among its damaged
     * songs; null before the first check of this page load.
     */
    get last(): IntegrityReport | null {
        return this.#last
    }

    set(report: IntegrityReport) {
        this.#checked = report
        this.#tell()
    }

    /**
     * The ids kept on the device (storedUnreadable), once per page load: listed from now on, but for
     * a song read whole, written whole or removed before, whose id is taken out of what is kept.
     */
    load(ids: readonly string[]) {
        if (this.#loaded) return
        this.#loaded = true
        for (const id of ids) {
            if (this.#clearedBeforeLoad || this.#wholeBeforeLoad.has(id)) this.#change({remove: id})
            else this.#unreadable.add(id)
        }
        this.#wholeBeforeLoad.clear()
        this.#tell()
    }

    /** A read found the notes of the song `id` unreadable: it is damaged until it reads whole. */
    unreadable(id: string) {
        this.#wholeBeforeLoad.delete(id)
        if (this.#unreadable.has(id)) return
        this.#unreadable.add(id)
        this.#change({add: id})
        this.#tell()
    }

    /** The song `id` reads whole again, was written whole, or was removed: not unreadable any more. */
    readable(id: string) {
        if (!this.#loaded) this.#wholeBeforeLoad.add(id)
        if (!this.#unreadable.delete(id)) return
        this.#change({remove: id})
        this.#tell()
    }

    /** The songs found unreadable and not read whole since, in this page load or a loaded earlier one. */
    get unreadableIds(): string[] {
        return [...this.#unreadable]
    }

    /**
     * A fresh answer, for the copy's summary: the check's `report`, with the songs checked one by
     * one just now (notesUnreadable). Those in `still` are listed, and kept on the device; those in
     * `whole` are not, and leave the kept ids too when `kept` (the ids read from the device just
     * before) has them, though this page load never listed them. Told once.
     */
    refresh(report: IntegrityReport, still: readonly string[], whole: readonly string[], kept: ReadonlySet<string>) {
        for (const id of still) {
            this.#wholeBeforeLoad.delete(id)
            if (this.#unreadable.has(id)) continue
            this.#unreadable.add(id)
            if (!kept.has(id)) this.#change({add: id})
        }
        for (const id of whole) {
            if (this.#unreadable.delete(id) || kept.has(id)) this.#change({remove: id})
        }
        this.#checked = report
        this.#tell()
    }

    /** Every song was removed. */
    cleared() {
        if (!this.#loaded) this.#clearedBeforeLoad = true
        const had = this.#unreadable.size > 0
        this.#unreadable.clear()
        this.#change({clear: true})
        if (had) this.#tell()
    }

    /** Tells `changed`, whose fault never reaches the read that found the change. */
    #change(change: UnreadableChange) {
        try {
            this.changed(change)
        } catch (error) {
            console.error(error)
        }
    }

    /** Calls `listener` with every later answer; the function it answers stops that. */
    watch(listener: (report: IntegrityReport) => void): () => void {
        this.#listeners.add(listener)
        return () => {
            this.#listeners.delete(listener)
        }
    }

    /** Works out `last` again, and tells the listeners; nothing before the first check. */
    #tell() {
        if (this.#checked === null) return
        const report = withUnreadable(this.#checked, this.#unreadable)
        this.#last = report
        for (const listener of [...this.#listeners]) {
            try {
                listener(report)
            } catch (error) {
                // one listener's fault must not keep the others, or the check's caller, from going on
                console.error(error)
            }
        }
    }
}
