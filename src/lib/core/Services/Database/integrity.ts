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
// So a read that finds one tells the library's IntegrityKeeper, which keeps its id for the rest of
// the page load and lists it with what the check found, until the song reads whole again or is
// removed (dexieStorage.ts). The Backup page then lists it as any damaged song.
//
// ONE READ TRANSACTION over both stores reads their primary keys, and nothing else: a write of a
// song is one transaction over both stores too, so the check sees each song whole or not at all,
// and a song another tab adds meanwhile is never reported. Keys are compared with Dexie's `cmp`
// (F20), walking both lists in key order.
//
// R3: inside a transaction only Dexie calls are awaited. R7: nothing here knows the build.
import {cmp} from "dexie"
import type {AppDatabase} from "./appDatabase"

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

/** `report` with the ids of `unreadable` among its damaged songs, in key order, each once. */
function withUnreadable(report: IntegrityReport, unreadable: ReadonlySet<string>): IntegrityReport {
    const missing = [...unreadable].filter(id => !report.damaged.includes(id))
    if (missing.length === 0) return report
    return {...report, damaged: [...report.damaged, ...missing].sort(cmp)}
}

/**
 * The last answer of the check in this page load, for the shell (task 2.7), and who wants to hear
 * of the next; with the songs whose notes a read found unreadable since the page loaded (the
 * file's header), which the check cannot see.
 */
export class IntegrityKeeper {
    /** The check's own last answer. */
    #checked: IntegrityReport | null = null
    /** `#checked` with the unreadable songs: what `last` answers. */
    #last: IntegrityReport | null = null
    readonly #unreadable = new Set<string>()
    readonly #listeners = new Set<(report: IntegrityReport) => void>()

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

    /** A read found the notes of the song `id` unreadable: it is damaged for the rest of the page load. */
    unreadable(id: string) {
        if (this.#unreadable.has(id)) return
        this.#unreadable.add(id)
        this.#tell()
    }

    /** The song `id` reads whole again, was written whole, or was removed: not unreadable any more. */
    readable(id: string) {
        if (this.#unreadable.delete(id)) this.#tell()
    }

    /** Every song was removed. */
    cleared() {
        if (this.#unreadable.size === 0) return
        this.#unreadable.clear()
        this.#tell()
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
