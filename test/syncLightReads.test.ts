// The sync engine reads the device's songs without their notes wherever it needs only their ID,
// folder and type, and writes a song's folder alone when a folder the Account no longer keeps lets
// its songs go (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 1.6).
// The in-memory device refuses what the App's storage refuses, so a light song written back fails
// here before it could on a player's device; the first block holds the two devices to that.
//
// Isolation for the App's device, as test/storageServices.test.ts: each of its tests runs on a
// device of its own (test/appDevice.ts), an empty IndexedDB with the App's modules loaded anew.
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import {SyncEngine, type ChosenPlace, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice, type DeviceLibrary, type InMemoryDevice} from '../src/lib/sync/device'
import {newDevice, type Device} from './appDevice'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import {NOTE_FIELDS} from '$core/Services/Database/songRecords'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {buildComposedSong} from './builders'
import {readFixture} from './golden'
import {VsrgSong} from './imports'

/** The App's device of the test's own load of the App's modules (newDevice). */
let browserDevice: () => DeviceLibrary = () => {
    throw new Error('the App\'s modules are not loaded for this test')
}

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}

/** Today's composed song (v5, `tracks`), as JSON holds it. */
function composed(id: string, name: string, folderId: string | null = null): SerializedSong {
    const song = buildComposedSong()
    song.name = name
    return {...JSON.parse(JSON.stringify(song.serialize())), id, folderId}
}

/** A composed song as format v3 stored it: its notes in `columns`, `columnTempos` none. */
function composedV3(id: string, name: string, folderId: string | null = null): SerializedSong {
    return {...structuredClone(readFixture('composed-song').serialized), id, name, folderId}
}

function chart(id: string, playedOver: string): SerializedSong {
    const song = new VsrgSong('Chart')
    song.audioSongId = playedOver
    return {...JSON.parse(JSON.stringify(song.serialize())), id, folderId: null}
}

function noteFieldsOf(song: object): Record<string, string> {
    return Object.fromEntries(
        NOTE_FIELDS.filter(field => field in song).map(field => [field, JSON.stringify((song as any)[field])])
    )
}

describe.each([
    ['in memory', () => inMemoryDevice() as DeviceLibrary],
    ['the App\'s database', () => browserDevice()],
])('the device sync reads and writes (%s)', (label, makeDevice) => {
    let device: Device | null = null
    beforeEach(async () => {
        if (label === 'in memory') return
        device = newDevice()
        ;({browserDevice} = await device.load(() => import('../src/lib/sync/browserDevice')))
    })
    afterEach(() => {
        device?.leave()
        device = null
    })
    it('infos: every song without its notes, marked light, in the order they were added, as copies', async () => {
        const device = makeDevice()
        await device.writeSong(composed('one', 'One', 'f'))
        await device.writeSong(composedV3('two', 'Two'))
        await device.writeSong(chart('three', 'one'))
        await device.writeSong(composed('four', 'Four'))
        // A song written again keeps its place; one removed and written again goes last.
        await device.writeSong(composed('one', 'One again', 'f'))
        await device.removeSong('two')
        await device.writeSong(composedV3('two', 'Two again'))
        const infos = await device.infos()
        expect(infos.map(info => info.id)).toEqual(['one', 'three', 'four', 'two'])
        for (const info of infos) {
            expect(info._light).toBe(true)
            for (const field of NOTE_FIELDS) expect(info, field).not.toHaveProperty(field)
            const whole = await device.song(info.id) as any
            const {_light, ...light} = info as any
            expect(light).toStrictEqual(Object.fromEntries(Object.entries(whole).filter(([key]) => !(NOTE_FIELDS as readonly string[]).includes(key))))
        }
        expect(infos[0]).toMatchObject({name: 'One again', folderId: 'f', type: 'composed'})
        // What tells a chart's song is not a note field.
        expect(infos[1]).toMatchObject({type: 'vsrg', audioSongId: 'one'})
        infos[0].folderId = 'changed'
        ;(infos[0] as any).data.changed = true
        expect((await device.infos())[0]).toMatchObject({folderId: 'f'})
        expect((await device.infos())[0].data).not.toHaveProperty('changed')
    })

    it('writeSong and copySong refuse a light song, and write nothing', async () => {
        const device = makeDevice()
        await device.writeSong(composed('one', 'One'))
        const before = await device.song('one')
        const [light] = await device.infos()
        await expect(device.writeSong(light as any)).rejects.toThrow(TypeError)
        await expect(device.writeSong({...light, name: 'Renamed'} as any)).rejects.toThrow(TypeError)
        await expect(device.copySong(light as any)).rejects.toThrow(TypeError)
        expect((await device.infos()).map(info => info.id)).toEqual(['one'])
        expect(await device.song('one')).toStrictEqual(before)
    })

    it('patchSong writes the light fields it is given and keeps the notes as they are, with no mark of light', async () => {
        const device = makeDevice()
        for (const song of [composed('one', 'One', 'f'), composedV3('two', 'Two', 'f')]) {
            await device.writeSong(song)
            const before = await device.song(song.id!) as SerializedSong
            expect(await device.patchSong(song.id!, now => ({...now, folderId: null, name: 'Renamed'}))).toBe(true)
            const after = await device.song(song.id!) as SerializedSong
            expect(after).toStrictEqual({...before, folderId: null, name: 'Renamed'})
            expect(after).not.toHaveProperty('_light')
            expect(noteFieldsOf(after)).toEqual(noteFieldsOf(before))
            expect(Object.keys(noteFieldsOf(after)).length).toBeGreaterThan(0)
        }
        // A field the answer leaves out is removed, as a light field the change took off.
        const {bpm, ...rest} = (await device.infos())[0] as any
        expect(await device.patchSong('one', () => rest)).toBe(true)
        expect(await device.song('one')).not.toHaveProperty('bpm')
        expect(bpm).toBeTypeOf('number')
    })

    it('patchSong leaves the song as it is when the change answers undefined, and answers false with no such song', async () => {
        const device = makeDevice()
        await device.writeSong(composed('one', 'One', 'f'))
        const before = await device.song('one')
        let asked = 0
        expect(await device.patchSong('one', () => { asked += 1; return undefined })).toBe(true)
        expect(asked).toBe(1)
        expect(await device.song('one')).toStrictEqual(before)
        expect(await device.patchSong('missing', now => ({...now, folderId: null}))).toBe(false)
        expect(await device.patchSong('', now => ({...now, folderId: null}))).toBe(false)
        expect(await device.song('missing')).toBeNull()
        expect((await device.infos()).map(info => info.id)).toEqual(['one'])
    })

    it('patchSong refuses notes, another id, an answer that is not a song and a change that is not synchronous, and writes nothing', async () => {
        const device = makeDevice()
        await device.writeSong(composed('one', 'One', 'f'))
        await device.writeSong(composed('two', 'Two'))
        const before = [await device.song('one'), await device.song('two')]
        const refused: ((now: any) => any)[] = [
            now => ({...now, folderId: null, tracks: []}),
            now => ({...now, folderId: null, columns: []}),
            now => ({...now, folderId: null, notes: []}),
            now => ({...now, folderId: null, columnTempos: []}),
            now => ({...now, folderId: null, songNotes: []}),
            now => ({...now, folderId: null, composedSong: []}),
            now => ({...now, id: 'two', folderId: null}),
            now => ({...now, folderId: null, _id: 1}),
            async now => ({...now, folderId: null}),
            () => null,
            () => 'a song',
        ]
        for (const change of refused) await expect(device.patchSong('one', change), String(change)).rejects.toThrow(TypeError)
        expect([await device.song('one'), await device.song('two')]).toStrictEqual(before)
    })
})

describe('the in-memory device', () => {
    it('keeps copies: a song written, then changed by its writer, stays as it was written', async () => {
        const device = inMemoryDevice()
        const song = composed('one', 'One')
        await device.writeSong(song)
        song.name = 'Changed after'
        const read = await device.song('one') as SerializedSong
        read.name = 'Changed after read'
        expect((await device.song('one'))?.name).toBe('One')
        expect((await device.infos())[0].name).toBe('One')
    })
})

/** `place`, as a prompt answers it on `engine`. */
function chosen(place: 'account' | 'device', engine: SyncEngine): ChosenPlace {
    const {session} = engine.state
    return {place, account: session.kind === 'signed-out' ? null : session.profile.id}
}

/**
 * The in-memory device, counting what the engine reads: every `infos()`, and the ID of every
 * whole song it reads (`song`). Writes are recorded in order.
 */
function counted(device: InMemoryDevice) {
    const read: string[] = []
    const writes: string[] = []
    let infos = 0
    const library: DeviceLibrary = {
        ...device,
        song: id => { read.push(id); return device.song(id) },
        infos: () => { infos += 1; return device.infos() },
        writeSong: song => { writes.push(`writeSong ${song.id}`); return device.writeSong(song) },
        copySong: song => { writes.push(`copySong ${song.id}`); return device.copySong(song) },
        patchSong: (id, change) => { writes.push(`patchSong ${id}`); return device.patchSong(id, change) },
        removeSong: id => { writes.push(`removeSong ${id}`); return device.removeSong(id) },
        removeFolder: id => { writes.push(`removeFolder ${id}`); return device.removeFolder(id) },
    }
    return {
        library, read, writes,
        get infos() { return infos },
        reset() { read.length = 0; writes.length = 0; infos = 0 },
    }
}

/** Songs on the device that no flow below concerns: the engine never needs their notes. */
const BYSTANDERS = Array.from({length: 12}, (_, index) => `bystander-${index}`)

function world() {
    let now = 1_700_000_000_000
    const clock: SyncClock = {now: () => now, after: () => () => {}}
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    async function device() {
        const store = inMemoryDevice()
        const count = counted(store)
        const memory = inMemorySyncMemory()
        const engine = new SyncEngine({
            service: standIn.service, memory, device: count.library, lock: inTabLock(), songLock: inTabLock(), clock,
            tabs: inMemoryTabs().channel(),
        })
        await engine.start()
        for (const id of BYSTANDERS) {
            await store.writeSong(composed(id, id))
            await engine.songAdded(id, chosen('device', engine))
        }
        return {
            store, count, memory, engine,
            async add(id: string, place: 'account' | 'device', folderId: string | null = null) {
                await store.writeSong(composed(id, id, folderId))
                await engine.songAdded(id, chosen(place, engine))
            },
            async folder(id: string) {
                await store.writeFolder({id, name: id, sortOrder: 'alphabetical'})
                await engine.folderSaved(id)
            },
        }
    }
    return {standIn, device, later: (ms: number) => { now += ms }}
}

describe('the engine reads light songs where it needs only their ID, folder and type', () => {
    it('songsToMove, askToDevice and "Delete all songs" read no song whole', async () => {
        const w = world()
        const a = await w.device()
        await a.add('s1', 'account')
        await a.engine.syncNow()
        a.count.reset()
        const choice = await a.engine.songsToMove()
        expect(choice?.songs.slice().sort()).toEqual(BYSTANDERS.slice().sort())
        expect(await a.engine.askToDevice(['s1'])).toMatchObject({kind: 'ask', songs: ['s1']})
        await a.engine.songsCleared(async () => a.store.songsById.clear())
        expect(a.count.read).toEqual([])
        expect(a.count.infos).toBe(4)
        expect(a.count.writes).toEqual([])
    })

    it('moving songs to the Account and back reads whole only the songs that move, a chart with its song', async () => {
        const w = world()
        const a = await w.device()
        await a.add('tune', 'device')
        await a.store.writeSong(chart('chart', 'tune'))
        await a.engine.songAdded('chart', chosen('device', a.engine))
        a.count.reset()
        expect(await a.engine.moveToAccount(['chart'])).toMatchObject({kind: 'moved', done: expect.arrayContaining(['chart', 'tune'])})
        expect(a.count.infos).toBeGreaterThan(0)
        expect(a.count.read.filter(id => !['chart', 'tune'].includes(id))).toEqual([])
        a.count.reset()
        expect(await a.engine.moveToDevice(['tune'])).toMatchObject({kind: 'moved', songs: expect.arrayContaining(['chart', 'tune'])})
        expect(a.count.infos).toBeGreaterThan(0)
        expect(a.count.read.filter(id => !['chart', 'tune'].includes(id))).toEqual([])
        expect(a.count.writes.filter(write => write.startsWith('writeSong') || write.startsWith('copySong'))).toEqual([])
    })

    it('a pass that sends folders, and a sign-out, read no Local Song whole', async () => {
        const w = world()
        const a = await w.device()
        await a.folder('f')
        await a.add('s1', 'account', 'f')
        a.count.reset()
        await a.engine.syncNow()
        expect(w.standIn.folder('f')).toMatchObject({removed: false})
        expect(a.count.infos).toBeGreaterThan(0)
        expect(a.count.read.filter(id => id !== 's1')).toEqual([])
        a.count.reset()
        expect(await a.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(a.count.infos).toBeGreaterThan(0)
        expect(a.count.read.filter(id => id !== 's1')).toEqual([])
        expect(a.store.foldersById.has('f')).toBe(false)
        expect((await a.store.infos()).map(info => info.id)).toEqual(BYSTANDERS)
    })
})

describe('a folder the Account no longer keeps', () => {
    /**
     * Device B holds the Synced Song s1 in the folder `f`, beside a Local Song of its own, and the
     * folder leaves the Account while s1 stays in it there (as another device that took it off
     * before hearing of s1 would leave it).
     */
    async function folderLeaves() {
        const w = world()
        const a = await w.device()
        const b = await w.device()
        await a.folder('f')
        await a.add('s1', 'account', 'f')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect((await b.store.song('s1'))?.folderId).toBe('f')
        await b.add('b-local', 'device', 'f')
        expect(await w.standIn.service.folders.remove({id: 'f'})).toMatchObject({ok: true})
        return {...w, a, b}
    }

    it('lets its Synced Songs go by their folder alone: every other field and the notes stay byte for byte', async () => {
        const {b} = await folderLeaves()
        const before = await b.store.song('s1') as SerializedSong
        const local = await b.store.song('b-local')
        b.count.reset()
        await b.engine.syncNow()
        const after = await b.store.song('s1') as SerializedSong
        expect(after).toStrictEqual({...before, folderId: null})
        expect(noteFieldsOf(after)).toEqual(noteFieldsOf(before))
        expect(JSON.stringify(Object.keys(noteFieldsOf(after)))).toBe(JSON.stringify(Object.keys(noteFieldsOf(before))))
        // The folder stays as B's own, its Local Song in it.
        expect(b.store.foldersById.has('f')).toBe(true)
        expect(await b.store.song('b-local')).toStrictEqual(local)
        expect(b.count.writes.filter(write => write.endsWith(' s1'))).toEqual(['patchSong s1'])
        expect(b.count.read.filter(id => id !== 's1')).toEqual([])
    })

    it('leaves a song alone that a write moved to another folder meanwhile', async () => {
        const {b} = await folderLeaves()
        const patch = b.count.library.patchSong
        b.count.library.patchSong = async (id, change) => {
            // A write that lands between the engine's read and its patch.
            const now = await b.store.song(id) as SerializedSong
            await b.store.writeSong({...now, folderId: 'elsewhere'})
            return patch(id, change)
        }
        await b.engine.syncNow()
        expect((await b.store.song('s1'))?.folderId).toBe('elsewhere')
    })
})
