// The check that both song stores hold the same ids (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.5, and "What the reviews changed", 12).
// It ONLY REPORTS: it writes nothing, ever (R2: no repair, no orphan cleanup). What it finds is
// shown to the person, who restores a damaged song from the v4 copy (legacyCopy.ts) or downloads
// the orphan notes as they are.
//
// - Details with no notes: a damaged song. `get` already refuses one (SongDamaged), so it can be
//   neither opened nor saved over.
// - Notes with no details: counted. `orphanNotes` reads them, one at a time.
//
// ONE READ TRANSACTION over both stores reads their primary keys, and nothing else: a write of a
// song is one transaction over both stores too, so the check sees each song whole or not at all,
// and a song another tab adds meanwhile is never reported. Keys are compared with Dexie's `cmp`
// (F20), walking both lists in key order.
//
// R3: inside a transaction only Dexie calls are awaited. R7: nothing here knows the build.
import {cmp} from "dexie"
import type {AppDatabase} from "./appDatabase"
import type {SongNotesRecord} from "./songRecords"

/** What one check found. */
export type IntegrityReport = {
    /** The ids of the songs whose details have no notes, in key order. */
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

/**
 * Every notes record that has no details, as it is stored, one in memory at a time: the keys are
 * read first (one transaction, as the check), then each record in a read of its own, through `run`
 * (the library's way into the database). A record whose details were written since, or that was
 * removed since, is left out.
 */
export async function* orphanNotes(
    run: <T>(work: (db: AppDatabase) => Promise<T>) => Promise<T>
): AsyncGenerator<SongNotesRecord> {
    const {orphans} = await run(compared)
    for (const key of orphans) {
        const record = await run(db => db.transaction("r", db.songDetails, db.songNotes, async () => {
            if (await db.songDetails.get(key as string) !== undefined) return undefined
            return db.songNotes.get(key as string)
        }))
        if (record !== undefined) yield record
    }
}

/** The last answer of the check in this page load, for the shell (task 2.7), and who wants to hear of the next. */
export class IntegrityKeeper {
    #last: IntegrityReport | null = null
    readonly #listeners = new Set<(report: IntegrityReport) => void>()

    /** The last answer, or null before the first check of this page load. */
    get last(): IntegrityReport | null {
        return this.#last
    }

    set(report: IntegrityReport) {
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

    /** Calls `listener` with every later answer; the function it answers stops that. */
    watch(listener: (report: IntegrityReport) => void): () => void {
        this.#listeners.add(listener)
        return () => {
            this.#listeners.delete(listener)
        }
    }
}
