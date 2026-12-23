// A real "v4" database: the one the App keeps today, built by zangodb itself the way
// src/lib/core/Services/Database/Database.ts builds it (native version 4; the stores `songs`,
// `themes`, `folders` and `translation`, each keyPath `_id` with autoIncrement and no index), and
// filled with records shaped as old and current builds stored them, odd ones included. The storage
// tests run the move to the new stores against it (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 0.2).
//
// WHAT IT HOLDS (buildV4Database), in this insertion order:
//   songs
//     - one song of every stored format: composed v1 (as an old build's read left it: id, type and
//       folderId added, still no `version`), v2, v3, v4 and v5; recorded v1 (the legacy song, see
//       below), v2, v3 and v4; VSRG v1, v2 and v3; and the oldest format, `songNotes` +
//       `composedSong` with no `data`.                                      -> `versions.*`
//     - the legacy song: no `id`, no `type`, no `folderId` (recorded v1)   -> `special.legacy`
//     - no `data.appName`; an appName no game has; the other game's appName -> `special.noAppName`,
//       `special.unknownAppName`, `special.otherGame` (null when the registry has one game only)
//     - two songs sharing one `id`                                          -> `special.sharedId`
//     - an `id` that is a number, an `id` that is ''                        -> `special.numberId`, `special.emptyId`
//     - a record whose `_id` is a string, one whose `_id` is a Date         -> `special.stringKey`, `special.dateKey`
//     - stored as v3, then saved as v5 through zangodb's `update`: it keeps v3's `columns` and
//       `instruments` beside v5's `tracks`                                  -> `special.leftoverColumns`
//     - `version: 999`; a field whose value is `undefined` (an own key `library`); a stray
//       `_light: true`                         -> `special.unreadable`, `special.undefinedField`, `special.strayLight`
//     - songs in two folders                                    -> `special.inFolderA`, `special.inFolderB`
//     - a VSRG chart whose `audioSongId` is `versions.composedV5`'s id  -> `special.chartWithAudio`
//     - a song with a `library` note                                     -> `special.withLibrary`
//     - with `options.sameNameLegacy`: two id-less songs of the same name, last -> `special.sameNameLegacy`
//       (opt-in: they make today's `songService.getSongs()` hang, plan fact F17)
//   folders: two with ids, one with no `id` key       -> `special.folderA`, `special.folderB`, `special.folderNoId`
//   themes: a current one, the legacy shape (no `id`, no `type`, its id under `other.id`), one with
//           no `other`                               -> `special.theme`, `special.legacyTheme`, `special.themeNoOther`
//   translation: one locale record                    -> `special.translation`
//
// WHAT IT RETURNS: for each store, the records in insertion order AS STORED, `_id` included (the
// auto-increment keys are counted from 1, which is why the name must be new). `versions` and
// `special` point at the same objects as the store arrays, so `db.songs.indexOf(db.special.x)`
// works and nothing has to be searched. The arrays are copies: a test may change them freely.
// Reading the store back gives the records in KEY order, not insertion order: numbers, then dates,
// then strings (IndexedDB's key order). Sort with `indexedDB.cmp` on `_id` to compare.
//
// HOW A TEST USES IT:
//   - Isolation: every build needs a database name that does not exist yet (it throws otherwise).
//     zangodb reads the global `indexedDB` (test/setup.ts installs fake-indexeddb/auto), and every
//     test file gets its own global factory, so unique names inside one file are enough:
//     `freshV4Name('label')` gives one.
//   - Connections: zangodb opens a connection per operation and never closes one (R6), and an
//     open connection blocks any later version change (Dexie's included). The builders close
//     every connection they caused before they resolve. A test that reads or writes the database
//     with zangodb itself does it inside `closingZangoConnections(() => ...)`, and
//     `openV4WithZango(name)` gives the zangodb handle the App would have.
//   - One build at a time: the builders wrap `indexedDB.open` while they run, so do not run two in
//     parallel (`Promise.all`); a second one throws rather than tangle the wrappers.
//   - Never run against the App's own database: this file does not import `DbInstance`.
//
// Where each record's shape comes from is said where it is made. Nothing here branches on the
// game: the other game is whichever `storageId` of the registry is not `APP_NAME` (R7).
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import ZangoDb from '@insertish/zangodb'
import {APP_NAME, INSTRUMENTS, INSTRUMENTS_DATA} from './imports'
import {readFixture} from './golden'
import {gamesMeta} from '$lib/games/registry'
import {nominalToNumber} from '$core/Songs/noteIds'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const TEST_SONGS_DIR = path.join(HERE, '..', 'test-songs')
const FIXTURES_DIR = path.join(HERE, 'fixtures')

/** The four stores of the App's database, as Database.ts declares them (no indexes). */
export const V4_STORES = ['songs', 'themes', 'folders', 'translation'] as const
export type V4StoreName = typeof V4_STORES[number]

/** The native version Database.ts opens the App's database at. */
export const V4_NATIVE_VERSION = 4

/** A record as it sits in a v4 store: whatever was put there, plus the key zangodb's store gave it. */
export type V4Record = {_id: IDBValidKey, [field: string]: any}

export type V4BuildOptions = {
    /** Also store two id-less songs with the same name (they make today's getSongs() hang, F17). */
    sameNameLegacy?: boolean
}

export type V4Versions = {
    composedV1: V4Record
    composedV2: V4Record
    composedV3: V4Record
    composedV4: V4Record
    composedV5: V4Record
    recordedV1: V4Record
    recordedV2: V4Record
    recordedV3: V4Record
    recordedV4: V4Record
    vsrgV1: V4Record
    vsrgV2: V4Record
    vsrgV3: V4Record
    /** The oldest format: `songNotes` and `composedSong`, no `data`, no id. */
    oldFormat: V4Record
}

export type V4Special = {
    /** No `id`, no `type`, no `folderId` (the same record as `versions.recordedV1`). */
    legacy: V4Record
    noAppName: V4Record
    unknownAppName: V4Record
    /** A song whose `data.appName` is another game's storageId; null when the registry has one game. */
    otherGame: V4Record | null
    /** Two different songs with one `id`, in insertion order. */
    sharedId: [V4Record, V4Record]
    numberId: V4Record
    emptyId: V4Record
    stringKey: V4Record
    dateKey: V4Record
    /** Stored as composed v3, then saved as v5 with zangodb's update: `columns` and `instruments` stay. */
    leftoverColumns: V4Record
    unreadable: V4Record
    /** Has `library` as an own key whose value is `undefined`. */
    undefinedField: V4Record
    strayLight: V4Record
    inFolderA: V4Record[]
    inFolderB: V4Record[]
    /** A VSRG chart whose `audioSongId` is `versions.composedV5.id`. */
    chartWithAudio: V4Record
    withLibrary: V4Record
    /** Two id-less songs with one name; null unless `options.sameNameLegacy`. */
    sameNameLegacy: [V4Record, V4Record] | null
    folderA: V4Record
    folderB: V4Record
    folderNoId: V4Record
    theme: V4Record
    legacyTheme: V4Record
    themeNoOther: V4Record
    translation: V4Record
}

export type V4Database = {
    name: string
    songs: V4Record[]
    folders: V4Record[]
    themes: V4Record[]
    translation: V4Record[]
    versions: V4Versions
    special: V4Special
}

export type LargeV4Database = {
    name: string
    /** The songs' ids, in insertion order (their `_id`s are 1 to count). */
    ids: string[]
    /** Each song's JSON length as built (without `_id`). */
    sizes: number[]
}

let nameCount = 0

/** A database name no other call in this test file has used. */
export function freshV4Name(label = 'v4'): string {
    nameCount++
    return `storage-v4-fixture-${label}-${nameCount}`
}

/** The zangodb handle the App would have on `name`: Database.ts's constructor call, with the name passed in. */
export function openV4WithZango(name: string): ZangoDb.Db {
    //@ts-ignore zangodb's typings miss the (name, version, config) overload Database.ts uses too
    return new ZangoDb.Db(name, V4_NATIVE_VERSION, {songs: [], themes: [], folders: [], translation: []})
}

let capturing = false

/**
 * Runs `work`, then closes every connection opened through `indexedDB.open` while it ran (zangodb
 * never closes its own, R6), and puts `indexedDB.open` back as it was, also when `work` throws. A
 * request still pending when `work` ends is closed as soon as it opens.
 */
export async function closingZangoConnections<T>(work: () => Promise<T>): Promise<T> {
    if (capturing) throw new Error('closingZangoConnections: another one is running; run builds one at a time')
    const factory = indexedDB
    const ownOpen = Object.getOwnPropertyDescriptor(factory, 'open')
    const open = factory.open
    const requests: IDBOpenDBRequest[] = []
    factory.open = function (...args: Parameters<IDBFactory['open']>) {
        const request = open.apply(factory, args)
        requests.push(request)
        return request
    }
    capturing = true
    try {
        return await work()
    } finally {
        if (ownOpen) Object.defineProperty(factory, 'open', ownOpen)
        else delete (factory as {open?: unknown}).open
        capturing = false
        for (const request of requests) {
            if (request.readyState === 'pending') {
                request.addEventListener('success', () => request.result.close())
                continue
            }
            //an open that failed has no connection to close
            if (request.error === null) request.result.close()
        }
    }
}

async function assertNewDatabase(name: string): Promise<void> {
    const existing = await indexedDB.databases()
    if (existing.some(database => database.name === name)) {
        throw new Error(`storageV4Fixture: a database named "${name}" exists already; use freshV4Name()`)
    }
}

/** Puts records into one store through zangodb and keeps each as stored, `_id` included. */
class StoreWriter {
    readonly stored: V4Record[] = []
    #nextKey = 1

    constructor(private readonly collection: ZangoDb.Collection) {
    }

    async insert(record: Record<string, any>): Promise<V4Record> {
        //zangodb's insert is IDBObjectStore.add: a record that brings its own `_id` (a string, a
        //Date) keeps it and does not move the key generator; any other gets the next number
        const copy = structuredClone(record)
        await this.collection.insert(copy)
        const stored: V4Record = structuredClone(copy) as V4Record
        if (!('_id' in record)) stored._id = this.#nextKey++
        this.stored.push(stored)
        return stored
    }

    /**
     * zangodb's update with a plain document, as Collection.updateById calls it: each field is
     * `$set` on the stored record, so fields the new document lacks stay (plan fact F17).
     */
    async update(record: V4Record, query: Record<string, unknown>, fields: Record<string, any>): Promise<void> {
        await this.collection.update(query, structuredClone(fields))
        Object.assign(record, structuredClone(fields))
    }
}

/** The App's id shape (Database.ts generateId: 8-4-4-4 hex), fixed so the fixture is the same every run. */
function fixedId(n: number): string {
    const hex = n.toString(16).padStart(12, '0')
    return `f1c70000-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`
}

/** The song of the first file of test-songs/ that `match` accepts (each file is a one-song array). */
function testSong(what: string, match: (song: any) => boolean): any {
    const files = fs.readdirSync(TEST_SONGS_DIR).filter(file => file.endsWith('.json')).sort()
    for (const file of files) {
        const parsed = JSON.parse(fs.readFileSync(path.join(TEST_SONGS_DIR, file), 'utf8'))
        const song = Array.isArray(parsed) ? parsed[0] : parsed
        if (match(song)) return song
    }
    throw new Error(`storageV4Fixture: test-songs/ has no ${what} of ${APP_NAME}`)
}

/**
 * An exported file of the 2022 builds is what that build stored plus the extras its toOldFormat()
 * added for the old Sky reader (c2b722fe's ComposedSong.toOldFormat). Storage got serialize()
 * alone, so the extras are taken off.
 */
function withoutExportExtras(song: any): any {
    const {isComposed, pitchLevel, songNotes, bitsPerPage, isEncrypted, ...stored} = song
    return stored
}

/** The storageId of a game that is not the running one, from the registry; null when there is none. */
export function otherGameStorageId(): string | null {
    const ids = Object.values(gamesMeta).map(meta => meta.gameJson.storageId).filter(id => id !== APP_NAME).sort()
    return ids[0] ?? null
}

/** An appName no game in the registry has. */
export const UNKNOWN_APP_NAME = 'NotAGameOfThisApp'

/**
 * Creates `name` with zangodb, fills it as the header says, closes every connection, and returns
 * what it stored. `name` must not exist yet.
 */
export async function buildV4Database(name: string, options: V4BuildOptions = {}): Promise<V4Database> {
    const knownAppNames = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
    if (knownAppNames.includes(UNKNOWN_APP_NAME)) throw new Error(`storageV4Fixture: ${UNKNOWN_APP_NAME} became a game`)
    return closingZangoConnections(async () => {
        await assertNewDatabase(name)
        const db = openV4WithZango(name)
        const songs = new StoreWriter(db.collection('songs'))
        const folders = new StoreWriter(db.collection('folders'))
        const themes = new StoreWriter(db.collection('themes'))
        const translation = new StoreWriter(db.collection('translation'))
        let ids = 0
        const nextId = () => fixedId(++ids)

        // Folders first: songs point at them. FolderService.addFolder stores Folder.serialize()
        // with a generated id (fixture folder.json `named` is that shape).
        const folderA = await folders.insert({...readFixture('folder').named, id: nextId(), name: 'Folder A'})
        const folderB = await folders.insert({type: 'folder', id: nextId(), name: 'Folder B', filterType: 'date-created'})
        // No `id` key at all: nothing in today's code stores one, a record the move must still keep.
        const folderNoId = await folders.insert({type: 'folder', name: 'Folder with no id', filterType: 'date-created'})

        // Songs as SongService.addSong stores them: serialize() with a generated `id` (the
        // fixtures' `serialized` members are serialize() output, id and folderId null).
        const current = (fixture: string, songName: string, folderId: string | null = null) =>
            ({...readFixture(fixture).serialized, name: songName, id: nextId(), folderId})

        // composed v1: the 2022 builds (c2b722fe ComposedSong.serialize) stored data, name, bpm,
        // pitch, breakpoints, instruments (names) and columns with binary layer strings, and no
        // version, id, type or folderId; test-songs/new-format-composed*.json is such a song,
        // exported. A later build's SongService.ensureMigration then wrote back id, type and
        // folderId, and nothing else, which is how a v1 song with an id looks.
        const composedV1File = testSong('composed v1', song =>
            song.data?.appName === APP_NAME && song.data.isComposedVersion === true
            && song.version === undefined && Array.isArray(song.columns))
        const composedV1 = await songs.insert({
            ...withoutExportExtras(composedV1File),
            name: 'Composed v1',
            id: nextId(),
            type: 'composed',
            folderId: null,
        })
        // composed v2 (June 2022, 168a8aea ComposedSong.serialize): type, folderId, id, version 2,
        // instruments as names, columns with hex layer strings. No fixture holds one; the notes are
        // test/composedSong.test.ts's v2 payload.
        const composedV2 = await songs.insert({
            name: 'Composed v2',
            type: 'composed',
            folderId: null,
            bpm: 200,
            pitch: 'C',
            version: 2,
            data: {isComposed: true, isComposedVersion: true, appName: APP_NAME},
            breakpoints: [],
            instruments: [INSTRUMENTS[0]],
            columns: [
                [0, [[0, '1']]],
                [2, [[5, '3']]],
            ],
            id: nextId(),
        })
        const composedV3 = await songs.insert(current('composed-song', 'Composed v3'))
        const composedV4 = await songs.insert(current('composed-song-v4', 'Composed v4'))
        const composedV5 = await songs.insert(current('composed-song-v5', 'Composed v5', folderA.id))

        // recorded v1, the legacy song: the 2022 builds (c2b722fe Song.serialize) stored name,
        // version 1, data, pitch, bpm and notes, with no id, type or folderId, and no read since
        // has written them back. test-songs/new-format-recorded*.json is such a song, exported.
        const recordedV1File = testSong('recorded v1', song =>
            song.data?.appName === APP_NAME && song.version === 1 && Array.isArray(song.notes))
        const legacy = await songs.insert({...withoutExportExtras(recordedV1File), name: 'Legacy recorded v1'})
        const recordedV2 = await songs.insert(current('recorded-song', 'Recorded v2'))
        const recordedV3 = await songs.insert(current('recorded-song-v3', 'Recorded v3'))
        const recordedV4 = await songs.insert(current('recorded-song-v4', 'Recorded v4', folderA.id))
        const vsrgV1 = await songs.insert(current('vsrg-song', 'Vsrg v1'))
        const vsrgV2 = await songs.insert(current('vsrg-song-v2', 'Vsrg v2'))
        const vsrgV3 = await songs.insert(current('vsrg-song-v3', 'Vsrg v3'))
        // The oldest format, test-songs/old-format-composed.json as it is: `songNotes` and
        // `composedSong`, no `data`, no id (getSongType reads it as 'oldSky').
        const oldFormat = await songs.insert({
            ...testSong('old-format song', song =>
                song.data === undefined && Array.isArray(song.songNotes) && Array.isArray(song.composedSong)),
            name: 'Old format',
        })

        const v5 = (songName: string) => current('composed-song-v5', songName)
        const recorded = (songName: string) => current('recorded-song-v4', songName)

        const noAppName = v5('No appName')
        delete noAppName.data.appName
        const noAppNameStored = await songs.insert(noAppName)
        const unknownAppName = v5('Unknown appName')
        unknownAppName.data.appName = UNKNOWN_APP_NAME
        const unknownAppNameStored = await songs.insert(unknownAppName)
        // The other game's own song (its fixture's serialize() output), stored here unconverted.
        const otherAppName = otherGameStorageId()
        let otherGame: V4Record | null = null
        if (otherAppName !== null) {
            const file = path.join(FIXTURES_DIR, otherAppName, 'composed-song-v5.json')
            const serialized = fs.existsSync(file)
                ? JSON.parse(fs.readFileSync(file, 'utf8')).serialized
                : readFixture('composed-song-v5').serialized
            serialized.data.appName = otherAppName
            otherGame = await songs.insert({...serialized, name: 'Other game', id: nextId(), folderId: null})
        }

        const sharedId = nextId()
        const sharedA = await songs.insert({...recorded('Shared id A'), id: sharedId})
        const sharedB = await songs.insert({...v5('Shared id B'), id: sharedId})
        const numberId = await songs.insert({...v5('Number id'), id: 4242})
        const emptyId = await songs.insert({...v5('Empty id'), id: ''})
        // zangodb's insert keeps an `_id` the record brings (IDBObjectStore.add), so these two need
        // no raw IndexedDB: read back, the first has the string key and the second the Date.
        const stringKey = await songs.insert({...recorded('String _id'), _id: 'v4-string-key'})
        const dateKey = await songs.insert({...recorded('Date _id'), _id: new Date(Date.UTC(2023, 0, 1))})

        // Stored as v3, then saved as v5 through zangodb's update (Collection.updateById), as the
        // composer's save did when it opened a v3 song: the update sets v5's fields and leaves
        // v3's `columns` and `instruments` where they were.
        const leftoverId = nextId()
        const leftoverColumns = await songs.insert({...readFixture('composed-song').serialized, name: 'Leftover columns', id: leftoverId, folderId: null})
        await songs.update(leftoverColumns, {id: leftoverId}, {...readFixture('composed-song-v5').serialized, name: 'Leftover columns', id: leftoverId, folderId: null})

        const unreadable = await songs.insert({...v5('Version 999'), version: 999})
        // An own key whose value is undefined, as SongService.setSongLibrary / updateEditedSong
        // write `{...song, library}` with no library: insert keeps the key (structured clone does).
        const undefinedField = await songs.insert({...v5('Undefined field'), library: undefined})
        const strayLight = await songs.insert({...recorded('Stray _light'), _light: true})

        // A chart over another song of the library (VsrgSong's audioSongId), in folder B.
        const chartWithAudio = await songs.insert({
            ...current('vsrg-song-v3', 'Chart with audio', folderB.id),
            audioSongId: composedV5.id,
        })
        // What a song remembers of the Song Library (songLibrary.ts; ids match PUBLISHED_SONG_ID_PATTERN).
        const withLibrary = await songs.insert({
            ...recorded('With library'),
            folderId: folderB.id,
            library: {downloadedFrom: {id: 'downloadedFromSong01', version: 3}, publishedAs: {id: 'publishedAsSong0001'}},
        })

        let sameNameLegacy: [V4Record, V4Record] | null = null
        if (options.sameNameLegacy) {
            const legacyFile = withoutExportExtras(recordedV1File)
            sameNameLegacy = [
                await songs.insert({...legacyFile, name: 'Same name legacy'}),
                await songs.insert({...legacyFile, name: 'Same name legacy', bpm: legacyFile.bpm + 20}),
            ]
        }

        // Themes. ThemeService.addTheme stores the serialized theme with a generated id.
        const themeFixture = readFixture('theme').serialized
        const theme = await themes.insert({...themeFixture, id: nextId()})
        // Before 37d5e968 (2022-08-25) the id lived under `other.id`; ThemeService still reads
        // `theme.id || theme.other.id`, and sets `type`, which those themes did not have either.
        const {id: _themeId, type: _themeType, ...legacyThemeBody} = structuredClone(themeFixture)
        const legacyTheme = await themes.insert({
            ...legacyThemeBody,
            other: {...legacyThemeBody.other, name: 'Legacy theme', id: nextId()},
        })
        // No `other` at all: no build wrote one, and ThemeService.getThemes reads `theme.other.id`.
        const {other: _other, ...themeNoOtherBody} = structuredClone(themeFixture)
        const themeNoOther = await themes.insert({...themeNoOtherBody, id: nextId()})

        // A kept locale, as i18nCache stores it (its SerializedLocale: id, version, locale).
        const translationRecord = await translation.insert({
            id: 'it',
            version: 35,
            locale: {common: {save: 'Salva', cancel: 'Annulla'}},
        })

        const inFolder = (folder: V4Record) => songs.stored.filter(song => song.folderId === folder.id)
        return {
            name,
            songs: songs.stored,
            folders: folders.stored,
            themes: themes.stored,
            translation: translation.stored,
            versions: {
                composedV1, composedV2, composedV3, composedV4, composedV5,
                recordedV1: legacy, recordedV2, recordedV3, recordedV4,
                vsrgV1, vsrgV2, vsrgV3,
                oldFormat,
            },
            special: {
                legacy,
                noAppName: noAppNameStored,
                unknownAppName: unknownAppNameStored,
                otherGame,
                sharedId: [sharedA, sharedB],
                numberId,
                emptyId,
                stringKey,
                dateKey,
                leftoverColumns,
                unreadable,
                undefinedField,
                strayLight,
                inFolderA: inFolder(folderA),
                inFolderB: inFolder(folderB),
                chartWithAudio,
                withLibrary,
                sameNameLegacy,
                folderA,
                folderB,
                folderNoId,
                theme,
                legacyTheme,
                themeNoOther,
                translation: translationRecord,
            },
        }
    })
}

/** mulberry32: a small seeded generator, so the large songs are the same every run. */
function seeded(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/** The id buildLargeV4Database gives song `index`. */
export function largeV4SongId(index: number): string {
    const hex = index.toString(16).padStart(12, '0')
    return `1a26e000-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`
}

/**
 * Song `index` of buildLargeV4Database: a composed v5 song (the composed-song-v5 fixture's shape)
 * whose JSON length is `bytes` or just over it (by less than one note), with notes drawn from a
 * generator seeded by `index` alone. The same (index, bytes) always gives the same song.
 */
export function largeV4Song(index: number, bytes: number): Record<string, any> {
    const template = readFixture('composed-song-v5').serialized
    const random = seeded(index + 1)
    const track = template.tracks[0]
    const instrument = track.instrument.name
    const numbers: number[] = INSTRUMENTS_DATA[instrument].notes.map((note: {nominal: number}) =>
        nominalToNumber(instrument, template.pitch, note.nominal))
    const notes: [number, number, number][] = []
    const song = {
        ...template,
        name: `Large ${index + 1}`,
        id: largeV4SongId(index),
        folderId: null,
        breakpoints: [0],
        columnTempos: [] as number[],
        tracks: [{...track, notes}],
    }
    let size = JSON.stringify(song).length
    let column = 0
    while (size < bytes) {
        if (notes.length > 0 && random() < 0.6) column++
        if (song.columnTempos.length <= column) {
            song.columnTempos.push(0)
            size += song.columnTempos.length > 1 ? 2 : 1
        }
        const note: [number, number, number] = [column, numbers[Math.floor(random() * numbers.length)], 1]
        notes.push(note)
        size += JSON.stringify(note).length + (notes.length > 1 ? 1 : 0)
    }
    return song
}

/**
 * For the timing tests: `count` songs of about `bytes` bytes each (JSON length, see largeV4Song),
 * stored with zangodb into a new database `name` with the four v4 stores. Every connection is
 * closed before it resolves.
 */
export async function buildLargeV4Database(name: string, count: number, bytes: number): Promise<LargeV4Database> {
    return closingZangoConnections(async () => {
        await assertNewDatabase(name)
        const db = openV4WithZango(name)
        const songs = db.collection('songs')
        const ids: string[] = []
        const sizes: number[] = []
        const batch = 50
        for (let start = 0; start < count; start += batch) {
            const built: Record<string, any>[] = []
            for (let index = start; index < Math.min(count, start + batch); index++) {
                const song = largeV4Song(index, bytes)
                ids.push(song.id)
                sizes.push(JSON.stringify(song).length)
                built.push(song)
            }
            await songs.insert(built)
        }
        // The other stores exist (the open created them); open once more if no song was written.
        if (count === 0) await db.open()
        return {name, ids, sizes}
    })
}
