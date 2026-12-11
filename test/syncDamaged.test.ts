// Sync and a DAMAGED song: one whose details are stored and whose notes are not (plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, tasks 2.2 and 2.5;
// review of 2026-12-10, finding 2). Reading it whole rejects in the App's storage with SongDamaged,
// which the device answers as a DamagedSong (src/lib/sync/device.ts). Sync must never read it as a
// song that is gone (nothing deleted or forgotten), never send it (it has no notes), let the other
// songs go on, and take the Account's version of it, which heals it.
//
// First with the in-memory device (inMemoryDevice().damage), then once over the App's own library,
// with the notes record deleted by hand.
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice, isDamaged} from '../src/lib/sync/device'
import {inMemorySyncMemory, type SyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import type {MusicService} from '../src/lib/sync/service'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {songAsSent} from '../src/lib/sync/serviceSong'
import {storageNameOf} from '$lib/music/demoChoice'
import {APP_NAME} from '$core/legacyConfig'
import {buildComposedSong} from './builders'
import {buildV4Database} from './storageV4Fixture'
import {newDevice, type Device} from './appDevice'

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}

function world() {
    let now = 1_700_000_000_000
    /** Every wait the engines asked their clock for, in order. */
    const waits: number[] = []
    const clock: SyncClock = {now: () => now, after: ms => { waits.push(ms); return () => {} }}
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    /** The songs put and deleted in the Account, by id, through any device's service. */
    const puts: string[] = []
    const deletes: string[] = []
    /** Songs the Account answers it does not hold when asked for them, as after a removal. */
    const unfound = new Set<string>()
    const service: MusicService = {
        ...standIn.service,
        songs: {
            ...standIn.service.songs,
            put: input => { puts.push(input.id); return standIn.service.songs.put(input) },
            delete: input => { deletes.push(input.id); return standIn.service.songs.delete(input) },
            get: async input => unfound.has(input.id)
                ? {ok: false, error: {code: 'SONG_NOT_FOUND'}}
                : standIn.service.songs.get(input),
        },
    }
    function device(memory: SyncMemory = inMemorySyncMemory()) {
        const library = inMemoryDevice()
        const engine = new SyncEngine({
            service, memory, device: library, lock: inTabLock(), songLock: inTabLock(), clock,
            tabs: inMemoryTabs().channel(),
        })
        return {
            library, memory, engine,
            async add(id: string, name: string) {
                await library.writeSong({...buildComposedSong().serialize(), id, name, folderId: null})
            },
            /** A rename as the Songs Panel makes it: a patch, through sync's road for a write. */
            rename(id: string, name: string) {
                return engine.songWritten(id, () => library.patchSong(id, song => ({...song, name})), false)
            },
            async whole(id: string) {
                const song = await library.song(id)
                if (song === null || isDamaged(song)) throw new Error(`${id} is not whole`)
                return song
            },
        }
    }
    return {standIn, puts, deletes, unfound, waits, device, later: (ms: number) => { now += ms }}
}

/** A device signed in with the Synced Songs `ids`, each in the Account and up to date. */
async function syncedDevice(w: ReturnType<typeof world>, ids: string[]) {
    const a = w.device()
    await a.engine.start()
    for (const id of ids) await a.add(id, `Song ${id}`)
    expect((await a.engine.moveToAccount(ids)).kind).toBe('moved')
    await a.engine.syncNow()
    for (const id of ids) expect(a.engine.state.songs.get(id)?.status, id).toBe('up-to-date')
    w.later(1000)
    return a
}

const accountName = (w: ReturnType<typeof world>, id: string) => w.standIn.song(id)?.song?.name ?? null

describe('a damaged Synced Song', () => {
    it('does not stop the other songs, nor make sync look offline, and is healed from the Account', async () => {
        const w = world()
        const a = await syncedDevice(w, ['sa', 'sb'])
        const held = w.standIn.song('sa')!.song!
        a.library.damage('sa')
        await a.rename('sb', 'Healthy Edited')
        w.puts.length = 0
        await a.engine.syncNow()
        expect(a.engine.state.activity.offline).toBe(false)
        expect(accountName(w, 'sb')).toBe('Healthy Edited')
        expect(a.engine.state.songs.get('sb')?.status).toBe('up-to-date')
        // Nothing was sent from it; the Account's version was written whole over it.
        expect(w.puts).toEqual(['sb'])
        expect(a.library.damaged.has('sa')).toBe(false)
        expect(await a.whole('sa')).toEqual(held)
        expect(a.engine.state.songs.get('sa')?.status).toBe('up-to-date')
        expect(w.deletes).toEqual([])
    })

    it('is healed by a version that arrives from the Account, and the other changes of that read are taken', async () => {
        const w = world()
        const a = await syncedDevice(w, ['sa', 'sb'])
        const b = w.device(inMemorySyncMemory())
        await b.engine.start()
        await b.engine.syncNow()
        expect((await b.whole('sa')).name).toBe('Song sa')
        a.library.damage('sa')
        await b.rename('sa', 'Remote Healed')
        await b.rename('sb', 'Remote B')
        await b.engine.syncNow()
        w.later(60_000)
        await a.engine.syncNow()
        expect(a.engine.state.activity.offline).toBe(false)
        expect((await a.whole('sa')).name).toBe('Remote Healed')
        expect(await a.whole('sa')).toEqual(await b.whole('sa'))
        expect((await a.whole('sb')).name).toBe('Remote B')
        expect(a.engine.state.songs.get('sa')?.status).toBe('up-to-date')
    })

    it('can be renamed, moved out of a folder and deleted by hand while signed in, none of which throws', async () => {
        const w = world()
        const a = await syncedDevice(w, ['sa', 'sb', 'sc'])
        // The Account cannot be reached: the songs stay damaged through all of it.
        w.standIn.setOffline(true)
        for (const id of ['sa', 'sb', 'sc']) a.library.damage(id)
        await a.rename('sa', 'Renamed Damaged')
        expect(a.library.songsById.get('sa')?.name).toBe('Renamed Damaged')
        expect(a.library.damaged.has('sa')).toBe(true)

        await a.library.patchSong('sb', song => ({...song, folderId: 'f1'}))
        const seen = await a.engine.seen('sb')
        expect(seen.mark).not.toBeNull()
        const replaced = await a.engine.replaceUnchanged(
            'sb', seen, () => a.library.patchSong('sb', song => ({...song, folderId: null})), false)
        expect(replaced).not.toBeNull()
        expect(a.library.songsById.get('sb')?.folderId).toBeNull()

        const seenC = await a.engine.seen('sc')
        expect(await a.engine.songRemoving('sc', () => a.library.removeSong('sc'), seenC)).toBe('removed')
        expect(a.library.songsById.has('sc')).toBe(false)

        // The person's own deletion goes to the Account; the rename waits and goes with the heal.
        w.standIn.setOffline(false)
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.deletes).toEqual(['sc'])
        expect(a.library.damaged.size).toBe(0)
        expect((await a.whole('sa')).name).toBe('Renamed Damaged')
        expect(accountName(w, 'sa')).toBe('Renamed Damaged')
        expect(accountName(w, 'sb')).toBe('Song sb')
    })

    it('can be renamed and deleted with nobody signed in', async () => {
        const w = world()
        const a = w.device()
        await a.engine.start()
        await a.add('l1', 'Local')
        await a.add('l2', 'Local Two')
        a.library.damage('l1')
        a.library.damage('l2')
        await a.rename('l1', 'Local Renamed')
        expect(a.library.songsById.get('l1')?.name).toBe('Local Renamed')
        const seen = await a.engine.seen('l2')
        expect(await a.engine.songRemoving('l2', () => a.library.removeSong('l2'), seen)).toBe('removed')
        expect(a.library.songsById.has('l2')).toBe(false)
    })

    it('restored from elsewhere as an edit, is said to wait, and is sent', async () => {
        const w = world()
        const a = await syncedDevice(w, ['sa'])
        const before = {...(await a.whole('sa')), bpm: 160}
        a.library.damage('sa')
        // What "Restore them" does when the Account cannot give it: the copy's song written whole,
        // through sync's road for an edit (syncHooks.written).
        await a.engine.songWritten('sa', () => a.library.writeSong(before), true)
        expect(a.engine.state.songs.get('sa')?.status).toBe('waiting')
        w.later(60_000)
        await a.engine.syncNow()
        expect((w.standIn.song('sa')?.song as SerializedSong & {bpm: number}).bpm).toBe(160)
        expect(a.engine.state.songs.get('sa')?.status).toBe('up-to-date')
    })

    it('is never deleted in the Account, dropped from sync, or removed from the device by a pass that cannot heal it', async () => {
        const w = world()
        const a = await syncedDevice(w, ['sa', 'sb'])
        // A song on its way to the Account that never reached it, damaged: there is nothing to take.
        await a.add('new', 'New')
        await a.engine.songAdded('new', {place: 'account', account: PROFILE.id})
        a.library.damage('sa')
        a.library.damage('new')
        w.unfound.add('sa')
        w.puts.length = 0
        for (let pass = 0; pass < 3; pass++) {
            await a.rename('sb', `Healthy ${pass}`)
            w.later(60_000)
            await a.engine.syncNow()
            expect(a.engine.state.activity.offline).toBe(false)
            expect(accountName(w, 'sb')).toBe(`Healthy ${pass}`)
        }
        expect(w.deletes).toEqual([])
        expect(w.puts).toEqual(['sb', 'sb', 'sb'])
        expect((await a.memory.song('sa'))?.intent).toBe('synced')
        expect((await a.memory.song('new'))?.intent).toBe('synced')
        expect(a.library.damaged).toEqual(new Set(['sa', 'new']))
        expect(w.standIn.song('sa')?.state).toBe('synced')
    })

    it('does not wake a pass at every second for what waits of it', async () => {
        const w = world()
        const a = await syncedDevice(w, ['sa'])
        // On its way to the Account, never sent: its put waits, and cannot go.
        await a.add('new', 'New')
        await a.engine.songAdded('new', {place: 'account', account: PROFILE.id})
        a.library.damage('new')
        w.later(60_000)
        await a.engine.syncNow()
        w.waits.length = 0
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.waits.length).toBeGreaterThan(0)
        expect(Math.min(...w.waits)).toBeGreaterThan(60_000)
        expect(w.puts).not.toContain('new')
    })

    it('is healed from the Account when a person restores it, and not when it cannot be', async () => {
        const w = world()
        const a = await syncedDevice(w, ['sa'])
        await a.add('local', 'Local')
        a.library.damage('sa')
        a.library.damage('local')
        // Not a Synced Song: nothing to take, and the Account does not hold it.
        expect(await a.engine.healFromAccount('local')).toBe('not-in-account')
        // No answer: the Account holds it and cannot be reached; not said as sync being offline.
        w.standIn.setOffline(true)
        expect(await a.engine.healFromAccount('sa')).toBe('unreachable')
        expect(a.engine.state.activity.offline).toBe(false)
        expect(a.library.damaged.has('sa')).toBe(true)
        w.standIn.setOffline(false)
        expect(await a.engine.healFromAccount('sa')).toBe('healed')
        expect(await a.whole('sa')).toEqual(w.standIn.song('sa')!.song)
        // Whole now: nothing to heal, it is whole.
        expect(await a.engine.healFromAccount('sa')).toBe('healed')
    })

    it('is on the device for an editor, which cannot open it, and whose save writes it whole', async () => {
        const w = world()
        const a = await syncedDevice(w, ['sa'])
        const opened = await a.engine.openSong('sa')
        expect(opened).not.toBeNull()
        a.library.damage('sa')
        await expect(a.engine.openSong('sa')).rejects.toMatchObject({name: 'SongDamaged'})
        expect(await a.engine.onDevice('sa')).toBe(true)
        expect(await a.engine.changedSince(opened!.opened)).toBe(false)
        expect(await a.engine.versions('sa')).toBeNull()
        await a.rename('sa', 'Renamed While Open')
        const saved = await a.engine.saveEdited({...opened!.song, bpm: 99}, opened!.opened, name => `${name} (copy)`)
        expect(saved.kind).toBe('saved')
        const now = await a.whole('sa')
        expect(now.name).toBe('Renamed While Open')
        expect((now as SerializedSong & {bpm: number}).bpm).toBe(99)
    })
})

describe('sign-out with a damaged Synced Song', () => {
    it('completes, removes it from the device as any Synced Song, and deletes nothing in the Account', async () => {
        const w = world()
        const a = await syncedDevice(w, ['sa', 'sb'])
        await a.add('local', 'Local')
        a.library.damage('sa')
        // The Account does not give it back before the sign-out: it stays damaged to the end.
        w.standIn.limitCall('songs.get', 3600)
        vi.spyOn(console, 'error').mockImplementation(() => {})
        expect(await a.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(a.library.songsById.has('sa')).toBe(false)
        expect(a.library.songsById.has('sb')).toBe(false)
        expect(a.library.songsById.has('local')).toBe(true)
        expect(w.deletes).toEqual([])
        expect(w.standIn.song('sa')?.state).toBe('synced')
        expect(w.standIn.song('sb')?.state).toBe('synced')
    })
})

describe('over the App\'s own library', () => {
    let device: Device | null = null
    afterEach(() => {
        device?.leave()
        device = null
    })

    it('a song whose notes record was deleted by hand: the pass goes on and heals it; unreachable, nothing is restored and the pass heals it later; a song the Account never had is restored from the copy and sent', async () => {
        device = newDevice()
        const v4 = await buildV4Database(storageNameOf(APP_NAME))
        const {library} = await device.load(() => import('$core/Services/library'))
        const {SongDamaged} = await device.load(() => import('$core/Services/Database/songStorage'))
        const {browserDevice} = await device.load(() => import('$lib/sync/browserDevice'))
        const {listenToLibrary, syncHooks} = await device.load(() => import('$lib/sync/hooks'))
        await library.move.moved()

        let now = 1_700_000_000_000
        const clock: SyncClock = {now: () => now, after: () => () => {}}
        const standIn = musicServiceStandIn(clock)
        standIn.signInAs(PROFILE)
        const engine = new SyncEngine({
            service: standIn.service, memory: inMemorySyncMemory(), device: browserDevice(),
            lock: inTabLock(), songLock: inTabLock(), clock, tabs: inMemoryTabs().channel(),
        })
        const stopListening = listenToLibrary(engine)
        await engine.start()
        const songA = v4.versions.composedV4.id as string
        const songB = v4.versions.composedV5.id as string
        expect((await engine.moveToAccount([songA, songB])).kind).toBe('moved')
        await engine.syncNow()
        now += 1000
        const heldA = standIn.song(songA)!.song!

        await library.db.call(db => db.songNotes.delete(songA))
        await expect(library.songs.get(songA)).rejects.toBeInstanceOf(SongDamaged)
        await syncHooks.written(songB, () => library.songs.patch(songB, song => ({...song, name: 'Healthy Edited B'})), 'details')
        await engine.syncNow()
        expect(engine.state.activity.offline).toBe(false)
        expect(standIn.song(songB)?.song?.name).toBe('Healthy Edited B')
        expect(await library.songs.get(songA)).toEqual({...heldA, id: songA})
        expect(engine.state.songs.get(songA)?.status).toBe('up-to-date')
        expect(standIn.song(songA)?.state).toBe('synced')

        // Damaged again while the Account cannot be reached: the Account holds it, so nothing is
        // restored from the copy (older than the Account's), and the pass heals it once it answers.
        await library.db.call(db => db.songNotes.delete(songA))
        standIn.setOffline(true)
        expect(await syncHooks.fromAccount(songA)).toBe('unreachable')
        await expect(library.songs.get(songA)).rejects.toBeInstanceOf(SongDamaged)
        standIn.setOffline(false)
        now += 60_000
        await engine.syncNow()
        expect(await library.songs.get(songA)).toEqual({...heldA, id: songA})
        expect(engine.state.songs.get(songA)?.status).toBe('up-to-date')

        // A song on its way to the Account that never reached it, damaged: the Account does not
        // hold it, so the restore takes the copy, as an edit, and it is sent.
        const songC = v4.versions.recordedV4.id as string
        standIn.setOffline(true)
        expect((await engine.moveToAccount([songC])).kind).toBe('moved')
        expect(standIn.song(songC)).toBeNull()
        await library.db.call(db => db.songNotes.delete(songC))
        expect(await syncHooks.fromAccount(songC)).toBe('not-in-account')
        let answer: unknown = null
        await syncHooks.written(songC, async () => { answer = await library.copy.restoreDamaged(songC) }, 'content')
        expect(answer).toEqual({restored: true, id: songC, what: 'notes'})
        expect(engine.state.songs.get(songC)?.status).toBe('waiting')
        standIn.setOffline(false)
        now += 60 * 60_000
        await engine.syncNow()
        expect(standIn.song(songC)?.song).toEqual(songAsSent((await library.songs.get(songC))!))
        expect(engine.state.songs.get(songC)?.status).toBe('up-to-date')
        stopListening()
        engine.stop()
        await library.settled()
    })
})
