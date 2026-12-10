// Sync after the move, for a song the move SKIPPED (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, tasks 2.3 and 2.6, and the line "Not checked" of
// "What the review of the build found"). A song whose step fails three times stays in the v4 copy
// and is not in the library until the player restores it from the Backup page
// (`library.copy.restoreSkipped(key)`). The rule: a skipped song is "not here yet", never "gone".
// The App's device answers it as a SkippedSong (src/lib/sync/device.ts) when the library has no
// song under the id a skipped v4 record carries, and the engine:
//   - holds a Synced Song whose record has something waiting to be sent (an edit, its first send, a
//     version held beside the Account's): nothing fetched over it, sent, forgotten or deleted, and
//     a version arriving from the Account is held beside it, for the person to pick once restored;
//   - with nothing waiting, takes the Account's version under its id, as for a song not on the
//     device; the restore then finds the same content there and adds nothing (`alreadyThere`).
// What sync removes from the device (a sign-out, a deletion on another device) is removed from the
// copy too, skipped records carrying its id included, and taken off the move's `skipped` list (D2).
//
// Each test runs on a device of its own (test/appDevice.ts) holding the v4 fixture
// (test/storageV4Fixture.ts). Before the update, the build before phase 1 (test/oldBuildDevice.ts)
// syncs over the v4 stores. The update is a page load whose move fails every write of one song, as
// test/storageMove.test.ts makes one ("a record that always fails"), so that it is skipped; then
// the App's own library, whose move is done, and an engine over browserDevice() with the same sync
// memory and the same Account. A device whose Account cannot be reached gets a service that answers
// nothing (`cut`), while the Account itself stays reachable for another device. A restore is made
// as the Backup page makes it: with the page's comparison of content, then told to sync.
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice, type DeviceLibrary} from '../src/lib/sync/device'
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
 * With `copyFails`, the library's removals from the v4 `songs` store fail while it answers true.
 */
async function updateSkipping(record: V4Record, copyFails: () => boolean = () => false) {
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
    const {browserDevice, sameSongContent} = await device.load(() => import('$lib/sync/browserDevice'))
    // Before the library opens, as Dexie asks.
    library.db.use({
        stack: 'dbcore',
        name: 'failCopyRemoval',
        create: down => ({
            ...down,
            table(tableName: string) {
                const table = down.table(tableName)
                return {
                    ...table,
                    mutate: (request: any) => tableName === 'songs' && request.type === 'delete' && copyFails()
                        ? Promise.reject(new Error('the v4 store fails'))
                        : table.mutate(request),
                }
            },
        }),
    })
    await library.move.moved()
    expect(await library.songs.info(record.id as string)).toBeNull()
    expect((await library.copy.summary()).skipped.map(each => each.name)).toEqual([record.name])
    expect(await library.songs.allInfo()).toHaveLength(v4.songs.length - 1)
    /** The restore as the Backup page makes it: compared as the page compares, then told to sync. */
    const restore = async (engine?: SyncEngine) => {
        const answer = await library.copy.restoreSkipped(record._id, sameSongContent)
        if (answer.restored) await engine?.songRestored(answer.id)
        return answer
    }
    /** Whether the skipped song is still in the copy, and still listed as skipped. */
    const inCopy = async () => {
        await library.purged()
        const db = await library.db.opened()
        return {
            record: (await db.songs.get(record._id)) !== undefined,
            listed: (await library.copy.summary()).skipped.length > 0,
        }
    }
    return {library, browserDevice, restore, inCopy}
}

/** The songs of the library named `name`, by id. */
async function named(library: {songs: {allInfo(): Promise<{song: {id: string, name: string}}[]>}}, name: string): Promise<string[]> {
    return (await library.songs.allInfo()).filter(info => info.song.name === name).map(info => info.song.id)
}

/** A device of the same Account that edits the song `id` and sends it: its version, as the Account holds it. */
async function editedElsewhere(w: World, id: string, bpm: number) {
    const elsewhere = inMemoryDevice()
    const other = engineOver(w, inMemorySyncMemory(), elsewhere)
    await other.start()
    await other.syncNow()
    const theirs = {...(await elsewhere.song(id)) as SerializedSong, bpm}
    await other.songWritten(id, () => elsewhere.writeSong(theirs), true)
    await other.syncNow()
    other.stop()
    return w.standIn.song(id)!
}

describe('a skipped Synced Song with nothing waiting, the Account reachable', () => {
    it('comes back from the Account under its own id at the first pass, deleting nothing; Restore then adds nothing, the song being already there', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        await beforeUpdate(w, memory, song, 'synced', songOf(song))
        const recordBefore = (await memory.song(id))!
        const held = w.standIn.song(id)!
        const {library, browserDevice, restore, inCopy} = await updateSkipping(song)

        const engine = engineOver(w, memory, browserDevice())
        const first = await callsOf(w, async () => {
            await engine.start()
            await engine.syncNow()
        })
        expect(first).toContain('songs.get')
        expect(writes(first)).toEqual([])
        expect(await memory.song(id)).toMatchObject({intent: 'synced', version: recordBefore.version, changed: false})
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        expect(await library.songs.get(id)).toEqual({...held.song!, id})
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])

        // Restore: the song under its id has the copy's content (as the Account had it from this
        // device): nothing is added, and it is no longer listed as skipped.
        expect(await restore(engine)).toEqual({restored: false, reason: 'alreadyThere', id})
        expect(await named(library, song.name)).toEqual([id])
        expect(await inCopy()).toEqual({record: true, listed: false})
        expect(await library.copy.restoreSkipped(song._id)).toEqual({restored: false, reason: 'notSkipped'})
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version})
        expect(await library.songs.allInfo()).toHaveLength(v4.songs.length)
        engine.stop()
        await library.purged()
    })

    it('changed on another device: takes that version under its id; Restore then adds the copy beside it as a second song only on this device', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const stored = await beforeUpdate(w, memory, song, 'synced', songOf(song))
        const {library, browserDevice, restore} = await updateSkipping(song)
        const newer = await editedElsewhere(w, id, 140)

        const engine = engineOver(w, memory, browserDevice())
        const first = await callsOf(w, async () => {
            await engine.start()
            await engine.syncNow()
        })
        expect(writes(first)).toEqual([])
        expect(await library.songs.get(id)).toEqual({...newer.song!, id})
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')

        const answer = await restore(engine)
        expect(answer).toMatchObject({restored: true, what: 'song'})
        const restoredId = (answer as {id: string}).id
        expect(restoredId).not.toBe(id)
        expect(await library.songs.get(restoredId)).toMatchObject(contentUnder(stored, restoredId))
        expect((await named(library, song.name)).sort()).toEqual([id, restoredId].sort())
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        expect(await memory.song(restoredId)).toBeUndefined()
        expect(w.standIn.song(restoredId)).toBeNull()
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: newer.version})
        engine.stop()
        await library.purged()
    })
})

describe('a skipped song, and deleting the song of its id', () => {
    it('deleted by hand, the song of its id goes and the skipped song stays in the copy; removed by sync, both go', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        await beforeUpdate(w, memory, song, 'synced', songOf(song))
        const {library, browserDevice, inCopy} = await updateSkipping(song)
        const engine = engineOver(w, memory, browserDevice())
        await engine.start()
        await engine.syncNow()
        engine.stop()
        expect(await library.songs.info(id)).not.toBeNull()

        await library.songs.remove(id)
        expect(await library.songs.info(id)).toBeNull()
        expect(await inCopy()).toEqual({record: true, listed: true})
        await library.songs.remove(id, {fromCopyToo: true})
        expect(await inCopy()).toEqual({record: false, listed: false})
        expect((await library.copy.summary()).songs).toBe(v4.songs.length - 1)
    })
})

describe('a skipped song that shared its id', () => {
    // The move skipped the song with the lowest key of two sharing an id: the other must not take
    // the id, which sync's record is of the skipped song's content.
    it('keeps its id: the other song gets a new one, the edit waiting is held, and restored under its own id it is sent', async () => {
        const [keeper, other] = v4.special.sharedId
        const id = keeper.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const edited = {...songOf(keeper), bpm: 77}
        const stored = await beforeUpdate(w, memory, keeper, 'synced, edit not sent', edited)
        const held = w.standIn.song(id)!
        const {library, browserDevice, restore} = await updateSkipping(keeper)
        const db = await library.db.opened()
        const otherId = (await db.songDetails.toArray()).find(record => sameKey(record.stored.fromV4, other._id))!.id
        expect(otherId).not.toBe(id)
        // As the old build left it (the build before phase 1 wrote the edit over both records).
        const otherStored = songOf((await db.songs.get(other._id)) as V4Record)
        expect(await library.songs.get(otherId)).toMatchObject({...otherStored, id: otherId})

        const engine = engineOver(w, memory, browserDevice())
        const first = await callsOf(w, async () => {
            await engine.start()
            await engine.syncNow()
        })
        expect(writes(first)).toEqual([])
        expect(engine.state.songs.get(id)?.status).toBe('waiting')
        expect(await memory.song(otherId)).toBeUndefined()

        expect(await restore(engine)).toEqual({restored: true, id, what: 'song'})
        expect(await library.songs.get(id)).toEqual(contentUnder(stored, id))
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual(['songs.put'])
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version + 1})
        expect(w.standIn.song(id)!.song).toEqual(songAsSent(edited))
        expect(w.standIn.song(otherId)).toBeNull()
        expect(await library.songs.get(otherId)).toMatchObject({...otherStored, id: otherId})
        engine.stop()
        await library.purged()
    })
})

describe('a skipped Synced Song with something waiting, the Account reachable', () => {
    it('with an edit not sent before the update: held, nothing fetched or sent; restored under its own id, the edit is sent once', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const edited = {...songOf(song), bpm: 77}
        const stored = await beforeUpdate(w, memory, song, 'synced, edit not sent', edited)
        const recordBefore = (await memory.song(id))!
        const held = w.standIn.song(id)!
        expect((held.song as SerializedSong & {bpm: number}).bpm).not.toBe(77)
        const {library, browserDevice, restore} = await updateSkipping(song)

        const engine = engineOver(w, memory, browserDevice())
        const first = await callsOf(w, async () => {
            await engine.start()
            await engine.syncNow()
        })
        // Held: the Account's older version is not fetched over it, and the edit still waits.
        expect(first).not.toContain('songs.get')
        expect(writes(first)).toEqual([])
        expect(await library.songs.info(id)).toBeNull()
        expect(await memory.song(id)).toEqual(recordBefore)
        expect(engine.state.songs.get(id)?.status).toBe('waiting')
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version})

        expect(await restore(engine)).toEqual({restored: true, id, what: 'song'})
        expect(await library.songs.get(id)).toEqual(contentUnder(stored, id))
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual(['songs.put'])
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version + 1})
        expect(w.standIn.song(id)!.song).toEqual(songAsSent(edited))
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        expect(await named(library, song.name)).toEqual([id])
        engine.stop()
        await library.purged()
    })

    it('on its way to the Account and never sent: the record is kept, nothing sent; restored under its own id, it is sent', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const stored = await beforeUpdate(w, memory, song, 'on its way, never sent', songOf(song))
        expect(await memory.song(id)).toMatchObject({intent: 'synced', version: 0})
        expect(w.standIn.song(id)).toBeNull()
        const {library, browserDevice, restore} = await updateSkipping(song)

        const engine = engineOver(w, memory, browserDevice())
        const first = await callsOf(w, async () => {
            await engine.start()
            await engine.syncNow()
        })
        expect(writes(first)).toEqual([])
        expect(await memory.song(id)).toMatchObject({intent: 'synced', version: 0, changed: true})
        expect(engine.state.songs.get(id)?.status).toBe('waiting')

        expect(await restore(engine)).toEqual({restored: true, id, what: 'song'})
        expect(await library.songs.get(id)).toEqual(contentUnder(stored, id))
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual(['songs.put'])
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: 1})
        expect(w.standIn.song(id)!.song).toEqual(songAsSent(songOf(stored)))
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        engine.stop()
        await library.purged()
    })

    it('with an edit not sent, and a version arriving from another device meanwhile: that version is not written; restored, the player is asked which to keep', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const edited = {...songOf(song), bpm: 77}
        await beforeUpdate(w, memory, song, 'synced, edit not sent', edited)
        const {library, browserDevice, restore} = await updateSkipping(song)
        const newer = await editedElsewhere(w, id, 140)

        const engine = engineOver(w, memory, browserDevice())
        const first = await callsOf(w, async () => {
            await engine.start()
            await engine.syncNow()
        })
        expect(writes(first)).toEqual([])
        expect(await library.songs.info(id)).toBeNull()
        expect(engine.state.songs.get(id)?.status).toBe('changed-elsewhere')
        expect(await engine.versions(id)).toBeNull()

        expect(await restore(engine)).toEqual({restored: true, id, what: 'song'})
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        expect(await library.songs.get(id)).toEqual({...edited, id})
        expect(engine.state.songs.get(id)?.status).toBe('changed-elsewhere')
        const versions = await engine.versions(id)
        expect((versions?.device.song as SerializedSong & {bpm: number}).bpm).toBe(77)
        expect(versions?.held.version).toBe(newer.version)
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: newer.version})
        engine.stop()
        await library.purged()
    })
})

describe('a skipped Synced Song deleted on another device', () => {
    /** The skipped song deleted on another device, and this device's first pass after the update. */
    async function deletedElsewhere(before: Before, edited: SerializedSong) {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const stored = await beforeUpdate(w, memory, song, before, edited)
        const app = await updateSkipping(song)
        const elsewhere = inMemoryDevice()
        const other = engineOver(w, inMemorySyncMemory(), elsewhere)
        await other.start()
        await other.syncNow()
        const seen = await other.seen(id)
        expect(await other.songRemoving(id, () => elsewhere.removeSong(id), seen)).toBe('removed')
        await other.syncNow()
        other.stop()
        expect(w.standIn.song(id)?.state).toBe('deleted')
        const engine = engineOver(w, memory, app.browserDevice())
        const first = await callsOf(w, async () => {
            await engine.start()
            await engine.syncNow()
        })
        expect(writes(first)).toEqual([])
        expect(await memory.song(id)).toBeUndefined()
        return {...app, song, id, w, engine, stored}
    }

    it('with nothing waiting: removed from sync, and from the copy and the skipped songs too, as sync removes any song', async () => {
        const {library, engine, inCopy, song, w} = await deletedElsewhere('synced', songOf(v4.versions.composedV4))
        expect(await inCopy()).toEqual({record: false, listed: false})
        expect(await library.copy.restoreSkipped(song._id)).toEqual({restored: false, reason: 'notSkipped'})
        expect(await library.songs.info(song.id as string)).toBeNull()
        expect((await library.copy.summary()).songs).toBe(v4.songs.length - 1)
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        engine.stop()
        await library.purged()
    })

    it('with an edit not sent: kept as a song only on this device, as any song edited here and deleted elsewhere; restored, it is that song, and nothing is sent', async () => {
        const edited = {...songOf(v4.versions.composedV4), bpm: 77}
        const {library, engine, inCopy, restore, id, w} = await deletedElsewhere('synced, edit not sent', edited)
        expect(engine.state.keptAsLocal).toContain(id)
        expect(await inCopy()).toEqual({record: true, listed: true})
        expect(await restore(engine)).toEqual({restored: true, id, what: 'song'})
        expect(await library.songs.get(id)).toEqual({...edited, id})
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        expect(engine.state.songs.has(id)).toBe(false)
        expect(w.standIn.song(id)?.state).toBe('deleted')
        engine.stop()
        await library.purged()
    })
})

describe('a skipped Synced Song, with the Account unreachable since the move', () => {
    /** The update and a first pass that cannot reach the Account: nothing is done, the record stays. */
    async function cutOff(before: Before, edited: SerializedSong) {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        const stored = await beforeUpdate(w, memory, song, before, edited)
        const recordBefore = (await memory.song(id))!
        const held = w.standIn.song(id)!
        const {library, browserDevice} = await updateSkipping(song)
        let cut = true
        const engine = engineOver(w, memory, browserDevice(), reaching(w.standIn.service, () => cut))
        await engine.start()
        await engine.syncNow()
        expect(engine.state.activity.offline).toBe(true)
        expect(await memory.song(id)).toEqual(recordBefore)
        expect(await library.songs.info(id)).toBeNull()
        return {song, id, w, memory, stored, held, library, engine, reach: () => { cut = false }}
    }

    it('restored, is back under its own id, and the next pass sends nothing and says it up to date, truthfully', async () => {
        const {song, id, w, memory, stored, held, library, engine, reach} = await cutOff('synced', songOf(v4.versions.composedV4))
        expect(await library.copy.restoreSkipped(song._id)).toEqual({restored: true, id, what: 'song'})
        expect(await library.songs.get(id)).toEqual(contentUnder(stored, id))
        reach()
        w.later(10 * 60_000)
        const next = await callsOf(w, () => engine.syncNow())
        expect(next).toContain('changes.read')
        expect(writes(next)).toEqual([])
        expect(engine.state.activity.offline).toBe(false)
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        expect(await memory.song(id)).toMatchObject({intent: 'synced', version: held.version, changed: false})
        // Truthful: what the device holds is what the Account holds.
        expect(songAsSent((await library.songs.get(id))!)).toEqual(w.standIn.song(id)!.song)
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version})
        expect(await library.songs.allInfo()).toHaveLength(v4.songs.length)
        engine.stop()
        await library.purged()
    })

    it('with an edit not sent before the update: restored under its own id, the edit is sent once at the next pass', async () => {
        const edited = {...songOf(v4.versions.composedV4), bpm: 77}
        const {song, id, w, library, engine, held, reach} = await cutOff('synced, edit not sent', edited)
        expect(await library.copy.restoreSkipped(song._id)).toEqual({restored: true, id, what: 'song'})
        expect(engine.state.songs.get(id)?.status).toBe('waiting')
        reach()
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual(['songs.put'])
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version + 1})
        expect(w.standIn.song(id)!.song).toEqual(songAsSent(edited))
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        engine.stop()
        await library.purged()
    })

    it('changed on another device meanwhile: restored, it takes that device\'s newer version, as a device only behind does', async () => {
        const {song, id, w, library, engine, reach} = await cutOff('synced', songOf(v4.versions.composedV4))
        const elsewhere = inMemoryDevice()
        const other = engineOver(w, inMemorySyncMemory(), elsewhere)
        await other.start()
        await other.syncNow()
        const theirs = {...(await elsewhere.song(id)) as SerializedSong, bpm: 140}
        await other.songWritten(id, () => elsewhere.writeSong(theirs), true)
        await other.syncNow()
        other.stop()
        const newer = w.standIn.song(id)!

        expect(await library.copy.restoreSkipped(song._id)).toEqual({restored: true, id, what: 'song'})
        reach()
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        expect(await library.songs.get(id)).toEqual({...newer.song!, id})
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: newer.version})
        expect(engine.state.songs.get(id)?.status).toBe('up-to-date')
        // The copy still holds the version from before the update.
        expect((await library.copy.summary()).songs).toBe(v4.songs.length)
        engine.stop()
        await library.purged()
    })

    it('with an edit not sent, and changed on another device meanwhile: restored, the player is asked which to keep, and nothing is written over', async () => {
        const edited = {...songOf(v4.versions.composedV4), bpm: 77}
        const {song, id, w, library, engine, reach} = await cutOff('synced, edit not sent', edited)
        const elsewhere = inMemoryDevice()
        const other = engineOver(w, inMemorySyncMemory(), elsewhere)
        await other.start()
        await other.syncNow()
        await other.songWritten(id, () => elsewhere.writeSong({...(edited), bpm: 140}), true)
        await other.syncNow()
        other.stop()
        const newer = w.standIn.song(id)!

        expect(await library.copy.restoreSkipped(song._id)).toEqual({restored: true, id, what: 'song'})
        reach()
        w.later(10 * 60_000)
        expect(writes(await callsOf(w, () => engine.syncNow()))).toEqual([])
        expect(engine.state.songs.get(id)?.status).toBe('changed-elsewhere')
        expect(await library.songs.get(id)).toEqual({...edited, id})
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: newer.version})
        engine.stop()
        await library.purged()
    })
})

describe('a skipped Synced Song, and signing out', () => {
    it.each([['reachable', false], ['unreachable', true]] as const)('signed out after the update with the Account %s: deletes nothing in the Account, and removes the skipped song from the copy and the skipped songs, as every Synced Song', async (_reach, unreachable) => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        await beforeUpdate(w, memory, song, 'synced', songOf(song))
        const held = w.standIn.song(id)!
        const {library, browserDevice, inCopy} = await updateSkipping(song)
        const cut = unreachable
        const engine = engineOver(w, memory, browserDevice(), reaching(w.standIn.service, () => cut))
        await engine.start()

        const signOut = await callsOf(w, async () => {
            expect(await engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        })
        expect(writes(signOut)).toEqual([])
        expect(await memory.song(id)).toBeUndefined()
        expect(await library.songs.info(id)).toBeNull()
        expect(await inCopy()).toEqual({record: false, listed: false})
        expect(await library.copy.restoreSkipped(song._id)).toEqual({restored: false, reason: 'notSkipped'})
        expect(w.standIn.song(id)).toMatchObject({state: 'synced', version: held.version})
        // The other songs from before the update stay in the copy.
        expect((await library.copy.summary()).songs).toBe(v4.songs.length - 1)
        engine.stop()
    })

    it('with the copy failing: the sign-out completes, the skipped song stays listed to remove, and the next start removes it', async () => {
        const song = v4.versions.composedV4
        const id = song.id as string
        const w = world()
        const memory = inMemorySyncMemory()
        await beforeUpdate(w, memory, song, 'synced', songOf(song))
        let fails = true
        const {library, browserDevice, inCopy} = await updateSkipping(song, () => fails)
        const engine = engineOver(w, memory, browserDevice())
        await engine.start()
        expect(await engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(await memory.song(id)).toBeUndefined()
        expect(await inCopy()).toEqual({record: true, listed: true})
        const db = await library.db.opened()
        const {COPY_TO_REMOVE} = await device.load(() => import('$core/Services/Database/copyRemoval'))
        const listed = (await db.meta.get(COPY_TO_REMOVE)) as unknown as {songs: IDBValidKey[]}
        expect(listed.songs.some(key => sameKey(key, song._id))).toBe(true)
        engine.stop()
        library.close()

        // The next start: a new page load on the same database.
        fails = false
        const {openDexieLibrary} = await device.load(() => import('$core/Services/Database/dexieStorage'))
        const next = openDexieLibrary(NAME, {game: APP_NAME, knownGames: KNOWN_GAMES, waitForOtherTabs: async () => {}})
        next.start()
        await next.purged()
        const nextDb = await next.db.opened()
        expect(await nextDb.songs.get(song._id)).toBeUndefined()
        expect((await next.copy.summary()).skipped).toEqual([])
        expect(((await nextDb.meta.get(COPY_TO_REMOVE)) as unknown as {songs: IDBValidKey[]}).songs).toEqual([])
        expect((await next.copy.summary()).songs).toBe(v4.songs.length - 1)
        next.close()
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
        const {library, browserDevice} = await updateSkipping(song)
        const engine = engineOver(w, memory, browserDevice())
        const all = await callsOf(w, async () => {
            await engine.start()
            await engine.syncNow()
            expect(await library.copy.restoreSkipped(song._id)).toEqual({restored: true, id, what: 'song'})
            w.later(10 * 60_000)
            await engine.syncNow()
        })
        expect(engine.state.session.kind).toBe(signedIn ? 'signed-in' : 'signed-out')
        expect(writes(all)).toEqual([])
        expect(await library.songs.get(id)).toEqual(contentUnder(stored, id))
        expect(engine.state.songs.has(id)).toBe(false)
        expect(await memory.song(id)).toBeUndefined()
        expect(w.standIn.song(id)).toBeNull()
        expect(await library.songs.allInfo()).toHaveLength(v4.songs.length)
        engine.stop()
        await library.purged()
    })
})
