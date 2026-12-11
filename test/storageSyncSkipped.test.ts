// A song the update of the storage SKIPPED, and sync (plan docs/superpowers/plans/
// 2026-12-11-local-song-storage-cuts.md, cut 3). The song a move skips is, in practice, one whose
// record the browser can no longer read (F23): it stays in the v4 copy, listed in the move's
// `skipped`, and is not in the library. Nothing waits for it and nothing restores it: sync starts as
// it always does, and treats it as any song the device does not hold. One that is in the person's
// account comes back from there; one that never was is absent, and nothing is sent or deleted.
//
// Each test runs on a device of its own (test/appDevice.ts) holding the v4 fixture
// (test/storageV4Fixture.ts). Before the update, the build before phase 1 (test/oldBuildDevice.ts)
// syncs over the v4 stores. The update is the App's own library, whose reads of one song's record
// fail as Chromium fails them (test/unreadableRecord.ts), so that its move skips it at once. Sync
// then starts over browserDevice(), with the same memory and the same Account.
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
import {buildV4Database, closingZangoConnections, type V4Database, type V4Record} from './storageV4Fixture'
import {oldBuildDevice, v4Songs} from './oldBuildDevice'
import {newDevice, type Device} from './appDevice'
import {unreadableRecords} from './unreadableRecord'

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}
const NAME = storageNameOf(APP_NAME)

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
type Before = 'synced' | 'synced, edit not sent' | 'synced, moving back not sent' | 'on its way, never sent' | 'only on this device'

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
        if (before === 'synced, moving back not sent') {
            cut = true
            expect((await old.moveToDevice([id])).kind).toBe('moved')
            expect(await memory.song(id)).toMatchObject({intent: 'local', version: 1})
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
 * The update, by the App's own library, on a device where the record of `record` can no longer be
 * read: its move skips that song at once, after one read of it, and moves every other song.
 */
async function updateSkipping(record: V4Record) {
    const {library} = await device.load(() => import('$core/Services/library'))
    const {browserDevice} = await device.load(() => import('$lib/sync/browserDevice'))
    const lost = unreadableRecords('songs', [record._id])
    library.db.use(lost.middleware)
    await library.move.moved()
    const move = (await library.move.record())!
    expect(move.done).toBe(true)
    expect(move.skipped.map(each => each.key)).toEqual([record._id])
    expect(lost.failed()).toBe(1)
    expect(await library.songs.info(record.id as string)).toBeNull()
    expect(await library.songs.allInfo()).toHaveLength(v4.songs.length - 1)
    // Counted, with no read of the record it could not read.
    expect((await library.copy.summary()).skipped).toBe(1)
    expect(lost.failed()).toBe(1)
    return {library, browserDevice}
}

/** Sync, started as the App's start does once the songs can be read: nothing waits for the skipped song. */
async function startSync(w: World, memory: SyncMemory, app: Awaited<ReturnType<typeof updateSkipping>>) {
    const engine = engineOver(w, memory, app.browserDevice())
    const calls = await callsOf(w, async () => {
        await engine.start()
        await engine.syncNow()
    })
    return {engine, calls}
}

describe('a skipped song that is in the account', () => {
    it('nothing waiting: it comes back from the Account under its own id, as a song not on the device, and the copy is not touched', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        await beforeUpdate(w, memory, song, 'synced', songOf(song))
        const held = w.standIn.song(id)!
        const app = await updateSkipping(song)
        const {engine, calls} = await startSync(w, memory, app)
        expect(calls).toContain('songs.get')
        expect(writes(calls)).toEqual([])
        expect(await app.library.songs.get(id)).toEqual({...held.song!, id})
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version})
        const db = await app.library.db.opened()
        expect(await db.songs.toCollection().primaryKeys()).toContainEqual(song._id)
        expect(await app.library.copy.summary()).toMatchObject({skipped: 1})
        engine.stop()
        await app.library.settled()
    })

    it('with an edit not sent before the update: the Account\'s version comes back, and nothing is sent over it', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const edited = {...songOf(song), bpm: 77}
        await beforeUpdate(w, memory, song, 'synced, edit not sent', edited)
        const held = w.standIn.song(id)!
        const app = await updateSkipping(song)
        const {engine, calls} = await startSync(w, memory, app)
        expect(writes(calls)).toEqual([])
        expect(await app.library.songs.get(id)).toEqual({...held.song!, id})
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version})
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        engine.stop()
        await app.library.settled()
    })

    // Review of the cuts, F1: the move back takes the song out of the Account, which then holds the
    // only copy of it the person has; it goes only once this device holds the song again.
    it('with a move back to this device not sent before the update: the Account\'s version comes back first, then the move goes', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        await beforeUpdate(w, memory, song, 'synced, moving back not sent', songOf(song))
        const held = w.standIn.song(id)!
        const app = await updateSkipping(song)
        const {engine, calls} = await startSync(w, memory, app)
        const songCalls = calls.filter(call => call === 'songs.get' || call === 'songs.makeLocal')
        expect(songCalls).toEqual(['songs.get', 'songs.makeLocal'])
        expect(await app.library.songs.get(id)).toEqual({...held.song!, id})
        expect(w.standIn.song(id)?.state).not.toBe('synced')
        expect(await memory.song(id)).toBeUndefined()
        const db = await app.library.db.opened()
        expect(await db.songs.toCollection().primaryKeys()).toContainEqual(song._id)
        engine.stop()
        await app.library.settled()
    })

    it('on its way to the Account and never sent: forgotten by sync, and nothing is sent', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        await beforeUpdate(w, memory, song, 'on its way, never sent', songOf(song))
        const app = await updateSkipping(song)
        const {calls, engine} = await startSync(w, memory, app)
        expect(writes(calls)).toEqual([])
        expect(await memory.song(id)).toBeUndefined()
        expect(w.standIn.song(id)).toBeNull()
        expect(await app.library.songs.info(id)).toBeNull()
        engine.stop()
        await app.library.settled()
    })
})

describe('a skipped song only on this device', () => {
    it.each([['signed in', true], ['signed out', false]] as const)('%s: it is absent, and nothing is sent or deleted in the Account', async (_who, signedIn) => {
        const song = v4.versions.composedV4
        const other = v4.versions.composedV5
        const id = song.id as string
        const w = world(signedIn)
        const memory = inMemorySyncMemory()
        // Another song of the person's is in the Account, to see that nothing of it is touched.
        if (signedIn) await beforeUpdate(w, memory, other, 'synced', songOf(other))
        await beforeUpdate(w, memory, song, 'only on this device', songOf(song))
        expect(await memory.song(id)).toBeUndefined()
        const inAccount = signedIn ? w.standIn.song(other.id as string) : null
        const app = await updateSkipping(song)
        const {engine, calls} = await startSync(w, memory, app)
        w.later(10 * 60_000)
        const more = await callsOf(w, () => engine.syncNow())
        expect(engine.state.session.kind).toBe(signedIn ? 'signed-in' : 'signed-out')
        expect(writes([...calls, ...more])).toEqual([])
        expect(await app.library.songs.info(id)).toBeNull()
        expect(engine.state.songs.has(id)).toBe(false)
        expect(await memory.song(id)).toBeUndefined()
        expect(w.standIn.song(id)).toBeNull()
        if (signedIn) expect(w.standIn.song(other.id as string)).toEqual(inAccount)
        expect(await app.library.songs.allInfo()).toHaveLength(v4.songs.length - 1)
        engine.stop()
        await app.library.settled()
    })
})
