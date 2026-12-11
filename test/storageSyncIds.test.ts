// Sync and the ids the move changed (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.4). The move out of the v4 stores gives a
// new id to a song that had none, or that shared its id with a song before it in the v4 store (the
// one with the lowest key keeps the id). Sync has no record of a new id, so such a song must be a
// song only on this device: nothing sent for it, nothing deleted. And the song that kept the id must
// still be the Synced Song it was, unchanged.
//
// How the device got there: before the update, the zangodb build synced the song that keeps the id
// (here, an engine over an in-memory device holding that song, with the sync memory the device
// keeps). After the update, the App's own library moves the v4 fixture (test/storageV4Fixture.ts)
// on a device of its own (test/appDevice.ts), and an engine with the same memory and the same
// Account runs one pass over it, through the App's own browserDevice().
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory, type SyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn, type MusicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {storageNameOf} from '$lib/music/demoChoice'
import {APP_NAME} from '$core/legacyConfig'
import {buildV4Database, type V4Database, type V4Record} from './storageV4Fixture'
import {newDevice, type Device} from './appDevice'

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}

let device: Device
let v4: V4Database

beforeEach(async () => {
    device = newDevice()
    v4 = await buildV4Database(storageNameOf(APP_NAME))
})

afterEach(() => {
    device.leave()
})

/** A v4 record as the song it holds: without the store's key. */
function songOf(record: V4Record): SerializedSong {
    const {_id, ...song} = structuredClone(record)
    return song as SerializedSong
}

function engineOver(parts: {standIn: MusicServiceStandIn, memory: SyncMemory, clock: SyncClock, device: ConstructorParameters<typeof SyncEngine>[0]['device']}) {
    return new SyncEngine({
        service: parts.standIn.service,
        memory: parts.memory,
        device: parts.device,
        lock: inTabLock(),
        songLock: inTabLock(),
        clock: parts.clock,
        tabs: inMemoryTabs().channel(),
    })
}

describe('sync after the move', () => {
    it('keeps the song that kept a shared id the Synced Song it was, and makes the songs given a new id songs only on this device', async () => {
        const [keeper, other] = v4.special.sharedId
        const sharedId = keeper.id as string
        expect(other.id).toBe(sharedId)
        // The move keeps the id for the song with the lowest key: the keeper was stored first.
        expect(indexedDB.cmp(keeper._id, other._id)).toBe(-1)

        let now = 1_700_000_000_000
        const clock: SyncClock = {now: () => now, after: () => () => {}}
        const standIn = musicServiceStandIn(clock)
        standIn.signInAs(PROFILE)
        const memory = inMemorySyncMemory()

        // Before the update: the keeper is a Synced Song.
        const before = inMemoryDevice()
        await before.writeSong(songOf(keeper))
        const old = engineOver({standIn, memory, clock, device: before})
        await old.start()
        expect(old.state.session.kind).toBe('signed-in')
        const outcome = await old.moveToAccount([sharedId])
        expect(outcome.kind).toBe('moved')
        await old.syncNow()
        expect(old.state.songs.get(sharedId)?.status).toBe('up-to-date')
        old.stop()
        const held = standIn.song(sharedId)
        expect(held).not.toBeNull()
        const heldVersion = held!.version
        const recordBefore = await memory.song(sharedId)
        expect(recordBefore?.intent).toBe('synced')
        now += 60_000

        // The update: the App's library moves the v4 stores, and sync runs one pass over it.
        const {library} = await device.load(() => import('$core/Services/library'))
        const {browserDevice} = await device.load(() => import('$lib/sync/browserDevice'))
        await library.move.moved()
        const db = await library.db.opened()
        const idOfKey = async (key: IDBValidKey) =>
            (await db.songDetails.toArray()).find(record => indexedDB.cmp(record.stored.fromV4!, key) === 0)!.id
        const otherId = await idOfKey(other._id)
        const legacyId = await idOfKey(v4.special.legacy._id)
        expect(await idOfKey(keeper._id)).toBe(sharedId)
        expect(otherId).not.toBe(sharedId)
        expect(v4.special.legacy.id).toBeUndefined()

        const callsBefore = standIn.calls.length
        const engine = engineOver({standIn, memory, clock, device: browserDevice()})
        await engine.start()
        expect(engine.state.session.kind).toBe('signed-in')
        await engine.syncNow()
        await library.settled()
        const calls = standIn.calls.slice(callsBefore)

        // The keeper: still the Synced Song, unchanged on the device, in the Account and in sync's memory.
        expect(engine.state.songs.get(sharedId)?.status).toBe('up-to-date')
        const recordAfter = await memory.song(sharedId)
        expect(recordAfter?.intent).toBe('synced')
        expect(recordAfter?.changed).toBe(false)
        expect(recordAfter?.version).toBe(recordBefore?.version)
        expect(standIn.song(sharedId)?.version).toBe(heldVersion)
        expect(await library.songs.get(sharedId)).toEqual(songOf(keeper))

        // The other song of that id, and the song that had no id: only on this device, as they were.
        for (const [id, record] of [[otherId, other], [legacyId, v4.special.legacy]] as const) {
            expect(engine.state.songs.has(id), record.name).toBe(false)
            expect(await memory.song(id), record.name).toBeUndefined()
            expect(standIn.song(id), record.name).toBeNull()
            const {id: _old, ...content} = songOf(record)
            const stored = await library.songs.get(id)
            expect(stored, record.name).toMatchObject({...content, id})
        }
        // The pass ran: it read the Account's changes.
        expect(calls).toContain('changes.read')
        // Nothing was sent or deleted: no song was put, removed or moved, and no folder either.
        expect(calls.filter(call => /^(songs|folders)\.(put|remove|delete|makeLocal)$/.test(call))).toEqual([])
        // Every song of the v4 store is still on the device.
        expect(await library.songs.allInfo()).toHaveLength(v4.songs.length)
        engine.stop()
    })
})
