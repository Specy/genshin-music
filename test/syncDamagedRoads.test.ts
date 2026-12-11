// Every way into the sync engine, for a DAMAGED song (its notes gone: the device answers a
// DamagedSong). One describe per way in, in the order of the table at the top of the damaged
// songs' section of src/lib/sync/engine.ts. The faults the second and third reviews of 2026-12-10
// proved (second: findings 2, 3, 4, 6, 7, 8 and 12; third: findings 3, 5 and 10) are tests here,
// asserting what is right. (A song the update of the storage skipped never reaches sync: sync
// does not start while one waits, src/lib/music/start.ts and test/appStart.test.ts.)
//
// The rules: a damaged song has no notes here, so nothing the person does to it is sent as its
// content, and nothing removes the Account's copy while this device cannot give the song whole; the
// conflict rules hold for it as for any song.
import {afterEach, describe, expect, it} from 'vite-plus/test'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory, type SyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import type {MusicService, ServiceError} from '../src/lib/sync/service'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {buildComposedSong} from './builders'
import {listenToLibrary, syncHooks} from '../src/lib/sync/hooks'
import {music} from '$lib/music/switch.svelte'
import type {MusicAppService} from '$lib/music/service'

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}
type Bpm = SerializedSong & {bpm: number}

function world() {
    let now = 1_700_000_000_000
    const waits: number[] = []
    const clock: SyncClock = {now: () => now, after: ms => { waits.push(ms); return () => {} }}
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    const sent: string[] = []
    let gets = 0
    let getError: ServiceError | null = null
    let held: (() => void) | null = null
    let holdNext = false
    const service: MusicService = {
        ...standIn.service,
        songs: {
            ...standIn.service.songs,
            put: input => { sent.push(`put ${input.id}`); return standIn.service.songs.put(input) },
            delete: input => { sent.push(`delete ${input.id}`); return standIn.service.songs.delete(input) },
            makeLocal: input => { sent.push(`makeLocal ${input.id}`); return standIn.service.songs.makeLocal(input) },
            get: async input => {
                gets++
                if (getError !== null) return {ok: false, error: getError} as never
                const answer = await standIn.service.songs.get(input)
                if (!holdNext) return answer
                holdNext = false
                return new Promise(resolve => { held = () => resolve(answer) })
            },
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
            async add(id: string, bpm = 120) {
                await library.writeSong({...buildComposedSong().serialize(), id, name: `Song ${id}`, bpm, folderId: null})
            },
            whole: async (id: string) => (await library.song(id)) as Bpm,
            /** An edit saved here, through sync's road for a write. */
            async edit(id: string, bpm: number) {
                const song = (await library.song(id)) as SerializedSong
                await engine.songWritten(id, () => library.writeSong({...song, bpm}), true)
            },
        }
    }
    /** A device signed in with the Synced Songs `ids`, each in the Account and up to date. */
    async function synced(...ids: string[]) {
        const a = device()
        await a.engine.start()
        for (const id of ids) await a.add(id)
        expect((await a.engine.moveToAccount(ids)).kind).toBe('moved')
        await a.engine.syncNow()
        now += 1000
        sent.length = 0
        return a
    }
    return {
        standIn, sent, waits, device, synced,
        later: (ms: number) => { now += ms },
        get gets() { return gets },
        failGets(error: ServiceError | null) { getError = error },
        holdNextGet() { holdNext = true },
        releaseGet() { held?.(); held = null },
        bpmInAccount: (id: string) => (w => (w?.song as Bpm | undefined)?.bpm)(standIn.song(id)),
    }
}

const copyName = (name: string) => `${name} (copy)`

describe('open (openSong), onDevice, changedSince', () => {
    it('damaged: on the device, opening it says it is damaged, and an editor holding it keeps what it holds', async () => {
        const w = world()
        const a = await w.synced('d')
        const opened = (await a.engine.openSong('d'))!
        a.library.damage('d')
        await expect(a.engine.openSong('d')).rejects.toMatchObject({name: 'SongDamaged'})
        expect(await a.engine.onDevice('d')).toBe(true)
        expect(await a.engine.changedSince(opened.opened)).toBe(false)
    })
})

describe('save from an editor (saveEdited)', () => {
    // Review 2, finding 3.
    it('damaged, with a version taken from the Account since it was opened: the save is kept apart as its own song, and the Account keeps the newer version', async () => {
        const w = world()
        const a = await w.synced('d')
        const b = w.device()
        await b.engine.start()
        await b.engine.syncNow()
        const opened = (await a.engine.openSong('d'))!
        await b.edit('d', 200)
        w.later(60_000)
        await b.engine.syncNow()
        await a.engine.syncNow()
        expect((await a.whole('d')).bpm).toBe(200)
        a.library.damage('d')
        const saved = await a.engine.saveEdited({...opened.song, bpm: 130}, opened.opened, copyName)
        expect(saved).toMatchObject({kind: 'copied', why: 'changed'})
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.standIn.song('d')?.version).toBe(2)
        expect(w.bpmInAccount('d')).toBe(200)
        // The damaged song is healed from the newer version; the save is a song of its own here.
        expect((await a.whole('d')).bpm).toBe(200)
        expect(a.library.damaged.has('d')).toBe(false)
        const copy = (saved as {copy: string}).copy
        expect((await a.whole(copy)).bpm).toBe(130)
    })

    it('damaged, nothing written since it was opened: the save is written whole, ends the damage and is sent', async () => {
        const w = world()
        const a = await w.synced('d')
        const opened = (await a.engine.openSong('d'))!
        a.library.damage('d')
        const saved = await a.engine.saveEdited({...opened.song, bpm: 99}, opened.opened, copyName)
        expect(saved.kind).toBe('saved')
        expect(a.library.damaged.has('d')).toBe(false)
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.bpmInAccount('d')).toBe(99)
    })
})

describe('song written: an edit, a rename, a folder (songWritten, songRemembering)', () => {
    it('damaged: noted and waiting, sent once it is whole', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        await a.engine.songWritten('d', () => a.library.patchSong('d', song => ({...song, name: 'Renamed'})), false)
        expect(a.engine.state.songs.get('d')?.status).toBe('waiting')
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.standIn.song('d')?.song?.name).toBe('Renamed')
    })
})

describe('folder change and replace (seen, replaceUnchanged)', () => {
    it('damaged: as any song', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        const seenD = await a.engine.seen('d')
        expect(seenD.mark).not.toBeNull()
        expect(await a.engine.replaceUnchanged('d', seenD, () => a.library.patchSong('d', song => ({...song, folderId: 'f'})), false)).not.toBeNull()
    })
})

describe('remove (songRemoving)', () => {
    // Review 2, finding 7.
    it('damaged, deleted while a heal fetches it: the deletion stands, the song does not come back', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        w.holdNextGet()
        const healing = a.engine.healFromAccount('d')
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(await a.engine.songRemoving('d', () => a.library.removeSong('d'))).toBe('removed')
        w.releaseGet()
        await healing
        expect(await a.library.song('d')).toBeNull()
        expect((await a.memory.song('d'))?.intent).toBe('deleted')
        w.later(60_000)
        await a.engine.syncNow()
        expect(await a.library.song('d')).toBeNull()
        expect(w.sent).toContain('delete d')
        expect(w.standIn.song('d')?.state).toBe('deleted')
    })
})

describe('clear every song (songsCleared)', () => {
    // Review 2, finding 12.
    it('forgets which songs were read damaged, so an edit of a song written again under the id is sent at its usual time', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        // Asked for in vain: not woken for again while it is read damaged.
        w.failGets({code: 'SONG_NOT_FOUND'})
        w.later(60_000)
        await a.engine.syncNow()
        w.failGets(null)
        await a.engine.songsCleared(async () => { a.library.songsById.clear() })
        await a.add('d')
        w.waits.length = 0
        await a.engine.songWritten('d', () => a.library.patchSong('d', song => ({...song, name: 'Again'})), false)
        // Within the gap after its last send (SEND_GAP_MS, 5 minutes), not the 30-minute read.
        expect(w.waits.length).toBeGreaterThan(0)
        expect(Math.max(...w.waits)).toBeLessThanOrEqual(5 * 60_000)
    })
})

describe('move to the Account (moveToAccount)', () => {
    it('damaged, never in the Account: recorded, and its first put waits until it is whole', async () => {
        const w = world()
        const a = w.device()
        await a.engine.start()
        await a.add('d')
        a.library.damage('d')
        const outcome = await a.engine.moveToAccount(['d'])
        expect(outcome).toMatchObject({kind: 'moved', songs: ['d'], waiting: ['d']})
        expect(w.sent).toEqual([])
    })
})

describe('move to this device (moveToDevice)', () => {
    // Review 2, finding 2.
    it('damaged: healed from the Account first, then moved; makeLocal is never sent while it is damaged', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        const outcome = await a.engine.moveToDevice(['d'])
        expect(outcome).toMatchObject({kind: 'moved', done: ['d']})
        expect(a.library.damaged.has('d')).toBe(false)
        expect((await a.whole('d')).bpm).toBe(120)
        expect(w.sent).toEqual(['makeLocal d'])
    })

    it.each([
        ['no answer', {code: 'NO_ANSWER'}],
        ['a limit', {code: 'RATE_LIMITED', retryAfterSeconds: 120}],
    ] as const)('damaged, the Account out of reach (%s): refused as "try again", and nothing changes', async (_why, error) => {
        const w = world()
        const a = await w.synced('d')
        const before = await a.memory.song('d')
        a.library.damage('d')
        w.failGets(error)
        expect(await a.engine.moveToDevice(['d'])).toEqual({kind: 'song-changed', songs: ['d']})
        expect(await a.memory.song('d')).toEqual(before)
        expect(w.sent).toEqual([])
        expect(w.standIn.song('d')?.state).toBe('synced')
    })

    it('damaged after the move was recorded and before it was sent: healed first, then sent', async () => {
        const w = world()
        const a = await w.synced('d')
        w.standIn.setOffline(true)
        expect((await a.engine.moveToDevice(['d'])).kind).toBe('moved')
        expect((await a.memory.song('d'))?.intent).toBe('local')
        a.library.damage('d')
        // The Account cannot give it: the move waits, sending nothing.
        w.standIn.setOffline(false)
        w.failGets({code: 'NO_ANSWER'})
        w.later(10 * 60_000)
        await a.engine.syncNow()
        expect(w.sent).toEqual([])
        expect((await a.memory.song('d'))?.intent).toBe('local')
        w.failGets(null)
        w.later(10 * 60_000)
        await a.engine.syncNow()
        expect(a.library.damaged.has('d')).toBe(false)
        expect(w.sent).toEqual(['makeLocal d'])
        expect(await a.memory.song('d')).toBeUndefined()
    })
})

describe('pick in a conflict (resolveConflict) and versions', () => {
    /** A song changed here and on another device, damaged here once the person was shown both. */
    async function conflicted() {
        const w = world()
        const a = await w.synced('c')
        const b = w.device()
        await b.engine.start()
        await b.engine.syncNow()
        w.standIn.setOffline(true)
        await a.edit('c', 111)
        w.standIn.setOffline(false)
        await b.edit('c', 222)
        w.later(60_000)
        await b.engine.syncNow()
        await a.engine.syncNow()
        const versions = (await a.engine.versions('c'))!
        expect(versions).not.toBeNull()
        const question = {account: versions.account, held: versions.held.version, edit: versions.edit}
        a.library.damage('c')
        expect(await a.engine.versions('c')).toBeNull()
        return {w, a, question}
    }

    // Review 2, finding 6.
    it('damaged: "this device" and "both" cannot be honoured: "changed", nothing done', async () => {
        const {a, question} = await conflicted()
        for (const choice of ['device', 'both'] as const) {
            expect(await a.engine.resolveConflict('c', choice, copyName, question)).toEqual({kind: 'changed'})
            expect(a.engine.state.songs.get('c')?.status).toBe('changed-elsewhere')
        }
        expect(a.library.songsById.size).toBe(1)
        expect(a.library.damaged.has('c')).toBe(true)
    })

    it('damaged: "the Account\'s" is taken, and ends the damage', async () => {
        const {a, question} = await conflicted()
        expect(await a.engine.resolveConflict('c', 'account', copyName, question)).toEqual({kind: 'resolved'})
        expect((await a.whole('c')).bpm).toBe(222)
        expect(a.library.damaged.has('c')).toBe(false)
    })
})

describe('a version arriving from the Account, read by a pass (receive)', () => {
    // Review 2, finding 4.
    it('damaged with an edit lost, and a newer version renamed elsewhere: taken whole, its name and folder included, and nothing sent', async () => {
        const w = world()
        const a = await w.synced('d')
        const b = w.device()
        await b.engine.start()
        await b.engine.syncNow()
        w.standIn.setOffline(true)
        await a.edit('d', 155)
        a.library.damage('d')
        w.standIn.setOffline(false)
        await b.engine.songWritten('d', () => b.library.patchSong('d', song => ({...song, name: 'Renamed On B', folderId: 'f1'})), false)
        w.later(60_000)
        await b.engine.syncNow()
        w.sent.length = 0
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.sent).toEqual([])
        expect(w.standIn.song('d')?.version).toBe(2)
        expect(await a.whole('d')).toMatchObject({name: 'Renamed On B', folderId: 'f1'})
        expect(a.engine.state.songs.get('d')?.status).toBe('up-to-date')
    })
})

describe('the pass sends (sendSong)', () => {
    it('damaged and never in the Account: waits; damaged and deleted here: the deletion is sent', async () => {
        const w = world()
        const a = await w.synced('del')
        await a.add('new')
        w.standIn.setOffline(true)
        await a.engine.moveToAccount(['new'])
        w.standIn.setOffline(false)
        a.library.damage('new')
        a.library.damage('del')
        expect(await a.engine.songRemoving('del', () => a.library.removeSong('del'))).toBe('removed')
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.sent).toEqual(['delete del'])
        expect((await a.memory.song('new'))?.version).toBe(0)
    })
})

describe('heal on demand (healFromAccount)', () => {
    // Review 2, finding 8.
    it('a limit is noted as a pass notes it, and the service is not asked again while it said to wait', async () => {
        const w = world()
        const a = await w.synced('d', 'e')
        a.library.damage('d')
        a.library.damage('e')
        w.failGets({code: 'RATE_LIMITED', retryAfterSeconds: 120})
        expect(await a.engine.healFromAccount('d')).toBe('unreachable')
        expect(a.engine.state.activity.limited).toBe(true)
        expect(a.engine.state.activity.retryAt).not.toBeNull()
        const asked = w.gets
        expect(await a.engine.healFromAccount('e')).toBe('unreachable')
        expect(w.gets).toBe(asked)
    })

    it('a sign-in ended is noted as a pass notes it, and the song is still the Account\'s: unreachable', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        w.failGets({code: 'SIGNED_OUT'})
        expect(await a.engine.healFromAccount('d')).toBe('unreachable')
        expect(a.engine.state.session.kind).toBe('ended')
        w.failGets(null)
        expect(await a.engine.healFromAccount('d')).toBe('unreachable')
    })

    it('a song the Account never had, or no longer has: not in the account', async () => {
        const w = world()
        const a = await w.synced('d')
        await a.add('local')
        a.library.damage('local')
        a.library.damage('d')
        expect(await a.engine.healFromAccount('local')).toBe('not-in-account')
        w.failGets({code: 'SONG_NOT_FOUND'})
        expect(await a.engine.healFromAccount('d')).toBe('not-in-account')
    })
})

describe('when the engine wakes for a pass (schedule)', () => {
    // Review 2, finding 12.
    it('damaged, the Account holding it: woken for soon; once the Account said it has none, not again', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        w.waits.length = 0
        await a.engine.songWritten('d', () => a.library.patchSong('d', song => ({...song, name: 'New'})), false)
        expect(w.waits.length).toBeGreaterThan(0)
        expect(Math.max(...w.waits)).toBeLessThanOrEqual(10_000)
        w.failGets({code: 'SONG_NOT_FOUND'})
        w.later(60_000)
        await a.engine.syncNow()
        expect(a.library.damaged.has('d')).toBe(true)
        w.waits.length = 0
        w.later(60_000)
        await a.engine.syncNow()
        expect(Math.min(...w.waits)).toBeGreaterThan(60_000)
    })
})

describe('sign-in and sign-out (signOut, refreshSignIn)', () => {
    // Review 2, finding 12.
    it('damaged: removed as any Synced Song, nothing deleted in the Account; the songs read damaged are forgotten, so a song added again under the id is woken for soon', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        w.standIn.limitCall('songs.get', 3600)
        expect(await a.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(a.library.songsById.has('d')).toBe(false)
        expect(w.standIn.song('d')?.state).toBe('synced')
        w.standIn.limitCall('songs.get', 0)
        w.standIn.signInAs(PROFILE)
        await a.engine.refreshSignIn()
        await a.add('d')
        w.waits.length = 0
        await a.engine.songAdded('d', {place: 'account', account: PROFILE.id})
        expect(w.waits.length).toBeGreaterThan(0)
        expect(Math.max(...w.waits)).toBeLessThanOrEqual(10_000)
    })
})

describe('move to this device (moveToDevice), what is checked first', () => {
    // Review 3, finding 10: a sign-in ended is "cannot be reached"; nothing changes.
    it('damaged, the sign-in ended: refused as "try again", nothing healed, nothing changes', async () => {
        const w = world()
        const a = await w.synced('d')
        w.standIn.endSignIn()
        w.later(60_000)
        await a.engine.syncNow()
        expect(a.engine.state.session.kind).toBe('ended')
        const before = await a.memory.song('d')
        a.library.damage('d')
        const asked = w.gets
        expect(await a.engine.moveToDevice(['d'])).toEqual({kind: 'song-changed', songs: ['d']})
        expect(await a.memory.song('d')).toEqual(before)
        expect(w.gets).toBe(asked)
        expect(a.library.damaged.has('d')).toBe(true)
        expect(w.sent).toEqual([])
    })

    // Review 3, finding 10: a version to pick is asked for first, and the heal does not wipe it.
    it('damaged, changed on another device too: the person picks first, and nothing is healed or changed', async () => {
        const w = world()
        const a = await w.synced('c')
        const b = w.device()
        await b.engine.start()
        await b.engine.syncNow()
        w.standIn.setOffline(true)
        await a.edit('c', 111)
        w.standIn.setOffline(false)
        await b.edit('c', 222)
        w.later(60_000)
        await b.engine.syncNow()
        await a.engine.syncNow()
        a.library.damage('c')
        const before = await a.memory.song('c')
        expect(before?.other).not.toBeNull()
        const asked = w.gets
        expect(await a.engine.moveToDevice(['c'])).toEqual({kind: 'choose-first', songs: ['c']})
        expect(w.gets).toBe(asked)
        expect(await a.memory.song('c')).toEqual(before)
        expect(a.library.damaged.has('c')).toBe(true)
    })

    it('damaged, asked about as it was before an edit since: "changed", nothing healed', async () => {
        const w = world()
        const a = await w.synced('d')
        const ask = await a.engine.askToDevice(['d'])
        if (ask.kind !== 'ask') throw new Error(ask.kind)
        await a.edit('d', 99)
        a.library.damage('d')
        const asked = w.gets
        expect(await a.engine.moveToDevice(['d'], ask.question)).toEqual({kind: 'song-changed', songs: ['d']})
        expect(w.gets).toBe(asked)
        expect((await a.memory.song('d'))?.intent).toBe('synced')
    })
})

describe('the pass\'s folders (leaveEmptiedFolders)', () => {
    // Review 3, finding 3, made general: a Synced Song missing here (a library wiped, sync's memory
    // kept) is fetched again, and its folder is not read as emptied meanwhile.
    it('a Synced Song missing from the device: its synced folder is not taken off the Account, and another device keeps the song in it', async () => {
        const w = world()
        const a = await w.synced('s', 'other')
        await a.library.writeFolder({id: 'folder-1', name: 'Favourites', sortOrder: 'date-created'})
        const song = (await a.library.song('s')) as SerializedSong
        await a.engine.songWritten('s', () => a.library.writeSong({...song, folderId: 'folder-1'}), true)
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.standIn.folder('folder-1')?.removed).toBe(false)
        const b = w.device()
        await b.engine.start()
        await b.engine.syncNow()
        expect((await b.library.song('s'))?.folderId).toBe('folder-1')

        // The song gone from the library under sync, its memory kept.
        a.library.songsById.delete('s')
        w.sent.length = 0
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.standIn.folder('folder-1')?.removed).toBe(false)
        expect((await a.library.song('s'))?.folderId).toBe('folder-1')
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.standIn.folder('folder-1')?.removed).toBe(false)
        w.later(60_000)
        await b.engine.syncNow()
        expect(b.library.foldersById.has('folder-1')).toBe(true)
        expect((await b.library.song('s'))?.folderId).toBe('folder-1')
    })
})

describe('a restore asking the Account while sync is not running (syncHooks.fromAccount)', () => {
    afterEach(() => {
        music.service = null
    })

    // Review 3, finding 5: the copy, older, was restored over a song the Account may hold newer.
    it('with accounts on (sync may start, waits, or failed to start): unreachable; with them off: not in the account', async () => {
        const stop = listenToLibrary({} as never)
        stop()
        music.service = {} as MusicAppService
        expect(await syncHooks.fromAccount('d')).toBe('unreachable')
        music.service = null
        expect(await syncHooks.fromAccount('d')).toBe('not-in-account')
    })
})
