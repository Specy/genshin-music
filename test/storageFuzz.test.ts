// A seeded fuzz of the move out of the v4 stores and of the Dexie storage after it (plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, tasks 2.2, 2.3, 2.5 and
// 2.6). The hand-written tests (storageMove, storageDexie) cover the shapes someone thought of;
// this one makes libraries nobody wrote down, from a seed, and checks properties that must hold for
// every one of them.
//
// THE GENERATOR (test/storageFuzzLibrary.ts). From a seed: 0 to about 40 songs, 0 to 5 folders and
// 0 to 3 themes, written into a new v4 database (version 4, the four stores keyed `_id` with
// autoIncrement, as zangodb makes them) with IndexedDB's `add`, which is all zangodb's insert does
// after refusing a field name that starts with `$` (the generator never makes one). A test below
// checks once that this gives the same database as zangodb's own insert.
// - Every song starts from a real stored song of one format:
//   composed v1 (no `version`), v2 (hex layer columns), v3 (columns), v4 and v5 (tracks);
//   recorded v1 (the legacy song with no id, type or folderId), v2 (`notes`), v3 and v4 (tracks);
//   VSRG v1, v2 and v3; the oldest format, composed (`songNotes` + `composedSong`, no `data`)
//   and recorded (`songNotes` only, `isComposed: "false"`); a v3 song saved as v5 through zangodb's
//   update (leftover `columns` and `instruments`); a chart over another song (`audioSongId`); a song
//   with a `library` note; composed v5 and recorded v4 as the song classes write them today
//   (test/builders.ts); and the other game's composed v3 to v5, recorded v2 to v4, VSRG v1 to v3
//   and its 2022 composed and recorded v1 songs (test/fixtures/<other game>, test-songs/).
//   The App's own songs come from test/storageV4Fixture.ts's database, built once.
// - Not made, and why: composed v2 of the other game (no file of one exists, and the fixture's own
//   v2 is written by hand for this game); a record that is not an object (zangodb's insert takes
//   an array as a list of records to insert, and IndexedDB refuses a string in a store with an
//   in-line key); a field name starting with `$` (zangodb's insert refuses one); a `hasOwnProperty`
//   field (zangodb's own reads call it on every record, so no zangodb build could hold one and
//   still list); a binary `_id` (no build gave one).
// - Then mutations, each with a probability that the seed also picks (some libraries are nearly
//   plain, some odd everywhere), alone and combined: notes grown or trimmed in the format's own
//   shape; names empty, long, unicode, another song's, missing, a number, undefined; ids missing,
//   null, '', undefined, a number, another song's, new; `folderId` missing, null, '', undefined,
//   an existing folder's, none's; `type` missing, null, '', another type, 'banana'; `data.appName`
//   this game's, the other's, unknown, missing, `data` missing, null, a string, an array, a number,
//   `isComposedVersion` changed; extra top-level fields (names a storage could trip on: `a.b`,
//   `__proto__`, `then`, `game`, `order`...) with odd values (undefined, NaN, -0, dates, nested);
//   own keys whose value is `undefined`, note fields included; a stray `_light`; note fields of
//   another format left beside the song's own; numbers at their edges (`bpm` 0, -1, ±1e308, NaN,
//   ±Infinity, a string; `version` 999...); a field of the wrong kind (not readable at all); a
//   `library` valid, invalid, nonsense; an `audioSongId` that is another song's id; a key of its
//   own (`_id` a string, '', a Date, an array, a negative or fractional number). Folders with no
//   id, null, '', a number, the same id twice; themes in the old shape (the id only under
//   `other.id`), with no `other`, with neither.
// - Then, from a stream of choices of its own (so that the libraries the seeds made before are the
//   same, with this on top): what a song says of who it is by and who edited it (ADR 0027), which
//   the builds since write into the v4 stores. A Last Editor with the dates the song was created
//   and last changed, a date alone, a Library Receipt, one inside `publishedAs` too; and each
//   malformed (a Last Editor that is a string, a number, an array, half of one; a date that is
//   negative, a string, NaN, an object; a receipt that is nonsense, empty, or wrong in one field).
//
// THE OLD BUILD AND F17. zangodb's list read (ensureMigration) writes an id-less song back by its
// name, and hangs for ever when that update reaches another record (F17), or rewrites the record
// when the song has a field name it reads as a path. So the old build is NOT ASKED about a library
// with an id-less song whose name matches another record by zangodb's rules, or that has a field
// name with a `.` or `__proto__`, or a name that is not a string or a number (`oldBuildWouldHang`).
// The properties that need no old build still run there; property 5 then parses the v4 record. Every
// await on the old build has a time limit: a hang on a library let through fails the seed.
//
// THE PROPERTIES (each its own assertion; a failure names the seed, the property and the song: its
// place, its v4 key, its template and its mutations):
//  1. Nothing lost, nothing made up: one moved song per v4 record, in v4 key order, `order` 1, 2,
//     3...; one notes record per song; folders and themes the same.
//  2. Each moved song, details and notes joined, is its v4 record without `_id` and `_light`, with
//     the id rule, a missing `folderId` null and a missing `type` read from it (toStrictEqual, own
//     undefined keys included); details hold no note field, notes only note fields; `game` by the
//     rule; `stored` and `derived` as the move writes them; folder and theme envelopes likewise;
//     the move's record counts what it did (and what it told, property 9).
//  3. The v4 stores are record for record what they were, after the move and after everything
//     below.
//  4. Read equivalence: `get`, `info`, `allInfo`, `each`, the folders' `all` and the themes as the
//     theme service reads them, through the new storage, are what the zangodb build read from the
//     same v4 library, ids the move had to give apart, and with the fixes the move writes (the old
//     build made them in memory only, and not at all on a list read that wrote something back).
//     One difference is allowed, named here because the plan does not name it: an id-less song
//     that had a `folderId` keeps it, where the old build's write-back put it out of its folder.
//  5. Parse equivalence: `songService.parseSong` on a copy of the moved song gives the song
//     (`serialize()`) it gives on a copy of the song the old build read; or both fail the same way.
//  6. Save round trip, for a few songs that parse: saved back in the current format through `put`
//     (with and without `keepLibrary`), read again, it is what was saved; the list holds every song
//     once in the same places; `revision` rose, `derived` was reset, `order`, `createdAt` and
//     `fromV4` kept, `game` by the rule. Then renamed and moved through `patch`: only those fields
//     changed, the notes record is the same record.
//  7. Interruptions: the library moved in several page loads, cut at random steps, with faults
//     injected at random tries (a closed database, an aborted transaction, an abort at commit, a
//     read that fails, a song's own failure, a full disk, a failed `done`), Try again after each
//     `failed`, ends in exactly the stores of the uninterrupted move; and `tries` is, at every write
//     of the move's record, the number of the next song's own failures, never one more (the stale
//     `seen` of "What the review of the build found", 1); a full disk stops it at `failed` with the
//     quota error (rule 1, F19). Some seeds add a song that always fails, at every write or, as a
//     record the browser can no longer read, at every read: both moves skip it at the same place,
//     and it is then counted, left out of the copy's file, and never read again.
//  8. The integrity check reports nothing after the move, the round trips, the restores and the
//     interrupted moves; `each` visits every song once, in list order; the copy's pieces hold every
//     v4 folder and song as stored, in key order.
//  9. Also: the move tells `started`, `finished` and `idsRepaired` exactly as its record says;
//     reads never hand out `_id`, and lists and `info` never a note field; a song whose notes
//     record is deleted is reported damaged, refused by `get`, left out by `each` and named, and
//     restoreDamaged gives it back: its notes only, the details untouched, when it was not written
//     since the move; the song as it was in the copy with its current name, folder and library
//     otherwise.
//
// TWO FAULTS OF THE SONG MODEL this fuzz found, neither of storage, are fixed since, and properties
// 5 and 6 run on every song again, with no allowance for either: a song whose stored `name` was not
// a string could not be saved once parsed (serialize() handed back a reactive proxy, which
// IndexedDB refuses; test/songNameNotText.test.ts), and parseSong never came back on the oldest
// composed format with a bpm of 0 or above a few thousand (test/recordedToComposedBounds.test.ts).
// A save that IndexedDB refuses, or a parse that does not end, now fails its seed here.
//
// SIZE. By default DEFAULT_SEEDS (300) seeds, 1 to 300: about 30 to 40 s per game on a laptop.
// STORAGE_FUZZ_SEEDS=n runs seeds 1 to n, STORAGE_FUZZ_SEED=n runs seed n alone, and
// STORAGE_FUZZ_FROM=k starts the seeds at k. With STORAGE_FUZZ_SHRINK=1 a failing seed is shrunk
// to the fewest songs, folders and themes that still fail the same property, and printed.
// STORAGE_FUZZ_PROGRESS=1 writes each seed's start to stderr, and STORAGE_FUZZ_TRACE=1 each phase
// of a seed and its library (a seed that never ends shows where).
//
// CAUGHT ON PURPOSE (2026-12-11, seeds 1 to 300, Genshin): each of these faults, put into the App's
// code one at a time, failed the fuzz by the seed named: the move putting each song's notes under the
// next song (2); a repaired song's notes under the id it had (5); an own undefined key dropped (2);
// `order` from `copied` (7); `patch` writing a note field (2); the stale `seen` (11); the id rule
// without its check for a taken id (5); every song given the library's game (2); `put` giving a new
// place (2); restoreDamaged writing only the notes (4); a legacy theme's `other.id` ignored (17); a
// stray `_light` kept (2); a quota error inside an abort taken for an interruption (2); an id-less
// song's `folderId` made null (2).
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vite-plus/test'
import {forceCloseDatabase, IDBFactory, IDBKeyRange as FakeIDBKeyRange} from 'fake-indexeddb'
import {cmp} from 'dexie'
import {APP_NAME, songService} from './imports'
import {notReadable, unreadableRecords} from './unreadableRecord'
import {storageNameOf} from '$lib/music/demoChoice'
import {openDexieLibrary, type DexieLibrary, type DexieLibraryOptions, type LibraryEvent} from '$core/Services/Database/dexieStorage'
import {MOVE_KEY} from '$core/Services/Database/moveFromV4'
import {join, NOTE_FIELDS} from '$core/Services/Database/songRecords'
import {SongDamaged, type Library} from '$core/Services/Database/songStorage'
import {readSongLibrary, sameSongLibrary} from '$core/Songs/songLibrary'
import {_themeService} from '$core/Services/ThemeService'
import {openZangoLibrary} from './zango/zangoStorage'
import {buildV4Database, closingZangoConnections, freshV4Name, openV4WithZango, V4_STORES, type V4Database} from './storageV4Fixture'
import {
    describeLibrary,
    generateLibrary,
    KNOWN_GAMES,
    seeded,
    templates,
    type Generated,
    type Random,
    type Template,
    type V4Library,
} from './storageFuzzLibrary'

const NAME = storageNameOf(APP_NAME)
const DEFAULT_SEEDS = 300
const NEW_STORES = ['songDetails', 'songNotes', 'folderRecords', 'themeRecords', 'meta'] as const
/** The shape of an id newId() makes. */
const NEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/

type AnyRecord = Record<string, any>
type Stores = Record<(typeof V4_STORES)[number], AnyRecord[]>

const sharedFactory = globalThis.indexedDB
const opened: DexieLibrary[] = []

afterEach(() => {
    globalThis.indexedDB = sharedFactory
    for (const library of opened.splice(0)) library.close()
})

// --- Time limits ---------------------------------------------------------------------------------

async function within<T>(promise: PromiseLike<T>, what: string, ms = 10_000): Promise<T> {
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

async function until(check: () => boolean, what: string, ms = 15_000): Promise<void> {
    const end = Date.now() + ms
    while (!check()) {
        if (Date.now() > end) throw new Error(`${what}: not so after ${ms} ms`)
        await new Promise(resolve => setTimeout(resolve, 2))
    }
}

const never = () => new Promise<void>(() => {})

// --- Raw IndexedDB, never through the App's code -------------------------------------------------

function request<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = event => {
            event.preventDefault()
            reject(req.error)
        }
    })
}

/**
 * A new v4 database `name` on `factory`, as zangodb makes it (version 4, the four stores keyed
 * `_id` with autoIncrement, no index), with `records` added in the order given through
 * IDBObjectStore.add (zangodb's insert). Answers the key each record was given.
 */
async function writeV4(factory: IDBFactory, name: string, records: Stores): Promise<Record<keyof Stores, IDBValidKey[]>> {
    const open = factory.open(name, 4)
    open.onupgradeneeded = () => {
        for (const store of V4_STORES) open.result.createObjectStore(store, {keyPath: '_id', autoIncrement: true})
    }
    const db = await request(open)
    try {
        const keys = {} as Record<keyof Stores, IDBValidKey[]>
        for (const store of V4_STORES) {
            const transaction = db.transaction(store, 'readwrite')
            const done = new Promise<void>((resolve, reject) => {
                transaction.oncomplete = () => resolve()
                transaction.onabort = () => reject(transaction.error)
            })
            const added = records[store].map(record => request(transaction.objectStore(store).add(record)))
            keys[store] = await Promise.all(added)
            await done
        }
        return keys
    } finally {
        db.close()
    }
}

/** Every record of the given stores, each store in key order. */
async function rawRead(factory: IDBFactory, name: string, stores: readonly string[]): Promise<Record<string, AnyRecord[]>> {
    const open = factory.open(name)
    open.onupgradeneeded = () => open.transaction!.abort()
    const db = await request(open)
    try {
        const transaction = db.transaction([...stores], 'readonly')
        const read: Record<string, AnyRecord[]> = {}
        for (const store of stores) read[store] = await request(transaction.objectStore(store).getAll())
        return read
    } finally {
        db.close()
    }
}

function sameKey(a: unknown, b: unknown): boolean {
    return a !== undefined && a !== null && b !== undefined && b !== null && cmp(a, b) === 0
}

function keyText(key: unknown): string {
    if (key instanceof Date) return `Date(${key.toISOString()})`
    return JSON.stringify(key) ?? String(key)
}

// --- What the move should make (written here, not taken from the App) ----------------------------

function usableId(id: unknown): id is string {
    return typeof id === 'string' && id !== ''
}

/** The type the App reads from a song that says none (Song.getSongType), written out again. */
function typeOf(song: AnyRecord): unknown {
    if (song.type) return song.type
    const data = song.data
    if (data?.isComposedVersion === true) return 'composed'
    if (data?.isComposedVersion === false) return 'recorded'
    return null
}

/** Step 4's fixes: a missing `folderId` null, a missing `type` read from the song. */
function fixed(song: AnyRecord): AnyRecord {
    const copy = {...song}
    if (copy.folderId === undefined) copy.folderId = null
    if (!copy.type) copy.type = typeOf(copy)
    return copy
}

/** The song the move makes of `v4` under `id`. */
function expectedSong(v4: AnyRecord, id: string): AnyRecord {
    const {_id, _light, ...song} = v4
    const copy = fixed(song)
    copy.id = id
    return copy
}

function gameOf(song: AnyRecord, game: string): string {
    const appName = typeof song.data === 'object' && song.data !== null ? song.data.appName : undefined
    return typeof appName === 'string' && KNOWN_GAMES.includes(appName) ? appName : game
}

function themeIdOf(theme: AnyRecord): string | null {
    const legacy = typeof theme.other === 'object' && theme.other !== null ? theme.other.id : undefined
    return usableId(theme.id) ? theme.id : usableId(legacy) ? legacy : null
}

/** Which of `records` keep their own id (by `idOf`) under the rule "first one with a usable id". */
function keptIds(records: AnyRecord[], idOf: (record: AnyRecord) => unknown): boolean[] {
    const taken = new Set<string>()
    return records.map(record => {
        const id = idOf(record)
        if (!usableId(id) || taken.has(id)) return false
        taken.add(id)
        return true
    })
}

/**
 * Whether zangodb's list read would hang, or rewrite a record, on this library (F17): an id-less
 * song is written back by `update({name})`, which reaches every record whose `name` zangodb finds
 * equal (an own `undefined` matches a missing name), and reads each field name as a path.
 */
function oldBuildWouldHang(songs: AnyRecord[]): string | null {
    const sameName = (a: unknown, b: unknown) => a === b || (Number.isNaN(a) && Number.isNaN(b))
    for (const [index, song] of songs.entries()) {
        if (song.id !== undefined && song.id !== null) continue
        const name = song.name
        if (name !== undefined && typeof name !== 'string' && typeof name !== 'number') return `id-less song ${index} has a name that is ${typeof name}`
        if (Object.keys(song).some(key => key.includes('.') || key === '__proto__')) return `id-less song ${index} has a field name zangodb reads as a path`
        for (const [other, record] of songs.entries()) {
            if (other !== index && Object.hasOwn(record, 'name') && sameName(record.name, name)) {
                return `id-less song ${index} has the name of song ${other} (F17)`
            }
        }
    }
    return null
}

// --- Libraries -----------------------------------------------------------------------------------

const noWait = async () => {}

function dexieLibrary(factory: IDBFactory, options: Partial<DexieLibraryOptions> = {}): DexieLibrary {
    const library = openDexieLibrary(NAME, {
        game: APP_NAME,
        knownGames: KNOWN_GAMES,
        indexedDB: factory,
        IDBKeyRange: FakeIDBKeyRange as unknown as typeof IDBKeyRange,
        waitForOtherTabs: noWait,
        ...options,
    })
    opened.push(library)
    return library
}

/** The themes as ThemeService.getThemes hands them out, over `themes`. */
async function themesThroughService(themes: Library['themes']): Promise<unknown> {
    const service = _themeService as unknown as {storage: Library['themes']}
    const kept = service.storage
    service.storage = themes
    try {
        return await outcome(() => _themeService.getThemes())
    } finally {
        service.storage = kept
    }
}

type Outcome<T> = {ok: T} | {error: string}

async function outcome<T>(work: () => T | Promise<T>): Promise<Outcome<T>> {
    try {
        return {ok: await work()}
    } catch (error) {
        return {error: `${(error as Error)?.name}: ${(error as Error)?.message}`}
    }
}

function parse(song: unknown): Outcome<unknown> {
    try {
        return {ok: songService.parseSong(structuredClone(song)).serialize()}
    } catch (error) {
        return {error: `${(error as Error)?.name}: ${(error as Error)?.message}`}
    }
}

// --- One seed ------------------------------------------------------------------------------------

/** One v4 song as the checks know it: its record as read back, its place, its key and where it came from. */
type V4Song = {record: AnyRecord, index: number, key: IDBValidKey, trace: string[]}

function shown(value: unknown): string {
    if (value === undefined) return 'undefined'
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value)
    if (value instanceof Date) return `Date(${value.toISOString()})`
    const text = JSON.stringify(value) ?? String(value)
    return text.length > 300 ? `${text.slice(0, 300)}...` : text
}

/** Where two values first differ, as a path and the two values there. */
function firstDifference(a: unknown, b: unknown, at: string): string {
    if (Object.is(a, b)) return 'none found'
    const isObject = (value: unknown): value is AnyRecord => typeof value === 'object' && value !== null
    if (!isObject(a) || !isObject(b) || Array.isArray(a) !== Array.isArray(b) || a instanceof Date || b instanceof Date) {
        return `${at || '(top)'}: ${shown(a)} where ${shown(b)} was expected`
    }
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    for (const key of keys) {
        if (Object.hasOwn(a, key) !== Object.hasOwn(b, key)) {
            return `${at}.${key}: ${Object.hasOwn(a, key) ? `${shown(a[key])}, not expected` : `missing, ${shown(b[key])} expected`}`
        }
        const inner = firstDifference(a[key], b[key], `${at}.${key}`)
        if (inner !== 'none found') return inner
    }
    return 'none found'
}

class Findings {
    readonly list: string[] = []

    async check(property: string, work: () => unknown | Promise<unknown>): Promise<boolean> {
        try {
            await work()
            return true
        } catch (error) {
            const {actual, expected} = error as {actual?: unknown, expected?: unknown}
            const where = 'actual' in (error as object) ? `\n    first difference: ${firstDifference(actual, expected, '')}` : ''
            this.list.push(`property ${property}: ${(error as Error).message.split('\n').slice(0, 40).join('\n')}${where}`)
            return false
        }
    }
}

function songLabel(song: V4Song): string {
    return `song at place ${song.index + 1} (v4 key ${keyText(song.key)}; ${song.trace.join('; ')})`
}

/** The stores of a library as records to add, `_id` left where the generator put one. */
function storesOf(library: V4Library): Stores {
    return {
        songs: library.songs.map(each => each.record),
        folders: library.folders.map(each => each.record),
        themes: library.themes.map(each => each.record),
        translation: [],
    }
}

/** The v4 records read back, in key order, each with what the generator made of it. */
function inKeyOrder(read: AnyRecord[], keys: IDBValidKey[], made: Generated[]): V4Song[] {
    return read.map((record, index) => {
        const at = keys.findIndex(key => sameKey(key, record._id))
        return {record, index, key: record._id, trace: made[at]?.trace ?? ['?']}
    })
}

/**
 * The new stores, comparable between two moves of one library: songs, folders and themes in list
 * order with their notes, an id the move gave written as 'new' (newId is random), and the move's
 * record without its times and visits.
 */
async function snapshot(factory: IDBFactory, v4: {songs: AnyRecord[], folders: AnyRecord[], themes: AnyRecord[]}) {
    const read = await rawRead(factory, NAME, NEW_STORES)
    const notes = new Map(read.songNotes.map(record => [record.id, record]))
    const byOrder = (a: AnyRecord, b: AnyRecord) => a.order - b.order
    const ownOf = (list: AnyRecord[], key: unknown) => list.find(record => sameKey(record._id, key))
    const songs = [...read.songDetails].sort(byOrder).map(details => {
        const id = details.id === ownOf(v4.songs, details.stored.fromV4)?.id ? details.id : 'new'
        const own = notes.get(details.id)
        return {...details, id, song: {...details.song, id}, notes: own === undefined ? 'none' : {...own, id}}
    })
    const envelopes = (records: AnyRecord[], list: AnyRecord[], value: 'folder' | 'theme', idOf: (record: AnyRecord) => unknown) =>
        [...records].sort(byOrder).map(record => {
            const id = record.id === idOf(ownOf(list, record.fromV4) ?? {}) ? record.id : 'new'
            return {...record, id, [value]: {...record[value], id}}
        })
    const meta = read.meta.find(record => record.key === MOVE_KEY)
    const {startedAt, finishedAt, visits, ...progress} = meta ?? {}
    return {
        songs,
        notesCount: read.songNotes.length,
        folders: envelopes(read.folderRecords, v4.folders, 'folder', folder => folder.id),
        themes: envelopes(read.themeRecords, v4.themes, 'theme', themeIdOf),
        move: progress,
    }
}

/** What the zangodb build read from the library, or why it was not asked. */
type OldRead = {
    infos: AnyRecord[]
    songs: AnyRecord[]
    gets: Map<string, unknown>
    infosById: Map<string, unknown>
    folders: AnyRecord[]
    themes: unknown
}

async function readWithOldBuild(stores: Stores, keepsId: boolean[], v4: V4Song[]): Promise<OldRead> {
    const factory = new IDBFactory()
    await writeV4(factory, NAME, stores)
    globalThis.indexedDB = factory
    try {
        const zango = openZangoLibrary(NAME, {game: APP_NAME, knownGames: KNOWN_GAMES})
        const infos = (await within(zango.songs.allInfo(), 'the old build\'s allInfo', 5000)).map(info => ({...info.song, '(game)': info.game}))
        const songs: AnyRecord[] = []
        await within(zango.songs.each(song => {
            songs.push(song as AnyRecord)
        }), 'the old build\'s each', 5000)
        const gets = new Map<string, unknown>()
        const infosById = new Map<string, unknown>()
        for (const song of v4) {
            if (!keepsId[song.index]) continue
            const id = song.record.id as string
            gets.set(id, await within(zango.songs.get(id), 'the old build\'s get', 5000))
            const info = await within(zango.songs.info(id), 'the old build\'s info', 5000)
            infosById.set(id, info === null ? null : {...info.song, '(game)': info.game})
        }
        const folders = await within(zango.folders.all(), 'the old build\'s folders', 5000) as AnyRecord[]
        const themes = await within(themesThroughService(zango.themes), 'the old build\'s themes', 5000)
        return {infos, songs, gets, infosById, folders, themes}
    } finally {
        globalThis.indexedDB = sharedFactory
    }
}

/** The library's events, as the test heard them. */
function listening() {
    const events: LibraryEvent[] = []
    return {events, onEvent: (event: LibraryEvent) => events.push(event)}
}

/** With STORAGE_FUZZ_TRACE=1, each phase of a seed is written to stderr as it starts (to find a hang). */
function phase(text: string) {
    if (process.env.STORAGE_FUZZ_TRACE === '1') process.stderr.write(`[storage fuzz] ${text}\n`)
}

/** With STORAGE_FUZZ_PROGRESS=1, each seed's start is written to stderr (for long runs). */
function progress(seed: number) {
    if (process.env.STORAGE_FUZZ_PROGRESS === '1') process.stderr.write(`[storage fuzz] seed ${seed} at ${new Date().toISOString()}\n`)
}

/** Runs every property on `library`; `seed` also drives the choices made after the generator. */
async function runLibrary(seed: number, library: V4Library): Promise<string[]> {
    phase(`seed ${seed}: ${library.songs.length} songs\n${describeLibrary(library)}`)
    const findings = new Findings()
    const choose = seeded(seed ^ 0x5bd1e995)
    const stores = storesOf(library)

    const factory = new IDBFactory()
    const keys = await writeV4(factory, NAME, stores)
    const v4Read = await rawRead(factory, NAME, V4_STORES)
    const v4 = inKeyOrder(v4Read.songs, keys.songs, library.songs)
    const v4Folders = v4Read.folders
    const v4Themes = v4Read.themes
    const v4Lists = {songs: v4Read.songs, folders: v4Folders, themes: v4Themes}
    const keepsId = keptIds(v4Read.songs, song => song.id)
    const foldersKeepId = keptIds(v4Folders, folder => folder.id)
    const themesKeepId = keptIds(v4Themes, themeIdOf)

    const {events, onEvent} = listening()
    const lib = dexieLibrary(factory, {onEvent})
    const infos = await within(lib.songs.allInfo(), 'the move')
    const read = await rawRead(factory, NAME, NEW_STORES)
    const details = [...read.songDetails].sort((a, b) => a.order - b.order)
    const notesById = new Map(read.songNotes.map(record => [record.id, record]))
    const ids = details.map(record => record.id as string)
    // what the uninterrupted move made, for property 7
    const reference = await snapshot(factory, v4Lists)

    const v4Untouched = (when: string) => findings.check(`3 (${when})`, async () => {
        const now = await rawRead(factory, NAME, V4_STORES)
        for (const store of V4_STORES) expect(now[store], `the v4 store ${store}`).toStrictEqual(v4Read[store])
    })

    phase('1. Nothing lost')
    // 1. Nothing lost, nothing made up.
    const counted = await findings.check('1', () => {
        expect(details.map(record => keyText(record.stored?.fromV4)), 'the moved songs\' v4 keys, in list order').toEqual(v4.map(song => keyText(song.key)))
        expect(details.map(record => record.order), 'orders').toEqual(v4.map((_, index) => index + 1))
        expect(read.songNotes.length, 'notes records').toBe(v4.length)
        expect(new Set(ids).size, 'distinct ids').toBe(ids.length)
        const folderRecords = [...read.folderRecords].sort((a, b) => a.order - b.order)
        expect(folderRecords.map(record => keyText(record.fromV4)), 'folders').toEqual(v4Folders.map(folder => keyText(folder._id)))
        expect(folderRecords.map(record => record.order)).toEqual(v4Folders.map((_, index) => index + 1))
        const themeRecords = [...read.themeRecords].sort((a, b) => a.order - b.order)
        expect(themeRecords.map(record => keyText(record.fromV4)), 'themes').toEqual(v4Themes.map(theme => keyText(theme._id)))
        expect(themeRecords.map(record => record.order)).toEqual(v4Themes.map((_, index) => index + 1))
    })
    if (!counted) return findings.list

    // 2. Each moved song is its v4 record, with exactly the fixes the plan names.
    for (const song of v4) {
        const record = details[song.index]
        const id = record.id
        await findings.check(`2, ${songLabel(song)}`, () => {
            if (keepsId[song.index]) expect(id, 'kept its own id').toBe(song.record.id)
            else expect(id, 'a new id').toMatch(NEW_ID)
            const notes = notesById.get(id)
            expect(notes, 'its notes record').toBeDefined()
            expect(Object.keys(record.song).filter(key => (NOTE_FIELDS as readonly string[]).includes(key)), 'note fields in the details').toEqual([])
            expect(Object.keys(notes.fields).filter(key => !(NOTE_FIELDS as readonly string[]).includes(key)), 'other fields in the notes').toEqual([])
            expect(join(record.song, notes.fields), 'details and notes joined').toStrictEqual(expectedSong(song.record, id))
            expect(record.game, 'game').toBe(gameOf(song.record, APP_NAME))
            expect(record.stored, 'stored').toStrictEqual({createdAt: null, writtenAt: null, revision: 0, fromV4: song.key})
            expect(record.derived, 'derived').toStrictEqual({version: 0})
        })
    }
    await findings.check('2, folders', () => {
        const folderRecords = [...read.folderRecords].sort((a, b) => a.order - b.order)
        const taken = new Set<string>()
        for (const [index, envelope] of folderRecords.entries()) {
            const {_id, ...folder} = v4Folders[index]
            if (foldersKeepId[index]) expect(envelope.id).toBe(folder.id)
            else expect(envelope.id).toMatch(NEW_ID)
            expect(taken.has(envelope.id)).toBe(false)
            taken.add(envelope.id)
            expect(envelope, `folder ${index}`).toStrictEqual({id: envelope.id, order: index + 1, game: APP_NAME, fromV4: _id, folder: {...folder, id: envelope.id}})
        }
    })
    await findings.check('2, themes', () => {
        const themeRecords = [...read.themeRecords].sort((a, b) => a.order - b.order)
        for (const [index, envelope] of themeRecords.entries()) {
            const {_id, ...theme} = v4Themes[index]
            if (themesKeepId[index]) expect(envelope.id).toBe(themeIdOf(theme))
            else expect(envelope.id).toMatch(NEW_ID)
            expect(envelope, `theme ${index}`).toStrictEqual({id: envelope.id, order: index + 1, game: APP_NAME, fromV4: _id, theme: {...theme, id: envelope.id}})
        }
    })
    await findings.check('2, the move\'s record', () => {
        const record = read.meta.find(each => each.key === MOVE_KEY)
        const generated = v4.filter(song => !usableId(song.record.id)).length
        const repaired = v4.filter(song => usableId(song.record.id) && !keepsId[song.index]).length
        expect(record).toMatchObject({done: true, small: true, total: v4.length, copied: v4.length, position: v4.length, skipped: [], tries: 0, generatedIds: generated, repairedIds: repaired})
        expect(keyText(record!.cursor)).toBe(v4.length === 0 ? 'null' : keyText(v4.at(-1)!.key))
    })
    await v4Untouched('after the move')

    // 9. What the move told.
    await findings.check('9, what the move told', () => {
        const told = events.filter(event => ['started', 'finished', 'skipped', 'idsRepaired', 'failed'].includes(event.type))
        if (v4.length === 0) {
            expect(told).toEqual([])
            return
        }
        const record = read.meta.find(each => each.key === MOVE_KEY)!
        const expected: unknown[] = [
            {type: 'started', songs: v4.length},
            {type: 'finished', songs: v4.length, seconds: (record.finishedAt - record.startedAt) / 1000, visits: 1},
        ]
        if (record.generatedIds + record.repairedIds > 0) expected.push({type: 'idsRepaired', generated: record.generatedIds, repaired: record.repairedIds})
        expect(told).toEqual(expected)
    })

    phase('4. Read equivalence')
    // 4. Read equivalence with the zangodb build.
    const visited: AnyRecord[] = []
    await within(lib.songs.each(song => {
        visited.push(song as AnyRecord)
    }), 'each')
    const gets: AnyRecord[] = []
    const infosOne: AnyRecord[] = []
    for (const id of ids) {
        gets.push((await within(outcome(() => lib.songs.get(id)), 'get')) as AnyRecord)
        infosOne.push((await within(outcome(() => lib.songs.info(id)), 'info')) as AnyRecord)
    }
    const hang = oldBuildWouldHang(v4.map(song => song.record))
    let old: OldRead | null = null
    if (hang === null) {
        await findings.check('4, the old build answers', async () => {
            old = await readWithOldBuild(stores, keepsId, v4)
        })
    }
    /**
     * A song read by either build, made comparable: an id the move gave is written 'given apart',
     * step 4's fixes are applied, and an id-less song's `folderId` is left out where it had one.
     */
    const comparable = (song: unknown, v4Song: V4Song): unknown => {
        if (typeof song !== 'object' || song === null) return song
        const copy = fixed(song as AnyRecord)
        if (!keepsId[v4Song.index]) copy.id = 'given apart'
        const record = v4Song.record
        if ((record.id === undefined || record.id === null) && record.folderId !== undefined) delete copy.folderId
        return copy
    }
    if (old !== null) {
        const zango: OldRead = old
        for (const song of v4) {
            const index = song.index
            await findings.check(`4, ${songLabel(song)}`, () => {
                const info = infos[index]
                expect(comparable({...info.song, '(game)': info.game}, song), 'allInfo').toStrictEqual(comparable(zango.infos[index], song))
                expect(comparable(visited[index], song), 'each').toStrictEqual(comparable(zango.songs[index], song))
                if (keepsId[index]) {
                    const id = song.record.id as string
                    expect(gets[index], 'get').toStrictEqual({ok: comparable(zango.gets.get(id), song)})
                    const one = (infosOne[index] as {ok: AnyRecord}).ok
                    expect(comparable({...one.song, '(game)': one.game}, song), 'info').toStrictEqual(comparable(zango.infosById.get(id), song))
                }
            })
        }
        await findings.check('4, folders', async () => {
            const folders = await within(lib.folders.all(), 'folders')
            const given = (list: AnyRecord[]) => list.map((folder, index) => foldersKeepId[index] ? folder : {...folder, id: 'given apart'})
            expect(given(folders)).toStrictEqual(given(zango.folders))
        })
        await findings.check('4, themes', async () => {
            const given = (list: unknown) => {
                if (!('ok' in (list as AnyRecord))) return list
                return {ok: ((list as {ok: AnyRecord[]}).ok).map((theme, index) => themesKeepId[index] ? theme : {...theme, id: 'given apart'})}
            }
            expect(given(await themesThroughService(lib.themes))).toStrictEqual(given(zango.themes))
        })
    }
    for (const song of v4) {
        const index = song.index
        await findings.check(`4/9, ${songLabel(song)}, the new storage on its own`, () => {
            // what get and info answer, and that each visits it as get gives it, listed
            expect(gets[index], 'get').toStrictEqual({ok: expectedSong(song.record, ids[index])})
            expect(visited[index], 'each').toStrictEqual(fixed(expectedSong(song.record, ids[index])))
            const {_light, ...light} = infos[index].song as AnyRecord
            expect(_light).toBe(true)
            const {_light: _oneLight, ...lightOne} = (infosOne[index] as {ok: AnyRecord}).ok.song
            for (const each of [light, lightOne]) {
                expect(Object.keys(each).filter(key => (NOTE_FIELDS as readonly string[]).includes(key) || key === '_id')).toEqual([])
            }
            expect(lightOne).toStrictEqual(light)
            for (const each of [gets[index].ok, visited[index]]) expect(Object.hasOwn(each, '_id') || Object.hasOwn(each, '_light')).toBe(false)
        })
    }

    phase('5. Parse equivalence')
    // 5. Parse equivalence.
    const parsed = new Map<string, Outcome<unknown>>()
    for (const song of v4) {
        const index = song.index
        const id = ids[index]
        await findings.check(`5, ${songLabel(song)}`, () => {
            phase(`5: parsing the song at place ${index + 1}`)
            const moved = parse(gets[index].ok)
            let before: AnyRecord
            if (old !== null) {
                before = {...(old as OldRead).songs[index], id: keepsId[index] ? (old as OldRead).songs[index].id : id}
                const record = song.record
                if ((record.id === undefined || record.id === null) && record.folderId !== undefined) before.folderId = record.folderId
            } else {
                const {_id, _light, ...rest} = song.record
                before = {...rest, id}
            }
            parsed.set(id, moved)
            expect(moved).toStrictEqual(parse(before))
        })
    }

    phase('8. Integrity, each')
    // 8. Integrity, each, the copy's pieces.
    const integrityClean = (when: string) => findings.check(`8 (${when})`, async () => {
        const report = await within(lib.integrity.check(), 'the integrity check')
        expect({damaged: report.damaged, orphanNotes: report.orphanNotes}).toEqual({damaged: [], orphanNotes: 0})
        const seen: string[] = []
        const answer = await within(lib.songs.each(song => {
            seen.push((song as AnyRecord).id)
        }), 'each')
        expect(answer).toEqual({damaged: []})
        expect(seen, 'each visits every song once, in list order').toEqual((await within(lib.songs.allInfo(), 'allInfo')).map(info => info.song.id))
    })
    await integrityClean('after the move')
    await findings.check('8, the copy\'s pieces', async () => {
        const pieces: {list: string, key: IDBValidKey, json: string | null}[] = []
        for await (const piece of lib.copy.pieces()) pieces.push(piece)
        const json = (record: AnyRecord) => {
            const {_id, ...rest} = record
            return JSON.stringify(rest)
        }
        expect(pieces.map(piece => [piece.list, keyText(piece.key), piece.json])).toEqual([
            ...v4Folders.map(folder => ['folders', keyText(folder._id), json(folder)]),
            ...v4.map(song => ['songs', keyText(song.key), json(song.record)]),
        ])
    })

    phase('6. Save round trip')
    // 6. Save round trip, rename and move, for a few songs that parse.
    const parseable = v4.filter(song => 'ok' in (parsed.get(ids[song.index]) ?? {}))
    const folderIds = (await within(lib.folders.all(), 'folders')).map(folder => folder.id)
    const rawSong = async (id: string) => {
        const now = await rawRead(factory, NAME, ['songDetails', 'songNotes'])
        return {details: now.songDetails.find(record => record.id === id)!, notes: now.songNotes.find(record => record.id === id)!}
    }
    for (let round = 0; round < Math.min(parseable.length, 1 + choose.int(4)); round++) {
        const song = choose.pick(parseable)
        const id = ids[song.index]
        await findings.check(`6, ${songLabel(song)}`, async () => {
            const listed = (await within(lib.songs.allInfo(), 'allInfo')).map(info => info.song.id)
            const before = await rawSong(id)
            const saved = songService.parseSong(structuredClone(await within(lib.songs.get(id), 'get'))).serialize() as AnyRecord
            saved.id = id
            if (choose.chance(0.3)) saved.library = choose.pick([{publishedAs: {id: 'publishedAsSong0009'}}, undefined, 'nonsense'])
            const keepLibrary = choose.chance(0.5)
            // as an editor saves: the song's own serialize() output, handed to put as it is
            expect(await within(lib.songs.put(saved as any, {keepLibrary}), 'put')).toBe(true)
            const storedLibrary = readSongLibrary(before.details.song.library)
            const expected = keepLibrary && !sameSongLibrary(readSongLibrary(saved.library), storedLibrary) ? {...saved, library: storedLibrary} : saved
            expect(await within(lib.songs.get(id), 'get after put'), `read back after put (keepLibrary ${keepLibrary})`).toStrictEqual(expected)
            const after = await rawSong(id)
            expect(after.details.order, 'order').toBe(before.details.order)
            expect(after.details.game, 'game').toBe(gameOf(saved, before.details.game))
            expect(after.details.stored).toStrictEqual({...before.details.stored, revision: before.details.stored.revision + 1, writtenAt: after.details.stored.writtenAt})
            expect(typeof after.details.stored.writtenAt).toBe('number')
            expect(after.details.derived).toStrictEqual({version: 0})
            expect((await within(lib.songs.allInfo(), 'allInfo')).map(info => info.song.id), 'the list after put').toEqual(listed)

            const name = choose.pick(['Renamed', '', '日本語', 'x'.repeat(300)])
            const folderId = choose.pick([...folderIds, null, 'nowhere'])
            expect(await within(lib.songs.patch(id, light => ({...light, name, folderId})), 'patch')).toBe(true)
            const patched = await rawSong(id)
            expect(patched.details.song, 'the details after patch').toStrictEqual({...after.details.song, name, folderId})
            expect(patched.notes, 'the notes record after patch').toStrictEqual(after.notes)
            expect(JSON.stringify(patched.notes)).toBe(JSON.stringify(after.notes))
            expect({order: patched.details.order, game: patched.details.game}).toEqual({order: after.details.order, game: after.details.game})
            expect(patched.details.stored).toStrictEqual({...after.details.stored, revision: after.details.stored.revision + 1, writtenAt: patched.details.stored.writtenAt})
            expect(typeof patched.details.stored.writtenAt).toBe('number')
            expect(patched.details.derived).toStrictEqual({version: 0})
            expect((await within(lib.songs.allInfo(), 'allInfo')).map(info => info.song.id), 'the list after patch').toEqual(listed)
        })
    }
    await integrityClean('after the round trips')

    phase('9. A damaged song')
    // 9. A damaged song, restored from the copy.
    if (v4.length > 0) {
        const song = choose.pick(v4)
        const id = ids[song.index]
        await findings.check(`9, damaged and restored, ${songLabel(song)}`, async () => {
            const before = await rawSong(id)
            await within(lib.db.call(db => db.songNotes.delete(id)), 'the damage')
            const report = await within(lib.integrity.check(), 'the check')
            expect(report.damaged).toEqual([id])
            expect(report.orphanNotes).toBe(0)
            await expect(within(lib.songs.get(id), 'get')).rejects.toBeInstanceOf(SongDamaged)
            const seen: string[] = []
            expect(await within(lib.songs.each(each => {
                seen.push((each as AnyRecord).id)
            }), 'each')).toEqual({damaged: [id]})
            expect(seen).toEqual(ids.filter(other => other !== id))
            const restored = await within(lib.copy.restoreDamaged(id), 'restoreDamaged')
            const after = await rawSong(id)
            if (before.details.stored.revision === 0) {
                expect(restored).toEqual({restored: true, id, what: 'notes'})
                expect(after).toStrictEqual(before)
            } else {
                expect(restored).toEqual({restored: true, id, what: 'song'})
                const expected = expectedSong(song.record, id)
                for (const field of ['name', 'folderId', 'library']) {
                    if (field in before.details.song) expected[field] = before.details.song[field]
                    else delete expected[field]
                }
                expect(await within(lib.songs.get(id), 'get after the restore')).toStrictEqual(expected)
                expect({order: after.details.order, game: after.details.game}).toEqual({order: before.details.order, game: before.details.game})
                expect(after.details.stored).toStrictEqual({...before.details.stored, revision: before.details.stored.revision + 1, writtenAt: after.details.stored.writtenAt})
                expect(typeof after.details.stored.writtenAt).toBe('number')
                expect(after.details.derived).toStrictEqual({version: 0})
            }
        })
        await integrityClean('after the restore')
    }
    await v4Untouched('after the round trips and the restore')
    lib.close()

    phase('10. Removal from the copy')
    await copyRemoval(findings, choose, stores)

    phase('7. Interruptions.')
    // 7. Interruptions.
    await interruptions(findings, choose, stores, v4, reference, v4Lists, v4Read)
    return findings.list
}

// --- 10. Removal from the copy -------------------------------------------------------------------

/**
 * 10. Songs deleted by hand (nothing asked of the copy), by sync (`fromCopyToo`), and maybe every
 * song cleared with `copyToo`, at random, the page closed right after some of them. As the last
 * deletion answers, with no later step and no next start, the copy holds every v4 song but those
 * removed by sync, or none after a clear with `copyToo`: nothing is removed that was not asked for,
 * and what was asked for is gone (D2, R1; cut 1 of 2026-12-11: one transaction). A next start
 * changes nothing of it.
 */
async function copyRemoval(findings: Findings, choose: Random, stores: Stores) {
    await findings.check('10, removal from the copy', async () => {
        const factory = new IDBFactory()
        const keys = await writeV4(factory, NAME, stores)
        let page = dexieLibrary(factory)
        await within(page.move.moved(), 'the move')
        const db = await within(page.db.opened(), 'the open')
        const details = await within(db.songDetails.toArray(), 'the details')
        const asked: IDBValidKey[] = []
        /** The page is closed as the deletion answers, and the next one goes on. */
        const closeAndOpen = () => {
            page.close()
            page = dexieLibrary(factory)
        }
        for (const record of details) {
            const what = choose.pick(['hand', 'sync', 'none', 'none'] as const)
            if (what === 'none') continue
            const closes = choose.chance(0.3)
            if (what === 'sync') asked.push(record.stored.fromV4!)
            await within(page.songs.remove(record.id, what === 'sync' ? {fromCopyToo: true} : {}), 'the deletion')
            if (closes) closeAndOpen()
        }
        const cleared = choose.chance(0.15)
        if (cleared) {
            const closes = choose.chance(0.5)
            await within(page.songs.clear({copyToo: true}), 'the clear')
            if (closes) closeAndOpen()
        }
        // The page closes now, or a moment later.
        if (choose.chance(0.5)) await new Promise(resolve => setTimeout(resolve, choose.int(5)))
        page.close()

        const expected = cleared ? [] : keys.songs.filter(key => !asked.some(each => sameKey(each, key)))
        const expectCopy = async (when: string) => {
            const left = (await within(rawRead(factory, NAME, ['songs']), 'the copy')).songs.map(record => record._id)
            expect(left.length, `the songs in the copy, ${when}`).toBe(expected.length)
            for (const key of expected) expect(left.some(each => sameKey(each, key)), `the copy keeps ${keyText(key)}, ${when}`).toBe(true)
        }
        await expectCopy('as the last deletion answered')
        const next = dexieLibrary(factory)
        next.start()
        await within(next.settled(), 'the next start\'s pass')
        await expectCopy('after the next start')
        next.close()
    })
}

// --- 7. Interruptions ----------------------------------------------------------------------------

type Fault =
    | 'metaReadAbort' | 'metaReadFail'
    | 'songPutAbort' | 'songPutClose' | 'songPutFail' | 'notesPutFail' | 'quota'
    | 'commitAbort' | 'commitQuota' | 'doneFail'

const FAULTS: readonly Fault[] = [
    'metaReadAbort', 'metaReadFail', 'songPutAbort', 'songPutClose', 'songPutFail', 'notesPutFail', 'quota',
    'commitAbort', 'commitQuota', 'doneFail',
]

function named(name: string, message: string): Error {
    const error = new Error(message)
    error.name = name
    return error
}

type Run = {factory: IDBFactory, violations: string[], loads: number}

/**
 * Moves `stores` in page loads cut at the global tries `cuts`, with `plan`'s fault armed at each
 * try, Try again after every `failed`, and `bad` (a v4 key, or null) failing every time: every
 * write of its song, or, with `unreadable`, every read of its record, as the browser fails one
 * whose file is gone (test/unreadableRecord.ts).
 */
async function interruptedMove(stores: Stores, v4: V4Song[], plan: Map<number, Fault>, cuts: number[], bad: IDBValidKey | null, unreadable = false): Promise<Run> {
    const factory = new IDBFactory()
    await writeV4(factory, NAME, stores)
    const keys = v4.map(song => song.key)
    const placeOf = (key: unknown) => keys.findIndex(each => sameKey(each, key))
    const nextAfter = (cursor: unknown) => cursor === null ? 0 : keys.findIndex(each => cmp(each, cursor) > 0)
    const failures = new Map<number, number>()
    const failed = (place: number) => failures.set(place, (failures.get(place) ?? 0) + 1)
    const violations: string[] = []
    let tried = -1
    let armed: Fault | null = null
    let lastSong = -1
    /** A full disk was injected: the next state must be `failed` with the quota error (rule 1, F19). */
    let quotaFired = false
    /** What the move's `failed` events said, page load by page load. */
    const take = (fault: Fault) => {
        if (armed !== fault) return false
        armed = null
        return true
    }

    for (let load = 0; ; load++) {
        if (load > cuts.length) throw new Error('the move did not finish in its last page load')
        const cut = cuts[load]
        let stopped = false
        let moved = false
        let failedTimes = 0
        let retried = 0
        // The songs already copied as this page load starts: its `failed` events count them all, a
        // resumed load's included (third review of 2026-12-10, finding 13).
        const copiedBefore = await movedSoFar(factory)
        // Each with whether the move's record had been read in this page load by then: until it is,
        // what was copied is not known, and the event says 0.
        const failedEvents: {copied: number, known: boolean}[] = []
        let recordRead = false
        const page: DexieLibrary = dexieLibrary(factory, {
            onEvent: event => {
                if (event.type === 'failed') failedEvents.push({copied: event.copied, known: recordRead})
            },
            beforeStep: () => {
                tried++
                armed = plan.get(tried) ?? null
                if (cut !== undefined && tried >= cut) {
                    stopped = true
                    return never()
                }
            },
        })
        page.db.use({
            stack: 'dbcore',
            name: 'storageFuzz',
            create: down => ({
                ...down,
                table(tableName: string) {
                    const table = down.table(tableName)
                    return {
                        ...table,
                        get: (req: any) => {
                            if (tableName === 'meta' && req.key === MOVE_KEY) {
                                if (take('metaReadAbort')) return Promise.reject(named('AbortError', 'the tab was suspended'))
                                if (take('metaReadFail')) return Promise.reject(new DOMException('The record could not be read', 'DataError'))
                                return table.get(req).then((found: unknown) => {
                                    if (found !== undefined) recordRead = true
                                    return found
                                })
                            }
                            if (unreadable && tableName === 'songs' && bad !== null && sameKey(req.key, bad)) {
                                return Promise.reject(notReadable())
                            }
                            return table.get(req)
                        },
                        mutate: (req: any) => {
                            const value = req.values?.[0]
                            if (tableName === 'songDetails' && req.type === 'put' && value?.stored?.fromV4 !== undefined && value.stored.fromV4 !== null) {
                                const place = placeOf(value.stored.fromV4)
                                lastSong = place
                                if (bad !== null && sameKey(value.stored.fromV4, bad)) {
                                    if (unreadable) violations.push(`the song at place ${place + 1}, whose record cannot be read, was written (try ${tried})`)
                                    failed(place)
                                    return Promise.reject(new Error('this song cannot be moved'))
                                }
                                if (take('songPutAbort')) return Promise.reject(named('AbortError', 'the tab was suspended'))
                                if (take('quota')) {
                                    quotaFired = true
                                    return Promise.reject(new DOMException('The disk is full', 'QuotaExceededError'))
                                }
                                if (armed === 'songPutFail' && (failures.get(place) ?? 0) < 2 && take('songPutFail')) {
                                    failed(place)
                                    return Promise.reject(new DOMException('The song could not be written', 'UnknownError'))
                                }
                                if (take('songPutClose')) {
                                    return table.mutate(req).then(result => {
                                        forceCloseDatabase(page.db.backendDB() as any)
                                        req.trans._abort('AbortError')
                                        return result
                                    })
                                }
                            }
                            if (tableName === 'songNotes' && req.type === 'put' && lastSong >= 0
                                && armed === 'notesPutFail' && (failures.get(lastSong) ?? 0) < 2 && take('notesPutFail')) {
                                failed(lastSong)
                                return Promise.reject(new DOMException('The notes could not be written', 'UnknownError'))
                            }
                            if (tableName === 'meta' && req.type === 'put' && value?.key === MOVE_KEY) {
                                // `tries` never counts more than the next song's own failures. It may
                                // count fewer: a count whose own transaction failed (a full disk at
                                // its commit) was not written, and the song is tried again.
                                if (!value.done && value.small) {
                                    const next = nextAfter(value.cursor)
                                    const own = next < 0 ? 0 : failures.get(next) ?? 0
                                    if (value.tries > own) {
                                        violations.push(`the move's record was written with tries ${value.tries} for the song at place ${next + 1}, which failed ${own} times of its own (try ${tried})`)
                                    }
                                }
                                if (value.done && take('doneFail')) return Promise.reject(new DOMException('The record could not be written', 'DataError'))
                                const abort = take('commitAbort') ? 'AbortError' : take('commitQuota') ? 'QuotaExceededError' : null
                                if (abort !== null) {
                                    if (abort === 'QuotaExceededError') quotaFired = true
                                    return table.mutate(req).then(result => {
                                        req.trans._abort(abort)
                                        return result
                                    })
                                }
                            }
                            return table.mutate(req)
                        },
                    }
                },
            }),
        })
        page.status.watch(state => {
            if (quotaFired) {
                const name = (page.status.failure as {name?: unknown} | null)?.name
                if (state !== 'failed' || name !== 'QuotaExceededError') {
                    violations.push(`after a full disk the state became ${state} (${String(name)}), not failed with QuotaExceededError (try ${tried})`)
                }
                quotaFired = false
            }
            if (state === 'failed') failedTimes++
        })
        page.move.moved().then(() => {
            moved = true
        }, () => {})
        page.start()
        const checkEvents = () => {
            if (failedEvents.length !== failedTimes) violations.push(`page load ${load}: ${failedTimes} times failed, ${failedEvents.length} failed events`)
            for (const {copied, known} of failedEvents) {
                if (copied > keys.length || (known && copied < copiedBefore)) violations.push(`page load ${load}: a failed event said ${copied} songs copied, with ${copiedBefore} copied before it began`)
            }
        }
        for (;;) {
            await until(() => moved || stopped || failedTimes > retried, `page load ${load} to finish, stop or fail`)
            if (moved) {
                checkEvents()
                await within(page.settled(), 'the start\'s pass')
                page.close()
                return {factory, violations, loads: load + 1}
            }
            if (stopped) break
            retried++
            if (retried > 500) throw new Error('more than 500 Try again')
            if (!page.retry()) throw new Error('Try again did nothing while the state was failed')
        }
        checkEvents()
        page.close()
    }
}

/** How many songs the move's record says are copied, raw; 0 before there is one. */
async function movedSoFar(factory: IDBFactory): Promise<number> {
    try {
        const read = await rawRead(factory, NAME, ['meta'])
        return read.meta.find(record => record.key === MOVE_KEY)?.copied ?? 0
    } catch {
        return 0
    }
}

/** Two snapshots equal, part by part, so that a failure says which part differs. */
function expectSameStores(actual: Snapshot, expected: Snapshot) {
    expect(actual.move, 'the move\'s record').toStrictEqual(expected.move)
    expect(actual.notesCount, 'notes records').toBe(expected.notesCount)
    expect(actual.songs.length, 'songs').toBe(expected.songs.length)
    for (const [index, song] of actual.songs.entries()) expect(song, `the song at place ${index + 1}`).toStrictEqual(expected.songs[index])
    expect(actual.folders, 'folders').toStrictEqual(expected.folders)
    expect(actual.themes, 'themes').toStrictEqual(expected.themes)
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>

async function interruptions(
    findings: Findings,
    choose: Random,
    stores: Stores,
    v4: V4Song[],
    plain: Awaited<ReturnType<typeof snapshot>>,
    v4Lists: Parameters<typeof snapshot>[1],
    v4Stores: Record<string, AnyRecord[]>,
) {
    // A song that always fails, on some seeds: both moves must skip it at the same place. Half of
    // them fail as a record the browser can no longer read does (skipped at once), the others at
    // every write (skipped after three tries). Which, by the song's place: no choice is taken for it.
    const badSong = v4.length > 0 && choose.chance(0.3) ? choose.pick(v4) : null
    const bad = badSong?.key ?? null
    const unreadable = badSong !== null && badSong.index % 2 === 1
    let reference = plain
    if (badSong !== null) {
        const run = await within(interruptedMove(stores, v4, new Map(), [], bad, unreadable), 'the move with a song that always fails', 30_000)
        reference = await snapshot(run.factory, v4Lists)
        const ok = await findings.check(`7, a song that always fails is skipped, ${songLabel(badSong)}`, () => {
            // A song that always fails at its write keeps its id in the move's record when the move
            // without it gave it its own; no later song takes that id. An unreadable one has none.
            const own = plain.songs.find(song => sameKey(song.stored.fromV4, bad))?.id
            const id = !unreadable && typeof own === 'string' && own !== 'new' ? own : undefined
            expect(reference.move.skipped).toEqual([{key: bad, position: badSong.index + 1, unreadable, ...(id === undefined ? {} : {id})}])
            if (id !== undefined) expect(reference.songs.some(song => song.id === id), 'a later song under the skipped song\'s id').toBe(false)
            expect(reference.songs.map(song => song.order)).toEqual(v4.filter(song => song !== badSong).map(song => song.index + 1))
        })
        if (ok) {
            await findings.check(`7/9, the skipped song counted and never read again, ${songLabel(badSong)}`, async () => {
                // A later page load, where the record still cannot be read: what the backup page is
                // told, the check and the file of the copy all go through without it.
                const lib = dexieLibrary(run.factory)
                const lost = unreadableRecords('songs', [bad!])
                lib.db.use(lost.middleware)
                expect((await within(lib.copy.summary(), 'the summary')).skipped).toBe(1)
                expect((await within(lib.integrity.check(), 'the check')).damaged).toEqual([])
                expect(lost.failed(), 'reads of the skipped record').toBe(0)
                const leftOut: IDBValidKey[] = []
                for await (const piece of lib.copy.pieces()) if (piece.json === null) leftOut.push(piece.key)
                expect(leftOut.some(key => sameKey(key, bad))).toBe(true)
                await within(lib.settled(), 'the start\'s pass')
                lib.close()
            })
        }
    }

    for (let round = 0; round < 1 + choose.int(2); round++) {
        const tries = (v4.length + 2) * 3
        const rate = choose.pick([0.1, 0.25, 0.5])
        const plan = new Map<number, Fault>()
        for (let at = 0; at < tries; at++) if (choose.chance(rate)) plan.set(at, choose.pick(FAULTS))
        const cuts = [...new Set(Array.from({length: choose.int(4)}, () => choose.int(tries)))].sort((a, b) => a - b)
        const label = `7, round ${round}: cuts at tries [${cuts}], faults ${JSON.stringify([...plan])}${bad === null ? '' : `, and ${songLabel(badSong!)} ${unreadable ? 'unreadable' : 'always failing'}`}`
        await findings.check(label, async () => {
            const run = await within(interruptedMove(stores, v4, plan, cuts, bad, unreadable), 'the interrupted move', 60_000)
            expect(run.violations, 'tries counts a song\'s own failures only, and a full disk stops the move').toEqual([])
            expectSameStores(await snapshot(run.factory, v4Lists), reference)
            const now = await rawRead(run.factory, NAME, V4_STORES)
            for (const store of V4_STORES) expect(now[store], `3, the v4 store ${store}`).toStrictEqual(v4Stores[store])
            const lib = dexieLibrary(run.factory)
            const report = await within(lib.integrity.check(), 'the check')
            expect({damaged: report.damaged, orphanNotes: report.orphanNotes}, '8').toEqual({damaged: [], orphanNotes: 0})
            lib.close()
        })
    }
}

// --- Shrinking -----------------------------------------------------------------------------------

/** The first property a list of findings names. */
function firstProperty(findings: string[]): string {
    return findings[0]?.match(/^property ([0-9/]+)/)?.[1] ?? ''
}

/** Removes songs, folders and themes one at a time while the same property still fails. */
async function shrink(seed: number, library: V4Library, property: string): Promise<V4Library> {
    let current = library
    for (const store of ['songs', 'folders', 'themes'] as const) {
        for (let index = current[store].length - 1; index >= 0; index--) {
            const smaller: V4Library = {...current, [store]: current[store].filter((_, at) => at !== index)}
            const findings = await runLibrary(seed, smaller).catch(error => [`property ?: ${error}`])
            if (findings.length > 0 && firstProperty(findings) === property) current = smaller
        }
    }
    return current
}

// =================================================================================================

let pool: Template[] = []

beforeAll(async () => {
    // The move and the storage log every fault the test injects; the findings say what matters.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // test/storageV4Fixture.ts's database, built once, in an IndexedDB of its own: its songs are
    // the generator's templates of this game.
    const factory = new IDBFactory()
    globalThis.indexedDB = factory
    try {
        const fixture: V4Database = await buildV4Database(freshV4Name('fuzz-templates'))
        pool = templates(fixture)
    } finally {
        globalThis.indexedDB = sharedFactory
    }
})

afterAll(() => {
    globalThis.indexedDB = sharedFactory
    vi.restoreAllMocks()
})

function seedsToRun(): number[] {
    const one = Number(process.env.STORAGE_FUZZ_SEED)
    if (Number.isInteger(one) && one > 0) return [one]
    const count = Number(process.env.STORAGE_FUZZ_SEEDS)
    const from = Number(process.env.STORAGE_FUZZ_FROM)
    const start = Number.isInteger(from) && from > 0 ? from : 1
    const length = Number.isInteger(count) && count > 0 ? count : DEFAULT_SEEDS
    return Array.from({length}, (_, index) => start + index)
}

describe('the v4 library written here is the one zangodb writes', () => {
    it('for the first seeds, record for record', async () => {
        for (const seed of [1, 2, 3, 4, 5]) {
            const library = generateLibrary(seed, pool)
            const stores = storesOf(library)
            const raw = new IDBFactory()
            await writeV4(raw, NAME, stores)
            const zango = new IDBFactory()
            globalThis.indexedDB = zango
            try {
                await closingZangoConnections(async () => {
                    const db = openV4WithZango(NAME)
                    for (const store of V4_STORES) {
                        for (const record of stores[store]) await db.collection(store).insert(structuredClone(record))
                    }
                    await db.open()
                })
            } finally {
                globalThis.indexedDB = sharedFactory
            }
            const one = await rawRead(raw, NAME, V4_STORES)
            const two = await rawRead(zango, NAME, V4_STORES)
            expect(one, `seed ${seed}`).toStrictEqual(two)
        }
    }, 60_000)
})

describe(`the storage fuzz (${APP_NAME})`, () => {
    it.each(seedsToRun())('seed %i: every property holds', async seed => {
        progress(seed)
        const library = generateLibrary(seed, pool)
        const findings = await runLibrary(seed, library)
        if (findings.length === 0) return
        let shrunk = ''
        if (process.env.STORAGE_FUZZ_SHRINK === '1') {
            const smallest = await shrink(seed, library, firstProperty(findings))
            const again = await runLibrary(seed, smallest)
            shrunk = `\nShrunk to ${smallest.songs.length} songs, ${smallest.folders.length} folders, ${smallest.themes.length} themes:\n${describeLibrary(smallest)}\n${JSON.stringify(storesOf(smallest), (_, value) => value === undefined ? '(undefined)' : value, 1).slice(0, 20_000)}\n${again.join('\n')}`
        }
        throw new Error(`seed ${seed} (STORAGE_FUZZ_SEED=${seed} PUBLIC_GAME=${process.env.PUBLIC_GAME ?? ''}), ${APP_NAME}:\n${findings.join('\n')}\nThe library:\n${describeLibrary(library)}${shrunk}`)
    }, 300_000)
})
