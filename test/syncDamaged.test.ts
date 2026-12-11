// Sync and a DAMAGED song: one whose details are stored and whose notes are missing or can no
// longer be read (the App's storage rejects a read of it with SongDamaged, which the device answers
// as a DamagedSong, src/lib/sync/device.ts). The rule, in the "Damaged songs" section of
// src/lib/sync/engine.ts (plan docs/superpowers/plans/2026-12-11-local-song-storage-cuts.md, cut 2):
// a damaged song is on the device and has nothing to send. One case for each thing that follows from
// it, with the in-memory device (inMemoryDevice().damage), then over the App's own library with a
// notes record the browser can no longer read (test/unreadableRecord.ts).
//
// What the Account must never see, in every case: a deletion because a song is damaged, and an
// upload from a damaged song.
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory, type SyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import type {MusicService} from '../src/lib/sync/service'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {storageNameOf} from '$lib/music/demoChoice'
import {APP_NAME} from '$core/legacyConfig'
import {buildComposedSong} from './builders'
import {buildV4Database} from './storageV4Fixture'
import {newDevice, type Device} from './appDevice'
import {unreadableRecords} from './unreadableRecord'

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}
type Bpm = SerializedSong & {bpm: number}

function world() {
    let now = 1_700_000_000_000
    /** Every wait the engines asked their clock for, in order. */
    const waits: number[] = []
    const clock: SyncClock = {now: () => now, after: ms => { waits.push(ms); return () => {} }}
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    /** Every song call sent to the Account, through any device's service: `put d`, `get d`, ... */
    const sent: string[] = []
    /** Songs the Account answers it does not hold when asked for them, as after a removal. */
    const unfound = new Set<string>()
    /** Songs the Account answers with a file that is no song. */
    const garbled = new Set<string>()
    const service: MusicService = {
        ...standIn.service,
        songs: {
            ...standIn.service.songs,
            put: input => { sent.push(`put ${input.id}`); return standIn.service.songs.put(input) },
            delete: input => { sent.push(`delete ${input.id}`); return standIn.service.songs.delete(input) },
            makeLocal: input => { sent.push(`makeLocal ${input.id}`); return standIn.service.songs.makeLocal(input) },
            get: async input => {
                sent.push(`get ${input.id}`)
                if (unfound.has(input.id)) return {ok: false, error: {code: 'SONG_NOT_FOUND'}}
                const answer = await standIn.service.songs.get(input)
                if (!answer.ok || !garbled.has(input.id)) return answer
                return {...answer, value: {...answer.value, file: new Blob([new Uint8Array([1, 2, 3])])}} as typeof answer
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
            /** A rename as the Songs Panel makes it: a patch, through sync's road for a write. */
            rename(id: string, name: string) {
                return engine.songWritten(id, () => library.patchSong(id, song => ({...song, name})), false)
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
        for (const id of ids) expect(a.engine.state.songs.get(id)?.status, id).toBe('up-to-date')
        now += 1000
        sent.length = 0
        return a
    }
    /** The calls sent about the song `id`. */
    const about = (id: string) => sent.filter(call => call.endsWith(` ${id}`))
    return {standIn, service, clock, sent, unfound, garbled, about, waits, device, synced, later: (ms: number) => { now += ms }}
}

const copyName = (name: string) => `${name} (copy)`

describe('a damaged song is on the device and has nothing to send', () => {
    it('is never read as a song that is gone: nothing is deleted or forgotten for it, and the other songs go on', async () => {
        const w = world()
        const a = await w.synced('d', 'ok')
        // On its way to the Account and never sent: still nothing to forget.
        await a.add('new')
        w.standIn.setOffline(true)
        await a.engine.moveToAccount(['new'])
        w.standIn.setOffline(false)
        a.library.damage('d')
        a.library.damage('new')
        for (let pass = 0; pass < 3; pass++) {
            await a.rename('ok', `Healthy ${pass}`)
            w.later(60 * 60_000)
            await a.engine.syncNow()
            expect(a.engine.state.activity.offline).toBe(false)
            expect(w.standIn.song('ok')?.song?.name).toBe(`Healthy ${pass}`)
        }
        expect(w.sent).toEqual(['put ok', 'put ok', 'put ok'])
        expect(await a.memory.song('d')).toMatchObject({intent: 'synced', version: 1})
        expect(await a.memory.song('new')).toMatchObject({intent: 'synced', version: 0})
        expect(a.library.damaged).toEqual(new Set(['d', 'new']))
        expect(w.standIn.song('d')?.state).toBe('synced')
    })

    it('sends nothing of what is recorded for it (an edit, a rename) and fetches nothing for it, while what the person deletes goes', async () => {
        const w = world()
        const a = await w.synced('d', 'gone')
        for (const id of ['d', 'gone']) a.library.damage(id)
        await a.rename('d', 'Renamed While Damaged')
        expect(a.library.songsById.get('d')?.name).toBe('Renamed While Damaged')
        expect(a.engine.state.songs.get('d')?.status).toBe('waiting')
        // A damaged song removed by the person is no longer on the device: its deletion is theirs.
        expect(await a.engine.songRemoving('gone', () => a.library.removeSong('gone'))).toBe('removed')
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.about('d')).toEqual([])
        expect(w.about('gone')).toEqual(['delete gone'])
        expect(w.standIn.song('d')?.song?.name).toBe('Song d')
    })

    it('does not wake a pass for what waits of it', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        await a.rename('d', 'Renamed')
        w.later(60_000)
        await a.engine.syncNow()
        w.waits.length = 0
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.waits.length).toBeGreaterThan(0)
        expect(Math.min(...w.waits)).toBeGreaterThan(60_000)
        expect(w.about('d')).toEqual([])
    })

    it('takes a version a pass receives anyway, written whole over it, which ends the damage; a name given while it was damaged is not kept', async () => {
        const w = world()
        const a = await w.synced('d')
        const b = w.device()
        await b.engine.start()
        await b.engine.syncNow()
        a.library.damage('d')
        await a.rename('d', 'Renamed Here While Damaged')
        await b.edit('d', 200)
        w.later(60_000)
        await b.engine.syncNow()
        w.sent.length = 0
        w.later(60_000)
        await a.engine.syncNow()
        expect(a.library.damaged.has('d')).toBe(false)
        expect(await a.whole('d')).toEqual(await b.whole('d'))
        expect((await a.whole('d')).name).toBe('Song d')
        expect(a.engine.state.songs.get('d')?.status).toBe('up-to-date')
        expect(w.sent).toEqual(['get d'])
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.about('d').filter(call => !call.startsWith('get'))).toEqual([])
    })

    it('cannot be opened: openSong rejects with the storage\'s SongDamaged, and versions answers nothing to pick between', async () => {
        const w = world()
        const a = await w.synced('d')
        const opened = (await a.engine.openSong('d'))!
        a.library.damage('d')
        await expect(a.engine.openSong('d')).rejects.toMatchObject({name: 'SongDamaged'})
        expect(await a.engine.onDevice('d')).toBe(true)
        expect(await a.engine.changedSince(opened.opened)).toBe(false)
        expect(await a.engine.versions('d')).toBeNull()
    })

    it('an editor\'s save over it, opened before the damage, goes to a new song, and the damaged song is left as it is', async () => {
        const w = world()
        const a = await w.synced('d')
        const opened = (await a.engine.openSong('d'))!
        a.library.damage('d')
        const saved = await a.engine.saveEdited({...opened.song, bpm: 99}, opened.opened, copyName)
        expect(saved).toMatchObject({kind: 'copied', why: 'changed', name: 'Song d (copy)'})
        const copy = (saved as {copy: string}).copy
        expect((await a.whole(copy)).bpm).toBe(99)
        expect(a.library.damaged.has('d')).toBe(true)
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.about('d')).toEqual([])
    })

    it('in a conflict: only the Account\'s version can be taken, which ends the damage', async () => {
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
        const question = {account: versions.account, held: versions.held.version, edit: versions.edit}
        a.library.damage('c')
        for (const choice of ['device', 'both'] as const) {
            expect(await a.engine.resolveConflict('c', choice, copyName, question)).toEqual({kind: 'changed'})
            expect(a.engine.state.songs.get('c')?.status).toBe('changed-elsewhere')
        }
        expect(a.library.songsById.size).toBe(1)
        expect(await a.engine.resolveConflict('c', 'account', copyName, question)).toEqual({kind: 'resolved'})
        expect((await a.whole('c')).bpm).toBe(222)
        expect(a.library.damaged.has('c')).toBe(false)
    })

    it('leaves with a sign-out as any Synced Song, and nothing is deleted in the Account', async () => {
        const w = world()
        const a = await w.synced('d', 'ok')
        await a.add('local')
        a.library.damage('d')
        vi.spyOn(console, 'error').mockImplementation(() => {})
        expect(await a.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect([...a.library.songsById.keys()]).toEqual(['local'])
        expect(w.sent.filter(call => call.startsWith('delete') || call.startsWith('put'))).toEqual([])
        expect(w.standIn.song('d')?.state).toBe('synced')
        expect(w.standIn.song('ok')?.state).toBe('synced')
    })

    // Review of the cuts' review, finding 4: the folder passes read a damaged song's details, which
    // say the folder it was moved to, while the song itself sends nothing. Its old folder was taken
    // off the Account, the Account's song still named it, and the devices disagreed for good.
    it('moved to another folder and damaged before the move was sent: its folder stays in the Account, and once it is fetched again both devices hold it in the same folder', async () => {
        const w = world()
        const a = await w.synced('s', 'other')
        await a.library.writeFolder({id: 'folder-f', name: 'Favourites', sortOrder: 'date-created'})
        const file = async (on: typeof a, folderId: string) => {
            const song = (await on.library.song('s')) as SerializedSong
            await on.engine.songWritten('s', () => on.library.writeSong({...song, folderId}), true)
        }
        await file(a, 'folder-f')
        await a.engine.syncNow()
        const b = w.device()
        await b.engine.start()
        await b.engine.syncNow()
        expect((await b.library.song('s'))?.folderId).toBe('folder-f')

        // Moved to a new folder, and damaged before the move was sent.
        await a.library.writeFolder({id: 'folder-g', name: 'Later', sortOrder: 'date-created'})
        await file(a, 'folder-g')
        a.library.damage('s')
        w.sent.length = 0
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.standIn.folder('folder-f')?.removed).toBe(false)
        expect(w.standIn.song('s')?.song?.folderId).toBe('folder-f')
        expect(w.about('s')).toEqual([])
        w.later(60_000)
        await b.engine.syncNow()
        expect((await b.library.song('s'))?.folderId).toBe('folder-f')

        // Whole again from the Account: the move made while it was damaged is lost with the damage.
        expect(await a.engine.fetchAgain('s')).toBe('whole')
        for (let round = 0; round < 2; round++) {
            w.later(60 * 60_000)
            await a.engine.syncNow()
            await b.engine.syncNow()
        }
        expect((await a.library.song('s'))?.folderId).toBe('folder-f')
        expect((await b.library.song('s'))?.folderId).toBe('folder-f')
        expect(w.standIn.folder('folder-f')?.removed).toBe(false)
        expect(b.library.foldersById.has('folder-f')).toBe(true)
        expect(a.engine.state.songs.get('s')?.status).toBe('up-to-date')
        expect(b.engine.state.songs.get('s')?.status).toBe('up-to-date')
    })

    // Not about damaged songs alone: a Synced Song missing from the device (a library wiped while
    // sync's memory was kept, a song the update skipped, a damaged song removed to be fetched again)
    // comes back from the Account, and its folder is not read as emptied meanwhile.
    it('a Synced Song missing from the device comes back, and its synced folder is not taken off the Account meanwhile', async () => {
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

        a.library.songsById.delete('s')
        w.sent.length = 0
        w.later(60_000)
        await a.engine.syncNow()
        expect(w.standIn.folder('folder-1')?.removed).toBe(false)
        expect((await a.library.song('s'))?.folderId).toBe('folder-1')
        expect(w.sent.filter(call => !call.startsWith('get'))).toEqual([])
        w.later(60_000)
        await b.engine.syncNow()
        expect(b.library.foldersById.has('folder-1')).toBe(true)
        expect((await b.library.song('s'))?.folderId).toBe('folder-1')
    })
})

/**
 * The App's own library on a new device, moved from a v4 database, signed in, with the songs moved
 * from the fixture's composedV4 (`songA`) and composedV5 (`songB`) in the Account; the browser can
 * read songA's notes record until `lost.lose(true)`.
 */
async function appLibrary(device: Device) {
    const v4 = await buildV4Database(storageNameOf(APP_NAME))
    const songA = v4.versions.composedV4.id as string
    const songB = v4.versions.composedV5.id as string
    const {library} = await device.load(() => import('$core/Services/library'))
    const {SongDamaged} = await device.load(() => import('$core/Services/Database/songStorage'))
    const {browserDevice} = await device.load(() => import('$lib/sync/browserDevice'))
    const {isDamaged} = await device.load(() => import('$lib/sync/device'))
    const {listenToLibrary, syncHooks} = await device.load(() => import('$lib/sync/hooks'))
    // Registered before the library opens.
    const lost = unreadableRecords('songNotes', [songA])
    lost.lose(false)
    library.db.use(lost.middleware)
    await library.move.moved()

    const w = world()
    /** The locks every tab of the App shares (SyncStore's sharedLock), here within the test. */
    const locks = {lock: inTabLock(), songLock: inTabLock()}
    const engine = new SyncEngine({
        service: w.service, memory: inMemorySyncMemory(), device: browserDevice(),
        ...locks, clock: w.clock, tabs: inMemoryTabs().channel(),
    })
    const stopListening = listenToLibrary(engine)
    await engine.start()
    expect((await engine.moveToAccount([songA, songB])).kind).toBe('moved')
    await engine.syncNow()
    expect(w.standIn.song(songA)?.state).toBe('synced')
    w.later(1000)
    w.sent.length = 0
    /** The v4 copy's songs store, record for record. */
    const copy = () => library.db.call(db => db.songs.toArray())
    return {
        v4, songA, songB, library, SongDamaged, browserDevice, isDamaged, syncHooks, lost, w, engine, copy, locks,
        async done() {
            stopListening()
            engine.stop()
            await library.settled()
        },
    }
}

// Review of the cuts, F1 to F3: a move back to this device takes the song out of the Account, so
// it is sent only once this device holds the song whole. Missing (skipped by the update, a library
// wiped) or damaged, the Account's version is fetched first, and the move goes after it.
describe('a move back on its way while this device does not hold the song whole', () => {
    /** A Synced Song `m`, moved back to this device while the Account could not be reached. */
    async function moving() {
        const w = world()
        const a = await w.synced('m')
        const held = w.standIn.song('m')!.song!
        w.standIn.setOffline(true)
        expect((await a.engine.moveToDevice(['m'])).kind).toBe('moved')
        w.standIn.setOffline(false)
        expect(await a.memory.song('m')).toMatchObject({intent: 'local', version: 1})
        w.sent.length = 0
        return {w, a, held}
    }

    it('missing: the Account\'s version is fetched first, then the move is sent, in one pass', async () => {
        const {w, a, held} = await moving()
        a.library.songsById.delete('m')
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.sent).toEqual(['get m', 'makeLocal m'])
        expect(await a.whole('m')).toEqual({...held, id: 'm'})
        expect(w.standIn.song('m')?.state).not.toBe('synced')
        expect(await a.memory.song('m')).toBeUndefined()
    })

    it('missing, the Account out of reach: nothing is sent, and the move waits', async () => {
        const {w, a} = await moving()
        a.library.songsById.delete('m')
        w.standIn.setOffline(true)
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.sent.filter(call => !call.startsWith('get'))).toEqual([])
        expect(await a.memory.song('m')).toMatchObject({intent: 'local', version: 1})
        expect(w.standIn.song('m')?.state).toBe('synced')
        expect(await a.library.song('m')).toBeNull()
    })

    it('missing, the Account no longer holds it: nothing to move, the record goes and nothing else happens', async () => {
        const {w, a} = await moving()
        a.library.songsById.delete('m')
        w.unfound.add('m')
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.sent).toEqual(['get m'])
        expect(await a.memory.song('m')).toBeUndefined()
        expect(w.standIn.song('m')?.state).toBe('synced')
        expect(await a.library.song('m')).toBeNull()
    })

    // Review of the cuts' review, finding 3: a file this build cannot read is no answer that the
    // Account lacks the song. Taken for one, the record went and the move was said done, while the
    // Account still held the song and this device did not hold it whole.
    for (const lost of ['missing', 'damaged'] as const)
        it(`${lost}, the Account answers with a file this build cannot read: the move waits as it is, nothing is sent, and no pass is woken for it`, async () => {
            const {w, a} = await moving()
            if (lost === 'missing') a.library.songsById.delete('m')
            else a.library.damage('m')
            w.garbled.add('m')
            vi.spyOn(console, 'error').mockImplementation(() => {})
            w.later(60 * 60_000)
            w.waits.length = 0
            await a.engine.syncNow()
            expect(w.sent).toEqual(['get m'])
            expect(await a.memory.song('m')).toMatchObject({intent: 'local', version: 1})
            expect(w.standIn.song('m')?.state).toBe('synced')
            expect(a.engine.state.activity.offline).toBe(false)
            expect(w.waits.length).toBeGreaterThan(0)
            expect(Math.min(...w.waits)).toBeGreaterThan(60_000)
            // Readable again (the App updated, the Account's version changed): the move goes.
            w.garbled.delete('m')
            w.later(60 * 60_000)
            await a.engine.syncNow()
            expect(w.sent).toEqual(['get m', 'get m', 'makeLocal m'])
            expect(await a.memory.song('m')).toBeUndefined()
            expect(w.standIn.song('m')?.state).not.toBe('synced')
            expect(a.library.damaged.has('m')).toBe(false)
        })

    it('damaged: the Account\'s version is written whole over it, then the move is sent', async () => {
        const {w, a, held} = await moving()
        a.library.damage('m')
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.sent).toEqual(['get m', 'makeLocal m'])
        expect(a.library.damaged.has('m')).toBe(false)
        expect(await a.whole('m')).toEqual({...held, id: 'm'})
        expect(w.standIn.song('m')?.state).not.toBe('synced')
        expect(await a.memory.song('m')).toBeUndefined()
    })

    it('whole here, a version read of a song moving back only raises its version: the move stands', async () => {
        const {w, a} = await moving()
        const before = await a.whole('m')
        await (a.engine as unknown as {receive(...args: unknown[]): Promise<void>})
            .receive(PROFILE.id, 'm', 2, {...before, bpm: 300}, null)
        expect(await a.memory.song('m')).toMatchObject({intent: 'local', version: 2})
        expect(await a.whole('m')).toEqual(before)
        expect(w.sent).toEqual([])
    })

    it('moveToDevice of a damaged Synced Song is not refused: the move is recorded, the Account\'s version fetched, then the move sent', async () => {
        const w = world()
        const a = await w.synced('d')
        const held = w.standIn.song('d')!.song!
        a.library.damage('d')
        const outcome = await a.engine.moveToDevice(['d'])
        expect(outcome).toMatchObject({kind: 'moved', songs: ['d']})
        expect(w.sent).toEqual(['get d', 'makeLocal d'])
        expect(await a.whole('d')).toEqual({...held, id: 'd'})
        expect(w.standIn.song('d')?.state).not.toBe('synced')
        expect(await a.memory.song('d')).toBeUndefined()
    })

    it('fetchAgain of a damaged song moving back fetches it, and the move goes after it; a file that is no song is "not now", as the Account holds the song', async () => {
        const {w, a, held} = await moving()
        a.library.damage('m')
        // past the wait the service set when the move could not be sent
        w.later(60 * 60_000)
        expect(await a.engine.fetchAgain('m')).toBe('whole')
        expect(await a.whole('m')).toEqual({...held, id: 'm'})
        expect(await a.memory.song('m')).toMatchObject({intent: 'local'})
        await a.engine.syncNow()
        expect(w.sent).toEqual(['get m', 'makeLocal m'])

        const other = await w.synced('g')
        other.library.damage('g')
        w.garbled.add('g')
        vi.spyOn(console, 'error').mockImplementation(() => {})
        expect(await other.engine.fetchAgain('g')).toBe('not-now')
        expect(other.library.damaged.has('g')).toBe(true)
        expect(w.about('g')).toEqual(['get g'])
    })

})

describe('over the App\'s own library', () => {
    let device: Device | null = null
    afterEach(() => {
        device?.leave()
        device = null
    })

    it('a song whose notes record the browser can no longer read: damaged to sync, nothing sent or fetched for it, and a version from another device makes it whole', async () => {
        device = newDevice()
        const {v4, songA, songB, library, SongDamaged, browserDevice, isDamaged, syncHooks, lost, w, engine, done} = await appLibrary(device)
        const sent = w.sent

        lost.lose(true)
        await expect(library.songs.get(songA)).rejects.toBeInstanceOf(SongDamaged)
        expect(isDamaged(await browserDevice().song(songA))).toBe(true)
        await syncHooks.written(songA, () => library.songs.patch(songA, song => ({...song, name: 'Renamed While Unreadable'})), 'details')
        await syncHooks.written(songB, () => library.songs.patch(songB, song => ({...song, name: 'Healthy Edited B'})), 'details')
        sent.length = 0
        await engine.syncNow()
        expect(engine.state.activity.offline).toBe(false)
        expect(w.standIn.song(songB)?.song?.name).toBe('Healthy Edited B')
        expect(sent).toEqual([`put ${songB}`])
        expect(w.standIn.song(songA)?.state).toBe('synced')
        expect((await library.songs.info(songA))?.song.name).toBe('Renamed While Unreadable')

        // Changed on another device: the version read is put over the unreadable record (F24).
        const b = w.device()
        await b.engine.start()
        await b.engine.syncNow()
        await b.edit(songA, 77)
        w.later(60_000)
        await b.engine.syncNow()
        sent.length = 0
        w.later(60_000)
        await engine.syncNow()
        expect(sent).toEqual([`get ${songA}`])
        // The put made the record whole (F24).
        const now = await library.songs.get(songA) as Bpm
        expect(now.bpm).toBe(77)
        expect(now.name).toBe(v4.versions.composedV4.name)
        expect(engine.state.songs.get(songA)?.status).toBe('up-to-date')
        expect(sent.filter(call => !call.startsWith('get'))).toEqual([])
        await done()
    })
})

// Decision D8 of the cuts plan: on the Backup page, a damaged song that is in the account is
// fetched again from there, never restored from the copy from before the update, which is older.
// Nothing is removed first: the account's version is asked for, and only a version received is
// written whole over the damaged song. Until then the song stays as it was.
describe('a damaged song in the account, fetched again (the Backup page)', () => {
    let device: Device | null = null
    afterEach(() => {
        device?.leave()
        device = null
    })

    it('comes back whole under its id with only a `get` sent: nothing is deleted in the account, nothing uploaded, and the copy from before the update is untouched', async () => {
        device = newDevice()
        const {songA, songB, library, SongDamaged, syncHooks, lost, w, engine, copy, done} = await appLibrary(device)
        const held = w.standIn.song(songA)!.song!
        const copyBefore = await copy()
        const count = (await library.songs.allInfo()).length
        lost.lose(true)
        await expect(library.songs.get(songA)).rejects.toBeInstanceOf(SongDamaged)

        expect(await syncHooks.fetchAgain(songA)).toBe('whole')
        expect(await library.songs.get(songA)).toEqual({...held, id: songA})
        expect((await library.songs.allInfo()).length).toBe(count)
        expect(library.integrity.last!.damaged).toEqual([])
        expect(w.sent).toEqual([`get ${songA}`])
        expect(w.standIn.song(songA)?.state).toBe('synced')
        expect(await copy()).toEqual(copyBefore)
        expect(engine.state.songs.get(songA)?.status).toBe('up-to-date')
        // A song that is whole is left as it is, and nothing is asked.
        expect(await syncHooks.fetchAgain(songB)).toBe('whole')
        expect(w.sent).toEqual([`get ${songA}`])
        await done()
    })

    it('the account out of reach: "not now", the song stays on the device damaged and listed, nothing is restored from the copy, and a later press fetches it', async () => {
        device = newDevice()
        const {songA, library, SongDamaged, syncHooks, lost, w, copy, done} = await appLibrary(device)
        const held = w.standIn.song(songA)!.song!
        const copyBefore = await copy()
        const listed = (await library.songs.allInfo()).map(info => info.song.id)
        lost.lose(true)
        await expect(library.songs.get(songA)).rejects.toBeInstanceOf(SongDamaged)
        w.standIn.setOffline(true)
        expect(await syncHooks.fetchAgain(songA)).toBe('not-now')
        await expect(library.songs.get(songA)).rejects.toBeInstanceOf(SongDamaged)
        expect((await library.songs.allInfo()).map(info => info.song.id)).toEqual(listed)
        expect(library.integrity.last!.damaged).toEqual([songA])
        expect(await copy()).toEqual(copyBefore)
        expect(w.standIn.song(songA)?.state).toBe('synced')
        // As a pass: the service is not asked again before the wait it set after no answer.
        const asked = w.sent.length
        w.standIn.setOffline(false)
        expect(await syncHooks.fetchAgain(songA)).toBe('not-now')
        expect(w.sent.length).toBe(asked)
        w.later(60 * 60_000)
        expect(await syncHooks.fetchAgain(songA)).toBe('whole')
        expect(await library.songs.get(songA)).toEqual({...held, id: songA})
        expect(w.sent.filter(call => !call.startsWith('get'))).toEqual([])
        await done()
    })

    it('the account no longer holds it: "not in the account", and the page restores it from the copy in place', async () => {
        device = newDevice()
        const {v4, songA, library, syncHooks, lost, w, copy, done} = await appLibrary(device)
        const copyBefore = await copy()
        const place = (await library.songs.allInfo()).findIndex(info => info.song.id === songA)
        lost.lose(true)
        w.unfound.add(songA)
        expect(await syncHooks.fetchAgain(songA)).toBe('not-in-account')
        expect(w.sent).toEqual([`get ${songA}`])
        expect(library.integrity.last!.damaged).toEqual([songA])
        // What "Restore them" does then, as for a song only on this device.
        let answer: unknown = null
        await syncHooks.written(songA, async () => { answer = await library.copy.restoreDamaged(songA) }, 'content')
        expect(answer).toEqual({restored: true, id: songA, what: 'notes'})
        const song = await library.songs.get(songA)
        expect(song?.id).toBe(songA)
        expect(song?.name).toBe(v4.versions.composedV4.name)
        expect((await library.songs.allInfo()).findIndex(info => info.song.id === songA)).toBe(place)
        expect(await copy()).toEqual(copyBefore)
        expect(w.sent.filter(call => !call.startsWith('get'))).toEqual([])
        await done()
    })

    // Review of the cuts' review, finding 3: a file the account gives and this build cannot read (a
    // song a newer build wrote, say) is no answer that the account lacks the song. Taken for one, the
    // page restored the copy from before the update as an edit, and the next pass sent it over the
    // account's newer version.
    it('the account answers with a file this build cannot read: "not now", nothing is restored from the copy, and the account\'s version is never written over', async () => {
        device = newDevice()
        const {v4, songA, library, syncHooks, lost, w, engine, copy, done} = await appLibrary(device)
        const copyBefore = await copy()
        // Edited after the update and sent: the account's version is newer than the copy's.
        const before = (await library.songs.get(songA)) as Bpm
        const bpm = (v4.versions.composedV4 as unknown as Bpm).bpm + 37
        await syncHooks.written(songA, () => library.songs.put({...before, id: songA, bpm}), 'content')
        await engine.syncNow()
        expect((w.standIn.song(songA)!.song! as Bpm).bpm).toBe(bpm)
        lost.lose(true)
        w.garbled.add(songA)
        w.sent.length = 0
        vi.spyOn(console, 'error').mockImplementation(() => {})

        // What "Restore them" does (SongsCopySection.svelte restore): the copy only for a song no
        // account holds.
        const again = await syncHooks.fetchAgain(songA)
        if (again === 'not-in-account')
            await syncHooks.written(songA, () => library.copy.restoreDamaged(songA), 'content')
        expect(again).toBe('not-now')
        expect(library.integrity.last!.damaged).toEqual([songA])

        // One bad download: the account's files read again, then passes.
        w.garbled.delete(songA)
        for (let pass = 0; pass < 2; pass++) {
            w.later(60 * 60_000)
            await engine.syncNow()
        }
        expect(w.sent.filter(call => !call.startsWith('get'))).toEqual([])
        expect((w.standIn.song(songA)!.song! as Bpm).bpm).toBe(bpm)
        expect(await copy()).toEqual(copyBefore)
        await done()
    })

    // Review of the cuts' review, finding 7: a storage call waits while storage has failed (R17).
    // Fetching again takes both locks every tab shares, then reads the device: pressed in a tab
    // whose storage failed, it held them, and another tab's save waited for a Try again here.
    it('with the songs\' storage failed: "not now" at once, and no lock is taken', async () => {
        device = newDevice()
        const {songA, library, syncHooks, lost, w, locks, done} = await appLibrary(device)
        lost.lose(true)
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const open = vi.spyOn(device.factory, 'open').mockImplementation(() => {
            throw new DOMException('The database is gone', 'UnknownError')
        })
        library.db.close()
        const waiting = library.songs.allInfo()
        await vi.waitFor(() => expect(library.status.state).toBe('failed'))
        /** What `promise` answered within a moment, or 'pending'. */
        const within = <T,>(promise: Promise<T>) =>
            Promise.race([promise, new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), 200))])
        try {
            const again = syncHooks.fetchAgain(songA)
            expect(await within(again)).toBe('not-now')
            // Another tab's save of an unrelated song, which takes the song lock.
            expect(await within(locks.songLock.run(async () => 'saved'))).toBe('saved')
            expect(await within(locks.lock.run(async () => 'passed'))).toBe('passed')
            expect(w.sent).toEqual([])
        } finally {
            open.mockRestore()
            library.retry()
        }
        await waiting
        expect(library.status.state).toBe('ready')
        await done()
    })

    it('a song only on this device: "not in the account", and nothing is removed, so the copy may restore it', async () => {
        device = newDevice()
        const {v4, library, syncHooks, w, copy, done} = await appLibrary(device)
        const local = v4.versions.recordedV4.id as string
        const copyBefore = await copy()
        await library.db.call(db => db.songNotes.delete(local))
        expect(await syncHooks.fetchAgain(local)).toBe('not-in-account')
        expect((await library.songs.info(local))?.song.id).toBe(local)
        expect(await library.copy.restoreDamaged(local)).toMatchObject({restored: true, id: local})
        expect(w.sent).toEqual([])
        expect(await copy()).toEqual(copyBefore)
        await done()
    })
})

// Review of the cuts' review, finding 5: a song kept at a sign-out keeps no record of sync's. Met
// again at the next sign-in, the Account's version is held beside it (`other`) under a record with
// no version agreed yet (0). The version held is proof the Account has the song: losing the song
// here (skipped by the update, damaged) must bring the Account's version back, never forget it.
describe('a Synced Song whose Account version is held before any version was agreed', () => {
    /** The song `s`, edited offline, kept at a sign-out, then met again at a new sign-in. */
    async function heldAfterSignIn() {
        const w = world()
        const a = await w.synced('s')
        const inAccount = w.standIn.song('s')!.song!
        w.standIn.setOffline(true)
        await a.edit('s', 111)
        expect(await a.engine.signOut()).toEqual({kind: 'waiting', songs: ['s']})
        await a.engine.finishSignOut(true)
        w.standIn.setOffline(false)
        // The end of the sign-out reaches the service before the next sign-in.
        expect(await a.engine.settleSignOut()).toBe(true)
        w.standIn.signInAs(PROFILE)
        await a.engine.refreshSignIn()
        w.later(60_000)
        await a.engine.syncNow()
        const record = await a.memory.song('s')
        expect(record).toMatchObject({intent: 'synced', version: 0})
        expect(record?.other).not.toBeNull()
        expect(a.engine.state.songs.get('s')?.status).toBe('changed-elsewhere')
        w.sent.length = 0
        return {w, a, inAccount}
    }

    it('missing from the device (skipped by the update): a pass fetches the Account\'s version, and the song comes back', async () => {
        const {w, a, inAccount} = await heldAfterSignIn()
        a.library.songsById.delete('s')
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.sent).toEqual(['get s'])
        expect(await a.whole('s')).toEqual({...inAccount, id: 's'})
        expect(await a.memory.song('s')).toMatchObject({intent: 'synced', version: 1, other: null})
        expect(a.engine.state.songs.get('s')?.status).toBe('up-to-date')
        expect(w.standIn.song('s')?.state).toBe('synced')
    })

    it('damaged: fetching again asks the Account, and the song comes back whole', async () => {
        const {w, a, inAccount} = await heldAfterSignIn()
        a.library.damage('s')
        expect(await a.engine.fetchAgain('s')).toBe('whole')
        expect(w.sent).toEqual(['get s'])
        expect(await a.whole('s')).toEqual({...inAccount, id: 's'})
        expect(await a.memory.song('s')).toMatchObject({intent: 'synced', version: 1, other: null})
    })
})

// Not about damaged songs alone, and the same fault as finding 3 of the review of the cuts' review:
// an edit refused because the Account's version moved on is sent again over that version only when
// the Account answers it holds none. A file this build cannot read is a version it holds (one a
// newer build wrote, say), which a put would replace unseen.
describe('an edit whose Account version moved on to a file this build cannot read', () => {
    it('is not sent over it: the edit waits, and no pass is woken for it', async () => {
        const w = world()
        const a = await w.synced('s')
        const b = w.device()
        await b.engine.start()
        await b.engine.syncNow()
        await b.edit('s', 222)
        await b.engine.syncNow()
        const theirs = w.standIn.song('s')!
        w.garbled.add('s')
        vi.spyOn(console, 'error').mockImplementation(() => {})
        await a.edit('s', 111)
        w.sent.length = 0
        w.waits.length = 0
        await a.engine.syncNow()
        expect(w.standIn.song('s')).toEqual(theirs)
        expect(w.sent.filter(call => call === 'put s')).toEqual(['put s'])
        expect(await a.memory.song('s')).toMatchObject({intent: 'synced', version: 1, changed: true})
        expect(Math.min(...w.waits)).toBeGreaterThan(60_000)
        // Readable again: the two versions are held for the person to pick, as for any.
        w.garbled.delete('s')
        w.later(60 * 60_000)
        await a.engine.syncNow()
        expect(w.standIn.song('s')).toEqual(theirs)
        expect(a.engine.state.songs.get('s')?.status).toBe('changed-elsewhere')
    })
})

describe('fetching again, with the in-memory device', () => {
    it('a sign-in ended: "not now", and nothing changes or is sent', async () => {
        const w = world()
        const a = await w.synced('d')
        a.library.damage('d')
        w.standIn.endSignIn()
        w.later(60_000)
        await a.engine.syncNow()
        expect(a.engine.state.session.kind).toBe('ended')
        w.sent.length = 0
        const before = await a.memory.song('d')
        expect(await a.engine.fetchAgain('d')).toBe('not-now')
        expect(await a.memory.song('d')).toEqual(before)
        expect(a.library.damaged).toEqual(new Set(['d']))
        expect(w.sent).toEqual([])
    })

    it('with sync not running: "not now" while accounts are on, as the song may be in one; "not in the account" with them off', async () => {
        const {listenToLibrary, syncHooks} = await import('../src/lib/sync/hooks')
        const {music} = await import('$lib/music/switch.svelte')
        const stop = listenToLibrary({} as never)
        stop()
        try {
            music.service = {} as never
            expect(await syncHooks.fetchAgain('d')).toBe('not-now')
        } finally {
            music.service = null
        }
        expect(await syncHooks.fetchAgain('d')).toBe('not-in-account')
    })
})
