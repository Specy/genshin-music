// The one way into a library's songs, folders and themes. Every caller goes through these
// interfaces, so that what is underneath (zangodb's v4 stores now, Dexie's two song stores later)
// can change behind a tested contract: test/storageContract.ts holds every implementation to it.
// Plan: docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, "The storage interface".
//
// Nothing here knows which game the build is for (R7): the database's name and the game are passed
// to openLibrary, and src/lib/core/Services/library.ts binds them for the build.
import type {SerializedSong} from "../../Songs/Song.svelte"
import type {SerializedFolder} from "../../Folder"
import type {SerializedTheme} from "../../theme/ThemeProvider.svelte"
import type {DerivedFields, LightSong, StoredFields, WholeSong} from "./songRecords"
import {openZangoLibrary} from "./zangoStorage"

export type SongInfo = {
    /**
     * The game the song is for: its `data.appName` when that is one of the library's known games,
     * otherwise the game its record keeps, otherwise the library's.
     */
    readonly game: string
    readonly song: LightSong
    readonly stored: StoredFields
    readonly derived: DerivedFields
}

/** What the reading methods accept as an id. A missing or empty one is "no such song", never an error. */
export type Id = string | null | undefined

export interface SongStorage {
    /**
     * The whole song, or null. Both records read in one transaction. Null for a missing or empty id.
     * Rejects with SongDamaged when the details are there and the notes are not: never a song without notes.
     */
    get(id: Id): Promise<SerializedSong | null>
    /** The light part only. Never reads notes. */
    info(id: Id): Promise<SongInfo | null>
    /** Every song's light part, in list order. Never reads notes, and never leaves a song out. */
    allInfo(): Promise<SongInfo[]>
    /** Adds a song under a new id, last in list order, and answers the id. The song given is not changed. */
    add(song: WholeSong): Promise<string>
    /**
     * Writes the whole song under song.id, replacing what is stored: nothing is merged. Answers whether it wrote.
     * - A song that is not stored is added, last in list order; with `onlyIfStored`, nothing is written.
     * - `keepLibrary` keeps the stored song's `library` field, as an editor's save does.
     * - Rejects, before any transaction, a song with no id or with `_light`.
     */
    put(song: WholeSong & {id: string}, options?: PutOptions): Promise<boolean>
    /**
     * Changes light fields only, read and written in one transaction. `change` must be synchronous and must not
     * change the id or add a note field; it answers undefined to leave the song as it is. False with no such song.
     */
    patch(id: Id, change: (song: LightSong) => LightSong | undefined): Promise<boolean>
    /**
     * Removes the song. With `fromCopyToo`, the v4 record it was moved from is removed afterwards, in a step
     * of its own that cannot fail the removal (D2, R18).
     */
    remove(id: Id, options?: RemoveOptions): Promise<void>
    /** Removes every song. With `copyToo`, the v4 store is emptied afterwards, in the same way (D2, R18). */
    clear(options?: ClearOptions): Promise<void>
    /**
     * Visits every whole song in list order, one in memory at a time. Not one transaction. A damaged song
     * is not visited; the answer lists the ids that were left out.
     */
    each(visit: (song: SerializedSong) => void | Promise<void>): Promise<{damaged: string[]}>
}

export type PutOptions = {keepLibrary?: boolean, onlyIfStored?: boolean}
export type RemoveOptions = {fromCopyToo?: boolean}
export type ClearOptions = {copyToo?: boolean}

/**
 * Folders and themes: each is stored whole, as it is given, and handed out the same way.
 * - `all()` is in list order. A stored one is handed out as it is stored, even with no usable id.
 * - `get` answers null for a missing or empty id (`ThemeProvider.load()` asks for the theme '').
 * - `add` gives a new id and puts it last; the value given is not changed.
 * - `put` replaces one that is stored and keeps its place; one that is not is added last, under the
 *   id it brings (sync writes a folder under the id the Account gave it). Rejects a value with no id.
 */
export interface ValueStorage<T extends {id: string | null}> {
    all(): Promise<T[]>
    get(id: Id): Promise<T | null>
    add(value: T): Promise<string>
    put(value: T): Promise<void>
    remove(id: Id, options?: RemoveOptions): Promise<void>
    clear(options?: ClearOptions): Promise<void>
}

export type FolderStorage = ValueStorage<SerializedFolder>
export type ThemeStorage = ValueStorage<SerializedTheme>

export type LibraryOptions = {
    /** The game of the library: the last answer of SongInfo.game's rule. */
    game: string
    /** Every game a song's `data.appName` may name. */
    knownGames: readonly string[]
}

/**
 * Where a library stands, as the shell shows it (StorageGate.svelte). The whole set is named here
 * so that the Dexie storage only adds what produces each (plan tasks 2.1 to 2.7):
 * - `opening`: the database is being opened; calls wait.
 * - `waiting`: the open would change the database's version, and other tabs of the App are open.
 * - `moving`: the songs are being copied out of the v4 stores.
 * - `blocked`: another tab holds a connection that blocks the version change.
 * - `newer`: a newer build has changed the database. Every call rejects with StorageNewer, for good.
 * - `failed`: the open or the move failed; calls wait for a retry.
 * - `ready`: calls run.
 *
 * zangodb's storage is only ever `ready`, or `newer` once a call failed and the installed version
 * showed why.
 */
export type StorageState = "opening" | "waiting" | "moving" | "blocked" | "newer" | "failed" | "ready"

/** A library's state, for code outside this folder: what it is now, and each change as it comes. */
export interface StorageStatus {
    readonly state: StorageState
    /** Calls `listener` with every later state; the function it answers stops that. */
    watch(listener: (state: StorageState) => void): () => void
}

/** The state an implementation keeps for its library, and sets. Plain TypeScript: no Svelte here. */
export class StorageStatusCell implements StorageStatus {
    #state: StorageState
    readonly #listeners = new Set<(state: StorageState) => void>()

    constructor(state: StorageState) {
        this.#state = state
    }

    get state(): StorageState {
        return this.#state
    }

    set(next: StorageState) {
        if (next === this.#state) return
        this.#state = next
        for (const listener of [...this.#listeners]) {
            try {
                listener(next)
            } catch (error) {
                // one listener's fault must not keep the others, or the storage call, from going on
                console.error(error)
            }
        }
    }

    watch(listener: (state: StorageState) => void): () => void {
        this.#listeners.add(listener)
        return () => {
            this.#listeners.delete(listener)
        }
    }
}

/** The storages of one database. */
export type Library = {
    readonly name: string
    readonly game: string
    readonly songs: SongStorage
    readonly folders: FolderStorage
    readonly themes: ThemeStorage
    readonly status: StorageStatus
}

/** A newer build has changed the database: this build must neither read nor write it. */
export class StorageNewer extends Error {
    constructor(message = "A newer version of the App has changed the database", options?: ErrorOptions) {
        super(message, options)
        this.name = "StorageNewer"
    }
}

/** A song whose details are stored and whose notes are not. */
export class SongDamaged extends Error {
    readonly id: string

    constructor(id: string) {
        super(`The song ${id} has no notes stored`)
        this.name = "SongDamaged"
        this.id = id
    }
}

/**
 * The storages of the database `databaseName`. Until the Dexie storage replaces zangodb, only the
 * database Database.ts opened when it was imported can be answered for; any other name throws.
 */
export function openLibrary(databaseName: string, options: LibraryOptions): Library {
    return openZangoLibrary(databaseName, options)
}
