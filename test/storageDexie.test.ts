// dexieStorage.ts, phase 2's storage over Dexie (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.2): the contract of
// test/storageContract.ts, then what only the two-record storage has: its records as written, one
// transaction per write, reads that never touch the notes, damaged songs, orders that are not
// numbers, waiting for the open and the move (R17), the database closed under it (F15), two
// libraries at once, the v4 fixture read through it as the zangodb build read it, and the removal
// from the v4 copy of what a deletion removed (D2, R18; copyRemoval.ts), which never blocks it.
//
// How it runs, as test/storageMove.test.ts: fake-indexeddb (test/setup.ts) is the global IndexedDB,
// every test opens its libraries under names of its own (freshV4Name), and every library is closed
// after it. The fixture closes zangodb's connections itself (R6). Stored records are read with raw
// IndexedDB, never through the storage. Failures are injected with a Dexie middleware registered
// before the library opens (`intercept`). Anything that could hang is raced against a timer.
//
// The comparison with the zangodb build needs the zangodb library, which can only open the build's
// own database (test/zango/zangoStorage.ts): it gets an IndexedDB of its own for that test.
import {afterEach, describe, expect, it} from 'vite-plus/test'
import Dexie from 'dexie'
import {forceCloseDatabase, IDBFactory, IDBKeyRange as FakeIDBKeyRange} from 'fake-indexeddb'
import {APP_NAME} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {storageNameOf} from '$lib/music/demoChoice'
import {SCHEMA} from '$core/Services/Database/appDatabase'
import {openDexieLibrary, type DexieLibrary, type DexieLibraryOptions, type LibraryEvent} from '$core/Services/Database/dexieStorage'
import {join} from '$core/Services/Database/songRecords'
import {SongDamaged, StorageNewer, type Library} from '$core/Services/Database/songStorage'
import {openZangoLibrary} from './zango/zangoStorage'
import {_themeService} from '$core/Services/ThemeService'
import {InstalledVersionUnknown, installedVersion} from '$core/Services/Database/installedVersion'
import {readFixture} from './golden'
import {describeStorage} from './storageContract'
import {
    buildLargeV4Database,
    buildV4Database,
    freshV4Name,
    otherGameStorageId,
    V4_STORES,
    type V4Database,
    type V4Record,
} from './storageV4Fixture'

const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
const SONG_STORES = ['songDetails', 'songNotes'] as const
const NEW_STORES = ['songDetails', 'songNotes', 'folderRecords', 'themeRecords', 'meta'] as const
/** The shape of an id newId() makes. */
const NEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/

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

/** What a test puts between the storage and a table: `next()` is the real write. */
type Intercept = (table: string, request: any, next: () => Promise<any>) => Promise<any>

/** Puts `intercept` before every write, and counts every read, of each table; before the library opens. */
function instrument(target: DexieLibrary, intercept?: Intercept) {
    const reads = new Map<string, number>()
    const count = (table: string) => reads.set(table, (reads.get(table) ?? 0) + 1)
    target.db.use({
        stack: 'dbcore',
        name: 'storageDexieTest',
        create: down => ({
            ...down,
            table(tableName: string) {
                const table = down.table(tableName)
                return {
                    ...table,
                    get: request => (count(tableName), table.get(request)),
                    getMany: request => (count(tableName), table.getMany(request)),
                    query: request => (count(tableName), table.query(request)),
                    openCursor: request => (count(tableName), table.openCursor(request)),
                    count: request => (count(tableName), table.count(request)),
                    mutate: request => intercept ? intercept(tableName, request, () => table.mutate(request)) : table.mutate(request),
                }
            },
        }),
    })
    return {reads: (table: string) => reads.get(table) ?? 0, reset: () => reads.clear()}
}

// --- Raw IndexedDB, never through Dexie ---------------------------------------------------------

function rawOpen(name: string, factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = factory.open(name)
        request.onupgradeneeded = () => request.transaction!.abort()
        request.onsuccess = () => resolve(request.result)
        request.onerror = event => {
            event.preventDefault()
            reject(new Error(`rawOpen: ${name} does not exist or cannot be opened (${request.error?.name})`))
        }
    })
}

/** Every record of the given stores, each store in key order. */
async function rawRead(name: string, stores: readonly string[], factory: IDBFactory = indexedDB): Promise<Record<string, any[]>> {
    const db = await rawOpen(name, factory)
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

/** A later build that only adds a store and an index, opened once and closed: what makes this one `newer`. */
async function raiseByAdding(name: string): Promise<void> {
    const newer = new Dexie(name, {autoOpen: false})
    made.push(newer)
    newer.version(1).stores(SCHEMA)
    newer.version(2).stores({extra: 'id', songDetails: 'id, order, added'})
    await within(newer.open(), 'the newer build')
    newer.close()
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

async function rejectionOf(call: () => Promise<unknown>): Promise<unknown> {
    try {
        await within(call(), 'the call')
    } catch (error) {
        return error
    }
    throw new Error('the call did not reject')
}

// --- Songs ---------------------------------------------------------------------------------------

function copy<T>(value: T): T {
    return structuredClone(value)
}

function composedV5(name: string): AnyRecord {
    return {...copy(readFixture('composed-song-v5').serialized), id: null, name, folderId: null}
}

function composedV3(name: string): AnyRecord {
    return {...copy(readFixture('composed-song').serialized), id: null, name, folderId: null}
}

// =================================================================================================

describeStorage('dexieStorage', options => library(freshV4Name('contract'), options), {gameKeptOnResave: true})

describe('the records as written', () => {
    it('add and put write the details and the notes, with order, game, stored and derived as the plan says', async () => {
        const name = freshV4Name('records')
        const songs = library(name).songs
        const before = Date.now()
        const id = await within(songs.add(composedV3('Old') as any), 'add')
        let read = await rawRead(name, SONG_STORES)
        expect(read.songDetails).toHaveLength(1)
        const [added] = read.songDetails
        expect(Object.keys(added).sort()).toEqual(['derived', 'game', 'id', 'order', 'song', 'stored'])
        expect(added.id).toBe(id)
        expect(added.song.id).toBe(id)
        expect(added.order).toBeGreaterThanOrEqual(before)
        expect(added.game).toBe(APP_NAME)
        expect(added.stored).toEqual({createdAt: added.stored.writtenAt, writtenAt: added.stored.writtenAt, revision: 1, fromV4: null})
        expect(added.stored.createdAt).toBeGreaterThanOrEqual(before)
        expect(added.derived).toEqual({version: 0})
        expect(Object.keys(read.songNotes[0].fields).sort()).toEqual(['columns'])
        expect(added.song).not.toHaveProperty('columns')

        // a put of the stored song keeps its order, createdAt and fromV4, raises revision
        await new Promise(resolve => setTimeout(resolve, 2))
        await within(songs.put({...composedV5('New'), id} as any), 'put')
        read = await rawRead(name, SONG_STORES)
        const [saved] = read.songDetails
        expect(saved.order).toBe(added.order)
        expect(saved.stored.createdAt).toBe(added.stored.createdAt)
        expect(saved.stored.writtenAt).toBeGreaterThan(added.stored.writtenAt)
        expect(saved.stored.revision).toBe(2)
        expect(Object.keys(read.songNotes[0].fields).sort()).toEqual(['columnTempos', 'tracks'])

        // a patch raises revision too, keeps order and game, writes only the details
        const notesBefore = read.songNotes
        await within(songs.patch(id, light => ({...light, name: 'Patched'})), 'patch')
        read = await rawRead(name, SONG_STORES)
        expect(read.songDetails[0]).toMatchObject({order: added.order, game: APP_NAME, stored: {revision: 3, createdAt: added.stored.createdAt}})
        expect(read.songDetails[0].song.name).toBe('Patched')
        expect(read.songDetails[0].song).not.toHaveProperty('_light')
        expect(read.songNotes).toStrictEqual(notesBefore)

        // a patch answering undefined writes nothing
        await within(songs.patch(id, () => undefined), 'patch that changes nothing')
        expect((await rawRead(name, SONG_STORES)).songDetails[0].stored.revision).toBe(3)
    })

    it('a patch resets `derived`, as a put does: it is a cache of facts about the song at one revision', async () => {
        const name = freshV4Name('records-derived')
        const target = library(name)
        const id = await target.songs.add(composedV5('Derived') as any)
        const facts = {version: 3, complexity: 7, nameLength: 7}
        await target.db.call(db => db.songDetails.update(id, {derived: facts}))
        expect((await target.songs.info(id))!.derived).toStrictEqual(facts)
        await target.songs.patch(id, light => ({...light, name: 'Renamed'}))
        expect((await rawRead(name, ['songDetails'])).songDetails[0].derived).toStrictEqual({version: 0})
        // a patch that changes nothing writes nothing, so it keeps them
        await target.db.call(db => db.songDetails.update(id, {derived: facts}))
        await target.songs.patch(id, () => undefined)
        expect((await target.songs.info(id))!.derived).toStrictEqual(facts)
    })

    it('a patch keeps the game the record has, whatever appName it writes; a put follows the rule', async () => {
        const other = otherGameStorageId() ?? 'ContractOther'
        const knownGames = [...new Set([...KNOWN_GAMES, other])]
        const name = freshV4Name('records-game')
        const songs = library(name, {knownGames}).songs
        const id = await songs.add(composedV5('Mine') as any)
        await songs.patch(id, light => ({...light, data: {...light.data, appName: other}}) as any)
        expect((await songs.info(id))!.game).toBe(APP_NAME)
        await songs.put({...composedV5('Mine'), id, data: {...composedV5('x').data, appName: other}} as any)
        expect((await songs.info(id))!.game).toBe(other)
        const {appName: _, ...withoutAppName} = composedV5('x').data
        await songs.put({...composedV5('Mine'), id, data: withoutAppName} as any)
        expect((await songs.info(id))!.game).toBe(other)
        expect((await rawRead(name, ['songDetails'])).songDetails[0].game).toBe(other)
    })

    it('a stray `_id` is never stored, and a patch that writes one is refused', async () => {
        const name = freshV4Name('records-key')
        const songs = library(name).songs
        const id = await songs.add({...composedV5('Keyed'), _id: 7} as any)
        await songs.put({...composedV5('Keyed'), id, _id: 8} as any)
        expect((await rawRead(name, ['songDetails'])).songDetails[0].song).not.toHaveProperty('_id')
        await expect(songs.patch(id, light => ({...light, _id: 9}) as any)).rejects.toThrow(/key/)
        const folders = library(freshV4Name('records-key-folders')).folders
        const folderId = await folders.add({type: 'folder', id: null, name: 'A', filterType: 'date-created', _id: 3} as any)
        expect(await folders.get(folderId)).toStrictEqual({type: 'folder', id: folderId, name: 'A', filterType: 'date-created'})
    })

    it('folders and themes are envelopes: the value inside has the envelope\'s id, a put keeps order, game and fromV4', async () => {
        const name = freshV4Name('records-values')
        const target = library(name)
        const id = await target.folders.add({type: 'folder', id: null, name: 'A', filterType: 'date-created'})
        const themeId = await target.themes.add({...copy(readFixture('theme').serialized), id: null})
        let read = await rawRead(name, ['folderRecords', 'themeRecords'])
        expect(read.folderRecords).toEqual([{id, order: expect.any(Number), game: APP_NAME, fromV4: null, folder: {type: 'folder', id, name: 'A', filterType: 'date-created'}}])
        expect(read.themeRecords[0]).toMatchObject({id: themeId, game: APP_NAME, fromV4: null, theme: {id: themeId}})
        // a record moved from v4: its put keeps fromV4, order and game
        await target.db.call(db => db.folderRecords.put({...read.folderRecords[0], order: 1, game: 'Moved', fromV4: 12}))
        await target.folders.put({type: 'folder', id, name: 'Renamed', filterType: 'alphabetical'})
        read = await rawRead(name, ['folderRecords'])
        expect(read.folderRecords).toEqual([{id, order: 1, game: 'Moved', fromV4: 12, folder: {type: 'folder', id, name: 'Renamed', filterType: 'alphabetical'}}])
    })
})

describe('one transaction per write', () => {
    it('a write that fails between the two puts leaves both stores as they were', async () => {
        const name = freshV4Name('tx-between')
        let failNotes = false
        const target = library(name)
        instrument(target, (table, request, next) => {
            if (failNotes && table === 'songNotes' && request.type === 'put') return Promise.reject(new Error('the notes cannot be written'))
            return next()
        })
        const id = await target.songs.add(composedV3('Stored') as any)
        const before = await rawRead(name, SONG_STORES)

        failNotes = true
        await expect(target.songs.add(composedV5('Added') as any)).rejects.toThrow('the notes cannot be written')
        await expect(target.songs.put({...composedV5('Saved'), id} as any)).rejects.toThrow('the notes cannot be written')
        await expect(target.songs.put({...composedV5('New'), id: 'put-new'} as any)).rejects.toThrow('the notes cannot be written')
        expect(await rawRead(name, SONG_STORES)).toStrictEqual(before)

        failNotes = false
        expect(await target.songs.get(id)).toStrictEqual({...composedV3('Stored'), id})
    })

    it('a patch whose change throws leaves both stores as they were', async () => {
        const name = freshV4Name('tx-patch')
        const target = library(name)
        const id = await target.songs.add(composedV5('Stored') as any)
        const before = await rawRead(name, SONG_STORES)
        const failure = new Error('change failed')
        await expect(target.songs.patch(id, () => {
            throw failure
        })).rejects.toBe(failure)
        await expect(target.songs.patch(id, light => ({...light, tracks: []}) as any)).rejects.toThrow(/notes/)
        expect(await rawRead(name, SONG_STORES)).toStrictEqual(before)
    })

    it('a deletion is one transaction over the library\'s own stores; the copy and `meta` are written in others (R18)', async () => {
        const built = await buildV4Database(freshV4Name('tx-deletion'))
        const target = library(built.name)
        const byTransaction = new Map<unknown, Set<string>>()
        instrument(target, (table, request, next) => {
            const tables = byTransaction.get(request.trans) ?? new Set<string>()
            tables.add(table)
            byTransaction.set(request.trans, tables)
            return next()
        })
        await within(target.songs.allInfo(), 'the move')
        const [first, second] = await target.songs.allInfo()
        const [folder] = await target.folders.all()
        const [theme] = await target.themes.all()
        byTransaction.clear()
        await target.songs.remove(first.song.id)
        await target.songs.remove(second.song.id, {fromCopyToo: true})
        await target.songs.clear({copyToo: true})
        await target.folders.remove(folder.id, {fromCopyToo: true})
        await target.folders.clear({copyToo: true})
        await target.themes.remove(theme.id, {fromCopyToo: true})
        await target.themes.clear({copyToo: true})
        await within(target.purged(), 'the removal from the copy')
        const written = [...byTransaction.values()].map(tables => [...tables].sort())
        const own = ['songDetails', 'songNotes', 'folderRecords', 'themeRecords']
        const deletions = written.filter(tables => tables.some(table => own.includes(table)))
        // seven deletions, each over its own stores and nothing else
        expect(deletions).toEqual([
            ['songDetails', 'songNotes'], ['songDetails', 'songNotes'], ['songDetails', 'songNotes'],
            ['folderRecords'], ['folderRecords'], ['themeRecords'], ['themeRecords'],
        ])
        // and the copy written apart from them, with `meta`
        for (const tables of written.filter(each => !deletions.includes(each))) {
            expect(tables.every(table => ['meta', 'songs', 'folders', 'themes'].includes(table)), tables.join()).toBe(true)
        }
        const read = await rawRead(built.name, V4_STORES)
        expect(read).toMatchObject({songs: [], folders: [], themes: []})
        expect(read.translation).toStrictEqual(inKeyOrder(built.translation))
        expect(await rawRead(built.name, NEW_STORES)).toMatchObject({songDetails: [], songNotes: [], folderRecords: [], themeRecords: []})
    })
})

describe('reads', () => {
    it('allInfo and info never touch songNotes', async () => {
        const target = library(freshV4Name('reads'))
        const counted = instrument(target)
        const ids: string[] = []
        for (const song of [composedV5('A'), composedV3('B'), composedV5('C')]) ids.push(await target.songs.add(song as any))
        counted.reset()
        await target.songs.allInfo()
        for (const id of ids) await target.songs.info(id)
        await target.songs.info('not-stored')
        expect(counted.reads('songDetails')).toBeGreaterThan(0)
        expect(counted.reads('songNotes')).toBe(0)
        // and the counter does see a read of the notes
        await target.songs.get(ids[0])
        expect(counted.reads('songNotes')).toBe(1)
    })

    it('lists a record whose order is not a finite number, last, and tells of it', async () => {
        const name = freshV4Name('reads-order')
        const events: LibraryEvent[] = []
        const target = library(name, {onEvent: event => events.push(event)})
        const first = await target.songs.add(composedV5('First') as any)
        const song = {...composedV5('Hand written'), id: 'hand-written'}
        const lost = {...composedV5('Infinite'), id: 'infinite'}
        await target.db.call(db => db.transaction('rw', db.songDetails, db.songNotes, async () => {
            for (const [each, order] of [[song, Number.NaN], [lost, Infinity]] as const) {
                const {tracks, columnTempos, ...light} = each
                await db.songDetails.put({id: each.id, order, game: APP_NAME, song: light as any, stored: {createdAt: null, writtenAt: null, revision: 0, fromV4: null}, derived: {version: 0}})
                await db.songNotes.put({id: each.id, fields: {tracks, columnTempos}})
            }
        }))
        const last = await target.songs.add(composedV5('Last') as any)
        const listed = await target.songs.allInfo()
        expect(listed.map(info => info.song.id)).toEqual([first, last, 'hand-written', 'infinite'])
        expect(events).toEqual([{type: 'invalidOrder', list: 'songs', records: 2}])
        // told once per count
        await target.songs.allInfo()
        expect(events).toHaveLength(1)
        expect(await target.songs.get('hand-written')).toStrictEqual(song)
        const visited: string[] = []
        await target.songs.each(each => {
            visited.push(each.id!)
        })
        expect(visited).toEqual([first, last, 'hand-written', 'infinite'])

        // a save gives it a place after the last song
        await target.songs.put(copy(song) as any)
        expect((await target.songs.allInfo()).map(info => info.song.id)).toEqual([first, last, 'hand-written', 'infinite'])
        const {songDetails} = await rawRead(name, ['songDetails'])
        expect(Number.isFinite(songDetails.find(record => record.id === 'hand-written').order)).toBe(true)
        expect(events.at(-1)).toEqual({type: 'invalidOrder', list: 'songs', records: 1})

        // folders too
        await target.db.call(db => db.folderRecords.put({id: 'f', order: Number.NaN, game: APP_NAME, fromV4: null, folder: {type: 'folder', id: 'f', name: 'F', filterType: 'date-created'} as any}))
        const folder = await target.folders.add({type: 'folder', id: null, name: 'G', filterType: 'date-created'})
        expect((await target.folders.all()).map(each => each.id)).toEqual([folder, 'f'])
        expect(events.at(-1)).toEqual({type: 'invalidOrder', list: 'folders', records: 1})
    })

    it('a song whose details have no notes: get rejects with SongDamaged, each leaves it out and names it, lists still show it', async () => {
        const name = freshV4Name('reads-damaged')
        const target = library(name)
        const a = await target.songs.add(composedV5('A') as any)
        const damaged = await target.songs.add(composedV5('Damaged') as any)
        const b = await target.songs.add(composedV5('B') as any)
        await target.db.call(db => db.songNotes.delete(damaged))

        const error = await rejectionOf(() => target.songs.get(damaged))
        expect(error).toBeInstanceOf(SongDamaged)
        expect((error as SongDamaged).id).toBe(damaged)
        const visited: string[] = []
        expect(await target.songs.each(song => {
            visited.push(song.id!)
        })).toStrictEqual({damaged: [damaged]})
        expect(visited).toEqual([a, b])
        expect((await target.songs.allInfo()).map(info => info.song.id)).toEqual([a, damaged, b])
        expect((await target.songs.info(damaged))!.song.name).toBe('Damaged')
        // notes with no details are not a song
        await target.db.call(db => db.songNotes.put({id: 'orphan', fields: {tracks: []}}))
        expect(await target.songs.get('orphan')).toBeNull()
    })
})

describe('waiting for the open and the move (R17)', () => {
    it('no song call returns before the move is done; folder and theme calls return once step A is done', async () => {
        const built = await buildV4Database(freshV4Name('wait-move'))
        const holds = new Map([[0, gate()], [1, gate()]])
        const target = library(built.name, {beforeStep: tried => holds.get(tried)?.promise})
        const songs = target.songs.allInfo()
        const song = target.songs.get(built.versions.composedV5.id)
        const folders = target.folders.all()
        expect((await after(folders, 50)).state).toBe('pending')
        holds.get(0)!.open()
        expect((await within(folders, 'the folders after step A')).length).toBe(built.folders.length)
        expect((await within(target.themes.get(built.special.theme.id), 'a theme after step A'))!.id).toBe(built.special.theme.id)
        expect((await after(songs, 50)).state).toBe('pending')
        expect((await after(song, 10)).state).toBe('pending')
        expect(target.status.state).toBe('moving')
        holds.get(1)!.open()
        expect(await within(songs, 'the songs after the move')).toHaveLength(built.songs.length)
        expect(target.status.state).toBe('ready')
        expect((await within(song, 'the song'))!.name).toBe('Composed v5')
    })

    it('start() opens and moves without a storage call', async () => {
        const built = await buildV4Database(freshV4Name('wait-start'))
        const target = library(built.name)
        expect(target.status.state).toBe('opening')
        target.start()
        await within(until(() => target.status.state === 'ready', 'ready'), 'the move')
        expect((await rawRead(built.name, ['songDetails'])).songDetails).toHaveLength(built.songs.length)
    })

    it('a call made while the open has failed completes after retry()', async () => {
        const name = freshV4Name('wait-open-failed')
        let failing = 1
        const target = library(name, {
            installedVersion: async databaseName => {
                if (failing-- > 0) throw new InstalledVersionUnknown(databaseName, new Error('made to fail'))
                return installedVersion(databaseName)
            },
        })
        const songs = target.songs.allInfo()
        const folders = target.folders.all()
        await within(until(() => target.status.state === 'failed', 'failed'), 'the failed open')
        expect((await after(songs, 50)).state).toBe('pending')
        expect((await after(folders, 10)).state).toBe('pending')
        expect(target.retry()).toBe(true)
        expect(await within(songs, 'the songs after Try again')).toEqual([])
        expect(await within(folders, 'the folders after Try again')).toEqual([])
        expect(target.retry()).toBe(false)
    })

    it('a call made while the move has failed completes after retry()', async () => {
        const built = await buildV4Database(freshV4Name('wait-move-failed'))
        let full = true
        const target = library(built.name)
        instrument(target, (table, request, next) => full && table === 'folderRecords'
            ? Promise.reject(new DOMException('The disk is full', 'QuotaExceededError'))
            : next())
        const songs = target.songs.allInfo()
        const themes = target.themes.all()
        await within(until(() => target.status.state === 'failed', 'failed'), 'the failed move')
        expect((await after(songs, 50)).state).toBe('pending')
        expect((await after(themes, 10)).state).toBe('pending')
        full = false
        expect(target.retry()).toBe(true)
        expect(await within(themes, 'the themes after Try again')).toHaveLength(built.themes.length)
        expect(await within(songs, 'the songs after Try again')).toHaveLength(built.songs.length)
    })

    it('once a newer build changed the database, every call rejects with StorageNewer', async () => {
        const built = await buildV4Database(freshV4Name('wait-newer'))
        const target = library(built.name)
        const [info] = await within(target.songs.allInfo(), 'the move')
        await raiseByAdding(built.name)
        expect(target.status.state).toBe('newer')
        const calls: (() => Promise<unknown>)[] = [
            () => target.songs.get(info.song.id),
            () => target.songs.info(info.song.id),
            () => target.songs.allInfo(),
            () => target.songs.add(composedV5('After') as any),
            () => target.songs.put({...composedV5('After'), id: info.song.id} as any),
            () => target.songs.patch(info.song.id, light => light),
            () => target.songs.remove(info.song.id),
            () => target.songs.clear(),
            () => target.songs.each(() => {}),
            () => target.folders.all(),
            () => target.folders.add({type: 'folder', id: null, name: 'After', filterType: 'date-created'}),
            () => target.themes.all(),
        ]
        for (const call of calls) expect(await rejectionOf(call)).toBeInstanceOf(StorageNewer)
        expect(target.retry()).toBe(false)
        expect((await rawRead(built.name, ['songDetails'])).songDetails).toHaveLength(built.songs.length)
    })

    it('a library made while a newer build has the database rejects with StorageNewer and writes nothing', async () => {
        const name = freshV4Name('wait-newer-before')
        await raiseByAdding(name)
        const target = library(name)
        expect(await rejectionOf(() => target.songs.allInfo())).toBeInstanceOf(StorageNewer)
        expect(await rejectionOf(() => target.folders.all())).toBeInstanceOf(StorageNewer)
        expect(target.status.state).toBe('newer')
    })

    it('after the database is closed under the library (F15), the next call works', async () => {
        const name = freshV4Name('wait-closed')
        const target = library(name)
        const id = await target.songs.add(composedV5('Kept') as any)
        target.db.close({disableAutoOpen: false})
        expect(target.db.isOpen()).toBe(false)
        expect((await within(target.songs.get(id), 'get after the close'))!.name).toBe('Kept')
        expect(target.status.state).toBe('ready')

        // closed by the browser, with the connection's close event (a suspended tab)
        forceCloseDatabase(target.db.backendDB() as any)
        await within(until(() => !target.db.isOpen(), 'the close event'), 'closed')
        expect(await within(target.songs.put({...composedV5('Saved'), id} as any), 'put after the close')).toBe(true)
        expect((await target.folders.all())).toEqual([])
        expect((await target.songs.info(id))!.song.name).toBe('Saved')
    })
})

describe('two libraries open at once', () => {
    it('keep apart: a write to one is not in the other, and each moves from its own v4 database', async () => {
        const other = otherGameStorageId() ?? 'AnotherGame'
        const first = await buildV4Database(freshV4Name(`two-${APP_NAME}`))
        const secondName = freshV4Name(`two-${other}`)
        const second = await buildLargeV4Database(secondName, 3, 2000)
        const mine = library(first.name)
        const theirs = library(secondName, {game: other, knownGames: [...new Set([...KNOWN_GAMES, other])]})
        const [mineListed, theirsListed] = await within(Promise.all([mine.songs.allInfo(), theirs.songs.allInfo()]), 'both moves')
        expect(mineListed).toHaveLength(first.songs.length)
        expect(theirsListed.map(info => info.song.id)).toEqual(second.ids)
        // the large songs say the build's game; the folders and themes the library's
        expect(await theirs.folders.all()).toEqual([])
        expect((await mine.folders.all()).length).toBe(first.folders.length)

        const id = await mine.songs.add(composedV5('Only mine') as any)
        const folder = await theirs.folders.add({type: 'folder', id: null, name: 'Only theirs', filterType: 'date-created'})
        expect(await theirs.songs.get(id)).toBeNull()
        expect(await mine.folders.get(folder)).toBeNull()
        expect(await theirs.songs.allInfo()).toHaveLength(3)
        expect(await mine.songs.allInfo()).toHaveLength(first.songs.length + 1)
        const themeId = await theirs.themes.add({...copy(readFixture('theme').serialized), id: null})
        expect((await rawRead(secondName, ['themeRecords'])).themeRecords[0].game).toBe(other)
        expect(await mine.themes.get(themeId)).toBeNull()
        expect(mine.status.state).toBe('ready')
        expect(theirs.status.state).toBe('ready')
    })
})

describe('the v4 fixture, moved and read through the library, is what the zangodb build handed out', () => {
    /** The services' reading of a theme (ThemeService.getThemes): its legacy id, its type, sanitized. */
    async function themesThroughService(themes: Library['themes']) {
        const service = _themeService as unknown as {storage: Library['themes']}
        const kept = service.storage
        service.storage = themes
        try {
            return await _themeService.getThemes()
        } finally {
            service.storage = kept
        }
    }

    it('every song, folder and theme, in the same order', async () => {
        const name = storageNameOf(APP_NAME)
        const shared = globalThis.indexedDB

        // The zangodb build, on a v4 database of its own: what it lists, then what each visits.
        const zangoFactory = new IDBFactory()
        globalThis.indexedDB = zangoFactory
        let zango: {built: V4Database, infos: AnyRecord[], songs: AnyRecord[], gets: AnyRecord[], folders: AnyRecord[], themes: AnyRecord[]}
        try {
            const built = await buildV4Database(name)
            const zangoLibrary = openZangoLibrary(name, {game: APP_NAME, knownGames: KNOWN_GAMES})
            const infos = await zangoLibrary.songs.allInfo()
            const songs: AnyRecord[] = []
            await zangoLibrary.songs.each(song => {
                songs.push(song)
            })
            const gets: AnyRecord[] = []
            for (const info of infos) gets.push((await zangoLibrary.songs.get(info.song.id))!)
            zango = {built, infos, songs, gets, folders: await zangoLibrary.folders.all(), themes: await themesThroughService(zangoLibrary.themes)}
        } finally {
            globalThis.indexedDB = shared
        }

        // The same v4 database, moved by this build, in another IndexedDB.
        const dexieFactory = new IDBFactory()
        globalThis.indexedDB = dexieFactory
        let built: V4Database
        try {
            built = await buildV4Database(name)
        } finally {
            globalThis.indexedDB = shared
        }
        const target = library(name, {indexedDB: dexieFactory, IDBKeyRange: FakeIDBKeyRange as unknown as typeof IDBKeyRange})
        const infos = await within(target.songs.allInfo(), 'the move')
        const songs: AnyRecord[] = []
        await target.songs.each(song => {
            songs.push(song)
        })
        const gets: AnyRecord[] = []
        for (const info of infos) gets.push((await target.songs.get(info.song.id))!)

        // The ids the move gave: the songs with no usable id, and the second of two with one id.
        const v4 = inKeyOrder(built.songs)
        const seen = new Set<string>()
        const keepsId = v4.map(song => {
            const kept = typeof song.id === 'string' && song.id !== '' && !seen.has(song.id)
            if (kept) seen.add(song.id)
            return kept
        })
        expect(infos.map(info => info.song.name)).toEqual(v4.map(song => song.name))
        const sameId = (list: AnyRecord[], index: number) => keepsId[index] ? list[index] : {...list[index], id: 'given by the move'}
        for (const [index, info] of infos.entries()) {
            const what = v4[index].name
            if (keepsId[index]) expect(info.song.id, what).toBe(v4[index].id)
            else expect(info.song.id, what).toMatch(NEW_ID)
            expect(sameId(infos.map(each => each.song), index), what).toStrictEqual(sameId(zango.infos.map(each => each.song), index))
            expect(sameId(songs, index), what).toStrictEqual(sameId(zango.songs, index))
            // The zangodb build could not get a song by an id another had first, or by ''; the
            // move gave those their own ids, and get answers them as each visits them.
            if (keepsId[index]) expect(gets[index], what).toStrictEqual(zango.gets[index])
            else expect(gets[index], what).toStrictEqual(songs[index])
            expect(info.game, what).toBe(zango.infos[index].game)
        }
        for (const song of [...songs, ...gets, ...infos.map(info => info.song)]) expect(song).not.toHaveProperty('_id')

        // Folders: as stored, but the one that had no id has one now.
        const noIdName = built.special.folderNoId.name
        const withoutNoId = (list: AnyRecord[]) => list.map(folder => folder.name === noIdName ? {...folder, id: undefined} : folder)
        const folders = await target.folders.all()
        expect(withoutNoId(folders)).toStrictEqual(withoutNoId(zango.folders))
        expect(zango.folders.find(folder => folder.name === noIdName)).not.toHaveProperty('id')
        expect(folders.find(folder => folder.name === noIdName)!.id).toMatch(NEW_ID)
        // Themes: as the theme service hands them out, the legacy one included.
        expect(await themesThroughService(target.themes)).toStrictEqual(zango.themes)
        expect((await rawRead(name, V4_STORES, dexieFactory)).songs).toStrictEqual(inKeyOrder(built.songs))
    })
})

describe('removal from the v4 copy never blocks a deletion (D2, R18)', () => {
    const never = () => new Promise<void>(() => {})

    /** A library on a new v4 fixture, moved, with writes to `failing`'s tables made to fail, and what it told. */
    async function moved(label: string, options: Partial<DexieLibraryOptions> = {}, name?: string, failingFirst: string[] = []) {
        const built = name === undefined ? await buildV4Database(freshV4Name(label)) : null
        const events: LibraryEvent[] = []
        const target = library(name ?? built!.name, {onEvent: event => events.push(event), ...options})
        const failing = new Set<string>(failingFirst)
        instrument(target, (table, _request, next) => failing.has(table)
            ? Promise.reject(new DOMException(`${table} cannot be written`, 'UnknownError'))
            : next())
        await within(target.songs.allInfo(), 'the move')
        return {built: built!, target, failing, events}
    }

    /** The library of the next page load on the same database: started, its pass settled. */
    async function nextStart(name: string, failing: string[] = []) {
        const next = await moved('', {}, name, failing)
        next.target.start()
        await within(next.target.purged(), 'the start\'s pass')
        return next
    }

    /** The song moved from the v4 record `v4`, as the library lists it. */
    async function songFrom(target: DexieLibrary, v4: V4Record) {
        const found = (await target.songs.allInfo()).find(info => info.stored.fromV4 !== null && indexedDB.cmp(info.stored.fromV4, v4._id) === 0)
        if (!found) throw new Error(`no song was moved from ${String(v4._id)}`)
        return found
    }

    async function metaOf(name: string): Promise<Record<string, AnyRecord>> {
        const {meta} = await rawRead(name, ['meta'])
        return Object.fromEntries(meta.map(record => [record.key, record]))
    }

    const keysEqual = (a: IDBValidKey[], b: IDBValidKey[]) => a.length === b.length && a.every((key, index) => indexedDB.cmp(key, b[index]) === 0)

    /** The v4 stores are the fixture's, record for record, but for the records named in `removed`. */
    async function expectCopy(built: V4Database, removed: Partial<Record<'songs' | 'folders' | 'themes', V4Record[] | 'all'>> = {}) {
        const read = await rawRead(built.name, V4_STORES)
        for (const store of V4_STORES) {
            const gone = store === 'translation' ? undefined : removed[store]
            const expected = gone === 'all' ? [] : inKeyOrder(built[store]).filter(record => !(gone ?? []).includes(record))
            expect(read[store], store).toStrictEqual(expected)
        }
    }

    it('remove with fromCopyToo removes the song, then its v4 record, and nothing else of the copy', async () => {
        const {built, target, events} = await moved('copy-remove')
        const v4 = built.versions.composedV5
        const info = await songFrom(target, v4)
        await within(target.songs.remove(info.song.id, {fromCopyToo: true}), 'remove')
        expect(await target.songs.get(info.song.id)).toBeNull()
        await within(target.purged(), 'purged')
        await expectCopy(built, {songs: [v4]})
        expect((await metaOf(built.name)).copyToRemove).toMatchObject({songs: [], folders: [], themes: []})
        expect(events.filter(event => event.type.startsWith('copy'))).toEqual([])
    })

    it('with the v4 store failing, remove resolves, the song is gone from both stores, and its v4 key is listed; the next start removes it', async () => {
        const {built, target, failing, events} = await moved('copy-failing')
        const v4 = built.special.dateKey
        const info = await songFrom(target, v4)
        failing.add('songs')
        await within(target.songs.remove(info.song.id, {fromCopyToo: true}), 'remove')
        await within(target.purged(), 'purged')
        const {songDetails, songNotes} = await rawRead(built.name, SONG_STORES)
        expect(songDetails.some(record => record.id === info.song.id)).toBe(false)
        expect(songNotes.some(record => record.id === info.song.id)).toBe(false)
        const listed = (await metaOf(built.name)).copyToRemove
        expect(keysEqual(listed.songs, [v4._id])).toBe(true)
        await expectCopy(built)
        expect(events.filter(event => event.type.startsWith('copy'))).toEqual([{type: 'copyFailed', step: 'remove', list: 'songs', name: 'UnknownError'}])

        target.close()
        const next = await nextStart(built.name)
        await expectCopy(built, {songs: [v4]})
        expect((await metaOf(built.name)).copyToRemove.songs).toEqual([])
        expect(next.events.filter(event => event.type.startsWith('copy'))).toEqual([])
    })

    it('with `meta` failing as well, remove still resolves and the song is still gone', async () => {
        const {built, target, failing, events} = await moved('copy-meta-failing')
        const v4 = built.versions.recordedV4
        const info = await songFrom(target, v4)
        failing.add('songs')
        failing.add('meta')
        await within(target.songs.remove(info.song.id, {fromCopyToo: true}), 'remove')
        expect(await target.songs.get(info.song.id)).toBeNull()
        await within(target.purged(), 'purged')
        expect(await metaOf(built.name)).not.toHaveProperty('copyToRemove')
        await expectCopy(built)
        expect(events.filter(event => event.type.startsWith('copy')).map(event => (event as {step: string}).step)).toEqual(['note', 'remove'])
    })

    it('the page closed right after the deletion committed: the next start removes the v4 record', async () => {
        const {built, target} = await moved('copy-closed', {beforeCopyRemoval: never})
        const v4 = built.special.stringKey
        const info = await songFrom(target, v4)
        await within(target.songs.remove(info.song.id, {fromCopyToo: true}), 'remove')
        expect(keysEqual((await metaOf(built.name)).copyToRemove.songs, [v4._id])).toBe(true)
        await expectCopy(built)
        target.close()
        await nextStart(built.name)
        await expectCopy(built, {songs: [v4]})
        expect((await metaOf(built.name)).copyToRemove.songs).toEqual([])
    })

    it('the intent noted but the deletion failed: after the next start the song and its v4 record are both there, and the list is empty', async () => {
        const {built, target, failing} = await moved('copy-deletion-failed')
        const v4 = built.versions.vsrgV3
        const info = await songFrom(target, v4)
        failing.add('songDetails')
        const error = await rejectionOf(() => target.songs.remove(info.song.id, {fromCopyToo: true}))
        expect((error as Error).message).toContain('songDetails cannot be written')
        await within(target.purged(), 'purged')
        expect(keysEqual((await metaOf(built.name)).copyToRemove.songs, [v4._id])).toBe(true)
        target.close()
        const next = await nextStart(built.name)
        expect((await next.target.songs.get(info.song.id))!.name).toBe(info.song.name)
        await expectCopy(built)
        expect((await metaOf(built.name)).copyToRemove.songs).toEqual([])
    })

    it('remove with no option leaves the v4 record, and writes nothing to `meta`', async () => {
        const {built, target} = await moved('copy-no-option')
        const info = await songFrom(target, built.versions.composedV4)
        await target.songs.remove(info.song.id)
        await target.purged()
        expect(await target.songs.get(info.song.id)).toBeNull()
        await expectCopy(built)
        expect(Object.keys(await metaOf(built.name))).toEqual(['moveFromV4'])
    })

    it('a song made after the move has nothing in the copy: removing it writes nothing to `meta`', async () => {
        const {built, target} = await moved('copy-new-song')
        const id = await target.songs.add(composedV5('Made after the move') as any)
        await target.songs.remove(id, {fromCopyToo: true})
        await target.purged()
        expect(await target.songs.get(id)).toBeNull()
        await expectCopy(built)
        expect(Object.keys(await metaOf(built.name))).toEqual(['moveFromV4'])
    })

    it('remove resolves before the removal from the copy has finished, and purged() waits for it', async () => {
        const hold = gate()
        const {built, target} = await moved('copy-not-held', {beforeCopyRemoval: () => hold.promise})
        const v4 = built.versions.composedV3
        const info = await songFrom(target, v4)
        await within(target.songs.remove(info.song.id, {fromCopyToo: true}), 'remove, with the removal from the copy held')
        const purged = target.purged()
        expect((await after(purged, 50)).state).toBe('pending')
        await expectCopy(built)
        hold.open()
        expect(await within(purged, 'purged')).toBeUndefined()
        await expectCopy(built, {songs: [v4]})
    })

    it('purged() resolves at once with nothing pending, and never rejects', async () => {
        const {built, target, failing} = await moved('copy-purged')
        expect(await within(target.purged(), 'purged with nothing')).toBeUndefined()
        failing.add('songs')
        failing.add('meta')
        const info = await songFrom(target, built.versions.composedV2)
        await target.songs.remove(info.song.id, {fromCopyToo: true})
        await target.songs.clear({copyToo: true})
        expect((await after(target.purged(), 1000)).state).toBe('fulfilled')
    })

    it('clear with copyToo empties the whole v4 store after the deletion, the songs the move skipped included', async () => {
        const built = await buildV4Database(freshV4Name('copy-clear'))
        const skipped = built.versions.recordedV3
        const target = library(built.name)
        instrument(target, (table, request, next) => table === 'songDetails' && request.type === 'put'
            && request.values?.some((record: any) => record?.stored?.fromV4 === skipped._id)
            ? Promise.reject(new Error('this song cannot be copied'))
            : next())
        await within(target.songs.allInfo(), 'the move')
        expect((await target.move.record())!.skipped).toEqual([{key: skipped._id, position: expect.any(Number)}])
        await within(target.songs.clear({copyToo: true}), 'clear')
        await within(target.purged(), 'purged')
        expect(await target.songs.allInfo()).toEqual([])
        await expectCopy(built, {songs: 'all'})
        expect((await metaOf(built.name)).copyToClear).toMatchObject({songs: false, folders: false, themes: false})
    })

    it('clear with copyToo and the v4 store failing resolves, notes the flag, and the next start empties the store', async () => {
        const {built, target, failing} = await moved('copy-clear-failing')
        failing.add('songs')
        await within(target.songs.clear({copyToo: true}), 'clear')
        await within(target.purged(), 'purged')
        expect(await target.songs.allInfo()).toEqual([])
        await expectCopy(built)
        expect((await metaOf(built.name)).copyToClear.songs).toBe(true)
        target.close()
        await nextStart(built.name)
        await expectCopy(built, {songs: 'all'})
        expect((await metaOf(built.name)).copyToClear.songs).toBe(false)
    })

    it('clear with copyToo and `meta` failing as well still resolves, and the songs are gone', async () => {
        const {built, target, failing} = await moved('copy-clear-meta-failing')
        failing.add('songs')
        failing.add('meta')
        await within(target.songs.clear({copyToo: true}), 'clear')
        await within(target.purged(), 'purged')
        expect(await target.songs.allInfo()).toEqual([])
        await expectCopy(built)
    })

    it('clear with the flag noted but the deletion failed leaves the copy, and the next start drops the flag', async () => {
        const {built, target, failing} = await moved('copy-clear-deletion-failed')
        failing.add('songNotes')
        expect((await rejectionOf(() => target.songs.clear({copyToo: true})) as Error).message).toContain('songNotes cannot be written')
        await within(target.purged(), 'purged')
        expect((await metaOf(built.name)).copyToClear.songs).toBe(true)
        target.close()
        const next = await nextStart(built.name)
        expect(await next.target.songs.allInfo()).toHaveLength(built.songs.length)
        await expectCopy(built)
        expect((await metaOf(built.name)).copyToClear.songs).toBe(false)
    })

    it('clear with no option leaves the v4 store', async () => {
        const {built, target} = await moved('copy-clear-no-option')
        await target.songs.clear()
        await target.folders.clear()
        await target.themes.clear()
        await target.purged()
        await expectCopy(built)
        expect(Object.keys(await metaOf(built.name))).toEqual(['moveFromV4'])
    })

    it('folders and themes the same, by their fromV4', async () => {
        const {built, target, failing, events} = await moved('copy-values')
        const folderA = (await target.folders.all()).find(folder => folder.name === built.special.folderA.name)!
        const theme = await target.themes.get(built.special.theme.id)
        failing.add('folders')
        await within(target.folders.remove(folderA.id, {fromCopyToo: true}), 'remove a folder')
        await within(target.themes.remove(theme!.id, {fromCopyToo: true}), 'remove a theme')
        await within(target.purged(), 'purged')
        expect(await target.folders.get(folderA.id)).toBeNull()
        expect(await target.themes.get(theme!.id)).toBeNull()
        await expectCopy(built, {themes: [built.special.theme]})
        expect(keysEqual((await metaOf(built.name)).copyToRemove.folders, [built.special.folderA._id])).toBe(true)
        expect(events.filter(event => event.type === 'copyFailed')).toEqual([{type: 'copyFailed', step: 'remove', list: 'folders', name: 'UnknownError'}])

        target.close()
        const next = await nextStart(built.name)
        await expectCopy(built, {folders: [built.special.folderA], themes: [built.special.theme]})
        await next.target.folders.clear({copyToo: true})
        await next.target.themes.remove(built.special.legacyTheme.other.id)
        await within(next.target.purged(), 'purged')
        await expectCopy(built, {folders: 'all', themes: [built.special.theme]})
        expect((await metaOf(built.name)).copyToRemove).toMatchObject({songs: [], folders: [], themes: []})
    })

    it('the start\'s pass does not run before the move is done', async () => {
        const built = await buildV4Database(freshV4Name('copy-pass-after-move'))
        // A page load stopped before the move's first song, with a key listed: removing it before
        // the move has copied its song would lose the song.
        const first = inKeyOrder(built.songs)[0]
        const stopped = library(built.name, {beforeStep: tried => tried === 1 ? never() : undefined})
        stopped.start()
        await within(until(() => stopped.status.state === 'moving', 'moving'), 'the move held before its first song')
        await stopped.db.call(db => db.meta.put({key: 'copyToRemove', songs: [first._id], folders: [], themes: []}))
        stopped.close()

        const hold = gate()
        const target = library(built.name, {beforeStep: tried => tried === 1 ? hold.promise : undefined})
        target.start()
        await within(until(() => target.status.state === 'moving', 'moving'), 'the next page load\'s move, held')
        const purged = target.purged()
        expect((await after(purged, 100)).state).toBe('pending')
        await expectCopy(built)
        expect(keysEqual((await metaOf(built.name)).copyToRemove.songs, [first._id])).toBe(true)
        hold.open()
        await within(purged, 'purged')
        // once the move is done the song holds the key: the copy keeps it, the key is taken off
        expect((await songFrom(target, first)).song.name).toBe(first.name)
        await expectCopy(built)
        expect((await metaOf(built.name)).copyToRemove.songs).toEqual([])
    })

    describe('a deletion of this page load in flight while the start\'s pass runs', () => {
        /**
         * A library whose start's pass waits for `pass`, and whose deletions wait after their step 2
         * (telling `noted`) for `deletion`, and before their step 4 for `removal`.
         */
        async function held(label: string) {
            const pass = gate()
            const noted = gate()
            const deletion = gate()
            const removal = gate()
            const parts = await moved(label, {
                beforeCopyPass: () => pass.promise,
                afterCopyNoted: () => {
                    noted.open()
                    return deletion.promise
                },
                beforeCopyRemoval: () => removal.promise,
            })
            return {...parts, pass, noted, deletion, removal}
        }

        /**
         * The race of "Risks that remain": step 2 has noted the key, the deletion has not committed
         * (its record still holds the key), and the start's pass runs. The key must stay listed.
         */
        async function passWhileNoted(label: string) {
            const parts = await held(label)
            const {built, target, pass, noted} = parts
            const v4 = built.versions.composedV4
            const info = await songFrom(target, v4)
            const removing = target.songs.remove(info.song.id, {fromCopyToo: true})
            await within(noted.promise, 'step 2')
            expect(keysEqual((await metaOf(built.name)).copyToRemove.songs, [v4._id])).toBe(true)
            expect(await target.songs.info(info.song.id)).not.toBeNull()

            pass.open()
            // the deletion is held before step 4 is tracked: purged() waits for the pass alone
            await within(target.purged(), 'the start\'s pass')
            expect(keysEqual((await metaOf(built.name)).copyToRemove.songs, [v4._id]), 'listed through the pass').toBe(true)
            await expectCopy(built)
            return {...parts, v4, info, removing}
        }

        it('its key stays listed through the pass, and its own step 4 removes the v4 record and takes the key off', async () => {
            const {built, target, deletion, removal, v4, info, removing, events} = await passWhileNoted('copy-race')
            deletion.open()
            await within(removing, 'remove')
            expect(await target.songs.get(info.song.id)).toBeNull()
            expect(keysEqual((await metaOf(built.name)).copyToRemove.songs, [v4._id])).toBe(true)
            await expectCopy(built)

            removal.open()
            await within(target.purged(), 'step 4')
            await expectCopy(built, {songs: [v4]})
            expect((await metaOf(built.name)).copyToRemove.songs).toEqual([])
            // nothing was left to tell after the pass: the key in flight is not counted
            expect(events.filter(event => event.type.startsWith('copy'))).toEqual([])
        })

        it('with its step 4 failing, the key is still listed for the next start, which removes the v4 record', async () => {
            const {built, target, failing, deletion, removal, v4, removing} = await passWhileNoted('copy-race-failing')
            deletion.open()
            await within(removing, 'remove')
            failing.add('songs')
            removal.open()
            await within(target.purged(), 'step 4')
            expect(keysEqual((await metaOf(built.name)).copyToRemove.songs, [v4._id])).toBe(true)
            await expectCopy(built)

            target.close()
            await nextStart(built.name)
            await expectCopy(built, {songs: [v4]})
            expect((await metaOf(built.name)).copyToRemove.songs).toEqual([])
        })

        it('a store flagged to be emptied stays flagged through the pass; with its step 4 failing, the next start empties it', async () => {
            const {built, target, failing, pass, noted, deletion, removal} = await held('copy-race-clear')
            const clearing = target.songs.clear({copyToo: true})
            await within(noted.promise, 'step 2')
            expect((await metaOf(built.name)).copyToClear.songs).toBe(true)
            pass.open()
            await within(target.purged(), 'the start\'s pass')
            expect((await metaOf(built.name)).copyToClear.songs, 'flagged through the pass').toBe(true)
            await expectCopy(built)

            deletion.open()
            await within(clearing, 'clear')
            failing.add('songs')
            removal.open()
            await within(target.purged(), 'step 4')
            expect((await metaOf(built.name)).copyToClear.songs).toBe(true)
            await expectCopy(built)

            target.close()
            await nextStart(built.name)
            await expectCopy(built, {songs: 'all'})
            expect((await metaOf(built.name)).copyToClear.songs).toBe(false)
        })

        it('a key noted by a deletion that failed is gone through by the pass as before: kept in the copy, taken off', async () => {
            const {built, target, failing, pass, noted, deletion} = await held('copy-race-deletion-failed')
            const info = await songFrom(target, built.versions.vsrgV3)
            failing.add('songDetails')
            const removing = rejectionOf(() => target.songs.remove(info.song.id, {fromCopyToo: true}))
            await within(noted.promise, 'step 2')
            deletion.open()
            expect(((await removing) as Error).message).toContain('songDetails cannot be written')
            pass.open()
            await within(target.purged(), 'the start\'s pass')
            expect((await target.songs.get(info.song.id))!.name).toBe(info.song.name)
            expect((await metaOf(built.name)).copyToRemove.songs).toEqual([])
            await expectCopy(built)
        })

        it('a deletion never waits for the start\'s pass (R18)', async () => {
            const {built, target} = await moved('copy-race-no-wait', {beforeCopyPass: never})
            const v4 = built.versions.recordedV2
            const info = await songFrom(target, v4)
            await within(target.songs.remove(info.song.id, {fromCopyToo: true}), 'remove, with the pass held')
            expect(await target.songs.get(info.song.id)).toBeNull()
            await within(target.folders.clear({copyToo: true}), 'clear, with the pass held')
            expect((await after(target.purged(), 50)).state).toBe('pending')
        })
    })

    it('tells, after the start\'s retry, how many records are still waiting to be removed from the copy', async () => {
        const {built, target, failing} = await moved('copy-unremoved')
        const songs = [built.versions.composedV1, built.versions.recordedV2]
        failing.add('songs')
        failing.add('folders')
        for (const v4 of songs) await target.songs.remove((await songFrom(target, v4)).song.id, {fromCopyToo: true})
        await target.folders.clear({copyToo: true})
        await within(target.purged(), 'purged')
        target.close()

        const failed = await nextStart(built.name, ['songs', 'folders'])
        expect(failed.events.filter(event => event.type.startsWith('copy'))).toEqual([
            {type: 'copyFailed', step: 'retry', list: 'songs', name: 'UnknownError'},
            {type: 'copyFailed', step: 'retry', list: 'folders', name: 'UnknownError'},
            {type: 'copyUnremoved', records: 2, stores: 1},
        ])
        await expectCopy(built)
        failed.target.close()

        const done = await nextStart(built.name)
        expect(done.events.filter(event => event.type.startsWith('copy'))).toEqual([])
        await expectCopy(built, {songs, folders: 'all'})
    })
})
