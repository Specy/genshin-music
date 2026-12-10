// The storage interfaces of songStorage.ts over the v4 stores zangodb keeps (Database.ts): phase 1's
// storage, the App's until task 2.11 of the plan (docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md) switched the App to the Dexie storage. Kept here,
// under test/, only for the tests that compare the Dexie storage with what the zangodb build did
// (test/storageDifferential.test.ts, test/storageZango.test.ts and the others that import it); no
// file under src/ may import it (test/storageBoundary.test.ts). Deleted in phase 5.
//
// Every record stays in the shape and the place it has always had: this file changes how the App
// wrote, not what is on disk.
//
// zangodb opens a connection and a transaction per call, so nothing here is one transaction: a
// method that reads and then writes leaves a window between the two, said where it matters.
import {DbInstance} from "./Database"
import type {BaseObject, Collection, Query, UpdateSpec} from "./Collection"
import {Song, type SerializedSong} from "$core/Songs/Song.svelte"
import {readSongLibrary, sameSongLibrary} from "$core/Songs/songLibrary"
import {isNoteField, NOTE_FIELDS, newId, split, type LightSong, type WholeSong} from "$core/Services/Database/songRecords"
import {installedVersion} from "$core/Services/Database/installedVersion"
import {StorageNewer, StorageStatusCell} from "$core/Services/Database/songStorage"
import type {Id, Library, LibraryOptions, PutOptions, SongInfo, SongStorage, ValueStorage} from "$core/Services/Database/songStorage"

/** A record as a v4 store holds it: the value, plus the key `_id` the store gave it. */
type StoredRecord = Record<string, unknown> & {_id?: IDBValidKey}

/** The native version Database.ts opens the database at. A build that changed it left it higher. */
const ZANGO_VERSION = 4

/**
 * Every zangodb call of one library goes through here, so that what to do when one fails is
 * decided in one place (plan task 1.8, fact F4).
 *
 * Once a newer build has raised the database's version, zangodb's open fails on every call, with
 * an error whose name it threw away. The error is never read: the installed version is. Above
 * ZANGO_VERSION, the library is `newer` for good and the call rejects with StorageNewer, the
 * original error as its cause; later calls reject at once, without touching the database (R17).
 * Anything else (the same version, no database, or a version that could not be read) is not
 * newer: the original error goes on as it was, so a real failure is never hidden behind this one.
 *
 * A call that never settles (F17's hang in ensureMigration) is not a failure, and stays as it is.
 */
class Zango {
    constructor(private readonly databaseName: string, private readonly status: StorageStatusCell) {
    }

    async call<T>(call: () => Promise<T>): Promise<T> {
        if (this.isNewer()) throw new StorageNewer()
        try {
            return await call()
        } catch (error) {
            // Another call may have found it out while this one ran.
            if (this.isNewer() || await this.newerInstalled()) {
                this.status.set("newer")
                throw new StorageNewer(undefined, {cause: error})
            }
            throw error
        }
    }

    private isNewer(): boolean {
        return this.status.state === "newer"
    }

    // installedVersion answers within its own limit, so a failed call never hangs here. Could not
    // tell (InstalledVersionUnknown) is never read as newer.
    private async newerInstalled(): Promise<boolean> {
        try {
            const installed = await installedVersion(this.databaseName)
            return installed !== undefined && installed > ZANGO_VERSION
        } catch {
            return false
        }
    }
}

function isMissing(id: unknown): id is null | undefined | "" {
    return id === null || id === undefined || id === ""
}

function withoutKey(record: StoredRecord): Record<string, unknown> {
    const {_id, ...value} = record
    return value
}

/**
 * A stored song as a whole song. A stray `_light` on a stored record is not handed out with it: a
 * whole song carrying the brand could never be written again (every write refuses it).
 */
function wholeSong(record: StoredRecord): SerializedSong {
    const {_id, _light, ...song} = record
    return song as unknown as SerializedSong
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

/**
 * zangodb reads each field name of an update as a dotted path, and "__proto__" as a path would set
 * the record's prototype: such a name cannot be written or removed as the field it is.
 */
function assertWritableNames(names: Iterable<string>) {
    for (const name of names) {
        if (name.includes(".") || name.startsWith("$") || name === "__proto__") {
            throw new TypeError(`The field name "${name}" cannot be written to this storage`)
        }
    }
}

/**
 * Makes the stored record `stored` hold `next`'s fields and no other, apart from the key `_id`
 * and the fields `kept` names, which stay as stored. `$set` writes each field of `next` (an
 * undefined value stays an own key) and `$unset` removes the others (plan fact F17).
 *
 * The update picks the record by its `_id`, never by `id`: it changes the one record that was read,
 * so a second record that shares the song's id is left as it is. `_id` itself is never in the
 * update: an update that carries it fails on any other record, and zangodb then never settles (F17).
 */
async function replace<T extends BaseObject>(
    zango: Zango,
    collection: Collection<T>,
    stored: StoredRecord,
    next: Record<string, unknown>,
    kept: (name: string) => boolean
) {
    if (stored._id === undefined) throw new Error("A stored record without its key cannot be written")
    const written = Object.keys(next).filter(name => name !== "_id")
    const removed = Object.keys(stored).filter(name => name !== "_id" && !kept(name) && !Object.hasOwn(next, name))
    assertWritableNames([...written, ...removed])
    const spec: UpdateSpec = {$set: {}, $unset: {}}
    for (const name of written) spec.$set![name] = next[name]
    for (const name of removed) spec.$unset![name] = ""
    const key = stored._id
    await zango.call(() => collection.updateWith({_id: key}, spec))
}

const NOT_STORED_YET = {createdAt: null, writtenAt: null, revision: 0, fromV4: null}

class ZangoSongStorage implements SongStorage {
    constructor(
        private readonly zango: Zango,
        private readonly collection: Collection<SerializedSong>,
        private readonly game: string,
        private readonly knownGames: ReadonlySet<string>
    ) {
    }

    /** The first record, in `_id` order, whose `id` is `id`. */
    private async first(id: string): Promise<StoredRecord | null> {
        const record = await this.zango.call(() => this.collection.findOne({id} as Query<SerializedSong>))
        return (record ?? null) as StoredRecord | null
    }

    private gameOf(song: Record<string, unknown>): string {
        const data = song.data
        const appName = typeof data === "object" && data !== null ? (data as {appName?: unknown}).appName : undefined
        return typeof appName === "string" && this.knownGames.has(appName) ? appName : this.game
    }

    // Nothing is stamped on a v4 record, so `game` is worked out each time it is read, and `stored`
    // and `derived` say only that nothing is known yet.
    private infoOf(record: StoredRecord): SongInfo {
        const whole = wholeSong(record) as unknown as WholeSong & {id: string}
        const {song} = split(whole)
        return {
            game: this.gameOf(song),
            song: {...song, _light: true} as LightSong,
            stored: {...NOT_STORED_YET},
            derived: {version: 0},
        }
    }

    /** Every stored record in `_id` order, as SongService.getSongs read them. */
    private async listed(): Promise<StoredRecord[]> {
        const songs = await this.zango.call(() => this.collection.find({}))
        const migrated = await this.ensureMigration(songs)
        return migrated as unknown as StoredRecord[]
    }

    // Kept as the builds before this storage had it, faults included, so that nothing on disk changes
    // differently. A song with no id gets one, with its type and folder, written back by its name. The
    // update carries the record's `_id`, so two id-less songs with the same name make it fail and
    // never settle (plan fact F17): listing then hangs. A song with an id gets a missing folder and type
    // in memory only, and when anything was written the list is read again without them. Phase 2's
    // move gives ids once, and reading writes nothing.
    private async ensureMigration(songs: SerializedSong[]): Promise<SerializedSong[]> {
        const migratedId = songs.map(song => {
            return new Promise(async resolve => {
                let hasChanges = false
                if (song.id === undefined || song.id === null) {
                    song.id = newId()
                    song.type = Song.getSongType(song)!
                    song.folderId = null
                    await this.zango.call(() => this.collection.update({name: song.name}, song))
                    hasChanges = true
                }
                if (song.folderId === undefined) song.folderId = null
                if (!song.type) song.type = Song.getSongType(song)!
                resolve(hasChanges)
            })
        })
        const changes = await Promise.all(migratedId)
        if (!changes.some(change => change)) return songs
        return this.zango.call(() => this.collection.find({}))
    }

    async get(id: Id): Promise<SerializedSong | null> {
        if (isMissing(id)) return null
        const record = await this.first(id)
        return record === null ? null : wholeSong(record)
    }

    async info(id: Id): Promise<SongInfo | null> {
        if (isMissing(id)) return null
        const record = await this.first(id)
        return record === null ? null : this.infoOf(record)
    }

    async allInfo(): Promise<SongInfo[]> {
        return (await this.listed()).map(record => this.infoOf(record))
    }

    async add(song: WholeSong): Promise<string> {
        refuseLight(song, "add")
        const id = newId()
        const value = withoutKey(song as unknown as StoredRecord)
        await this.zango.call(() => this.collection.insert({...value, id} as unknown as SerializedSong))
        return id
    }

    // Not one transaction: between the read of the stored song and the update, another write to it
    // can land. Its fields that this song also has are overwritten, and a field it added that this
    // song does not have stays beside this song's.
    async put(song: WholeSong & {id: string}, options: PutOptions = {}): Promise<boolean> {
        refuseLight(song, "put")
        if (isMissing(song.id)) throw new TypeError("put: a song with no id; add it instead")
        let next = withoutKey(song as unknown as StoredRecord)
        const stored = await this.first(song.id)
        if (stored === null) {
            if (options.onlyIfStored) return false
            await this.zango.call(() => this.collection.insert(next as unknown as SerializedSong))
            return true
        }
        if (options.keepLibrary) {
            // As an editor's save always did (SongService.updateEditedSong): a save that remembers
            // the same of the Song Library is written as it is; otherwise the stored song's memory,
            // read as the App reads it, replaces the save's, and that may be none at all.
            const library = readSongLibrary(stored.library)
            if (!sameSongLibrary(readSongLibrary(next.library), library)) next = {...next, library}
        }
        await replace(this.zango, this.collection, stored, next, () => false)
        return true
    }

    // Not one transaction: the read and the update are two zangodb calls. A write landing between them
    // loses its changes to the light fields `change` answers, which were worked out from the read; the
    // notes are never part of the update, so notes written in between stay.
    async patch(id: Id, change: (song: LightSong) => LightSong | undefined): Promise<boolean> {
        if (isMissing(id)) return false
        const stored = await this.first(id)
        if (stored === null) return false
        const answer: unknown = change(this.infoOf(stored).song)
        if (answer === undefined) return true
        if (isThenable(answer)) throw new TypeError("patch: change must answer synchronously")
        if (typeof answer !== "object" || answer === null) throw new TypeError("patch: change must answer a song")
        const changed = answer as Record<string, unknown>
        if (changed.id !== stored.id) throw new TypeError("patch: change must not change the song's id")
        const noteField = NOTE_FIELDS.find(field => field in changed)
        if (noteField !== undefined) throw new TypeError(`patch: change must not write the notes (${noteField})`)
        if ("_id" in changed) throw new TypeError("patch: change must not write the record's key")
        const {_light, ...next} = changed
        await replace(this.zango, this.collection, stored, next, isNoteField)
        return true
    }

    // Every record with this id goes, as SongService.removeSong always did. `fromCopyToo` asks for
    // nothing more: here the v4 stores are the library.
    async remove(id: Id, _options?: {fromCopyToo?: boolean}): Promise<void> {
        if (isMissing(id)) return
        await this.zango.call(() => this.collection.remove({id} as Query<SerializedSong>))
    }

    async clear(_options?: {copyToo?: boolean}): Promise<void> {
        await this.zango.call(() => this.collection.remove({}))
    }

    // Reads every song at once, as SongService.getSongs did; phase 2 reads one at a time.
    async each(visit: (song: SerializedSong) => void | Promise<void>): Promise<{damaged: string[]}> {
        for (const record of await this.listed()) await visit(wholeSong(record))
        return {damaged: []}
    }
}

/**
 * Folders and themes, stored as they are given. A stored one is handed out as it is stored, a
 * folder with no `id` or a theme in the legacy shape included: reading them is the services' work.
 */
class ZangoValueStorage<T extends BaseObject> implements ValueStorage<T> {
    constructor(private readonly zango: Zango, private readonly collection: Collection<T>) {
    }

    async all(): Promise<T[]> {
        const records = await this.zango.call(() => this.collection.find({}))
        return records.map(record => withoutKey(record as unknown as StoredRecord) as unknown as T)
    }

    async get(id: Id): Promise<T | null> {
        if (isMissing(id)) return null
        const record = await this.zango.call(() => this.collection.findOne({id} as Query<T>))
        return record ? withoutKey(record as unknown as StoredRecord) as unknown as T : null
    }

    async add(value: T): Promise<string> {
        const id = newId()
        const next = withoutKey(value as unknown as StoredRecord)
        await this.zango.call(() => this.collection.insert({...next, id} as unknown as T))
        return id
    }

    // Not one transaction, as the song's put.
    async put(value: T): Promise<void> {
        if (typeof value !== "object" || value === null || isMissing(value.id)) {
            throw new TypeError("put: a value with no id; add it instead")
        }
        const next = withoutKey(value as unknown as StoredRecord)
        const stored = await this.zango.call(() => this.collection.findOne({id: value.id} as Query<T>))
        if (!stored) {
            await this.zango.call(() => this.collection.insert(next as unknown as T))
            return
        }
        await replace(this.zango, this.collection, stored as unknown as StoredRecord, next, () => false)
    }

    async remove(id: Id, _options?: {fromCopyToo?: boolean}): Promise<void> {
        if (isMissing(id)) return
        await this.zango.call(() => this.collection.remove({id} as Query<T>))
    }

    async clear(_options?: {copyToo?: boolean}): Promise<void> {
        await this.zango.call(() => this.collection.remove({}))
    }
}

/**
 * The storages of `databaseName`, which must be the database Database.ts opened when it was
 * imported: zangodb is open on that one only, under the name Database.ts worked out for the build.
 */
export function openZangoLibrary(databaseName: string, {game, knownGames}: LibraryOptions): Library {
    // DB keeps its zangodb handle private; the name it was opened with is read from it rather than
    // worked out a second time here.
    const opened = DbInstance["instance"].name
    if (databaseName !== opened) {
        throw new Error(`openLibrary: this build can only open its own database "${opened}", not "${databaseName}"`)
    }
    const known: ReadonlySet<string> = new Set(knownGames)
    const status = new StorageStatusCell("ready")
    const zango = new Zango(databaseName, status)
    return {
        name: databaseName,
        game,
        songs: new ZangoSongStorage(zango, DbInstance.collections.songs, game, known),
        folders: new ZangoValueStorage(zango, DbInstance.collections.folders),
        themes: new ZangoValueStorage(zango, DbInstance.collections.themes),
        status,
        // zangodb opens nothing ahead of the calls and moves nothing: there is nothing to try again.
        retry: () => {},
    }
}
