// The v4 fixture (storageV4Fixture.ts) is what it says: zangodb reads back every record it was
// given, the odd ones as odd as they were stored, and no connection is left open to block the
// version change the storage tests start with.
import {describe, expect, it} from 'vite-plus/test'
import {APP_NAME, songService} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {
    buildLargeV4Database,
    buildV4Database,
    closingZangoConnections,
    freshV4Name,
    largeV4Song,
    openV4WithZango,
    UNKNOWN_APP_NAME,
    V4_NATIVE_VERSION,
    V4_STORES,
    type V4Record,
} from './storageV4Fixture'

/** A store's records as zangodb reads them, in key order. */
async function readWithZango(name: string): Promise<Record<string, V4Record[]>> {
    return closingZangoConnections(async () => {
        const db = openV4WithZango(name)
        const read: Record<string, V4Record[]> = {}
        for (const store of V4_STORES) read[store] = await db.collection(store).find({}).toArray() as V4Record[]
        return read
    })
}

/** What a store returns: the same records, in IndexedDB's key order. */
function inKeyOrder(records: V4Record[]): V4Record[] {
    return [...records].sort((a, b) => indexedDB.cmp(a._id, b._id))
}

type OpenEvents = {events: string[], version: number | null, stores: string[]}

/** Opens `name` at `version` with raw IndexedDB and says what fired; resolves on blocked too, so a block cannot hang. */
function openRaw(name: string, version: number): Promise<OpenEvents> {
    return new Promise((resolve, reject) => {
        const events: string[] = []
        const request = indexedDB.open(name, version)
        request.onblocked = () => {
            events.push('blocked')
            resolve({events, version: null, stores: []})
        }
        request.onupgradeneeded = () => events.push('upgradeneeded')
        request.onsuccess = () => {
            events.push('success')
            const db = request.result
            const result = {events, version: db.version, stores: [...db.objectStoreNames].sort()}
            db.close()
            resolve(result)
        }
        request.onerror = () => reject(request.error)
    })
}

describe('the v4 fixture database', () => {
    it('leaves no connection open: a version change right after the build is not blocked', async () => {
        const name = freshV4Name('blocked')
        await buildV4Database(name, {sameNameLegacy: true})
        const opened = await openRaw(name, V4_NATIVE_VERSION + 1)
        expect(opened.events).toEqual(['upgradeneeded', 'success'])
        expect(opened.version).toBe(V4_NATIVE_VERSION + 1)
        expect(opened.stores).toEqual([...V4_STORES].sort())
    })

    it('needs the closing: zangodb alone leaves the connection that blocks it', async () => {
        const name = freshV4Name('premise')
        const realOpen = indexedDB.open.bind(indexedDB)
        let blocked: Promise<OpenEvents> | null = null
        await closingZangoConnections(async () => {
            await openV4WithZango(name).collection('songs').insert({id: 'x', name: 'x'})
            //issued past the wrapper, so it is not closed with zangodb's connections
            blocked = new Promise(resolve => {
                const events: string[] = []
                const request = realOpen(name, V4_NATIVE_VERSION + 1)
                request.onblocked = () => events.push('blocked')
                request.onupgradeneeded = () => events.push('upgradeneeded')
                request.onsuccess = () => {
                    events.push('success')
                    request.result.close()
                    resolve({events, version: null, stores: []})
                }
            })
            await new Promise(resolve => setTimeout(resolve, 50))
        })
        //blocked while zangodb's connection was open, then through once it was closed
        expect((await blocked!).events).toEqual(['blocked', 'upgradeneeded', 'success'])
    })

    it('reads back with zangodb exactly as it was stored, store by store', async () => {
        const name = freshV4Name('readback')
        const built = await buildV4Database(name, {sameNameLegacy: true})
        const read = await readWithZango(name)
        for (const store of V4_STORES) {
            expect(read[store], store).toStrictEqual(inKeyOrder(built[store]))
        }
        //toStrictEqual tells an undefined own key from a missing one; said once more, plainly
        const undefinedField = read.songs.find(song => song.name === 'Undefined field')!
        expect(Object.hasOwn(undefinedField, 'library')).toBe(true)
        expect(undefinedField.library).toBeUndefined()
    })

    it('puts indexedDB.open back, also when the work throws', async () => {
        const open = indexedDB.open
        await expect(closingZangoConnections(async () => {
            expect(indexedDB.open).not.toBe(open)
            throw new Error('boom')
        })).rejects.toThrow('boom')
        expect(indexedDB.open).toBe(open)
        await buildV4Database(freshV4Name('restore'))
        expect(indexedDB.open).toBe(open)
    })

    it('refuses a name that exists already', async () => {
        const name = freshV4Name('twice')
        await buildV4Database(name)
        await expect(buildV4Database(name)).rejects.toThrow('exists already')
    })

    it('holds one song of every stored format', async () => {
        const {versions} = await buildV4Database(freshV4Name('versions'))
        const shape = (song: V4Record) => [song.type, song.version, Array.isArray(song.columns), Array.isArray(song.tracks), Array.isArray(song.notes)]
        expect(shape(versions.composedV1)).toEqual(['composed', undefined, true, false, false])
        expect(shape(versions.composedV2)).toEqual(['composed', 2, true, false, false])
        expect(shape(versions.composedV3)).toEqual(['composed', 3, true, false, false])
        expect(shape(versions.composedV4)).toEqual(['composed', 4, false, true, false])
        expect(shape(versions.composedV5)).toEqual(['composed', 5, false, true, false])
        expect(shape(versions.recordedV1)).toEqual([undefined, 1, false, false, true])
        expect(shape(versions.recordedV2)).toEqual(['recorded', 2, false, false, true])
        expect(shape(versions.recordedV3)).toEqual(['recorded', 3, false, true, false])
        expect(shape(versions.recordedV4)).toEqual(['recorded', 4, false, true, false])
        expect(shape(versions.vsrgV1)).toEqual(['vsrg', 1, false, true, false])
        expect(shape(versions.vsrgV2)).toEqual(['vsrg', 2, false, true, false])
        expect(shape(versions.vsrgV3)).toEqual(['vsrg', 3, false, true, false])
        expect(versions.oldFormat.data).toBeUndefined()
        expect(Array.isArray(versions.oldFormat.songNotes) && Array.isArray(versions.oldFormat.composedSong)).toBe(true)
        //every song of the running game's own formats says so
        for (const song of Object.values(versions)) {
            if (song !== versions.oldFormat) expect(song.data.appName).toBe(APP_NAME)
        }
    })

    it('holds the odd records the move has to survive', async () => {
        const {songs, folders, themes, translation, versions, special} = await buildV4Database(freshV4Name('special'))
        const known = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)

        for (const field of ['id', 'type', 'folderId']) expect(Object.hasOwn(special.legacy, field), field).toBe(false)
        expect(special.legacy).toBe(versions.recordedV1)
        expect(Object.hasOwn(special.noAppName.data, 'appName')).toBe(false)
        expect(known).not.toContain(special.unknownAppName.data.appName)
        expect(special.unknownAppName.data.appName).toBe(UNKNOWN_APP_NAME)
        if (known.length > 1) {
            expect(known).toContain(special.otherGame!.data.appName)
            expect(special.otherGame!.data.appName).not.toBe(APP_NAME)
        }
        expect(special.sharedId[0].id).toBe(special.sharedId[1].id)
        expect(special.sharedId[0].name).not.toBe(special.sharedId[1].name)
        expect(special.numberId.id).toBe(4242)
        expect(special.emptyId.id).toBe('')
        expect(special.stringKey._id).toBe('v4-string-key')
        expect(special.dateKey._id).toBeInstanceOf(Date)
        expect(special.leftoverColumns).toMatchObject({version: 5, type: 'composed'})
        expect(Array.isArray(special.leftoverColumns.columns) && Array.isArray(special.leftoverColumns.instruments)).toBe(true)
        expect(Array.isArray(special.leftoverColumns.tracks)).toBe(true)
        expect(special.unreadable.version).toBe(999)
        expect(special.strayLight._light).toBe(true)
        expect(special.inFolderA.map(song => song.folderId)).toEqual([special.folderA.id, special.folderA.id])
        expect(special.inFolderB.length).toBeGreaterThan(0)
        expect(special.inFolderB.every(song => song.folderId === special.folderB.id)).toBe(true)
        expect(special.chartWithAudio).toMatchObject({type: 'vsrg', audioSongId: versions.composedV5.id})
        expect(special.withLibrary.library.downloadedFrom).toEqual({id: 'downloadedFromSong01', version: 3})
        expect(special.sameNameLegacy).toBeNull()

        expect(Object.hasOwn(special.folderNoId, 'id')).toBe(false)
        expect(folders).toEqual([special.folderA, special.folderB, special.folderNoId])
        expect(special.legacyTheme.id).toBeUndefined()
        expect(typeof special.legacyTheme.other.id).toBe('string')
        expect(Object.hasOwn(special.themeNoOther, 'other')).toBe(false)
        expect(themes).toEqual([special.theme, special.legacyTheme, special.themeNoOther])
        expect(translation).toEqual([special.translation])

        //every named record is one of the store's own records, not a copy of it
        for (const song of [...Object.values(versions), special.numberId, special.leftoverColumns, special.withLibrary]) {
            expect(songs).toContain(song)
        }
        //auto-increment keys are counted in insertion order; the string and Date keys are their own
        const numbered = songs.filter(song => typeof song._id === 'number').map(song => song._id)
        expect(numbered).toEqual(numbered.map((_, index) => index + 1))
    })

    it('stores shapes the App reads: every song parses but the one of version 999', async () => {
        const {songs, special} = await buildV4Database(freshV4Name('parse'))
        //parseSong writes on its input (R5): each gets a copy
        const parse = (song: V4Record) => songService.parseSong(structuredClone(song))
        for (const song of songs) {
            if (song === special.unreadable) continue
            expect(() => parse(song), song.name).not.toThrow()
        }
        expect(() => parse(special.unreadable)).toThrow()
        expect(parse(special.leftoverColumns).serialize().tracks).toEqual(
            (parse({...special.leftoverColumns, columns: undefined, instruments: undefined} as V4Record)).serialize().tracks)
    })

    it('adds two id-less songs of one name only when asked', async () => {
        const plain = await buildV4Database(freshV4Name('plain'))
        const withPair = await buildV4Database(freshV4Name('pair'), {sameNameLegacy: true})
        const pair = withPair.special.sameNameLegacy!
        expect(pair[0].name).toBe(pair[1].name)
        expect(pair.every(song => !Object.hasOwn(song, 'id'))).toBe(true)
        expect(withPair.songs.slice(-2)).toEqual(pair)
        expect(withPair.songs.length).toBe(plain.songs.length + 2)
        const names = plain.songs.filter(song => !Object.hasOwn(song, 'id')).map(song => song.name)
        expect(new Set(names).size).toBe(names.length)
    })

    it('builds the same database every time', async () => {
        const strip = (records: V4Record[]) => JSON.parse(JSON.stringify(records))
        const first = await buildV4Database(freshV4Name('same'))
        const second = await buildV4Database(freshV4Name('same'))
        for (const store of V4_STORES) expect(strip(second[store])).toEqual(strip(first[store]))
    })
})

describe('the large v4 fixture database', () => {
    it('stores count songs of about the size asked, the same every time, and closes its connections', async () => {
        const name = freshV4Name('large')
        const bytes = 20_000
        const large = await buildLargeV4Database(name, 5, bytes)
        expect(large.ids).toHaveLength(5)
        expect(new Set(large.ids).size).toBe(5)
        for (const size of large.sizes) {
            expect(size).toBeGreaterThanOrEqual(bytes)
            expect(size).toBeLessThan(bytes + 32)
        }
        const read = await readWithZango(name)
        expect(read.songs.map(song => song._id)).toEqual([1, 2, 3, 4, 5])
        expect(read.songs.map(song => song.id)).toEqual(large.ids)
        expect(read.songs[3]).toStrictEqual({...largeV4Song(3, bytes), _id: 4})
        //seeded, not random: a second build is the same
        expect((await buildLargeV4Database(freshV4Name('large'), 5, bytes)).sizes).toEqual(large.sizes)
        expect(JSON.stringify(largeV4Song(3, bytes))).toBe(JSON.stringify(largeV4Song(3, bytes)))
        expect(JSON.stringify(largeV4Song(2, bytes))).not.toBe(JSON.stringify(largeV4Song(3, bytes)))
        const opened = await openRaw(name, V4_NATIVE_VERSION + 1)
        expect(opened.events).toEqual(['upgradeneeded', 'success'])
    })
})
