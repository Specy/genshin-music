// Sync after the move, when two songs shared an id and one of them was a Synced Song (plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 2.4, and "What the
// review of the build found"). test/storageSyncIds.test.ts covers the song that keeps the id; this
// file asks whether sync could ever have held the OTHER song's content under that id, and follows
// every state the build before the move could leave through the move and two passes.
//
// WHAT THE BUILD BEFORE THE MOVE COULD HAVE SYNCED (established by the first describe below, against
// the old storage under test/zango/ and the engine):
//   - The v4 `songs` store has no index. Both builds before the move read a song by its id with
//     zangodb's `findOne({id})` (SongService.getSongById before phase 1, zangoStorage's `first(id)` in
//     phase 1), which walks the store in key order: under a shared id they read the record with the
//     LOWEST v4 KEY, always, whichever was stored first. The engine reads a song only through the
//     device (`device.song(id)`), so it read, and sent, only that record's content.
//   - The move keeps the id for the record with the lowest v4 key: the same record, by the same
//     order (IndexedDB's), also when the record stored second has the lower key.
//   - So sync can never have read or sent the other record's content under that id: no state leaves
//     the Account, or the engine's memory, describing the song that gets a new id.
//   - What a write under the id did differs: before phase 1 (the build on main), every write
//     (`updateById`, an editor's save, a rename, sync's own `writeSong`) set its fields on EVERY
//     record with that id, so the second record held the Synced Song's fields too (plus fields of its
//     own the write did not have). In phase 1 a write changes only the record with the lowest key.
//     Either way the second record is what the v4 store held, and the move copies it as it is.
//   - The second record could not have been the only one at some time: a deletion by id removes
//     every record of it (both builds), and a record that is stored later than another gets a higher
//     key unless it brings its own key (only a record carrying an `_id` does; no path of the App
//     makes a song share an id that way). The "only one at the time" case therefore reduces to the
//     key order, which the read and the move share.
//
// THE STATES that can happen, each through the move, one pass and a second pass, in both builds: the
// Synced Song unchanged; edited here and sent; edited here and not sent before the update; changed on
// another device and received here before the update; changed on another device after the update.
//
// Each test runs on a device of its own (test/appDevice.ts) holding the v4 fixture
// (test/storageV4Fixture.ts). The build before the move is the old storage over zangodb's own
// connections, closed after it (R6); the update is the App's own library over the same IndexedDB;
// the sync memory (in memory here) and the Account (the stand-in) are the same before and after.
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice, type DeviceLibrary} from '../src/lib/sync/device'
import {inMemorySyncMemory, type SyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn, type MusicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import {songAsSent} from '../src/lib/sync/serviceSong'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {storageNameOf} from '$lib/music/demoChoice'
import {APP_NAME} from '$core/legacyConfig'
import {DbInstance} from './zango/Database'
import {OLD_BUILDS, oldBuildDevice as oldDevice, v4Songs, type OldBuild} from './oldBuildDevice'
import {buildV4Database, closingZangoConnections, type V4Database, type V4Record} from './storageV4Fixture'
import {newDevice, type Device} from './appDevice'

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

const BUILDS = OLD_BUILDS

/** A v4 record as the song it holds: without the store's key. */
function songOf(record: V4Record): SerializedSong {
    const {_id, ...song} = structuredClone(record)
    return song as SerializedSong
}

const sameKey = (a: IDBValidKey, b: IDBValidKey) => indexedDB.cmp(a, b) === 0

function recordOf(records: V4Record[], key: IDBValidKey): V4Record {
    const found = records.find(record => sameKey(record._id, key))
    if (found === undefined) throw new Error(`no v4 record under ${String(key)}`)
    return found
}

/** The world both builds share: one clock and one Account. */
function world() {
    let now = 1_700_000_000_000
    const clock: SyncClock = {now: () => now, after: () => () => {}}
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    return {standIn, clock, later: (ms: number) => { now += ms }}
}
type World = ReturnType<typeof world>

function engineOver(w: World, memory: SyncMemory, library: DeviceLibrary): SyncEngine {
    return new SyncEngine({
        service: w.standIn.service,
        memory,
        device: library,
        lock: inTabLock(),
        songLock: inTabLock(),
        clock: w.clock,
        tabs: inMemoryTabs().channel(),
    })
}

/** Another device of the same Account, with its own library and memory, up to date with the Account. */
async function otherDevice(w: World) {
    const library = inMemoryDevice()
    const engine = engineOver(w, inMemorySyncMemory(), library)
    await engine.start()
    await engine.syncNow()
    return {
        library,
        engine,
        /** An edit of the song made there, and sent. */
        async edit(id: string, name: string) {
            const song = (await library.song(id)) as SerializedSong
            await engine.songWritten(id, () => library.writeSong({...song, name, bpm: 123}), true)
            await engine.syncNow()
        },
    }
}

/** The calls that write in the Account: puts, deletions, moves back to a device, folders. */
function writes(calls: readonly string[]): string[] {
    return calls.filter(call => /^(songs|folders)\.(put|remove|delete|makeLocal)$/.test(call))
}

function accountSong(standIn: MusicServiceStandIn, id: string): SerializedSong {
    const held = standIn.song(id)
    expect(held?.state, id).toBe('synced')
    return held!.song!
}

describe('what the build before the move read and wrote under a shared id', () => {
    it.each(BUILDS)('%s: sync read the record with the lowest key, which is the one the move keeps the id for, also when it was stored second', async build => {
        const [keeper, other] = v4.special.sharedId
        const sharedId = keeper.id as string
        // A second pair, stored the other way round: the record stored first brings a string key,
        // which sorts after every number, so the record stored second has the lower key.
        const reversedId = 'f1c70000-ffff-0000-0000-00000000beef'
        const pair = await closingZangoConnections(async () => {
            const collection = DbInstance.collections.songs as unknown as {insert(record: object): Promise<void>}
            await collection.insert({...songOf(keeper), name: 'Reversed, stored first', id: reversedId, _id: 'zz-reversed-first'})
            await collection.insert({...songOf(other), name: 'Reversed, stored second', id: reversedId})
            const records = await v4Songs()
            const storedSecond = records.find(record => record.name === 'Reversed, stored second')!
            expect(typeof storedSecond._id).toBe('number')

            // What sync was given under each id: the record with the lowest key.
            const library = oldDevice(build)
            expect(await library.song(sharedId)).toEqual(songOf(keeper))
            expect((await library.song(reversedId))?.name).toBe('Reversed, stored second')

            // A write under the shared id.
            const edited = {...songOf(keeper), name: 'Written under the shared id', bpm: 99}
            await library.writeSong(edited)
            const after = await v4Songs()
            expect(songOf(recordOf(after, keeper._id))).toEqual(edited)
            const otherAfter = recordOf(after, other._id)
            if (build === 'phase 1') {
                // Only the record it read.
                expect(otherAfter).toStrictEqual(recordOf(records, other._id))
            } else {
                // Every record of the id: the other song now holds the written fields, and keeps
                // those of its own the write did not have.
                expect(otherAfter).toMatchObject({...edited, _id: other._id})
                for (const key of Object.keys(other)) if (!(key in edited)) expect(otherAfter[key], key).toEqual(other[key])
            }
            expect(await library.song(sharedId)).toEqual(edited)
            return {storedSecond}
        })

        // The move keeps each id for the record sync was given.
        const {library} = await device.load(() => import('$core/Services/library'))
        await library.move.moved()
        const db = await library.db.opened()
        const details = await db.songDetails.toArray()
        const idOfKey = (key: IDBValidKey) => details.find(record => sameKey(record.stored.fromV4!, key))!.id
        expect(idOfKey(keeper._id)).toBe(sharedId)
        expect(idOfKey(other._id)).not.toBe(sharedId)
        expect(idOfKey(pair.storedSecond._id)).toBe(reversedId)
        expect(idOfKey('zz-reversed-first')).not.toBe(reversedId)
        expect((await library.songs.get(reversedId))?.name).toBe('Reversed, stored second')
        await library.settled()
    })

    it.each(BUILDS)('%s: a deletion under a shared id removed both records', async build => {
        const [keeper] = v4.special.sharedId
        await closingZangoConnections(async () => {
            await oldDevice(build).removeSong(keeper.id as string)
            expect((await v4Songs()).filter(record => record.id === keeper.id)).toEqual([])
        })
    })
})

const STATES = [
    'unchanged',
    'edited here and sent',
    'edited here, not sent before the update',
    'changed on another device and received here before the update',
    'changed on another device after the update',
] as const
type State = typeof STATES[number]

/** What the player ends up with, said in each test's name. */
const ENDS: Record<State, string> = {
    'unchanged': 'keeps the Synced Song as it was, the other song only on this device, nothing sent',
    'edited here and sent': 'keeps the edited Synced Song as the Account holds it, the other song only on this device, nothing sent',
    'edited here, not sent before the update': 'sends the edit made before the update once, from the song that kept the id, and keeps the other song only on this device',
    'changed on another device and received here before the update': 'keeps the version received from the other device, the other song only on this device, nothing sent',
    'changed on another device after the update': 'takes the other device\'s version over the song that kept the id only, and keeps the other song only on this device',
}

async function sharedIdCase(build: OldBuild, state: State) {
    const [keeper, other] = v4.special.sharedId
    const id = keeper.id as string
    const w = world()
    const memory = inMemorySyncMemory()
    const edited = {...songOf(keeper), name: 'Shared id A, edited here', bpm: 77}

    // Before the update.
    const before = await closingZangoConnections(async () => {
        const library = oldDevice(build)
        const old = engineOver(w, memory, library)
        await old.start()
        expect(old.state.session.kind).toBe('signed-in')
        expect((await old.moveToAccount([id])).kind).toBe('moved')
        await old.syncNow()
        // What went to the Account is the song with the lowest key.
        expect(accountSong(w.standIn, id)).toEqual(songAsSent(songOf(keeper)))
        if (state === 'edited here and sent' || state === 'edited here, not sent before the update') {
            await old.songWritten(id, () => library.writeSong(edited), true)
            if (state === 'edited here and sent') await old.syncNow()
        }
        if (state === 'changed on another device and received here before the update') {
            const elsewhere = await otherDevice(w)
            await elsewhere.edit(id, 'Shared id A, edited elsewhere')
            elsewhere.engine.stop()
            w.later(60_000)
            await old.syncNow()
        }
        old.stop()
        return {records: await v4Songs(), record: await memory.song(id), account: w.standIn.song(id)!}
    })
    const keeperBefore = recordOf(before.records, keeper._id)
    const otherBefore = recordOf(before.records, other._id)
    expect(before.record?.intent).toBe('synced')
    expect(before.record?.changed).toBe(state === 'edited here, not sent before the update')
    // What the old build left in the v4 store under the id: the song sync knows.
    if (state === 'edited here and sent' || state === 'edited here, not sent before the update') {
        expect(songOf(keeperBefore)).toEqual(edited)
    }
    if (state === 'changed on another device and received here before the update') {
        expect(keeperBefore.name).toBe('Shared id A, edited elsewhere')
    }
    // The other record: untouched in phase 1; before phase 1, every write under the id wrote the
    // same fields over it (the old build's fault, not the move's).
    const wroteUnderId = state !== 'unchanged' && state !== 'changed on another device after the update'
    if (build === 'phase 1' || !wroteUnderId) expect(otherBefore).toStrictEqual(other)
    else expect(otherBefore.name).toBe(keeperBefore.name)
    w.later(60_000)

    let elsewhere: Awaited<ReturnType<typeof otherDevice>> | null = null
    if (state === 'changed on another device after the update') {
        elsewhere = await otherDevice(w)
        await elsewhere.edit(id, 'Shared id A, edited elsewhere after the update')
        w.later(60_000)
    }
    const accountBefore = w.standIn.song(id)!

    // The update.
    const {library} = await device.load(() => import('$core/Services/library'))
    const {browserDevice} = await device.load(() => import('$lib/sync/browserDevice'))
    await library.move.moved()
    const db = await library.db.opened()
    const details = await db.songDetails.toArray()
    const idOfKey = (key: IDBValidKey) => details.find(record => sameKey(record.stored.fromV4!, key))!.id
    const otherId = idOfKey(other._id)
    expect(idOfKey(keeper._id)).toBe(id)
    expect(otherId).not.toBe(id)
    expect(await library.songs.get(id)).toEqual(songOf(keeperBefore))
    const {id: _otherOld, ...otherContent} = songOf(otherBefore)
    expect(await library.songs.get(otherId)).toMatchObject({...otherContent, id: otherId})

    // The first pass.
    const callsBefore = w.standIn.calls.length
    const engine = engineOver(w, memory, browserDevice())
    await engine.start()
    expect(engine.state.session.kind).toBe('signed-in')
    await engine.syncNow()
    const firstPass = w.standIn.calls.slice(callsBefore)
    const sent = state === 'edited here, not sent before the update'
    expect(firstPass).toContain('changes.read')
    expect(writes(firstPass)).toEqual(sent ? ['songs.put'] : [])

    // The second pass, later: nothing more.
    w.later(10 * 60_000)
    const secondFrom = w.standIn.calls.length
    await engine.syncNow()
    expect(writes(w.standIn.calls.slice(secondFrom))).toEqual([])

    // The song that kept the id: the Synced Song, as the Account holds it, up to date.
    const deviceSong = (await library.songs.get(id))!
    const account = accountSong(w.standIn, id)
    expect(songAsSent(deviceSong)).toEqual(account)
    expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
    const record = await memory.song(id)
    expect(record?.intent).toBe('synced')
    expect(record?.changed).toBe(false)
    expect(w.standIn.song(id)!.version).toBe(accountBefore.version + (sent ? 1 : 0))
    switch (state) {
        case 'unchanged':
            expect(deviceSong).toEqual(songOf(keeper))
            break
        case 'edited here and sent':
        case 'edited here, not sent before the update':
            expect(deviceSong).toEqual(edited)
            break
        case 'changed on another device and received here before the update':
            expect(deviceSong).toEqual(songOf(keeperBefore))
            expect(deviceSong.name).toBe('Shared id A, edited elsewhere')
            break
        case 'changed on another device after the update':
            expect(deviceSong.name).toBe('Shared id A, edited elsewhere after the update')
            expect(account).toEqual(accountBefore.song)
            break
    }
    // Never the other song's content, in the Account or under the id.
    expect(account.name).not.toBe(other.name)
    expect(account.type).toBe(keeper.type)

    // The other song: only on this device, as the v4 store held it, with nothing sent for it.
    expect(engine.state.songs.has(otherId)).toBe(false)
    expect(await memory.song(otherId)).toBeUndefined()
    expect(w.standIn.song(otherId)).toBeNull()
    expect(await library.songs.get(otherId)).toMatchObject({...otherContent, id: otherId})

    // Every song of the v4 store is still on the device.
    expect(await library.songs.allInfo()).toHaveLength(v4.songs.length)

    // Another device of the Account gets the one song the Account holds, the one that kept the id.
    elsewhere?.engine.stop()
    const fresh = await otherDevice(w)
    expect(await fresh.library.songs()).toEqual([account])
    fresh.engine.stop()

    engine.stop()
    await library.settled()
}

describe.each(BUILDS)('a Synced Song that shared its id, updated from %s', build => {
    for (const state of STATES) {
        it(`${state}: ${ENDS[state]}`, () => sharedIdCase(build, state))
    }
})
