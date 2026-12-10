// zangoStorage.ts, phase 1's storage over the v4 stores (plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 1.2), under
// test/zango/ since task 2.11 made the Dexie storage the App's: the contract of
// test/storageContract.ts, then what only zangodb has. The second half reads and writes the stores
// through DbInstance.collections, as old builds left them, and checks the raw records. Kept until
// phase 5, as the zangodb side of test/storageDifferential.test.ts.
//
// Isolation, as test/storageHazards.test.ts: zangodb looks up `indexedDB` on the global at every
// call, so each test gets a factory of its own and starts from an empty database. An operation a
// test leaves hanging stays in its own factory.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {IDBFactory} from 'fake-indexeddb'
import {DbInstance} from './zango/Database'
import type {Library} from '$core/Services/Database/songStorage'
import {openZangoLibrary as openLibrary} from './zango/zangoStorage'
import {NOTE_FIELDS} from '$core/Services/Database/songRecords'
import {storageNameOf} from '$lib/music/demoChoice'
import {gamesMeta} from '$lib/games/registry'
import {APP_NAME} from './imports'
import {readFixture} from './golden'
import {describeStorage} from './storageContract'
import {buildV4Database, otherGameStorageId, UNKNOWN_APP_NAME} from './storageV4Fixture'

const sharedFactory = globalThis.indexedDB

beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
})

afterEach(() => {
    vi.restoreAllMocks()
    globalThis.indexedDB = sharedFactory
})

/** The database Database.ts opened for this build. */
const NAME = storageNameOf(APP_NAME)
const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)

describeStorage('zangoStorage', options => openLibrary(NAME, options))

type AnyRecord = Record<string, any>

const collections = DbInstance.collections as unknown as Record<'songs' | 'folders' | 'themes', any>

/** Every record of a store as it is stored, `_id` included, in key order. */
function rawRecords(store: 'songs' | 'folders' | 'themes' = 'songs'): Promise<AnyRecord[]> {
    return collections[store].find({})
}

function openBuildLibrary(): Library {
    return openLibrary(NAME, {game: APP_NAME, knownGames: KNOWN_GAMES})
}

function copy<T>(value: T): T {
    return structuredClone(value)
}

function composedV5(name: string): AnyRecord {
    return {...copy(readFixture('composed-song-v5').serialized), id: null, name}
}

function composedV3(name: string): AnyRecord {
    return {...copy(readFixture('composed-song').serialized), id: null, name}
}

function lightPart(song: AnyRecord): AnyRecord {
    const light: AnyRecord = {}
    for (const key of Object.keys(song)) {
        if (!(NOTE_FIELDS as readonly string[]).includes(key)) light[key] = song[key]
    }
    return light
}

function without(record: AnyRecord, ...keys: string[]): AnyRecord {
    const rest = {...record}
    for (const key of keys) delete rest[key]
    return rest
}

/** Spies on every zangodb call of the three collections. */
function spyOnZango() {
    const spies: any[] = []
    for (const store of ['songs', 'folders', 'themes'] as const) {
        for (const method of ['find', 'findOne', 'findOneById', 'insert', 'update', 'updateById', 'updateWith', 'remove', 'removeById']) {
            spies.push(vi.spyOn(collections[store], method))
        }
    }
    return {
        calls: () => spies.reduce((total, spy) => total + spy.mock.calls.length, 0),
        reset: () => spies.forEach(spy => spy.mockClear()),
    }
}

describe('openLibrary', () => {
    it('opens the database Database.ts opened, and refuses any other name', () => {
        const library = openBuildLibrary()
        expect(library.name).toBe(NAME)
        expect(library.game).toBe(APP_NAME)
        for (const other of ['Another', `${NAME}_demo`, '', NAME.toLowerCase()]) {
            expect(() => openLibrary(other, {game: APP_NAME, knownGames: KNOWN_GAMES})).toThrow(/database/)
        }
    })

    // library.ts binds the Dexie library since task 2.11: test/storageAppLibrary.test.ts.
})

describe('the v4 fixture, read through the storage', () => {
    it('lists every song, folder and theme, odd ones included, in key order, never with `_id`', async () => {
        // Built under the App's own name in this test's factory: the records Database.ts's handle reads.
        const db = await buildV4Database(NAME)
        const library = openBuildLibrary()
        const before = await rawRecords()

        const infos = await library.songs.allInfo()

        // ensureMigration's write on read: the two id-less songs got an id, a type and a folder.
        const after = await rawRecords()
        expect(after.map(record => record._id)).toEqual(before.map(record => record._id))
        const idLess = before.filter(record => record.id === undefined || record.id === null)
        expect(idLess.map(record => record.name).sort()).toEqual(['Legacy recorded v1', 'Old format'])
        for (const record of after) {
            const was = before.find(each => indexedDB.cmp(each._id, record._id) === 0)!
            if (idLess.includes(was)) {
                expect(typeof record.id).toBe('string')
                expect(record.folderId).toBeNull()
                expect(without(record, 'id', 'type', 'folderId')).toStrictEqual(without(was, 'id', 'type', 'folderId'))
            } else {
                expect(record).toStrictEqual(was)
            }
        }
        expect(after.find(record => record.name === 'Legacy recorded v1')!.type).toBe('recorded')
        expect(after.find(record => record.name === 'Old format')!.type).toBeNull()

        // Every song, in key order (numbers, then the Date, then the string), light and branded.
        expect(infos).toHaveLength(db.songs.length)
        expect(infos.map(info => info.song.name)).toEqual(after.map(record => record.name))
        const keyOrder = [...db.songs].sort((a, b) => indexedDB.cmp(a._id, b._id)).map(record => record.name)
        expect(infos.map(info => info.song.name)).toEqual(keyOrder)
        expect(keyOrder.slice(-2)).toEqual(['Date _id', 'String _id'])
        for (const [index, info] of infos.entries()) {
            expect(info.song).toStrictEqual({...lightPart(without(after[index], '_id', '_light')), _light: true})
            expect(info.stored).toStrictEqual({createdAt: null, writtenAt: null, revision: 0, fromV4: null})
            expect(info.derived).toStrictEqual({version: 0})
        }

        // `game`, worked out as it is read.
        const gameOf = (name: string) => infos.find(info => info.song.name === name)!.game
        expect(gameOf('Composed v5')).toBe(APP_NAME)
        expect(gameOf('No appName')).toBe(APP_NAME)
        expect(gameOf('Old format')).toBe(APP_NAME)
        expect(gameOf('Unknown appName')).toBe(APP_NAME)
        expect(infos.some(info => info.song.data?.appName === UNKNOWN_APP_NAME)).toBe(true)
        const other = otherGameStorageId()
        if (other !== null) expect(gameOf('Other game')).toBe(other)

        // each: every whole song, in the same order, without `_id` or a stray `_light`.
        const visited: AnyRecord[] = []
        await library.songs.each(song => {
            visited.push(song)
        })
        expect(visited).toStrictEqual(after.map(record => without(record, '_id', '_light')))

        // get: the same, and the odd ids.
        const strayLight = await library.songs.get(db.special.strayLight.id)
        expect(strayLight).toStrictEqual(without(db.special.strayLight, '_id', '_light'))
        expect((await library.songs.info(db.special.strayLight.id))!.song._light).toBe(true)
        expect(await library.songs.get(4242 as any)).toStrictEqual(without(db.special.numberId, '_id'))
        expect(await library.songs.get('')).toBeNull()
        expect(infos.some(info => info.song.id === '')).toBe(true)
        expect(await library.songs.get(db.special.sharedId[0].id)).toStrictEqual(without(db.special.sharedId[0], '_id'))
        for (const song of [...visited, ...infos.map(info => info.song)]) expect(song).not.toHaveProperty('_id')

        // Folders and themes as they are stored, the folder with no id and both odd themes included;
        // reading them writes nothing.
        const foldersBefore = await rawRecords('folders')
        const themesBefore = await rawRecords('themes')
        expect(await library.folders.all()).toStrictEqual(db.folders.map(record => without(record, '_id')))
        expect(await library.themes.all()).toStrictEqual(db.themes.map(record => without(record, '_id')))
        expect(await library.folders.get(db.special.folderA.id)).toStrictEqual(without(db.special.folderA, '_id'))
        expect(await library.themes.get(db.special.theme.id)).toStrictEqual(without(db.special.theme, '_id'))
        expect(await library.themes.get(db.special.themeNoOther.id)).toStrictEqual(without(db.special.themeNoOther, '_id'))
        expect(await rawRecords('folders')).toStrictEqual(foldersBefore)
        expect(await rawRecords('themes')).toStrictEqual(themesBefore)
    })

    it('a song with an id but no folder or type gets them in memory only, as getSongs gave them', async () => {
        const library = openBuildLibrary()
        const song = without(composedV5('No folder'), 'folderId', 'type')
        await collections.songs.insert({...song, id: 'no-folder'})
        const [info] = await library.songs.allInfo()
        expect(info.song.folderId).toBeNull()
        expect(info.song.type).toBe('composed')
        const [record] = await rawRecords()
        expect(record).not.toHaveProperty('folderId')
        expect(record).not.toHaveProperty('type')
    })

    // Kept as it is until phase 2 (plan fact F17; test/storageHazards.test.ts asserts the same of
    // songService): two id-less songs with one name make listing hang.
    it('allInfo and each never resolve with two id-less songs of the same name', async () => {
        const library = openBuildLibrary()
        const legacy = without(composedV3('Same name'), 'id', 'type', 'folderId')
        await collections.songs.insert(copy(legacy))
        await collections.songs.insert(copy(legacy))
        const outcome = (promise: Promise<unknown>) => Promise.race([
            promise.then(() => 'resolved'),
            new Promise<string>(resolve => setTimeout(() => resolve('pending'), 2000)),
        ])
        const [listed, visited] = await Promise.all([outcome(library.songs.allInfo()), outcome(library.songs.each(() => {}))])
        expect(listed).toBe('pending')
        expect(visited).toBe('pending')
    }, 10000)
})

describe('writes, on the raw records', () => {
    it('put leaves no stale key, and the record keeps its `_id`', async () => {
        const library = openBuildLibrary()
        const id = await library.songs.add(composedV3('Old') as any)
        const [before] = await rawRecords()
        expect(before).toHaveProperty('columns')
        const saved = {...composedV5('New'), id, extra: undefined}
        await library.songs.put(copy(saved) as any)
        const [after] = await rawRecords()
        expect(after._id).toBe(before._id)
        expect(after).toStrictEqual({...saved, _id: before._id})
        expect(Object.keys(after).sort()).toEqual([...Object.keys(saved), '_id'].sort())
    })

    it('no update carries `_id`; each picks its one record by it', async () => {
        const library = openBuildLibrary()
        const id = await library.songs.add(composedV3('Old') as any)
        const [record] = await rawRecords()
        const updateWith = vi.spyOn(collections.songs, 'updateWith')
        const update = vi.spyOn(collections.songs, 'update')
        await library.songs.put({...composedV5('New'), id} as any)
        await library.songs.patch(id, light => ({...light, name: 'Patched'}))
        expect(update).not.toHaveBeenCalled()
        expect(updateWith).toHaveBeenCalledTimes(2)
        for (const [query, spec] of updateWith.mock.calls as any[]) {
            expect(query).toStrictEqual({_id: record._id})
            expect(spec.$set).not.toHaveProperty('_id')
            expect(spec.$unset).not.toHaveProperty('_id')
        }
        expect((updateWith.mock.calls[0] as any)[1].$unset).toStrictEqual({columns: '', instruments: ''})
    })

    it('put and patch change only the record they read when two songs share an id; remove removes both', async () => {
        const library = openBuildLibrary()
        const first = {...composedV3('First'), id: 'shared', folderId: null}
        const second = {...composedV5('Second'), id: 'shared', folderId: null}
        await collections.songs.insert(copy(first))
        await collections.songs.insert(copy(second))
        const [, secondBefore] = await rawRecords()

        const saved = {...composedV5('Saved'), id: 'shared', folderId: null}
        await library.songs.put(copy(saved) as any)
        await library.songs.patch('shared', light => ({...light, name: 'Patched'}))
        const [firstAfter, secondAfter] = await rawRecords()
        expect(without(firstAfter, '_id')).toStrictEqual({...saved, name: 'Patched'})
        expect(secondAfter).toStrictEqual(secondBefore)

        await library.songs.remove('shared')
        expect(await rawRecords()).toEqual([])
    })

    it('put and patch write in place a record whose `_id` is a string or a Date', async () => {
        const library = openBuildLibrary()
        await library.songs.add(composedV5('Numbered') as any)
        await collections.songs.insert({...composedV3('String key'), id: 'string-key', _id: 'v4-string-key'})
        await collections.songs.insert({...composedV3('Date key'), id: 'date-key', _id: new Date(Date.UTC(2023, 0, 1))})
        const before = await rawRecords()

        for (const id of ['string-key', 'date-key']) {
            await library.songs.put({...composedV5('Saved'), id} as any)
            await library.songs.patch(id, light => ({...light, name: `Patched ${id}`}))
        }
        const after = await rawRecords()
        expect(after.map(record => record._id)).toEqual(before.map(record => record._id))
        expect(after[0]).toStrictEqual(before[0])
        for (const [index, id] of [[1, 'date-key'], [2, 'string-key']] as const) {
            expect(after[index]).toStrictEqual({...composedV5(`Patched ${id}`), id, _id: before[index]._id})
            expect(after[index]).not.toHaveProperty('columns')
        }
    })

    it('patch and put remove a stray `_light` the stored record carries, and keep the notes', async () => {
        const library = openBuildLibrary()
        const song = {...composedV5('Stray'), id: 'stray', folderId: null}
        await collections.songs.insert({...copy(song), _light: true})
        await library.songs.patch('stray', light => ({...light, name: 'Patched'}))
        const [patched] = await rawRecords()
        expect(without(patched, '_id')).toStrictEqual({...song, name: 'Patched'})

        await collections.songs.updateWith({_id: patched._id}, {$set: {_light: true}})
        expect((await rawRecords())[0]._light).toBe(true)
        const got = await library.songs.get('stray')
        expect(got).not.toHaveProperty('_light')
        await library.songs.put(got as any)
        expect(without((await rawRecords())[0], '_id')).toStrictEqual({...song, name: 'Patched'})
    })

    it('patch removes a light field with $unset and never touches the note fields', async () => {
        const library = openBuildLibrary()
        const id = await library.songs.add({...composedV5('Library'), library: {publishedAs: {id: 'publishedAsSong0001'}}} as any)
        const updateWith = vi.spyOn(collections.songs, 'updateWith')
        await library.songs.patch(id, ({library: _, ...light}: any) => light)
        const [, spec] = updateWith.mock.calls[0] as any[]
        expect(spec.$unset).toStrictEqual({library: ''})
        for (const field of NOTE_FIELDS) {
            expect(spec.$set).not.toHaveProperty(field)
            expect(spec.$unset).not.toHaveProperty(field)
        }
        expect(await rawRecords()).toHaveLength(1)
        expect((await rawRecords())[0]).not.toHaveProperty('library')
    })

    it('a field name zangodb would read as a path is refused, and nothing is written', async () => {
        const library = openBuildLibrary()
        const id = await library.songs.add(composedV5('Song') as any)
        const before = await rawRecords()
        for (const name of ['a.b', '$set']) {
            await expect(library.songs.put({...composedV5('Song'), id, [name]: 1} as any)).rejects.toThrow(/field name/)
            await expect(library.songs.patch(id, light => ({...light, [name]: 1}))).rejects.toThrow(/field name/)
        }
        expect(await rawRecords()).toStrictEqual(before)
    })

    it('a folder or theme put replaces the record in place', async () => {
        const library = openBuildLibrary()
        const id = await library.folders.add({type: 'folder', id: null, name: 'A', filterType: 'date-created'})
        await collections.folders.updateWith({id}, {$set: {stale: true}})
        const [before] = await rawRecords('folders')
        await library.folders.put({type: 'folder', id, name: 'Renamed', filterType: 'alphabetical'})
        expect(await rawRecords('folders')).toStrictEqual([{type: 'folder', id, name: 'Renamed', filterType: 'alphabetical', _id: before._id}])
    })
})

describe('what is refused or answered without calling zangodb', () => {
    it('get, info, patch and remove of a missing or empty id', async () => {
        const library = openBuildLibrary()
        const zango = spyOnZango()
        for (const missing of [null, undefined, '']) {
            expect(await library.songs.get(missing)).toBeNull()
            expect(await library.songs.info(missing)).toBeNull()
            expect(await library.songs.patch(missing, light => light)).toBe(false)
            await library.songs.remove(missing)
            expect(await library.folders.get(missing)).toBeNull()
            expect(await library.themes.get(missing)).toBeNull()
            await library.folders.remove(missing)
            await library.themes.remove(missing)
        }
        expect(zango.calls()).toBe(0)
    })

    it('add and put of a light song, and put of a song with no id, before anything is read or written', async () => {
        const library = openBuildLibrary()
        const id = await library.songs.add(composedV5('Song') as any)
        const light = (await library.songs.info(id))!.song
        const zango = spyOnZango()
        await expect(library.songs.add(light as any)).rejects.toThrow()
        await expect(library.songs.put(light as any)).rejects.toThrow()
        await expect(library.songs.put({...light, name: 'x'} as any, {onlyIfStored: true})).rejects.toThrow()
        await expect(library.songs.put({...composedV5('No id'), id: null} as any)).rejects.toThrow()
        await expect(library.songs.put({...composedV5('No id'), id: ''} as any)).rejects.toThrow()
        await expect(library.folders.put({type: 'folder', id: null, name: 'No id', filterType: 'date-created'})).rejects.toThrow()
        expect(zango.calls()).toBe(0)
    })

    it('patch refuses a change answering a promise before it writes', async () => {
        const library = openBuildLibrary()
        const id = await library.songs.add(composedV5('Song') as any)
        const updateWith = vi.spyOn(collections.songs, 'updateWith')
        await expect(library.songs.patch(id, (async (light: any) => light) as any)).rejects.toThrow(/synchronously/)
        expect(updateWith).not.toHaveBeenCalled()
    })
})
