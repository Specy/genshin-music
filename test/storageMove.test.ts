// The move from the v4 stores (src/lib/core/Services/Database/moveFromV4.ts; plan: docs/superpowers/
// plans/2026-12-09-local-song-storage-implementation.md, task 2.3), on the v4 fixture of
// storageV4Fixture.ts, with and without its two id-less songs of one name.
//
// How it runs, as test/storageAppDatabase.test.ts: fake-indexeddb (test/setup.ts) is the global
// IndexedDB, every test builds its own databases (freshV4Name), and every AppDatabase is closed after
// it; the fixture closes zangodb's connections itself (R6). Stored records are read with raw
// IndexedDB, never through the move's own code. Failures are injected from here only: a Dexie
// middleware (`intercept`) that fails, aborts or closes the transaction of one song, and the move's
// `beforeStep` option, which holds a page load before a step or stops it there for good (a page
// closed halfway). Anything that could hang is raced against a timer.
//
// Three tests of the plan's list go through the Dexie storage of task 2.2 (dexieStorage.ts): a
// rename keeps a folder's place, an import matches a moved theme, and no song call answers before
// the move is done.
import {afterEach, describe, expect, it} from 'vite-plus/test'
import Dexie, {type DBCore, type Middleware} from 'dexie'
import {forceCloseDatabase} from 'fake-indexeddb'
import {APP_NAME} from './imports'
import {notReadable, unreadableRecords} from './unreadableRecord'
import {gamesMeta} from '$lib/games/registry'
import {AppDatabase, SCHEMA} from '$core/Services/Database/appDatabase'
import {
    copyV4Song,
    INTERRUPTIONS_BEFORE_FAILED,
    MOVE_KEY,
    MoveFromV4,
    TRIES_BEFORE_SKIP,
    type MoveEvent,
    type MoveOptions,
    type MoveRecord,
} from '$core/Services/Database/moveFromV4'
import {join} from '$core/Services/Database/songRecords'
import {StorageNewer, type StorageProgress, type StorageState} from '$core/Services/Database/songStorage'
import {storedSongType} from '$core/Songs/songType'
import {openDexieLibrary, type DexieLibrary, type DexieLibraryOptions} from '$core/Services/Database/dexieStorage'
import type {ThemeStorage} from '$core/Services/Database/songStorage'
import {ImportMatcher} from '$core/Services/importMatcher'
import {_themeService} from '$core/Services/ThemeService'
import {ThemeProvider} from '$core/theme/ThemeProvider.svelte'
import {
    buildLargeV4Database,
    buildV4Database,
    freshV4Name,
    V4_STORES,
    type V4Database,
    type V4Record,
} from './storageV4Fixture'

const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
const NEW_STORES = ['songDetails', 'songNotes', 'folderRecords', 'themeRecords', 'meta'] as const
/** The shape of an id newId() makes. */
const NEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/

// --- Databases, closed after every test --------------------------------------------------------

const made: Dexie[] = []

afterEach(() => {
    for (const db of made.splice(0)) db.close()
})

const noWait = async () => {}

/** What a test puts between the move and a table: `next()` is the real write. */
type Intercept = (table: string, request: any, next: () => Promise<any>) => Promise<any>

/** One page load of the App on `name`: its database, its move, and what both told. */
type PageLoad = {
    db: AppDatabase
    move: MoveFromV4
    events: MoveEvent[]
    heard: {state: StorageState, progress: StorageProgress | null, failure: unknown}[]
}

function pageLoad(
    name: string,
    options: {intercept?: Intercept, interceptGet?: Intercept, beforeStep?: MoveOptions['beforeStep'], use?: Middleware<DBCore>[]} = {},
): PageLoad {
    const db = new AppDatabase(name, {waitForOtherTabs: noWait})
    made.push(db)
    for (const middleware of options.use ?? []) db.use(middleware)
    const {intercept, interceptGet} = options
    if (intercept || interceptGet) {
        // registered before the open, as Dexie asks
        db.use({
            stack: 'dbcore',
            name: 'storageMoveTest',
            create: down => ({
                ...down,
                table(tableName: string) {
                    const table = down.table(tableName)
                    return {
                        ...table,
                        mutate: (request: any) => intercept
                            ? intercept(tableName, request, () => table.mutate(request))
                            : table.mutate(request),
                        get: (request: any) => interceptGet
                            ? interceptGet(tableName, request, () => table.get(request))
                            : table.get(request),
                    }
                },
            }),
        })
    }
    const events: MoveEvent[] = []
    const heard: PageLoad['heard'] = []
    db.status.watch(state => heard.push({state, progress: db.status.progress, failure: db.status.failure}))
    const move = new MoveFromV4(db, {
        game: APP_NAME,
        knownGames: KNOWN_GAMES,
        onEvent: event => events.push(event),
        beforeStep: options.beforeStep,
    })
    return {db, move, events, heard}
}

/** The Dexie library of task 2.2 on `name`, closed after the test. */
function dexieLibrary(name: string, options: Partial<DexieLibraryOptions> = {}): DexieLibrary {
    const library = openDexieLibrary(name, {game: APP_NAME, knownGames: KNOWN_GAMES, waitForOtherTabs: noWait, ...options})
    made.push(library.db)
    return library
}

/** The themes as ThemeService.getThemes hands them out (legacy ids read, sanitized), over `themes`. */
async function themesThrough(themes: Pick<ThemeStorage, 'all'>) {
    const service = _themeService as unknown as {storage: Pick<ThemeStorage, 'all'>}
    const kept = service.storage
    service.storage = themes
    try {
        return await _themeService.getThemes()
    } finally {
        service.storage = kept
    }
}

/** The v4 key a details record being written was moved from, if it is one. */
function fromV4Of(request: any): IDBValidKey | undefined {
    if (request.type !== 'put' && request.type !== 'add') return undefined
    return request.values?.[0]?.stored?.fromV4
}

function sameKey(a: unknown, b: unknown): boolean {
    return a !== undefined && a !== null && b !== undefined && b !== null && indexedDB.cmp(a, b) === 0
}

/** A later build that only adds a store and an index, opened once and closed: what makes this one `newer`. */
async function raiseByAdding(name: string): Promise<void> {
    const newer = new Dexie(name, {autoOpen: false})
    made.push(newer)
    newer.version(1).stores(SCHEMA)
    newer.version(2).stores({extra: 'id', songDetails: 'id, order, added'})
    await within(newer.open(), 'the newer build')
    newer.close()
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

function inKeyOrder(records: V4Record[]): V4Record[] {
    return [...records].sort((a, b) => indexedDB.cmp(a._id, b._id))
}

async function expectV4RecordsUntouched(built: V4Database): Promise<void> {
    const read = await rawRead(built.name, V4_STORES)
    for (const store of V4_STORES) expect(read[store], store).toStrictEqual(inKeyOrder(built[store]))
}

async function moveRecord(name: string): Promise<MoveRecord | undefined> {
    return (await rawRead(name, ['meta'])).meta.find(record => record.key === MOVE_KEY)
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

type Settled<T> = {state: 'pending'} | {state: 'fulfilled', value: T} | {state: 'rejected', error: any}

async function after<T>(promise: PromiseLike<T>, ms: number): Promise<Settled<T>> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const pending = new Promise<Settled<T>>(resolve => {
        timer = setTimeout(() => resolve({state: 'pending'}), ms)
    })
    try {
        return await Promise.race([
            Promise.resolve(promise).then(
                value => ({state: 'fulfilled', value}) as Settled<T>,
                error => ({state: 'rejected', error}) as Settled<T>,
            ),
            pending,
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

function gate() {
    let open!: () => void
    const promise = new Promise<void>(resolve => open = resolve)
    return {promise, open}
}

const never = () => new Promise<void>(() => {})

// --- What the move should make -------------------------------------------------------------------

/** The song the move makes of `v4` under `id`: without `_id` and `_light`, with step 4's fixes. */
function expectedSong(v4: V4Record, id: string): Record<string, unknown> {
    const {_id, _light, ...song} = structuredClone(v4)
    if (song.folderId === undefined) song.folderId = null
    if (!song.type) song.type = storedSongType(song)
    song.id = id
    return song
}

function v4SongOf(built: V4Database, key: IDBValidKey): V4Record {
    const found = built.songs.find(song => indexedDB.cmp(song._id, key) === 0)
    if (!found) throw new Error(`no v4 song has the key ${String(key)}`)
    return found
}

function usableId(id: unknown): id is string {
    return typeof id === 'string' && id !== ''
}

/**
 * The new stores, comparable between two databases built from the same fixture: songs, folders and
 * themes in list order with their notes, a new id written as 'new' (newId is random), and the
 * move's record without its times and visits.
 */
async function snapshot(built: V4Database) {
    const read = await rawRead(built.name, NEW_STORES)
    const notes = new Map(read.songNotes.map(record => [record.id, record.fields]))
    const byOrder = (a: {order: number}, b: {order: number}) => a.order - b.order
    const songs = [...read.songDetails].sort(byOrder).map(details => {
        const own = v4SongOf(built, details.stored.fromV4).id
        const id = details.id === own ? details.id : 'new'
        return {...details, id, song: {...details.song, id}, notes: notes.get(details.id)}
    })
    const envelopes = (records: any[], v4: V4Record[], value: 'folder' | 'theme', ownId: (record: V4Record) => unknown) =>
        [...records].sort(byOrder).map(record => {
            const source = v4.find(stored => indexedDB.cmp(stored._id, record.fromV4) === 0)!
            const id = record.id === ownId(source) ? record.id : 'new'
            return {...record, id, [value]: {...record[value], id}}
        })
    const meta = read.meta.find(record => record.key === MOVE_KEY)
    const {startedAt, finishedAt, visits, ...progress} = meta ?? {}
    return {
        songs,
        notesCount: read.songNotes.length,
        folders: envelopes(read.folderRecords, built.folders, 'folder', folder => folder.id),
        themes: envelopes(read.themeRecords, built.themes, 'theme', theme => theme.id || theme.other?.id),
        move: progress,
    }
}

/** Builds the fixture and moves it in one page load with nothing in the way. */
async function movedOnce(label: string, sameNameLegacy: boolean, options: Parameters<typeof pageLoad>[1] = {}) {
    const built = await buildV4Database(freshV4Name(label), {sameNameLegacy})
    const page = pageLoad(built.name, options)
    await within(page.move.moved(), 'the move')
    return {built, page}
}

// =================================================================================================

describe.each([false, true])('the move of the v4 fixture (sameNameLegacy: %s)', sameNameLegacy => {
    it('copies every v4 song once, joined equal to the v4 record with step 4\'s fixes, in v4 key order, order 1, 2, 3…', async () => {
        const built = await buildV4Database(freshV4Name('move-all'), {sameNameLegacy})
        const writtenTo = new Set<string>()
        const page = pageLoad(built.name, {
            intercept: (table, request, next) => {
                writtenTo.add(table)
                return next()
            },
        })
        await within(page.move.moved(), 'the move')

        const read = await rawRead(built.name, NEW_STORES)
        const details = [...read.songDetails].sort((a, b) => a.order - b.order)
        const v4 = inKeyOrder(built.songs)
        expect(details.map(record => record.order)).toEqual(v4.map((_, index) => index + 1))
        expect(details.map(record => record.stored.fromV4)).toEqual(v4.map(song => song._id))
        const notes = new Map(read.songNotes.map(record => [record.id, record]))
        expect(read.songNotes).toHaveLength(details.length)
        expect(new Set(details.map(record => record.id)).size).toBe(details.length)
        for (const [index, record] of details.entries()) {
            const source = v4[index]
            expect(record.id, source.name).toBe(record.song.id)
            expect(Object.keys(record).sort()).toEqual(['derived', 'game', 'id', 'order', 'song', 'stored'])
            expect(record.stored).toEqual({createdAt: null, writtenAt: null, revision: 0, fromV4: source._id})
            expect(record.derived).toEqual({version: 0})
            const stored = notes.get(record.id)
            expect(stored, source.name).toBeDefined()
            expect(join(record.song, stored.fields), source.name).toStrictEqual(expectedSong(source, record.id))
        }
        // R1: nothing but the new stores was written
        expect([...writtenTo].sort()).toEqual(['folderRecords', 'meta', 'songDetails', 'songNotes', 'themeRecords'])
        await expectV4RecordsUntouched(built)
        expect(page.db.status.state).toBe('ready')
    })

    it('keeps every usable id once, the first of two same-id songs under it, and gives the others new ids', async () => {
        const {built} = await movedOnce('move-ids', sameNameLegacy)
        const {songDetails} = await rawRead(built.name, ['songDetails'])
        const idOf = (song: V4Record) => songDetails.find(record => sameKey(record.stored.fromV4, song._id))!.id as string
        const {special} = built

        const [first, second] = special.sharedId
        expect(idOf(first)).toBe(first.id)
        expect(idOf(second)).not.toBe(first.id)
        expect(idOf(second)).toMatch(NEW_ID)
        for (const odd of [special.legacy, special.numberId, special.emptyId, built.versions.oldFormat]) {
            expect(idOf(odd), odd.name).toMatch(NEW_ID)
        }
        if (sameNameLegacy) {
            const [a, b] = special.sameNameLegacy!
            expect(idOf(a)).toMatch(NEW_ID)
            expect(idOf(b)).toMatch(NEW_ID)
            expect(idOf(a)).not.toBe(idOf(b))
        } else {
            expect(special.sameNameLegacy).toBeNull()
        }
        // every other song keeps its own id
        for (const song of built.songs) {
            if (song === second || !usableId(song.id)) continue
            expect(idOf(song), song.name).toBe(song.id)
        }
        // the chart still points at the song it was made over, which kept its id
        expect(songDetails.find(record => record.id === idOf(special.chartWithAudio))!.song.audioSongId).toBe(idOf(built.versions.composedV5))

        const record = (await moveRecord(built.name))!
        expect(record.generatedIds).toBe(built.songs.filter(song => !usableId(song.id)).length)
        expect(record.repairedIds).toBe(1)
    })

    it('handles the odd records: number and empty ids, string and Date keys, the unreadable song, leftover columns, an undefined field, a stray _light', async () => {
        const {built} = await movedOnce('move-odd', sameNameLegacy)
        const read = await rawRead(built.name, ['songDetails', 'songNotes'])
        const whole = (song: V4Record) => {
            const details = read.songDetails.find(record => sameKey(record.stored.fromV4, song._id))!
            const notes = read.songNotes.find(record => record.id === details.id)!
            return {details, joined: join(details.song, notes.fields) as any}
        }
        const {special, versions} = built

        expect(whole(special.stringKey).joined).toStrictEqual(expectedSong(special.stringKey, special.stringKey.id))
        expect(whole(special.dateKey).details.stored.fromV4).toBeInstanceOf(Date)
        expect(whole(special.dateKey).joined).toStrictEqual(expectedSong(special.dateKey, special.dateKey.id))
        expect(whole(special.unreadable).joined.version).toBe(999)
        const leftover = whole(special.leftoverColumns)
        expect(Array.isArray(leftover.joined.columns) && Array.isArray(leftover.joined.tracks)).toBe(true)
        expect(Object.keys(leftover.details.song)).not.toContain('columns')
        const undefinedField = whole(special.undefinedField)
        expect(Object.hasOwn(undefinedField.details.song, 'library')).toBe(true)
        expect(undefinedField.details.song.library).toBeUndefined()
        const strayLight = whole(special.strayLight)
        expect(Object.hasOwn(strayLight.details.song, '_light')).toBe(false)
        expect(Object.hasOwn(strayLight.joined, '_light')).toBe(false)
        // step 4: a missing folderId is null, a missing type is what Song.getSongType reads
        expect(whole(special.legacy).joined).toMatchObject({type: 'recorded', folderId: null})
        const oldFormat = whole(versions.oldFormat).joined
        expect(oldFormat.folderId).toBeNull()
        expect(Object.hasOwn(oldFormat, 'type') && oldFormat.type === null).toBe(true)
        // and nothing more is changed: songs in folders stay in them
        for (const song of special.inFolderA) expect(whole(song).joined.folderId).toBe(special.folderA.id)
        expect(whole(special.withLibrary).joined.library).toEqual(special.withLibrary.library)
    })

    it('gives every song, folder and theme the library\'s game, but the song whose appName is the other game\'s', async () => {
        const {built} = await movedOnce('move-game', sameNameLegacy)
        const read = await rawRead(built.name, ['songDetails', 'folderRecords', 'themeRecords'])
        const other = built.special.otherGame
        for (const record of read.songDetails) {
            const source = v4SongOf(built, record.stored.fromV4)
            expect(record.game, source.name).toBe(source === other ? other.data.appName : APP_NAME)
        }
        if (other !== null) expect(other.data.appName).not.toBe(APP_NAME)
        for (const record of [...read.folderRecords, ...read.themeRecords]) expect(record.game).toBe(APP_NAME)
    })

    it('keeps the order of folders and themes, with each one\'s own id its envelope\'s and no _id inside', async () => {
        const {built} = await movedOnce('move-values', sameNameLegacy)
        const read = await rawRead(built.name, ['folderRecords', 'themeRecords'])
        const folders = [...read.folderRecords].sort((a, b) => a.order - b.order)
        const themes = [...read.themeRecords].sort((a, b) => a.order - b.order)
        expect(folders.map(record => record.fromV4)).toEqual(inKeyOrder(built.folders).map(folder => folder._id))
        expect(folders.map(record => record.order)).toEqual([1, 2, 3])
        expect(themes.map(record => record.fromV4)).toEqual(inKeyOrder(built.themes).map(theme => theme._id))
        expect(themes.map(record => record.order)).toEqual([1, 2, 3])
        for (const record of [...folders, ...themes]) {
            const value = record.folder ?? record.theme
            expect(value.id).toBe(record.id)
            expect(Object.hasOwn(value, '_id')).toBe(false)
            expect(Object.keys(record).sort()).toEqual(['fromV4', 'game', 'id', 'order', record.folder ? 'folder' : 'theme'].sort())
        }
        const {special} = built
        const withoutKey = ({_id, ...value}: V4Record) => value
        expect(folders[0].folder).toStrictEqual(withoutKey(special.folderA))
        expect(folders[1].folder).toStrictEqual(withoutKey(special.folderB))
        expect(folders[2].id).toMatch(NEW_ID)
        expect(folders[2].folder).toStrictEqual({...withoutKey(special.folderNoId), id: folders[2].id})
        expect(themes[0].theme).toStrictEqual(withoutKey(special.theme))
        // the legacy theme's id was under `other.id`: it is its id now, and `other` is as it was
        expect(themes[1].id).toBe(special.legacyTheme.other.id)
        expect(themes[1].theme).toStrictEqual({...withoutKey(special.legacyTheme), id: special.legacyTheme.other.id})
        expect(themes[2].theme).toStrictEqual(withoutKey(special.themeNoOther))
    })

    it('a rename after the move keeps the folder\'s place', async () => {
        const built = await buildV4Database(freshV4Name('move-rename'), {sameNameLegacy})
        const target = dexieLibrary(built.name)
        const before = await within(target.folders.all(), 'the folders')
        expect(before.map(folder => folder.name)).toEqual(inKeyOrder(built.folders).map(folder => folder.name))
        // as FolderService.updateFolder renames: the stored folder, with the new name over it
        for (const [index, folder] of before.entries()) {
            const stored = (await target.folders.get(folder.id))!
            await target.folders.put({...stored, name: `Renamed ${index}`, id: folder.id!})
        }
        const after = await target.folders.all()
        expect(after.map(folder => folder.id)).toEqual(before.map(folder => folder.id))
        expect(after.map(folder => folder.name)).toEqual(before.map((_, index) => `Renamed ${index}`))
        const {folderRecords} = await rawRead(built.name, ['folderRecords'])
        for (const record of folderRecords) {
            const index = before.findIndex(folder => folder.id === record.id)
            expect(record).toMatchObject({order: index + 1, game: APP_NAME, fromV4: inKeyOrder(built.folders)[index]._id})
        }
        // a folder added after the move goes after them
        await target.folders.add({type: 'folder', id: null, name: 'New', filterType: 'date-created'})
        expect((await target.folders.all()).map(folder => folder.name).at(-1)).toBe('New')
        await expectV4RecordsUntouched(built)
    })

    it('an import still matches a theme that was moved', async () => {
        const built = await buildV4Database(freshV4Name('move-theme-import'), {sameNameLegacy})
        // What a backup made by the zangodb build holds: its theme service's reading of the v4
        // records (zangoStorage's all() hands them out without `_id`).
        const exported = await themesThrough({all: async () => built.themes.map(({_id, ...theme}) => theme)})
        expect(exported).toHaveLength(built.themes.length)
        const target = dexieLibrary(built.name)
        const matcher = new ImportMatcher({
            eachSong: async () => ({damaged: []}),
            folders: async () => [],
            themes: () => themesThrough(target.themes),
        })
        const movedIds = (await within(target.themes.all(), 'the themes')).map(theme => theme.id)
        expect(movedIds).toEqual([built.special.theme.id, built.special.legacyTheme.other.id, built.special.themeNoOther.id])
        for (const [index, theme] of exported.entries()) {
            // as FileService imports a theme: no id, sanitized
            const imported = ThemeProvider.sanitize({...structuredClone(theme), id: null})
            expect(await matcher.theme(imported), theme.other.name).toBe(movedIds[index])
        }
        const changed = ThemeProvider.sanitize({...structuredClone(exported[0]), id: null, other: {...exported[0].other, name: 'Not here'}})
        expect(await matcher.theme(changed)).toBeNull()
    })

    it('leaves the v4 stores record for record as they were', async () => {
        const {built} = await movedOnce('move-v4', sameNameLegacy)
        await expectV4RecordsUntouched(built)
    })

    it('after an interruption at any step, a new page load finishes it with the same result as an uninterrupted move', async () => {
        const {built: whole} = await movedOnce('move-whole', sameNameLegacy)
        const expected = await snapshot(whole)
        // step A, a step per song, and the step that sets `done`
        const steps = whole.songs.length + 2
        for (let k = 0; k <= steps; k++) {
            const built = await buildV4Database(freshV4Name(`move-stop-${k}`), {sameNameLegacy})
            const stopped = gate()
            const first = pageLoad(built.name, {
                beforeStep: tried => {
                    if (tried < k) return
                    stopped.open()
                    return never()
                },
            })
            first.move.start()
            if (k < steps) {
                await within(stopped.promise, `stopped after ${k} steps`)
                // the page is closed: its connection goes, its move never runs again
                first.db.close()
            } else {
                await within(first.move.moved(), 'the whole move')
            }

            const second = pageLoad(built.name)
            await within(second.move.moved(), `the move after ${k} steps`)
            expect(await snapshot(built), `stopped after ${k} steps`).toStrictEqual(expected)
            await expectV4RecordsUntouched(built)
            const events = [...first.events, ...second.events]
            expect(events.filter(event => event.type === 'started'), `started, k = ${k}`).toHaveLength(1)
            expect(events.filter(event => event.type === 'finished'), `finished, k = ${k}`).toHaveLength(1)
            // a page load that resumes says nothing of starting
            if (k >= 1) expect(second.events.some(event => event.type === 'started')).toBe(false)
            expect((await moveRecord(built.name))!.visits).toBe(k === 0 ? 1 : k === steps ? 1 : 2)
        }
    })

    it('skips a record that always fails after three tries, lists it with its place, and moves the rest where they would have been', async () => {
        const built = await buildV4Database(freshV4Name('move-skip'), {sameNameLegacy})
        const bad = built.versions.composedV4
        const v4 = inKeyOrder(built.songs)
        const place = v4.indexOf(bad) + 1
        let tries = 0
        const page = pageLoad(built.name, {
            intercept: (table, request, next) => {
                if (table === 'songDetails' && sameKey(fromV4Of(request), bad._id)) {
                    tries++
                    return Promise.reject(new Error('this song cannot be moved'))
                }
                return next()
            },
        })
        await within(page.move.moved(), 'the move')

        expect(tries).toBe(TRIES_BEFORE_SKIP)
        const record = (await moveRecord(built.name))!
        expect(record.skipped).toEqual([{key: bad._id, position: place, unreadable: false, id: bad.id}])
        expect(record).toMatchObject({done: true, position: v4.length, copied: v4.length - 1, tries: 0, total: v4.length})
        const read = await rawRead(built.name, ['songDetails', 'songNotes'])
        expect(read.songDetails).toHaveLength(v4.length - 1)
        expect(read.songNotes).toHaveLength(v4.length - 1)
        expect(read.songDetails.some(details => sameKey(details.stored.fromV4, bad._id))).toBe(false)
        // every other song has the order it would have had: its place in the v4 store
        for (const details of read.songDetails) {
            const index = v4.findIndex(song => sameKey(song._id, details.stored.fromV4))
            expect(details.order).toBe(index + 1)
        }
        await expectV4RecordsUntouched(built)
        expect(page.events.find(event => event.type === 'skipped')).toEqual({type: 'skipped', songs: 1, unreadable: 0})
        expect(page.events.find(event => event.type === 'finished')).toMatchObject({songs: v4.length - 1})
        expect(page.db.status.state).toBe('ready')
    })

    it('keeps the id of a song skipped after three tries, and gives a later song that shares it a new one (review of the cuts, finding 1)', async () => {
        // Sync's record under that id is of the skipped song (the zangodb build read and synced the
        // first of the two): a later song under it would be taken for that song, and a move of it back
        // to this device would release the account's copy of the song this device no longer holds.
        const built = await buildV4Database(freshV4Name('move-skip-shared-id'), {sameNameLegacy})
        const [first, second] = built.special.sharedId
        const v4 = inKeyOrder(built.songs)
        expect(v4.indexOf(first)).toBeLessThan(v4.indexOf(second))
        const page = pageLoad(built.name, {
            intercept: (table, request, next) => {
                if (table === 'songDetails' && sameKey(fromV4Of(request), first._id)) {
                    return Promise.reject(new Error('this song cannot be moved'))
                }
                return next()
            },
        })
        await within(page.move.moved(), 'the move')

        const {songDetails} = await rawRead(built.name, ['songDetails'])
        const secondId = songDetails.find(details => sameKey(details.stored.fromV4, second._id))!.id
        expect(secondId, 'the later song with the skipped song\'s id').not.toBe(first.id)
        expect(secondId).toMatch(NEW_ID)
        expect(songDetails.some(details => details.id === first.id)).toBe(false)
        const record = (await moveRecord(built.name))!
        expect(record.skipped).toEqual([{key: first._id, position: v4.indexOf(first) + 1, unreadable: false, id: first.id}])
        expect(record.repairedIds).toBe(1)
    })

    it('keeps no id for a skipped song that would not have kept its own, or whose record could not be read', async () => {
        const built = await buildV4Database(freshV4Name('move-skip-no-id'), {sameNameLegacy})
        const [first, second] = built.special.sharedId
        const legacy = built.special.legacy
        const lost = unreadableRecords('songs', [built.versions.composedV4._id])
        const page = pageLoad(built.name, {
            use: [lost.middleware],
            intercept: (table, request, next) => {
                const from = fromV4Of(request)
                // the second of two songs that share an id would have had a new one; a song with no id too
                if (table === 'songDetails' && (sameKey(from, second._id) || sameKey(from, legacy._id))) {
                    return Promise.reject(new Error('this song cannot be moved'))
                }
                return next()
            },
        })
        await within(page.move.moved(), 'the move')

        const record = (await moveRecord(built.name))!
        expect(record.skipped).toHaveLength(3)
        for (const skipped of record.skipped) expect(skipped.id, String(skipped.key)).toBeUndefined()
        const {songDetails} = await rawRead(built.name, ['songDetails'])
        expect(songDetails.find(details => sameKey(details.stored.fromV4, first._id))!.id).toBe(first.id)
    })

    it('skips at once a record the browser can no longer read, after one read of it, and moves every song after it', async () => {
        // F23 to F25: the record's key is still read, the read of the record fails, and that read
        // aborts the step. Before the key was read first, the move stopped for good at such a song.
        const built = await buildV4Database(freshV4Name('move-unreadable'), {sameNameLegacy})
        const v4 = inKeyOrder(built.songs)
        // one near each end, so that songs are moved before, between and after them
        const bad = [v4[1], v4[v4.length - 2]]
        const lost = unreadableRecords('songs', bad.map(song => song._id))
        const page = pageLoad(built.name, {use: [lost.middleware]})
        await within(page.move.moved(), 'the move')

        expect(lost.failed(), 'one read of each, and none after it was skipped').toBe(bad.length)
        const record = (await moveRecord(built.name))!
        expect(record.skipped).toEqual(bad.map(song => ({key: song._id, position: v4.indexOf(song) + 1, unreadable: true})))
        expect(record).toMatchObject({done: true, position: v4.length, copied: v4.length - bad.length, tries: 0, total: v4.length})
        const read = await rawRead(built.name, ['songDetails', 'songNotes'])
        expect(read.songDetails).toHaveLength(v4.length - bad.length)
        expect(read.songNotes).toHaveLength(v4.length - bad.length)
        for (const details of read.songDetails) {
            const index = v4.findIndex(song => sameKey(song._id, details.stored.fromV4))
            expect(bad.includes(v4[index])).toBe(false)
            expect(details.order).toBe(index + 1)
        }
        await expectV4RecordsUntouched(built)
        expect(page.heard.some(heard => heard.state === 'failed')).toBe(false)
        expect(page.events.find(event => event.type === 'skipped')).toEqual({type: 'skipped', songs: bad.length, unreadable: bad.length})
        expect(page.events.find(event => event.type === 'finished')).toMatchObject({songs: v4.length - bad.length})
        expect(page.db.status.state).toBe('ready')
    })

    it('takes an abort that carries an unreadable record for that song\'s failure, not for an interruption', async () => {
        const built = await buildV4Database(freshV4Name('move-unreadable-abort'), {sameNameLegacy})
        const v4 = inKeyOrder(built.songs)
        const bad = v4[2]
        let reads = 0
        const page = pageLoad(built.name, {
            interceptGet: (table, request, next) => {
                if (table !== 'songs' || !sameKey(request.key, bad._id)) return next()
                reads++
                return Promise.reject(Object.assign(new Error('the transaction was aborted'), {name: 'AbortError', inner: notReadable()}))
            },
        })
        await within(page.move.moved(), 'the move')
        expect(reads).toBe(1)
        expect((await moveRecord(built.name))!).toMatchObject({done: true, skipped: [{key: bad._id, position: 3}], copied: v4.length - 1})
        expect(page.heard.some(heard => heard.state === 'failed')).toBe(false)
    })

    describe.each([
        ['the put rejects with QuotaExceededError', 'reject'],
        ['the transaction aborts with QuotaExceededError inside (F19)', 'abort'],
    ])('a full disk: %s', (_, way) => {
        it('stops at failed with the quota error, keeps the cursor, stores nothing of the song, skips nothing, and finishes on retry', async () => {
            const built = await buildV4Database(freshV4Name(`move-quota-${way}`), {sameNameLegacy})
            const full = built.versions.composedV4
            const v4 = inKeyOrder(built.songs)
            const place = v4.indexOf(full) + 1
            let armed = true
            const page = pageLoad(built.name, {
                intercept: (table, request, next) => {
                    if (!armed) return next()
                    if (way === 'reject') {
                        if (table !== 'songDetails' || !sameKey(fromV4Of(request), full._id)) return next()
                        return Promise.reject(new DOMException('The disk is full', 'QuotaExceededError'))
                    }
                    // the step's last write, the move's record with the song as its cursor, goes
                    // through; then the commit fails for want of space (F19)
                    if (table !== 'meta' || !sameKey(request.values?.[0]?.cursor, full._id)) return next()
                    return next().then(result => {
                        request.trans._abort('QuotaExceededError')
                        return result
                    })
                },
            })
            const moved = page.move.moved()
            await within(until(() => page.db.status.state === 'failed', 'the state failed'), 'failed')

            expect((page.db.status.failure as any)?.name).toBe('QuotaExceededError')
            expect((await after(moved, 50)).state).toBe('pending')
            const record = (await moveRecord(built.name))!
            expect(record).toMatchObject({cursor: v4[place - 2]._id, position: place - 1, copied: place - 1, skipped: [], tries: 0, done: false})
            const read = await rawRead(built.name, ['songDetails', 'songNotes'])
            expect(read.songDetails).toHaveLength(place - 1)
            expect(read.songNotes).toHaveLength(place - 1)
            expect(read.songDetails.some(details => sameKey(details.stored.fromV4, full._id))).toBe(false)
            expect(page.events.filter(event => event.type === 'failed')).toEqual([{type: 'failed', name: 'QuotaExceededError', copied: place - 1}])
            // nothing goes on by itself
            expect((await after(moved, 100)).state).toBe('pending')

            armed = false
            expect(page.move.retry()).toBe(true)
            expect(page.move.retry()).toBe(false)
            await within(moved, 'the move after Try again')
            expect(page.db.status.state).toBe('ready')
            const {built: whole} = await movedOnce(`move-quota-whole-${way}`, sameNameLegacy)
            expect(await snapshot(built)).toStrictEqual(await snapshot(whole))
            await expectV4RecordsUntouched(built)
        })
    })

    it('goes on when the database is closed from outside halfway, and stops at failed when it is closed every time', async () => {
        const {built: whole} = await movedOnce('move-closed-whole', sameNameLegacy)
        const expected = await snapshot(whole)
        // A suspended tab (F15): the connection is closed and its transaction aborted, during a
        // song's step (its next write is then refused) or at its commit (after its last write).
        for (const at of ['songDetails', 'meta']) {
            const built = await buildV4Database(freshV4Name(`move-closed-${at}`), {sameNameLegacy})
            const target = built.versions.recordedV3
            let closes = 0
            const page: PageLoad = pageLoad(built.name, {
                intercept: (table, request, next) => {
                    if (closes > 0 || table !== at) return next()
                    const key = at === 'meta' ? request.values?.[0]?.cursor : fromV4Of(request)
                    if (!sameKey(key, target._id)) return next()
                    return next().then(result => {
                        closes++
                        forceCloseDatabase(page.db.backendDB() as any)
                        request.trans._abort('AbortError')
                        return result
                    })
                },
            })
            await within(page.move.moved(), `the move, closed once halfway at ${at}`)
            expect(closes).toBe(1)
            expect(page.db.status.state).toBe('ready')
            expect(page.heard.some(heard => heard.state === 'failed')).toBe(false)
            expect(await snapshot(built), at).toStrictEqual(expected)
        }

        // closed every time
        let always = false
        let attempts = 0
        const again = await buildV4Database(freshV4Name('move-closed-always'), {sameNameLegacy})
        always = true
        const second: PageLoad = pageLoad(again.name, {
            intercept: (table, request, next) => {
                if (!always || table !== 'songDetails' || fromV4Of(request) === undefined) return next()
                attempts++
                return next().then(result => {
                    forceCloseDatabase(second.db.backendDB() as any)
                    request.trans._abort('AbortError')
                    return result
                })
            },
        })
        const moved = second.move.moved()
        await within(until(() => second.db.status.state === 'failed', 'the state failed'), 'failed')
        expect(attempts).toBe(INTERRUPTIONS_BEFORE_FAILED)
        // the step's next write, made on the transaction already aborted, is what fails
        expect((second.db.status.failure as any)?.name).toBe('InvalidStateError')
        expect(second.events).toEqual([
            {type: 'started', songs: again.songs.length},
            {type: 'failed', name: 'InvalidStateError', copied: 0},
        ])
        expect((await after(moved, 100)).state).toBe('pending')
        expect(attempts).toBe(INTERRUPTIONS_BEFORE_FAILED)

        always = false
        expect(second.move.retry()).toBe(true)
        await within(moved, 'the move after Try again')
        expect(await snapshot(again)).toStrictEqual(expected)
    })

    it('gives the same result with two runners at once as with one, a failing record and the last song included', async () => {
        // the record that always fails is the last v4 song (string keys sort last)
        const failing = (built: V4Database): Intercept => (table, request, next) => {
            if (table === 'songDetails' && sameKey(fromV4Of(request), built.special.stringKey._id)) {
                return Promise.reject(new Error('this song cannot be moved'))
            }
            return next()
        }
        const one = await buildV4Database(freshV4Name('move-one'), {sameNameLegacy})
        expect(inKeyOrder(one.songs).at(-1)).toBe(one.special.stringKey)
        await within(pageLoad(one.name, {intercept: failing(one)}).move.moved(), 'one runner')
        const expected = await snapshot(one)
        expect(expected.move.skipped).toEqual([{key: one.special.stringKey._id, position: one.songs.length, unreadable: false, id: one.special.stringKey.id}])

        const two = await buildV4Database(freshV4Name('move-two'), {sameNameLegacy})
        const steps = [0, 0]
        const tabs = [0, 1].map(tab => pageLoad(two.name, {
            intercept: failing(two),
            beforeStep: () => {
                steps[tab]++
            },
        }))
        // both open first, so that neither waits on the other's version change
        for (const tab of tabs) await within(tab.db.opened(), 'a tab open')
        await within(Promise.all(tabs.map(tab => tab.move.moved())), 'two runners')
        expect(await snapshot(two)).toStrictEqual(expected)
        expect(steps.every(count => count > 1), `steps taken by each runner: ${steps}`).toBe(true)
        const events = tabs.flatMap(tab => tab.events)
        expect(events.filter(event => event.type === 'started')).toHaveLength(1)
        expect(events.filter(event => event.type === 'finished')).toHaveLength(1)
        expect(events.filter(event => event.type === 'skipped')).toEqual([{type: 'skipped', songs: 1, unreadable: 0}])
        for (const tab of tabs) expect(tab.db.status.state).toBe('ready')
        expect((await moveRecord(two.name))!.visits).toBe(2)
        await expectV4RecordsUntouched(two)
    })
})

describe('a try of a song step after an interruption starts with nothing seen (rule 3)', () => {
    /** An interruption as a suspended tab gives it. */
    function interruption(): Error {
        const error = new Error('the tab was suspended')
        error.name = 'AbortError'
        return error
    }

    /** Waits until the move has stopped at `failed` `times` times in all, or is `ready`. */
    async function stopped(page: PageLoad, times: number): Promise<void> {
        await within(until(
            () => page.heard.filter(heard => heard.state === 'failed').length >= times || page.db.status.state === 'ready',
            `failed ${times} times, or ready`,
        ), 'the move to stop')
    }

    it('stops at failed, and skips no song, when the try after an interrupted one fails before it reads the song', async () => {
        // Each round: the step of `song` is interrupted after it read the song; the try after it
        // fails reading the move's record, before it reads any song. Three such rounds once skipped
        // `song`, a healthy one, as the failures of the song's own.
        const built = await buildV4Database(freshV4Name('move-stale-seen-read'))
        const v4 = inKeyOrder(built.songs)
        const song = v4[2]
        let rounds = 0
        let failRead = false
        const page = pageLoad(built.name, {
            intercept: (table, request, next) => {
                if (rounds < TRIES_BEFORE_SKIP && !failRead && table === 'songDetails' && sameKey(fromV4Of(request), song._id)) {
                    rounds++
                    failRead = true
                    return Promise.reject(interruption())
                }
                return next()
            },
            interceptGet: (table, request, next) => {
                if (failRead && table === 'meta' && request.key === MOVE_KEY) {
                    failRead = false
                    return Promise.reject(new DOMException('The record could not be read', 'DataError'))
                }
                return next()
            },
        })
        const moved = page.move.moved()
        for (let round = 1; round <= TRIES_BEFORE_SKIP; round++) {
            await stopped(page, round)
            expect(page.db.status.state, `round ${round}`).toBe('failed')
            expect((page.db.status.failure as any)?.name).toBe('DataError')
            expect(await moveRecord(built.name)).toMatchObject({cursor: v4[1]._id, position: 2, tries: 0, skipped: [], done: false})
            expect(page.move.retry()).toBe(true)
        }
        await within(moved, 'the move after the third Try again')
        expect(rounds).toBe(TRIES_BEFORE_SKIP)
        expect(await moveRecord(built.name)).toMatchObject({done: true, skipped: [], tries: 0, copied: v4.length, position: v4.length})
        const read = await rawRead(built.name, ['songDetails'])
        expect(read.songDetails.filter(details => sameKey(details.stored.fromV4, song._id))).toHaveLength(1)
        expect(page.events.some(event => event.type === 'skipped')).toBe(false)
    })

    it('stops at failed, and raises no song\'s tries, when the step that sets `done` fails after a try that had read the last song', async () => {
        const built = await buildV4Database(freshV4Name('move-stale-seen-done'))
        const v4 = inKeyOrder(built.songs)
        const last = v4.at(-1)!
        // An earlier page load moved every song but the last, and was closed.
        const earlier = pageLoad(built.name, {beforeStep: tried => (tried === v4.length ? never() : undefined)})
        void earlier.move.moved()
        await within(until(() => earlier.db.status.progress?.position === v4.length - 1, 'all but the last moved'), 'the earlier page load')
        earlier.db.close()

        // This tab reads the last song and is interrupted; before its next try another tab copies
        // the last song (and stops before the step that sets `done`); then this tab's step that
        // sets `done` fails once, for a reason that is no song's.
        let phase: 'interrupt' | 'failDone' | 'through' = 'interrupt'
        let otherTab: PageLoad | null = null
        const page = pageLoad(built.name, {
            intercept: (table, request, next) => {
                if (phase === 'interrupt' && table === 'songDetails' && sameKey(fromV4Of(request), last._id)) {
                    phase = 'failDone'
                    return Promise.reject(interruption())
                }
                if (phase === 'failDone' && table === 'meta' && request.type === 'put' && request.values?.[0]?.done === true) {
                    phase = 'through'
                    return Promise.reject(new DOMException('The record could not be written', 'DataError'))
                }
                return next()
            },
            beforeStep: async () => {
                if (phase !== 'failDone' || otherTab !== null) return
                const other = pageLoad(built.name, {beforeStep: tried => (tried === 2 ? never() : undefined)})
                otherTab = other
                void other.move.moved()
                await within(until(() => other.db.status.progress?.position === v4.length, 'the other tab copied the last song'), 'the other tab')
                other.db.close()
            },
        })
        const moved = page.move.moved()
        await stopped(page, 1)
        expect(otherTab).not.toBeNull()
        expect(page.db.status.state).toBe('failed')
        expect((page.db.status.failure as any)?.name).toBe('DataError')
        expect(await moveRecord(built.name)).toMatchObject({cursor: last._id, position: v4.length, tries: 0, skipped: [], done: false})

        expect(page.move.retry()).toBe(true)
        await within(moved, 'the move after Try again')
        expect(await moveRecord(built.name)).toMatchObject({done: true, tries: 0, skipped: [], copied: v4.length, position: v4.length})
        const read = await rawRead(built.name, ['songDetails'])
        expect(read.songDetails).toHaveLength(v4.length)
    })
})

describe('what the move shows and tells', () => {
    it('shows `moving` from 0 to the count of v4 songs, one step per song, then `ready`, and tells of the start and the end', async () => {
        const built = await buildV4Database(freshV4Name('move-progress'))
        const page = pageLoad(built.name)
        await within(page.move.moved(), 'the move')
        const total = built.songs.length
        const moving = page.heard.filter(heard => heard.state === 'moving')
        expect(moving.map(heard => heard.progress)).toEqual(Array.from({length: total + 1}, (_, position) => ({position, total})))
        expect(page.heard.map(heard => heard.state)).toEqual([...moving.map(() => 'moving'), 'ready'])

        const record = (await moveRecord(built.name))!
        expect(record).toMatchObject({done: true, small: true, total, position: total, copied: total, skipped: [], tries: 0, visits: 1})
        expect(record.finishedAt).toBeGreaterThanOrEqual(record.startedAt)
        expect(await within(page.move.record(), 'the record through the move')).toEqual(record)
        expect(page.events).toEqual([
            {type: 'started', songs: total},
            {type: 'finished', songs: total, seconds: (record.finishedAt! - record.startedAt) / 1000, visits: 1},
            {type: 'idsRepaired', generated: record.generatedIds, repaired: 1},
        ])
    })

    it('opens a library already moved straight to `ready`, with nothing written and nothing told', async () => {
        const {built} = await movedOnce('move-again', false)
        const before = await rawRead(built.name, NEW_STORES)
        made.forEach(db => db.close())
        const page = pageLoad(built.name)
        await within(page.move.moved(), 'the second page load')
        await within(page.move.foldersAndThemesMoved(), 'step A of the second page load')
        expect(page.heard.map(heard => heard.state)).toEqual(['ready'])
        expect(page.events).toEqual([])
        expect(await rawRead(built.name, NEW_STORES)).toStrictEqual(before)
    })

    it.each([
        ['with no database at all', async (name: string) => {
            expect((await indexedDB.databases()).some(database => database.name === name)).toBe(false)
        }],
        ['with a v4 database whose stores are empty', async (name: string) => {
            await buildLargeV4Database(name, 0, 0)
        }],
    ])('moves a new player\'s library %s from `opening` to `ready`, with no `moving` and nothing told', async (_, make) => {
        const name = freshV4Name('move-new-player')
        await make(name)
        const page = pageLoad(name)
        expect(page.db.status.state).toBe('opening')
        await within(page.move.moved(), 'the move of nothing')
        expect(page.heard.map(heard => heard.state)).toEqual(['ready'])
        expect(page.events).toEqual([])
        const record = (await moveRecord(name))!
        expect(record).toMatchObject({done: true, small: true, total: 0, position: 0, copied: 0, visits: 1})
        const read = await rawRead(name, ['songDetails', 'folderRecords', 'themeRecords'])
        expect(read).toEqual({songDetails: [], folderRecords: [], themeRecords: []})
    })

    it('tells `started` once per device: not again on a later page load that resumes', async () => {
        const built = await buildV4Database(freshV4Name('move-started'))
        const stopped = gate()
        const first = pageLoad(built.name, {
            beforeStep: tried => {
                if (tried < 4) return
                stopped.open()
                return never()
            },
        })
        first.move.start()
        await within(stopped.promise, 'the first page load, stopped')
        first.db.close()
        expect(first.events).toEqual([{type: 'started', songs: built.songs.length}])

        const second = pageLoad(built.name)
        await within(second.move.moved(), 'the second page load')
        expect(second.events.map(event => event.type)).toEqual(['finished', 'idsRepaired'])
        expect(second.events[0]).toMatchObject({songs: built.songs.length, visits: 2})
        // it resumed where the first stopped: three songs were copied before
        expect(second.heard.find(heard => heard.state === 'moving')?.progress).toEqual({position: 3, total: built.songs.length})
    })

    it('tells `failed` with the songs copied before when step A fails on a page load that resumes', async () => {
        const built = await buildV4Database(freshV4Name('move-resumed-failed'))
        const stopped = gate()
        const first = pageLoad(built.name, {
            beforeStep: tried => {
                if (tried < 4) return
                stopped.open()
                return never()
            },
        })
        first.move.start()
        await within(stopped.promise, 'the first page load, stopped')
        first.db.close()
        const copied = (await moveRecord(built.name))?.copied
        expect(copied).toBeGreaterThan(0)

        // step A of the second page load writes the record's visit to `meta`, and the disk is full
        const second = pageLoad(built.name, {
            intercept: (table, request, next) => table === 'meta'
                ? Promise.reject(new DOMException('The disk is full', 'QuotaExceededError'))
                : next(),
        })
        second.move.start()
        await within(until(() => second.db.status.state === 'failed', 'the state failed'), 'failed')
        expect(second.events).toEqual([{type: 'failed', name: 'QuotaExceededError', copied}])
    })
})

describe('the two promises the storage waits on (R17)', () => {
    it('stay pending until their own step is done', async () => {
        const built = await buildV4Database(freshV4Name('move-promises'))
        const holds = new Map<number, ReturnType<typeof gate>>([[0, gate()], [1, gate()]])
        const reached: number[] = []
        const page = pageLoad(built.name, {
            beforeStep: tried => {
                reached.push(tried)
                return holds.get(tried)?.promise
            },
        })
        const small = page.move.foldersAndThemesMoved()
        const moved = page.move.moved()
        await within(until(() => reached.includes(0), 'step A reached'), 'step A')
        expect((await after(small, 50)).state).toBe('pending')
        expect((await after(moved, 10)).state).toBe('pending')

        holds.get(0)!.open()
        await within(until(() => reached.includes(1), 'the first song step reached'), 'step B')
        await within(small, 'step A done')
        expect((await rawRead(built.name, ['folderRecords'])).folderRecords).toHaveLength(built.folders.length)
        expect((await after(moved, 50)).state).toBe('pending')

        holds.get(1)!.open()
        await within(moved, 'the move')
    })

    it('stay pending through a failure of step A, and resolve once a retry finishes', async () => {
        const built = await buildV4Database(freshV4Name('move-promises-failed'))
        let armed = true
        const page = pageLoad(built.name, {
            intercept: (table, request, next) => {
                if (armed && table === 'folderRecords') return Promise.reject(new DOMException('The disk is full', 'QuotaExceededError'))
                return next()
            },
        })
        const small = page.move.foldersAndThemesMoved()
        const moved = page.move.moved()
        await within(until(() => page.db.status.state === 'failed', 'the state failed'), 'failed')
        expect((page.db.status.failure as any)?.name).toBe('QuotaExceededError')
        expect((await after(small, 100)).state).toBe('pending')
        expect((await after(moved, 10)).state).toBe('pending')
        expect(await moveRecord(built.name)).toBeUndefined()
        expect(page.events).toEqual([{type: 'failed', name: 'QuotaExceededError', copied: 0}])

        armed = false
        expect(page.move.retry()).toBe(true)
        await within(small, 'step A after Try again')
        await within(moved, 'the move after Try again')
        expect(page.heard.map(heard => heard.state).slice(0, 3)).toEqual(['failed', 'opening', 'moving'])
        expect(page.db.status.state).toBe('ready')
        // the record was made by this page load after all: `started` is told, once
        expect(page.events.filter(event => event.type === 'started')).toHaveLength(1)
    })

    it('reject with StorageNewer when a newer build changes the database during the move, before step A', async () => {
        const built = await buildV4Database(freshV4Name('move-newer-a'))
        const held = gate()
        const reached = gate()
        const page = pageLoad(built.name, {
            beforeStep: tried => {
                if (tried !== 0) return
                reached.open()
                return held.promise
            },
        })
        const small = page.move.foldersAndThemesMoved()
        const moved = page.move.moved()
        await within(reached.promise, 'step A reached')
        await raiseByAdding(built.name)
        expect(page.db.status.state).toBe('newer')
        held.open()
        expect((await within(after(small, 1000), 'step A')).state).toBe('rejected')
        await expect(small).rejects.toBeInstanceOf(StorageNewer)
        await expect(moved).rejects.toBeInstanceOf(StorageNewer)
        expect(page.move.retry()).toBe(false)
        expect((await rawRead(built.name, ['folderRecords'])).folderRecords).toEqual([])
    })

    it('reject with StorageNewer when a newer build changes the database halfway through the songs, also while the move has failed', async () => {
        const built = await buildV4Database(freshV4Name('move-newer-b'))
        const held = gate()
        const reached = gate()
        const page = pageLoad(built.name, {
            beforeStep: tried => {
                if (tried !== 3) return
                reached.open()
                return held.promise
            },
        })
        const small = page.move.foldersAndThemesMoved()
        const moved = page.move.moved()
        await within(reached.promise, 'the third song reached')
        await within(small, 'step A')
        await raiseByAdding(built.name)
        held.open()
        await expect(within(moved, 'the move')).rejects.toBeInstanceOf(StorageNewer)
        expect(page.db.status.state).toBe('newer')
        expect((await rawRead(built.name, ['songDetails'])).songDetails).toHaveLength(2)

        // while the move waits at `failed`
        const other = await buildV4Database(freshV4Name('move-newer-failed'))
        const failing = pageLoad(other.name, {
            intercept: (table, request, next) => table === 'songDetails'
                ? Promise.reject(new DOMException('The disk is full', 'QuotaExceededError'))
                : next(),
        })
        const waiting = failing.move.moved()
        await within(until(() => failing.db.status.state === 'failed', 'the state failed'), 'failed')
        await raiseByAdding(other.name)
        await expect(within(waiting, 'the failed move')).rejects.toBeInstanceOf(StorageNewer)
        expect(failing.move.retry()).toBe(false)
    })

    it('no song call returns before `done`', async () => {
        const built = await buildV4Database(freshV4Name('move-no-call-before-done'))
        const held = gate()
        const reached = gate()
        const events: string[] = []
        const target = dexieLibrary(built.name, {
            onEvent: event => events.push(event.type),
            beforeStep: tried => {
                if (tried !== 3) return
                reached.open()
                return held.promise
            },
        })
        const {composedV5} = built.versions
        const answered: string[] = []
        /** Each call, and whether the move was done when it answered. */
        const watched = <T>(what: string, call: Promise<T>) => call.then(value => {
            answered.push(what)
            expect(target.status.state, what).toBe('ready')
            expect(events, what).toContain('finished')
            return value
        })
        const calls = [
            watched('get', target.songs.get(composedV5.id)),
            watched('info', target.songs.info(composedV5.id)),
            watched('allInfo', target.songs.allInfo()),
            watched('each', target.songs.each(() => {})),
            watched('add', target.songs.add({...structuredClone(composedV5), _id: undefined, id: null} as any)),
            watched('put', target.songs.put({...expectedSong(composedV5, composedV5.id), name: 'Saved'} as any)),
            watched('patch', target.songs.patch(composedV5.id, light => ({...light, name: 'Patched'}))),
            watched('remove', target.songs.remove('not-stored')),
        ]
        await within(reached.promise, 'the third song reached')
        // folders and themes answer already: step A is done
        expect(await within(target.folders.all(), 'the folders')).toHaveLength(built.folders.length)
        expect((await after(Promise.all(calls), 100)).state).toBe('pending')
        expect(answered).toEqual([])
        expect((await rawRead(built.name, ['songDetails'])).songDetails).toHaveLength(2)
        expect(target.status.state).toBe('moving')

        held.open()
        await within(Promise.all(calls), 'the calls after the move')
        expect(answered.sort()).toEqual(['add', 'allInfo', 'each', 'get', 'info', 'patch', 'put', 'remove'])
        expect((await target.songs.get(composedV5.id))!.name).toBe('Patched')
        expect(await target.songs.allInfo()).toHaveLength(built.songs.length + 1)
    })
})

describe('copyV4Song, one song of step B', () => {
    it('copies one v4 record inside a transaction of the caller\'s, at the place it is given', async () => {
        const built = await buildV4Database(freshV4Name('move-copy'))
        const db = new AppDatabase(built.name, {waitForOtherTabs: noWait})
        made.push(db)
        const source = (await within(db.call(database => database.songs.get(built.special.legacy._id)), 'read'))!
        const copied = await within(db.call(database => database.transaction('rw', [database.songDetails, database.songNotes], () =>
            copyV4Song(database, source, {order: 7, game: APP_NAME, knownGames: KNOWN_GAMES}))), 'the copy')
        expect(copied.generated).toBe(true)
        expect(copied.repaired).toBe(false)
        const read = await rawRead(built.name, ['songDetails', 'songNotes'])
        expect(read.songDetails).toHaveLength(1)
        expect(read.songDetails[0]).toMatchObject({id: copied.id, order: 7, game: APP_NAME})
        expect(join(read.songDetails[0].song, read.songNotes[0].fields)).toStrictEqual(expectedSong(built.special.legacy, copied.id))
        await expect(db.call(database => database.transaction('rw', [database.songDetails, database.songNotes], () =>
            copyV4Song(database, source, {order: Number.NaN, game: APP_NAME, knownGames: KNOWN_GAMES})))).rejects.toThrow('finite')
        await expectV4RecordsUntouched(built)
    })
})
