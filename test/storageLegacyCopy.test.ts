// The v4 copy (src/lib/core/Services/Database/legacyCopy.ts and
// src/lib/core/Services/legacyCopyDownload.ts; plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.6), through the Dexie library: a damaged
// song restored in place, never bringing back a deleted song nor touching an edited one, a song the
// move skipped only counted (2026-12-11-local-song-storage-cuts.md, cut 3), what the backup page is
// told, and the file of the copy, through Dexie and raw on a database Dexie could not open. After each, the v4 stores are record for record
// what they were (R1), but for what a test removed from them on purpose.
//
// How it runs, as test/storageDexie.test.ts: fake-indexeddb (test/setup.ts) is the global IndexedDB,
// every test opens its libraries under names of its own (freshV4Name), and every library is closed
// after it. The fixture closes zangodb's connections itself (R6). Records are damaged and read with
// raw IndexedDB, never through the storage. A song is made to be skipped by the move as it is in a
// browser: its v4 record can no longer be read (test/unreadableRecord.ts).
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {APP_NAME, songService} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {openDexieLibrary, type DexieLibrary, type DexieLibraryOptions, type LibraryEvent} from '$core/Services/Database/dexieStorage'
import type {CopyPiece} from '$core/Services/Database/legacyCopy'
import {MOVE_KEY, v4SongParts} from '$core/Services/Database/moveFromV4'
import {join, split} from '$core/Services/Database/songRecords'
import {installedVersion} from '$core/Services/Database/installedVersion'
import {copyFile, copyFileName, downloadCopy} from '$core/Services/legacyCopyDownload'
import {FileService} from '$core/Services/FileService'
import {readFixture} from './golden'
import {buildV4Database, freshV4Name, V4_NATIVE_VERSION, V4_STORES, type V4Database, type V4Record} from './storageV4Fixture'
import {unreadableRecords} from './unreadableRecord'

const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
const NEW_STORES = ['songDetails', 'songNotes', 'folderRecords', 'themeRecords', 'meta'] as const

type AnyRecord = Record<string, any>

// --- Libraries, closed after every test ----------------------------------------------------------

const made: {close(): void}[] = []

afterEach(() => {
    for (const each of made.splice(0)) each.close()
})

const noWait = async () => {}

function library(name: string, options: Partial<DexieLibraryOptions> = {}): DexieLibrary {
    const opened = openDexieLibrary(name, {game: APP_NAME, knownGames: KNOWN_GAMES, waitForOtherTabs: noWait, ...options})
    made.push(opened)
    return opened
}

/** Counts, before the library opens, every write and every read that asks for records, per table. */
function instrument(target: DexieLibrary, intercept?: (table: string, request: any, next: () => Promise<any>) => Promise<any>) {
    const writes = new Map<string, number>()
    const records = new Map<string, number>()
    const wholeQueries = new Map<string, number>()
    const add = (map: Map<string, number>, table: string) => map.set(table, (map.get(table) ?? 0) + 1)
    target.db.use({
        stack: 'dbcore',
        name: 'storageLegacyCopyTest',
        create: down => ({
            ...down,
            table(tableName: string) {
                const table = down.table(tableName)
                return {
                    ...table,
                    get: request => (add(records, tableName), table.get(request)),
                    getMany: request => (add(records, tableName), table.getMany(request)),
                    query: request => {
                        if (request.values) add(wholeQueries, tableName)
                        return table.query(request)
                    },
                    openCursor: request => {
                        if (request.values) add(wholeQueries, tableName)
                        return table.openCursor(request)
                    },
                    mutate: request => {
                        add(writes, tableName)
                        return intercept ? intercept(tableName, request, () => table.mutate(request)) : table.mutate(request)
                    },
                }
            },
        }),
    })
    const read = (map: Map<string, number>) => (table: string) => map.get(table) ?? 0
    return {
        writes: read(writes),
        records: read(records),
        wholeQueries: read(wholeQueries),
        reset: () => {
            writes.clear()
            records.clear()
            wholeQueries.clear()
        },
    }
}

// --- Raw IndexedDB, never through Dexie ---------------------------------------------------------

function rawOpen(name: string): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onupgradeneeded = () => request.transaction!.abort()
        request.onsuccess = () => resolve(request.result)
        request.onerror = event => {
            event.preventDefault()
            reject(new Error(`rawOpen: ${name} does not exist or cannot be opened (${request.error?.name})`))
        }
    })
}

/** Every record of the given stores, each store in key order. */
async function rawRead(name: string, stores: readonly string[]): Promise<Record<string, any[]>> {
    const db = await rawOpen(name)
    try {
        const read: Record<string, any[]> = {}
        const transaction = db.transaction([...stores], 'readonly')
        await Promise.all(stores.map(store => new Promise<void>((resolve, reject) => {
            const request = transaction.objectStore(store).getAll()
            request.onsuccess = () => {
                read[store] = request.result
                resolve()
            }
            request.onerror = () => reject(request.error)
        })))
        return read
    } finally {
        db.close()
    }
}

/** The database's native version and store names, read raw. */
async function rawShape(name: string): Promise<{version: number, stores: string[]}> {
    const db = await rawOpen(name)
    try {
        return {version: db.version, stores: [...db.objectStoreNames].sort()}
    } finally {
        db.close()
    }
}

/** Deletes the record `key` of `store` behind the library's back. */
async function rawDelete(name: string, store: string, key: IDBValidKey): Promise<void> {
    const db = await rawOpen(name)
    try {
        await new Promise<void>((resolve, reject) => {
            const transaction = db.transaction(store, 'readwrite')
            transaction.objectStore(store).delete(key)
            transaction.oncomplete = () => resolve()
            transaction.onabort = () => reject(transaction.error)
        })
    } finally {
        db.close()
    }
}

function inKeyOrder(records: V4Record[]): V4Record[] {
    return [...records].sort((a, b) => indexedDB.cmp(a._id, b._id))
}

const sameKey = (a: unknown, b: unknown) => a !== null && a !== undefined && b !== null && b !== undefined
    && indexedDB.cmp(a, b) === 0

/** The v4 stores are the fixture's, record for record, but for the records named in `removed`. */
async function expectCopy(built: V4Database, removed: Partial<Record<'songs' | 'folders', V4Record[] | 'all'>> = {}) {
    const read = await rawRead(built.name, V4_STORES)
    for (const store of V4_STORES) {
        const gone = store === 'songs' || store === 'folders' ? removed[store] : undefined
        const expected = gone === 'all' ? [] : inKeyOrder(built[store]).filter(record => !(gone ?? []).includes(record))
        expect(read[store], store).toStrictEqual(expected)
    }
}

// --- Time limits ---------------------------------------------------------------------------------

async function within<T>(promise: PromiseLike<T>, what: string, ms = 5000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            Promise.resolve(promise),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(`${what}: not settled after ${ms} ms`)), ms)
            }),
        ])
    } finally {
        clearTimeout(timer)
    }
}

async function until(check: () => boolean, what: string, ms = 5000): Promise<void> {
    const end = Date.now() + ms
    while (!check()) {
        if (Date.now() > end) throw new Error(`${what}: not so after ${ms} ms`)
        await new Promise(resolve => setTimeout(resolve, 5))
    }
}

// --- Libraries on the fixture --------------------------------------------------------------------

/**
 * A library on a new v4 fixture, moved, with what it told. With `skip`, the record of that v4 song
 * can no longer be read (`lost`), and so the move skips it.
 */
async function moved(label: string, skip?: (built: V4Database) => V4Record) {
    const built = await buildV4Database(freshV4Name(label))
    const events: LibraryEvent[] = []
    const target = library(built.name, {onEvent: event => events.push(event)})
    const skipped = skip?.(built)
    const lost = unreadableRecords('songs', skipped === undefined ? [] : [skipped._id])
    target.db.use(lost.middleware)
    const counted = instrument(target)
    target.start()
    await within(target.settled(), 'the move and the start\'s pass')
    return {built, target, events, counted, lost}
}

/** The id of the song moved from `v4`. */
async function idOf(target: DexieLibrary, v4: V4Record): Promise<string> {
    const found = (await target.songs.allInfo()).find(info => sameKey(info.stored.fromV4, v4._id))
    if (!found) throw new Error(`no song was moved from ${String(v4._id)}`)
    return found.song.id
}

/** The note fields of a v4 song, as the move splits them. */
function noteFieldsOf(v4: V4Record): AnyRecord {
    const {_id, _light, ...song} = structuredClone(v4)
    return split({...song, id: 'x'} as any).fields
}

function withoutKey(record: AnyRecord): AnyRecord {
    const {_id, ...rest} = record
    return rest
}

async function piecesOf(target: DexieLibrary): Promise<CopyPiece[]> {
    const pieces: CopyPiece[] = []
    for await (const piece of target.copy.pieces()) pieces.push(piece)
    return pieces
}

/** The fixture's v4 database, never opened by Dexie: a library whose open fails at once, `failed`. */
async function failedLibrary(name: string): Promise<DexieLibrary> {
    const target = library(name, {installedVersion: () => Promise.reject(new Error('the installed version cannot be read'))})
    target.start()
    await until(() => target.status.state === 'failed', 'the failed open')
    expect(target.db.isOpen()).toBe(false)
    return target
}

// =================================================================================================

describe('restoring a damaged song', () => {
    /** Damages the song `id` (its notes record deleted), and answers what is there before the restore. */
    async function damage(built: V4Database, target: DexieLibrary, id: string) {
        await rawDelete(built.name, 'songNotes', id)
        expect((await target.integrity.check()).damaged).toEqual([id])
        const {songDetails} = await rawRead(built.name, ['songDetails'])
        const infos = await target.songs.allInfo()
        return {
            details: songDetails.find(record => record.id === id)!,
            count: infos.length,
            place: infos.findIndex(info => info.song.id === id),
        }
    }

    /** The song the move made of `v4` under `id`, whole. */
    function movedSong(v4: V4Record, id: string): AnyRecord {
        const parts = v4SongParts(structuredClone(v4), id)
        return join(parts.song, parts.fields)
    }

    /** The details of a song written since the move, restored: the record's own fields kept, `stored` as a write leaves it. */
    function expectRestoredRecord(details: AnyRecord, before: AnyRecord) {
        expect(details).toMatchObject({id: before.id, order: before.order, game: before.game, derived: {version: 0}})
        expect(details.stored).toStrictEqual({
            createdAt: before.stored.createdAt,
            writtenAt: expect.any(Number),
            revision: before.stored.revision + 1,
            fromV4: before.stored.fromV4,
        })
    }

    it('never written since the move: gets only its notes back, and its details record is byte for byte what it was', async () => {
        const {built, target, events, counted} = await moved('restore-damaged')
        const v4 = built.versions.composedV5
        const id = await idOf(target, v4)
        const before = await damage(built, target, id)
        expect(before.details.stored.revision).toBe(0)
        counted.reset()

        expect(await within(target.copy.restoreDamaged(id), 'the restore')).toEqual({restored: true, id, what: 'notes'})
        // only the notes record is written
        for (const table of [...NEW_STORES, ...V4_STORES]) expect(counted.writes(table), table).toBe(table === 'songNotes' ? 1 : 0)

        const {songDetails, songNotes} = await rawRead(built.name, ['songDetails', 'songNotes'])
        // the details are not touched; the notes are the v4 record's
        expect(songDetails.find(record => record.id === id)).toStrictEqual(before.details)
        expect(songNotes.find(record => record.id === id)).toStrictEqual({id, fields: noteFieldsOf(v4)})
        const song = await target.songs.get(id) as AnyRecord
        expect(song).toStrictEqual(join(before.details.song, noteFieldsOf(v4)))
        expect(song).toStrictEqual(movedSong(v4, id))
        expect(song.folderId).toBe(built.special.folderA.id)
        expect((await target.songs.allInfo()).length).toBe(before.count)
        expect(target.integrity.last).toMatchObject({damaged: [], orphanNotes: 0})
        expect(events.filter(event => event.type === 'restored')).toEqual([{type: 'restored', from: 'damaged'}])
        await expectCopy(built)
    })

    it('renamed and moved to a folder since the move: comes back whole and readable, with its current name and folder, in its place', async () => {
        const {built, target, events, counted} = await moved('restore-damaged-renamed')
        const v4 = built.versions.composedV5
        const id = await idOf(target, v4)
        const folderB = built.special.folderB.id as string
        await target.songs.patch(id, song => ({...song, name: 'Renamed after the move', folderId: folderB}))
        const before = await damage(built, target, id)
        expect(before.details.stored.revision).toBe(1)
        counted.reset()

        expect(await within(target.copy.restoreDamaged(id), 'the restore')).toEqual({restored: true, id, what: 'song'})
        // one song's two records, nothing else
        for (const table of [...NEW_STORES, ...V4_STORES]) {
            expect(counted.writes(table), table).toBe(table === 'songNotes' || table === 'songDetails' ? 1 : 0)
        }

        const {songDetails} = await rawRead(built.name, ['songDetails'])
        expectRestoredRecord(songDetails.find(record => record.id === id)!, before.details)
        const song = await target.songs.get(id) as AnyRecord
        expect(song).toStrictEqual({...movedSong(v4, id), name: 'Renamed after the move', folderId: folderB})
        expect(songService.parseSong({...song}).name).toBe('Renamed after the move')
        const infos = await target.songs.allInfo()
        expect(infos.length).toBe(before.count)
        expect(infos.findIndex(info => info.song.id === id)).toBe(before.place)
        expect(target.integrity.last).toMatchObject({damaged: [], orphanNotes: 0})
        expect(events.filter(event => event.type === 'restored')).toEqual([{type: 'restored', from: 'damaged'}])
        await expectCopy(built)
    })

    it('saved since the move in a newer format: comes back as the v4 song, readable, under its id and in its place, with its current name, folder and library', async () => {
        const {built, target} = await moved('restore-damaged-saved')
        const v4 = built.versions.composedV3
        const id = await idOf(target, v4)
        const folderB = built.special.folderB.id as string
        const library = {downloadedFrom: {id: 'downloadedFromSong01', version: 2}}
        // the person opened it in the composer and saved it: the current format, other notes
        const saved = {...structuredClone(readFixture('composed-song-v5').serialized), id, name: 'Saved after the move', folderId: folderB, library}
        expect(await target.songs.put(saved)).toBe(true)
        const before = await damage(built, target, id)
        expect(before.details.song.version).not.toBe(movedSong(v4, id).version)
        const v4Notes = Object.keys(noteFieldsOf(v4)).sort()
        expect(Object.keys(split({...saved} as any).fields).sort()).not.toEqual(v4Notes)

        expect(await within(target.copy.restoreDamaged(id), 'the restore')).toEqual({restored: true, id, what: 'song'})

        const {songDetails} = await rawRead(built.name, ['songDetails'])
        expectRestoredRecord(songDetails.find(record => record.id === id)!, before.details)
        const song = await target.songs.get(id) as AnyRecord
        expect(song).toStrictEqual({...movedSong(v4, id), name: 'Saved after the move', folderId: folderB, library})
        // readable, as the App reads it (R5: on a copy)
        const parsed = songService.parseSong({...song})
        expect(parsed.name).toBe('Saved after the move')
        expect(parsed.id).toBe(id)
        const infos = await target.songs.allInfo()
        expect(infos.length).toBe(before.count)
        expect(infos.findIndex(info => info.song.id === id)).toBe(before.place)
        await expectCopy(built)
    })

    it('says why it did not restore, and writes nothing: no such song, a song deleted after the move, one not damaged, one made after the move, one whose v4 record is gone', async () => {
        const {built, target, counted, events} = await moved('restore-damaged-refused')
        // a song deleted after the move
        const deleted = await idOf(target, built.versions.recordedV2)
        await target.songs.remove(deleted)
        // a song edited after the move: it has its notes
        const edited = await idOf(target, built.versions.composedV4)
        const editedSong = await target.songs.get(edited) as AnyRecord
        await target.songs.put({...editedSong, name: 'Edited', bpm: 99} as any)
        // a song made after the move, damaged
        const added = await target.songs.add({...structuredClone(readFixture('composed-song-v5').serialized), id: null, name: 'Made after', folderId: null})
        await rawDelete(built.name, 'songNotes', added)
        // a moved song, damaged, whose v4 record a test removes behind the library's back
        const goneV4 = built.versions.vsrgV2
        const gone = await idOf(target, goneV4)
        await rawDelete(built.name, 'songNotes', gone)
        await rawDelete(built.name, 'songs', goneV4._id)

        const before = await rawRead(built.name, [...NEW_STORES, ...V4_STORES])
        const count = (await target.songs.allInfo()).length
        counted.reset()
        expect(await target.copy.restoreDamaged('no-such-song')).toEqual({restored: false, reason: 'noSuchSong'})
        expect(await target.copy.restoreDamaged('')).toEqual({restored: false, reason: 'noSuchSong'})
        expect(await target.copy.restoreDamaged(deleted)).toEqual({restored: false, reason: 'noSuchSong'})
        expect(await target.copy.restoreDamaged(edited)).toEqual({restored: false, reason: 'notDamaged'})
        expect(await target.copy.restoreDamaged(added)).toEqual({restored: false, reason: 'noFromV4'})
        expect(await target.copy.restoreDamaged(gone)).toEqual({restored: false, reason: 'notInCopy'})
        for (const table of [...NEW_STORES, ...V4_STORES]) expect(counted.writes(table), table).toBe(0)
        expect(await rawRead(built.name, [...NEW_STORES, ...V4_STORES])).toStrictEqual(before)
        expect((await target.songs.allInfo()).length).toBe(count)
        expect(await target.songs.get(deleted)).toBeNull()
        expect(await target.songs.get(edited)).toMatchObject({name: 'Edited', bpm: 99})
        expect(target.integrity.last!.damaged).toEqual([added, gone].sort((a, b) => indexedDB.cmp(a, b)))
        expect(events.some(event => event.type === 'restored')).toBe(false)
        await expectCopy(built, {songs: [goneV4]})
    })
})

describe('restoring a damaged song whose v4 record can no longer be read', () => {
    it('restores nothing and writes nothing: the copy does not hold it any more', async () => {
        const {built, target, counted} = await moved('restore-damaged-unreadable')
        const v4 = built.versions.composedV4
        const id = await idOf(target, v4)
        await rawDelete(built.name, 'songNotes', id)
        const lost = unreadableRecords('songs', [v4._id])
        // a second page load on the same database, where the record's file is gone
        const later = library(built.name)
        later.db.use(lost.middleware)
        const before = await rawRead(built.name, [...NEW_STORES, ...V4_STORES])
        counted.reset()
        expect(await later.copy.restoreDamaged(id)).toEqual({restored: false, reason: 'notInCopy'})
        expect(lost.failed()).toBe(1)
        expect(await rawRead(built.name, [...NEW_STORES, ...V4_STORES])).toStrictEqual(before)
        expect(later.integrity.last!.damaged).toEqual([id])
    })
})

describe('restoring a damaged song whose notes can no longer be read (F23)', () => {
    /** A moved library, then a later page load in which the notes of the song moved from `v4` cannot be read. */
    async function laterWithUnreadableNotes(label: string, v4Of: (built: V4Database) => V4Record, before?: (target: DexieLibrary, id: string) => Promise<void>) {
        const {built, target} = await moved(label)
        const v4 = v4Of(built)
        const id = await idOf(target, v4)
        await before?.(target, id)
        target.close()
        const lost = unreadableRecords('songNotes', [id])
        const later = library(built.name)
        later.db.use(lost.middleware)
        await expect(later.songs.get(id)).rejects.toMatchObject({name: 'SongDamaged'})
        // found before the start's check answered: listed once it has
        await within(later.settled(), 'the later start')
        expect(later.integrity.last!.damaged).toEqual([id])
        return {built, later, v4, id, lost}
    }

    // The notes are read once, in a read of their own: the transaction that writes never reads them,
    // as in a browser that read would abort it (F25), and here it would answer `notInCopy`.
    it('never written since the move: gets its notes back over the unreadable record, read once before', async () => {
        const {built, later, v4, id, lost} = await laterWithUnreadableNotes('restore-unreadable-notes', b => b.versions.composedV5)
        const failed = lost.failed()
        expect(await within(later.copy.restoreDamaged(id), 'the restore')).toEqual({restored: true, id, what: 'notes'})
        expect(lost.failed()).toBe(failed + 1)
        expect(later.integrity.last!.damaged).toEqual([])
        const {songNotes} = await rawRead(built.name, ['songNotes'])
        expect(songNotes.find(record => record.id === id)).toStrictEqual({id, fields: noteFieldsOf(v4)})
        // the file is back as the put made it (F24)
        lost.lose(false)
        const parts = v4SongParts(structuredClone(v4), id)
        expect(await later.songs.get(id)).toStrictEqual(join(parts.song, parts.fields))
        await expectCopy(built)
    })

    it('renamed since the move: comes back whole, as it was in the copy, with its current name', async () => {
        const {built, later, v4, id} = await laterWithUnreadableNotes('restore-unreadable-notes-renamed', b => b.versions.composedV4, async (target, id) => {
            await target.songs.patch(id, song => ({...song, name: 'Renamed before the loss'}))
        })
        expect(await within(later.copy.restoreDamaged(id), 'the restore')).toEqual({restored: true, id, what: 'song'})
        const {songNotes, songDetails} = await rawRead(built.name, ['songNotes', 'songDetails'])
        expect(songNotes.find(record => record.id === id)).toStrictEqual({id, fields: noteFieldsOf(v4)})
        expect(songDetails.find(record => record.id === id)!.song.name).toBe('Renamed before the loss')
        expect(later.integrity.last!.damaged).toEqual([])
        await expectCopy(built)
    })
})

describe('a song the move skipped', () => {
    it('is counted for the backup page, and its record is never read again', async () => {
        const skippedV4 = (built: V4Database) => built.special.dateKey
        const {built, target, lost} = await moved('skipped-counted', skippedV4)
        expect(lost.failed()).toBe(1)
        expect((await target.move.record())!.skipped).toEqual([{key: skippedV4(built)._id, position: expect.any(Number), unreadable: true}])
        expect((await target.copy.summary()).skipped).toBe(1)
        expect((await target.songs.allInfo()).some(info => sameKey(info.stored.fromV4, skippedV4(built)._id))).toBe(false)
        expect(lost.failed(), 'no read of it after the move').toBe(1)
        await expectCopy(built)
    })

    it('when "Delete all" emptied the copy, is counted no more', async () => {
        const skippedV4 = (built: V4Database) => built.special.dateKey
        const {built, target} = await moved('skipped-gone', skippedV4)
        expect((await target.copy.summary()).skipped).toBe(1)
        await target.songs.clear({copyToo: true})
        await within(target.settled(), 'the removal from the copy')
        await expectCopy(built, {songs: 'all'})
        expect((await target.move.record())!.skipped).toEqual([])
        expect((await target.copy.summary()).skipped).toBe(0)
        expect(await target.songs.allInfo()).toEqual([])
    })
})

describe('what the backup page is told', () => {
    it('through Dexie: the songs and folders in the copy, the date of the move, how many songs were skipped, and the damaged songs with their names', async () => {
        const skippedV4 = (built: V4Database) => built.versions.vsrgV1
        const {built, target} = await moved('summary', skippedV4)
        const damaged = await idOf(target, built.special.withLibrary)
        await target.songs.patch(damaged, song => ({...song, name: 'Damaged, renamed'}))
        await rawDelete(built.name, 'songNotes', damaged)
        const record = (await target.move.record())!

        const summary = await within(target.copy.summary(), 'the summary')
        expect(summary).toEqual({
            read: 'dexie',
            songs: built.songs.length,
            folders: built.folders.length,
            movedAt: record.finishedAt,
            skipped: 1,
            damaged: [{id: damaged, name: 'Damaged, renamed'}],
        })
        expect(target.integrity.last!.damaged).toEqual([damaged])
        await expectCopy(built)
    })

    it('raw, after an open failed on a database the move had finished: the copy and the move\'s record, the damaged not known', async () => {
        const skippedV4 = (built: V4Database) => built.versions.composedV2
        const first = await moved('summary-raw', skippedV4)
        const record = (await first.target.move.record())!
        first.target.close()
        const target = await failedLibrary(first.built.name)
        const summary = await within(target.copy.summary(), 'the summary')
        expect(summary).toEqual({
            read: 'raw',
            songs: first.built.songs.length,
            folders: first.built.folders.length,
            movedAt: record.finishedAt,
            skipped: 1,
            damaged: null,
        })
        expect(target.db.isOpen()).toBe(false)
    })

    it('raw, on a v4 database never moved: no move, nothing skipped', async () => {
        const built = await buildV4Database(freshV4Name('summary-v4'))
        const target = await failedLibrary(built.name)
        expect(await within(target.copy.summary(), 'the summary')).toEqual({
            read: 'raw', songs: built.songs.length, folders: built.folders.length, movedAt: null, skipped: 0, damaged: null,
        })
        expect(await rawShape(built.name)).toEqual({version: V4_NATIVE_VERSION, stores: [...V4_STORES].sort()})
    })
})

describe('the copy as a file', () => {
    /** What the file must hold: every v4 folder, then every v4 song, as stored, without `_id`. */
    async function expectedPieces(name: string) {
        const read = await rawRead(name, ['folders', 'songs'])
        return [
            ...read.folders.map(record => ({list: 'folders', key: record._id, json: JSON.stringify(withoutKey(record))})),
            ...read.songs.map(record => ({list: 'songs', key: record._id, json: JSON.stringify(withoutKey(record))})),
        ]
    }

    it('through Dexie: every v4 song, the unreadable one too, byte for byte what the store holds without `_id`, one record at a time', async () => {
        const {built, target, counted} = await moved('file-dexie')
        counted.reset()
        const pieces = await within(piecesOf(target), 'the pieces')
        expect(pieces).toStrictEqual(await expectedPieces(built.name))
        expect(pieces.filter(piece => piece.list === 'songs')).toHaveLength(built.songs.length)
        const unreadable = pieces.find(piece => sameKey(piece.key, built.special.unreadable._id))!
        expect(JSON.parse(unreadable.json!).version).toBe(999)
        // never a whole store in one array: keys first, then one `get` per record
        for (const table of ['songs', 'folders']) expect(counted.wholeQueries(table), table).toBe(0)
        expect(counted.records('songs')).toBe(built.songs.length)
        for (const table of [...NEW_STORES, ...V4_STORES]) expect(counted.writes(table), table).toBe(0)

        const made = await within(copyFile(target.copy), 'the file')
        expect(made).toMatchObject({songs: built.songs.length, folders: built.folders.length, leftOut: []})
        const parsed = JSON.parse(await made.file!.text())
        const read = await rawRead(built.name, ['folders', 'songs'])
        expect(parsed).toEqual(JSON.parse(JSON.stringify([...read.folders, ...read.songs].map(withoutKey))))
        await expectCopy(built)
    })

    it('is a file the App\'s import reads as it reads the records themselves, and downloadCopy hands it over once', async () => {
        const {built, target} = await moved('file-import')
        const hand = vi.fn()
        const answer = await within(downloadCopy(target.copy, hand), 'the download')
        expect(hand).toHaveBeenCalledTimes(1)
        const [file, name] = hand.mock.calls[0]
        expect(file).toBe(answer.file)
        expect(name).toBe(copyFileName())
        expect(name).toMatch(new RegExp(`^${APP_NAME}_Copy_\\d{4}-\\d{2}-\\d{2}\\.${APP_NAME.toLowerCase()}backup$`))
        const parsed = JSON.parse(await (file as Blob).text())
        const read = await rawRead(built.name, ['folders', 'songs'])
        const asStored = JSON.parse(JSON.stringify([...read.folders, ...read.songs].map(withoutKey)))
        const service = new FileService()
        const fromFile = service.splitIntoTypes(parsed)
        expect(fromFile).toEqual(service.splitIntoTypes(asStored))
        expect(fromFile.folders).toHaveLength(built.folders.length)
        expect(fromFile.songs.length).toBeGreaterThan(built.songs.length / 2)
    })

    it('raw, on a database Dexie could not open: every v4 song, and the database\'s version and stores unchanged', async () => {
        const built = await buildV4Database(freshV4Name('file-raw'))
        const shape = await rawShape(built.name)
        const target = await failedLibrary(built.name)
        const pieces = await within(piecesOf(target), 'the pieces')
        expect(pieces).toStrictEqual(await expectedPieces(built.name))
        const made = await within(copyFile(target.copy), 'the file')
        expect(made).toMatchObject({songs: built.songs.length, folders: built.folders.length, leftOut: []})
        expect(target.db.isOpen()).toBe(false)
        expect(target.status.state).toBe('failed')
        expect(await rawShape(built.name)).toEqual(shape)
        expect(shape).toEqual({version: V4_NATIVE_VERSION, stores: [...V4_STORES].sort()})
        expect(await installedVersion(built.name)).toBe(V4_NATIVE_VERSION)
        await expectCopy(built)
    })

    it('leaves out a song whose record can no longer be read, names it, and hands every other', async () => {
        const skippedV4 = (built: V4Database) => built.versions.composedV3
        const {built, target} = await moved('file-unreadable', skippedV4)
        const lostKey = skippedV4(built)._id
        const pieces = await within(piecesOf(target), 'the pieces')
        const expected = await expectedPieces(built.name)
        expect(pieces).toStrictEqual(expected.map(piece => piece.list === 'songs' && sameKey(piece.key, lostKey) ? {...piece, json: null} : piece))
        const hand = vi.fn()
        const made = await within(downloadCopy(target.copy, hand), 'the download')
        expect(made).toMatchObject({songs: built.songs.length - 1, folders: built.folders.length, leftOut: [{list: 'songs', key: lostKey}]})
        expect(hand).toHaveBeenCalledTimes(1)
        const names = (JSON.parse(await (hand.mock.calls[0][0] as Blob).text()) as AnyRecord[]).map(record => record.name)
        expect(names).not.toContain(skippedV4(built).name)
        expect(names).toHaveLength(built.songs.length - 1 + built.folders.length)
    })

    it('an empty copy hands nothing; a database that does not exist is not made', async () => {
        const name = freshV4Name('file-none')
        const target = await failedLibrary(name)
        const hand = vi.fn()
        expect(await within(downloadCopy(target.copy, hand), 'the download')).toEqual({file: null, songs: 0, folders: 0, leftOut: []})
        expect(hand).not.toHaveBeenCalled()
        expect((await indexedDB.databases()).some(database => database.name === name)).toBe(false)
    })

    it('what was removed from the copy is not in it', async () => {
        const {built, target} = await moved('file-removed')
        const removedSong = built.versions.composedV3
        await target.songs.remove(await idOf(target, removedSong), {fromCopyToo: true})
        const folder = (await target.folders.all()).find(each => each.name === built.special.folderB.name)!
        await target.folders.remove(folder.id, {fromCopyToo: true})
        await within(target.settled(), 'the removal from the copy')
        await expectCopy(built, {songs: [removedSong], folders: [built.special.folderB]})

        const pieces = await piecesOf(target)
        expect(pieces).toStrictEqual(await expectedPieces(built.name))
        expect(pieces.some(piece => piece.list === 'songs' && sameKey(piece.key, removedSong._id))).toBe(false)
        expect(pieces.some(piece => piece.list === 'folders' && sameKey(piece.key, built.special.folderB._id))).toBe(false)
        expect(pieces.filter(piece => piece.list === 'songs')).toHaveLength(built.songs.length - 1)
    })
})
