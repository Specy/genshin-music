// A song the update of the storage SKIPPED, and sync (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, tasks 2.3 and 2.6; third review of 2026-12-10).
// A song whose step fails three times stays in the v4 copy, listed in the move's `skipped`, and is
// not in the library. Sync does not start while any is listed (src/lib/music/start.ts, tested in
// test/appStart.test.ts): the person settles them on the Backup page first, with "Restore them"
// (`library.copy.restoreSkipped`, under the song's own id, which the move kept for it) or "Continue
// without them" (`library.copy.leaveSkipped`, which moves them to `left` and leaves the copy as it
// is). Then sync starts, over a library that is whole, and treats a song left as any song the device
// does not hold.
//
// Each test runs on a device of its own (test/appDevice.ts) holding the v4 fixture
// (test/storageV4Fixture.ts). Before the update, the build before phase 1 (test/oldBuildDevice.ts)
// syncs over the v4 stores. The update is a page load whose move fails every write of one song, as
// test/storageMove.test.ts makes one ("a record that always fails"), so that it is skipped; then the
// App's own library, whose move is done. Sync starts, over browserDevice(), with the same memory and
// the same Account, only once nothing is listed as skipped, as the App's start does.
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import type {DeviceLibrary} from '../src/lib/sync/device'
import {inMemorySyncMemory, type SyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import type {MusicService} from '../src/lib/sync/service'
import {songAsSent} from '../src/lib/sync/serviceSong'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {storageNameOf} from '$lib/music/demoChoice'
import {APP_NAME} from '$core/legacyConfig'
import {gamesMeta} from '$lib/games/registry'
import {buildV4Database, closingZangoConnections, type V4Database, type V4Record} from './storageV4Fixture'
import {oldBuildDevice, v4Songs} from './oldBuildDevice'
import {newDevice, type Device} from './appDevice'

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}
const NAME = storageNameOf(APP_NAME)
const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)

let device: Device
let v4: V4Database

beforeEach(async () => {
    device = newDevice()
    v4 = await buildV4Database(NAME)
})

afterEach(() => {
    device.leave()
})

/** A v4 record as the song it holds: without the store's key. */
function songOf(record: V4Record): SerializedSong {
    const {_id, ...song} = structuredClone(record)
    return song as SerializedSong
}

/** The song as a library holds it under `id`: the v4 record's content, its own id replaced. */
function contentUnder(record: V4Record, id: string): SerializedSong {
    return {...songOf(record), id}
}

const sameKey = (a: unknown, b: unknown) =>
    a !== undefined && a !== null && b !== undefined && b !== null && indexedDB.cmp(a, b) === 0

function world(signedIn = true) {
    let now = 1_700_000_000_000
    const clock: SyncClock = {now: () => now, after: () => () => {}}
    const standIn = musicServiceStandIn(clock)
    if (signedIn) standIn.signInAs(PROFILE)
    return {standIn, clock, later: (ms: number) => { now += ms }}
}
type World = ReturnType<typeof world>

/** The Account's service as one device reaches it: no answer at all while `isCut()`. */
function reaching(service: MusicService, isCut: () => boolean): MusicService {
    const noAnswer = () => Promise.resolve({ok: false as const, error: {code: 'NO_ANSWER' as const}})
    return Object.fromEntries(Object.entries(service).map(([name, group]) => [
        name,
        typeof group !== 'object' || group === null ? group : Object.fromEntries(Object.entries(group).map(([call, run]) => [
            call,
            typeof run !== 'function' ? run : (...args: unknown[]) => isCut() ? noAnswer() : run(...args),
        ])),
    ])) as unknown as MusicService
}

function engineOver(w: World, memory: SyncMemory, library: DeviceLibrary, service: MusicService = w.standIn.service): SyncEngine {
    return new SyncEngine({
        service,
        memory,
        device: library,
        lock: inTabLock(),
        songLock: inTabLock(),
        clock: w.clock,
        tabs: inMemoryTabs().channel(),
    })
}

/** The calls that write in the Account. */
function writes(calls: readonly string[]): string[] {
    return calls.filter(call => /^(songs|folders)\.(put|remove|delete|makeLocal)$/.test(call))
}

/** The calls `run` made to the Account. */
async function callsOf(w: World, run: () => Promise<unknown>): Promise<string[]> {
    const from = w.standIn.calls.length
    await run()
    return w.standIn.calls.slice(from)
}

/** What sync knew of the song before the update. */
type Before = 'synced' | 'synced, edit not sent' | 'on its way, never sent' | 'only on this device'

/**
 * Before the update, on the build before phase 1: the song `record` as `before` says, with the
 * Account reachable (`on its way, never sent`: cut, so that the move to the Account is never sent).
 * Answers the v4 record as the old build left it.
 */
async function beforeUpdate(w: World, memory: SyncMemory, record: V4Record, before: Before, edited: SerializedSong): Promise<V4Record> {
    const id = record.id as string
    return closingZangoConnections(async () => {
        const library = oldBuildDevice('the build before phase 1')
        let cut = false
        const old = engineOver(w, memory, library, reaching(w.standIn.service, () => cut))
        await old.start()
        if (before !== 'only on this device') {
            expect(old.state.session.kind).toBe('signed-in')
            cut = before === 'on its way, never sent'
            expect((await old.moveToAccount([id])).kind).toBe('moved')
            if (!cut) {
                await old.syncNow()
                expect(old.state.songs.get(id)?.status).toBe('up-to-date')
                expect(w.standIn.song(id)?.song).toEqual(songAsSent(songOf(record)))
            }
        }
        if (before === 'synced, edit not sent') {
            await old.songWritten(id, () => library.writeSong(edited), true)
            expect(old.state.songs.get(id)?.status).toBe('waiting')
        }
        old.stop()
        // The update comes an hour later: whatever the old build waited for after no answer is over.
        w.later(60 * 60_000)
        const stored = (await v4Songs()).find(each => sameKey(each._id, record._id))!
        if (before === 'synced, edit not sent') expect(songOf(stored)).toEqual(edited)
        return stored
    })
}

/**
 * The update: a page load whose move fails every write of `record`, as test/storageMove.test.ts
 * makes one, so that it is skipped; then the App's library, whose move is done, and its device.
 */
async function updateSkipping(record: V4Record) {
    const {AppDatabase} = await device.load(() => import('$core/Services/Database/appDatabase'))
    const {MoveFromV4, MOVE_KEY, TRIES_BEFORE_SKIP} = await device.load(() => import('$core/Services/Database/moveFromV4'))
    const page = new AppDatabase(NAME, {waitForOtherTabs: async () => {}})
    let tries = 0
    page.use({
        stack: 'dbcore',
        name: 'skipOneSong',
        create: down => ({
            ...down,
            table(tableName: string) {
                const table = down.table(tableName)
                return {
                    ...table,
                    mutate: (request: any) => {
                        const fromV4 = (request.type === 'put' || request.type === 'add') ? request.values?.[0]?.stored?.fromV4 : undefined
                        if (tableName === 'songDetails' && sameKey(fromV4, record._id)) {
                            tries++
                            return Promise.reject(new Error('this song cannot be moved'))
                        }
                        return table.mutate(request)
                    },
                }
            },
        }),
    })
    await new MoveFromV4(page, {game: APP_NAME, knownGames: KNOWN_GAMES}).moved()
    const move = await page.call(db => db.meta.get(MOVE_KEY)) as {skipped: {key: IDBValidKey}[], done: boolean}
    page.close()
    expect(tries).toBe(TRIES_BEFORE_SKIP)
    expect(move.done).toBe(true)
    expect(move.skipped.map(each => each.key)).toEqual([record._id])

    const {library} = await device.load(() => import('$core/Services/library'))
    const {browserDevice} = await device.load(() => import('$lib/sync/browserDevice'))
    await library.move.moved()
    expect(await library.songs.info(record.id as string)).toBeNull()
    expect((await library.copy.summary()).skipped.map(each => each.name)).toEqual([record.name])
    expect(await library.songs.allInfo()).toHaveLength(v4.songs.length - 1)
    expect(await library.copy.skippedCount()).toBe(1)
    return {library, browserDevice}
}

/** Sync, started as the App's start does: only once no song the update skipped is listed. */
async function startSync(w: World, memory: SyncMemory, app: Awaited<ReturnType<typeof updateSkipping>>) {
    expect(await app.library.copy.skippedCount()).toBe(0)
    const engine = engineOver(w, memory, app.browserDevice())
    const calls = await callsOf(w, async () => {
        await engine.start()
        await engine.syncNow()
    })
    return {engine, calls}
}

describe('"Restore them", then sync', () => {
    it('with an edit not sent before the update: the song is back under its own id, and once sync starts the edit is sent once', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const edited = {...songOf(song), bpm: 77}
        const stored = await beforeUpdate(w, memory, song, 'synced, edit not sent', edited)
        const held = w.standIn.song(id)!
        const app = await updateSkipping(song)
        let told = 0
        const stop = app.library.copy.watchSkipped(() => told++)
        expect(await app.library.copy.restoreSkipped(song._id)).toEqual({restored: true, id, what: 'song'})
        stop()
        expect(told).toBe(1)
        expect(await app.library.songs.get(id)).toEqual(contentUnder(stored, id))

        const {engine, calls} = await startSync(w, memory, app)
        expect(writes(calls)).toEqual(['songs.put'])
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version + 1})
        expect(w.standIn.song(id)!.song).toEqual(songAsSent(edited))
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        engine.stop()
        await app.library.purged()
    })

    it('on its way to the Account and never sent: back under its own id, and once sync starts it is sent', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const stored = await beforeUpdate(w, memory, song, 'on its way, never sent', songOf(song))
        const app = await updateSkipping(song)
        expect(await app.library.copy.restoreSkipped(song._id)).toEqual({restored: true, id, what: 'song'})
        const {engine, calls} = await startSync(w, memory, app)
        expect(writes(calls)).toEqual(['songs.put'])
        expect(w.standIn.song(id)!.song).toEqual(songAsSent(songOf(stored)))
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        engine.stop()
        await app.library.purged()
    })

    it('sharing its id with a song the move kept: the other song gets a new id, the skipped one is restored under its own, and its edit is sent', async () => {
        const [keeper, other] = v4.special.sharedId
        const id = keeper.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const edited = {...songOf(keeper), bpm: 77}
        const stored = await beforeUpdate(w, memory, keeper, 'synced, edit not sent', edited)
        const held = w.standIn.song(id)!
        const app = await updateSkipping(keeper)
        const db = await app.library.db.opened()
        const otherId = (await db.songDetails.toArray()).find(record => sameKey(record.stored.fromV4, other._id))!.id
        expect(otherId).not.toBe(id)
        // As the old build left it (the build before phase 1 wrote the edit over both records).
        const otherStored = songOf((await db.songs.get(other._id)) as V4Record)
        expect(await app.library.songs.get(otherId)).toMatchObject({...otherStored, id: otherId})

        expect(await app.library.copy.restoreSkipped(keeper._id)).toEqual({restored: true, id, what: 'song'})
        expect(await app.library.songs.get(id)).toEqual(contentUnder(stored, id))
        const {engine, calls} = await startSync(w, memory, app)
        expect(writes(calls)).toEqual(['songs.put'])
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version + 1})
        expect(w.standIn.song(id)!.song).toEqual(songAsSent(edited))
        expect(w.standIn.song(otherId)).toBeNull()
        expect(await memory.song(otherId)).toBeUndefined()
        engine.stop()
        await app.library.purged()
    })
})

describe('"Continue without them", then sync', () => {
    it('nothing waiting: the song comes back from the Account under its own id as a song not on the device, and the copy keeps it', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        await beforeUpdate(w, memory, song, 'synced', songOf(song))
        const held = w.standIn.song(id)!
        const app = await updateSkipping(song)
        expect(await app.library.copy.leaveSkipped()).toBe(1)
        const {engine, calls} = await startSync(w, memory, app)
        expect(calls).toContain('songs.get')
        expect(writes(calls)).toEqual([])
        expect(await app.library.songs.get(id)).toEqual({...held.song!, id})
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version})
        const db = await app.library.db.opened()
        expect(await db.songs.get(song._id)).toBeDefined()
        expect(await app.library.copy.summary()).toMatchObject({skipped: [], left: 1})
        engine.stop()
        await app.library.purged()
    })

    it('with an edit not sent before the update: the Account\'s version comes back, the edit is not kept by sync, as the question said, and the copy keeps it', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const edited = {...songOf(song), bpm: 77}
        await beforeUpdate(w, memory, song, 'synced, edit not sent', edited)
        const held = w.standIn.song(id)!
        const app = await updateSkipping(song)
        expect(await app.library.copy.leaveSkipped()).toBe(1)
        const {engine, calls} = await startSync(w, memory, app)
        expect(writes(calls)).toEqual([])
        expect(await app.library.songs.get(id)).toEqual({...held.song!, id})
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version})
        const db = await app.library.db.opened()
        expect(songOf((await db.songs.get(song._id)) as V4Record)).toEqual(edited)
        engine.stop()
        await app.library.purged()
    })

    it('on its way to the Account and never sent: forgotten by sync, nothing sent, and the copy keeps it', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        await beforeUpdate(w, memory, song, 'on its way, never sent', songOf(song))
        const app = await updateSkipping(song)
        expect(await app.library.copy.leaveSkipped()).toBe(1)
        const {calls, engine} = await startSync(w, memory, app)
        expect(writes(calls)).toEqual([])
        expect(await memory.song(id)).toBeUndefined()
        expect(w.standIn.song(id)).toBeNull()
        expect(await app.library.songs.info(id)).toBeNull()
        engine.stop()
        await app.library.purged()
    })
})

describe('a skipped song only on this device', () => {
    it.each([['signed in', true], ['signed out', false]] as const)('%s: restored under its own id, it is only on this device, and nothing is sent', async (_who, signedIn) => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world(signedIn)
        const memory = inMemorySyncMemory()
        const stored = await beforeUpdate(w, memory, song, 'only on this device', songOf(song))
        expect(await memory.song(id)).toBeUndefined()
        const app = await updateSkipping(song)
        expect(await app.library.copy.restoreSkipped(song._id)).toEqual({restored: true, id, what: 'song'})
        const {engine, calls} = await startSync(w, memory, app)
        w.later(10 * 60_000)
        const more = await callsOf(w, () => engine.syncNow())
        expect(engine.state.session.kind).toBe(signedIn ? 'signed-in' : 'signed-out')
        expect(writes([...calls, ...more])).toEqual([])
        expect(await app.library.songs.get(id)).toEqual(contentUnder(stored, id))
        expect(engine.state.songs.has(id)).toBe(false)
        expect(await memory.song(id)).toBeUndefined()
        expect(w.standIn.song(id)).toBeNull()
        expect(await app.library.songs.allInfo()).toHaveLength(v4.songs.length)
        engine.stop()
        await app.library.purged()
    })
})
