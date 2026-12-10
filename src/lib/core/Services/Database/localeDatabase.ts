// The locale cache's own database, `<name>_locales` (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, "What the reviews changed" item 21, and task
// 2.2). Kept inside the App's database, the cache had to wait behind the guard and the move, and a
// wait there either stalled every start or lost the cache when offline. Here it waits for nothing:
// not the guard, not the move, not the gate. Dexie opens it on the first call.
//
// It holds one store, `locales`, keyed by `id`, and never deletes anything. R13 holds here too: a
// later version only adds stores and indexes (F1: Dexie deletes a store its schema does not name).
//
// `copyV4Locales` copies, once per database and only after the move is done, the locales the
// zangodb build kept in the App's v4 `translation` store, so that a player who is offline at the
// first start of this build keeps their language.
//
// R7: the name is passed in. R4: only files of this folder import dexie.
import Dexie, {type Table} from "dexie"
import type {AppDatabase} from "./appDatabase"
import {MOVE_KEY, type MoveRecord} from "./moveFromV4"

/** What the cache keeps: a record with a string id. */
export type LocaleRecord = {id: string}

/** The name of the locale database of the App's database `name`. */
export function localeDatabaseName(name: string): string {
    return `${name}_locales`
}

/** Version 1 of the locale database. R13: later versions only add. */
export const LOCALE_SCHEMA = {locales: "id"} as const

/** The key, in the App's `meta`, that says the v4 locales were copied. */
export const LOCALES_COPIED_KEY = "localesCopiedFromV4"

export type LocaleDatabaseOptions = {
    /** The IndexedDB to open; Dexie's own by default. */
    indexedDB?: IDBFactory
    /** The IDBKeyRange that goes with it; Dexie's own by default. */
    IDBKeyRange?: typeof IDBKeyRange
}

class LocalesDexie extends Dexie {
    // `declare`: Dexie puts the table on the instance in `stores()`; a class field would overwrite it.
    declare locales: Table<LocaleRecord, string>

    constructor(name: string, options: LocaleDatabaseOptions) {
        super(name, {
            indexedDB: options.indexedDB ?? Dexie.dependencies.indexedDB,
            IDBKeyRange: options.IDBKeyRange ?? Dexie.dependencies.IDBKeyRange,
        })
        this.version(1).stores(LOCALE_SCHEMA)
    }
}

function usableId(id: unknown): id is string {
    return typeof id === "string" && id !== ""
}

/**
 * The locale cache's database for the App's database `name`. Every method rejects only for an
 * error of IndexedDB's own (a private window, a browser that refuses it): the cache must catch it.
 */
export class LocaleDatabase<R extends LocaleRecord = LocaleRecord> {
    readonly name: string
    readonly #db: LocalesDexie

    constructor(name: string, options: LocaleDatabaseOptions = {}) {
        this.name = localeDatabaseName(name)
        this.#db = new LocalesDexie(this.name, options)
    }

    /** The record kept under `id`, or null. */
    async get(id: string): Promise<R | null> {
        if (!usableId(id)) return null
        return (await this.#db.locales.get(id) as R | undefined) ?? null
    }

    /** Keeps `record` under its id, replacing what was kept. */
    async put(record: R): Promise<void> {
        if (!usableId(record.id)) throw new TypeError("LocaleDatabase.put: a record with no id")
        await this.#db.locales.put(record)
    }

    /** Keeps `record` only when nothing is kept under its id, read and written in one transaction; answers whether it did. */
    async putIfMissing(record: R): Promise<boolean> {
        if (!usableId(record.id)) throw new TypeError("LocaleDatabase.putIfMissing: a record with no id")
        const db = this.#db
        return db.transaction("rw", db.locales, async () => {
            if (await db.locales.get(record.id) !== undefined) return false
            await db.locales.put(record)
            return true
        })
    }

    /** Closes the connection for good (for tests): a later call rejects with DatabaseClosedError. */
    close(): void {
        this.#db.close()
    }
}

/**
 * Copies the v4 `translation` records of `db` into `locales`, once per App database: each without
 * zangodb's `_id`, and never over a record `locales` already has (the cache's own is newer). The
 * copy is remembered in `db`'s `meta` once every record is kept, so that a later start does not go
 * through it again; a start that failed halfway goes through it again, and keeps only what is
 * missing. Does nothing, and answers null, before the move is done (MoveRecord.done) or once the
 * copy was made; otherwise answers how many it kept. A record with no usable id is left out.
 * The v4 store is only read (R1).
 */
export async function copyV4Locales(db: AppDatabase, locales: LocaleDatabase<LocaleRecord>): Promise<number | null> {
    const found = await db.call(database => database.transaction("r", [database.meta, database.translation], async () => {
        const move = await database.meta.get(MOVE_KEY) as MoveRecord | undefined
        if (move?.done !== true) return null
        if (await database.meta.get(LOCALES_COPIED_KEY) !== undefined) return null
        return database.translation.toArray()
    }))
    if (found === null) return null
    let kept = 0
    // in key order: the first of two with one id is the one zangodb's findOne answered
    for (const {_id, ...record} of found) {
        if (!usableId(record.id)) continue
        if (await locales.putIfMissing(record as LocaleRecord)) kept++
    }
    await db.call(database => database.meta.put({key: LOCALES_COPIED_KEY, copiedAt: Date.now(), kept}))
    return kept
}
