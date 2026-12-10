// Sync and a song the update of the App's storage SKIPPED (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, tasks 2.3 and 2.6): not on the device yet, in
// the copy of the songs from before the update until the person restores it. The device answers it
// as a SkippedSong (src/lib/sync/device.ts); here the in-memory device plays one (`skip`). A Synced
// Song with something waiting to be sent is held as it is; a song simply gone from the device (a
// library wiped while sync's memory was kept) comes back from the Account as before.
// test/storageSyncSkipped.test.ts has the same over the App's own library.
import {describe, expect, it} from 'vite-plus/test'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice, isSkipped} from '../src/lib/sync/device'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {buildComposedSong} from './builders'

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}

function world() {
    let now = 1_700_000_000_000
    const waits: number[] = []
    const clock: SyncClock = {now: () => now, after: ms => { waits.push(ms); return () => {} }}
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    const library = inMemoryDevice()
    const memory = inMemorySyncMemory()
    const engine = new SyncEngine({
        service: standIn.service, memory, device: library, lock: inTabLock(), songLock: inTabLock(), clock,
        tabs: inMemoryTabs().channel(),
    })
    return {
        standIn, library, memory, engine, waits,
        later: (ms: number) => { now += ms },
        async add(id: string) {
            await library.writeSong({...buildComposedSong().serialize(), id, name: `Song ${id}`, folderId: null})
        },
        /** An edit saved here, through sync's road for a write, and not sent. */
        async edit(id: string, bpm: number) {
            const song = (await library.song(id)) as SerializedSong
            await engine.songWritten(id, () => library.writeSong({...song, bpm}), true)
        },
        bpmInAccount: (id: string) => (standIn.song(id)?.song as (SerializedSong & {bpm: number}) | undefined)?.bpm,
    }
}

/** Calls made to the Account that write in it. */
const writes = (calls: readonly string[]) => calls.filter(call => /^songs\.(put|delete|makeLocal)$/.test(call))

describe('a skipped Synced Song', () => {
    it('with an edit waiting is held while a song wiped from the library comes back from the Account as before', async () => {
        const w = world()
        await w.engine.start()
        for (const id of ['gone', 'held']) await w.add(id)
        expect((await w.engine.moveToAccount(['gone', 'held'])).kind).toBe('moved')
        await w.engine.syncNow()
        const sentBpm = w.bpmInAccount('held')
        await w.edit('gone', 61)
        await w.edit('held', 62)
        // The library wiped under sync (sync's memory kept), and one song the update skipped.
        w.library.songsById.delete('gone')
        w.library.skip('held')
        expect(isSkipped(await w.library.song('held'))).toBe(true)
        w.later(60_000)
        const from = w.standIn.calls.length
        await w.engine.syncNow()
        expect(writes(w.standIn.calls.slice(from))).toEqual([])
        // As today: the song gone from the device is fetched from the Account, its edit with it gone.
        expect(w.library.songsById.get('gone')).toEqual(w.standIn.song('gone')!.song)
        expect(await w.memory.song('gone')).toMatchObject({changed: false})
        // Held: not fetched, its edit still waiting.
        expect(w.library.songsById.has('held')).toBe(false)
        expect(await w.memory.song('held')).toMatchObject({intent: 'synced', changed: true})
        expect(w.engine.state.songs.get('held')?.status).toBe('waiting')
        expect(w.bpmInAccount('held')).toBe(sentBpm)

        expect(w.library.restoreSkipped('held')).toBe(true)
        await w.engine.songRestored('held')
        w.later(60_000)
        const restoredFrom = w.standIn.calls.length
        await w.engine.syncNow()
        expect(writes(w.standIn.calls.slice(restoredFrom))).toEqual(['songs.put'])
        expect(w.bpmInAccount('held')).toBe(62)
        expect(w.engine.state.songs.get('held')?.status).toBe('up-to-date')
    })

    it('with nothing waiting is taken from the Account under its id, as a song not on the device', async () => {
        const w = world()
        await w.engine.start()
        await w.add('s')
        expect((await w.engine.moveToAccount(['s'])).kind).toBe('moved')
        await w.engine.syncNow()
        w.library.skip('s')
        w.later(60_000)
        await w.engine.syncNow()
        expect(w.library.songsById.get('s')).toEqual(w.standIn.song('s')!.song)
        expect(w.engine.state.songs.get('s')?.status).toBe('up-to-date')
    })

    it('held does not wake a pass at every second', async () => {
        const w = world()
        await w.engine.start()
        await w.add('s')
        expect((await w.engine.moveToAccount(['s'])).kind).toBe('moved')
        await w.engine.syncNow()
        await w.edit('s', 70)
        w.library.skip('s')
        w.later(60_000)
        await w.engine.syncNow()
        w.waits.length = 0
        w.later(60_000)
        await w.engine.syncNow()
        expect(w.waits.length).toBeGreaterThan(0)
        expect(Math.min(...w.waits)).toBeGreaterThan(60_000)
    })
})
