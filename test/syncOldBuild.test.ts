import {describe, expect, it} from 'vite-plus/test'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import {SEND_GAP_MS} from '../src/lib/sync/rules'
import {comparableDigest, inCurrentFormat, songDigest} from '../src/lib/sync/serviceSong'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {buildComposedSong, buildRecordedSong} from './builders'
import {readFixture} from './golden'

// A Synced Song written by a build that tells sync nothing: the App from before accounts, in a tab
// still open on it, or because the App went back to it for a while. The songs of the device are one
// database for both builds, so sync finds the edit by the song itself (SyncEngine.noticed).

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}
const LIBRARY = {downloadedFrom: {id: 'downloadedFromSong01', version: 3}}
const WRITTEN = 1_700_000_000_000

/** A song as this build saves it, with every field the build from before accounts does not know. */
function songOfToday(id: string): SerializedSong {
    const song = buildComposedSong()
    song.instruments = song.instruments.map(instrument => instrument.clone().set({color: 3}))
    return {...song.serialize(), id, name: id, folderId: null, library: LIBRARY, createdAt: WRITTEN, updatedAt: WRITTEN}
}

/** The same song opened and saved by the build from before accounts: what it does not know is left out. */
function savedByOldBuild(song: SerializedSong): SerializedSong {
    const {library: _library, editedBy: _editedBy, createdAt: _createdAt, updatedAt: _updatedAt, ...known} = structuredClone(song)
    const tracks = 'tracks' in known && Array.isArray(known.tracks) ? known.tracks : []
    for (const track of tracks) delete track.instrument.color
    return known
}

async function world() {
    let now = WRITTEN
    const clock: SyncClock = {now: () => now, after: () => () => {}}
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    async function device() {
        const memory = inMemorySyncMemory()
        const library = inMemoryDevice()
        const start = async () => {
            const engine = new SyncEngine({service: standIn.service, memory, device: library, lock: inTabLock(), songLock: inTabLock(), clock, tabs: inMemoryTabs().channel()})
            await engine.start()
            return engine
        }
        const song = async (id: string) => {
            const stored = await library.song(id)
            if (stored === null) throw new Error(`no song ${id}`)
            return stored
        }
        return {
            memory, library, start, song,
            engine: await start(),
            /** The build from before accounts writes the song `id`: the database alone hears of it. */
            async oldBuildSaves(id: string, change: Partial<SerializedSong> = {}) {
                await library.writeSong({...savedByOldBuild(await song(id)), ...change})
            },
        }
    }
    const a = await device()
    const b = await device()
    await a.library.writeSong(songOfToday('one'))
    await a.engine.songAdded('one', {place: 'account', account: PROFILE.id})
    await a.engine.syncNow()
    await b.engine.syncNow()
    const puts = () => standIn.calls.filter(call => call === 'songs.put').length
    return {standIn, a, b, puts, later: (ms: number) => { now += ms }}
}

describe('a Synced Song edited by a build that tells sync nothing', () => {
    it('is sent once the App starts on this build again', async () => {
        const {a, b, standIn, later} = await world()
        await a.oldBuildSaves('one', {bpm: 77})
        const engine = await a.start()
        expect(engine.state.songs.get('one')?.status).toBe('waiting')
        later(SEND_GAP_MS)
        await engine.nudge()
        expect(standIn.song('one')).toMatchObject({version: 2, song: {bpm: 77}})
        expect(engine.state.songs.get('one')?.status).toBe('up-to-date')
        await b.engine.syncNow()
        expect((await b.song('one')).bpm).toBe(77)
    })

    it('is sent before a sign-out in a tab that was open all along, and comes back with the next sign-in', async () => {
        const {a, standIn} = await world()
        await a.oldBuildSaves('one', {bpm: 77})
        expect(await a.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(standIn.song('one')?.song?.bpm).toBe(77)
        expect(await a.library.song('one')).toBeNull()
        standIn.signInAs(PROFILE)
        await a.engine.refreshSignIn()
        await a.engine.syncNow()
        expect((await a.song('one')).bpm).toBe(77)
    })

    it('stays on the device at a sign-out that cannot send it, once the person is asked', async () => {
        const {a, standIn} = await world()
        await a.oldBuildSaves('one', {bpm: 77})
        standIn.setOffline(true)
        expect(await a.engine.signOut()).toEqual({kind: 'waiting', songs: ['one']})
        await a.engine.finishSignOut(true)
        expect((await a.song('one')).bpm).toBe(77)
    })

    it('is held beside an edit made on another device, not written over by it', async () => {
        const {a, b} = await world()
        await b.library.writeSong({...(await b.song('one')), bpm: 99})
        await b.engine.songSaved('one')
        await b.engine.syncNow()
        await a.oldBuildSaves('one', {bpm: 77})
        await a.engine.syncNow()
        expect((await a.song('one')).bpm).toBe(77)
        expect(a.engine.state.changedElsewhere).toEqual(['one'])
        expect((await a.engine.heldVersion('one'))?.bpm).toBe(99)
    })

    it('is held beside an edit made on another device also while a move back to the device waits', async () => {
        const {a, b, standIn, later} = await world()
        standIn.setOffline(true)
        expect(await a.engine.moveToDevice(['one'])).toMatchObject({waiting: ['one']})
        await a.oldBuildSaves('one', {bpm: 77})
        standIn.setOffline(false)
        await b.library.writeSong({...(await b.song('one')), bpm: 99})
        await b.engine.songSaved('one')
        await b.engine.syncNow()
        later(SEND_GAP_MS)
        await a.engine.syncNow()
        expect((await a.song('one')).bpm).toBe(77)
        expect((await a.engine.heldVersion('one'))?.bpm).toBe(99)
        expect(standIn.song('one')?.state).toBe('synced')
    })

    it('stays as a Local Song when the song was deleted on another device', async () => {
        const {a, b} = await world()
        await b.library.removeSong('one')
        await b.engine.songRemoved('one')
        await b.engine.syncNow()
        await a.oldBuildSaves('one', {bpm: 77})
        await a.engine.syncNow()
        expect((await a.song('one')).bpm).toBe(77)
        expect(a.engine.state.songs.has('one')).toBe(false)
        expect(a.engine.state.keptAsLocal).toEqual(['one'])
    })

    it('stays as a Local Song when another Account signs in on the device', async () => {
        const {a, standIn} = await world()
        await a.oldBuildSaves('one', {bpm: 77})
        standIn.signInAs({id: 'profile-two-abcdef', displayName: 'Two'})
        await a.engine.refreshSignIn()
        expect((await a.song('one')).bpm).toBe(77)
    })

    it('counts a rename and a move to another folder too', async () => {
        for (const change of [{name: 'Renamed'}, {folderId: 'folder-1'}]) {
            const {a} = await world()
            await a.oldBuildSaves('one', change)
            expect((await a.start()).state.songs.get('one')?.status).toBe('waiting')
        }
    })
})

describe('a song edited by a build that tells sync nothing while something here is about to write it', () => {
    const copyName = (name: string) => `${name} (this device)`

    /** An editor holds the song `id`, the old build saves it, then the editor does: the two songs' tempos. */
    async function savedOver(a: Awaited<ReturnType<typeof world>>['a'], id: string) {
        const opened = await a.engine.openSong(id)
        if (opened === null) throw new Error(`no song ${id}`)
        // The editor's own save first: its next one is made from what that wrote.
        const first = await a.engine.saveEdited({...opened.song, bpm: 98}, opened.opened, copyName)
        expect(first.kind).toBe('saved')
        await a.oldBuildSaves(id, {bpm: 77})
        const saved = await a.engine.saveEdited({...opened.song, bpm: 99}, first.opened, copyName)
        expect(saved).toMatchObject({kind: 'copied', why: 'changed'})
        return (await a.library.songs()).map(song => song.bpm).sort((x, y) => x - y)
    }

    it('keeps an editor\'s save apart from the edit, whether the song waits to be sent or is only on this device', async () => {
        const {a} = await world()
        expect(await savedOver(a, 'one')).toEqual([77, 99])
        const {a: other} = await world()
        await other.engine.moveToDevice(['one'])
        expect(await savedOver(other, 'one')).toEqual([77, 99])
    })

    it('keeps an editor\'s save apart from an edit of a song the Account holds as it was, and sends the edit', async () => {
        const {a, standIn, later} = await world()
        const opened = await a.engine.openSong('one')
        if (opened === null) throw new Error('no song')
        await a.oldBuildSaves('one', {bpm: 77})
        const saved = await a.engine.saveEdited({...opened.song, bpm: 99}, opened.opened, copyName)
        expect(saved).toMatchObject({kind: 'copied', why: 'changed'})
        expect((await a.song('one')).bpm).toBe(77)
        later(SEND_GAP_MS)
        await a.engine.nudge()
        expect(standIn.song('one')?.song?.bpm).toBe(77)
    })

    it('keeps an editor\'s save in the song when that build only opened and saved it, or renamed it', async () => {
        for (const change of [{}, {name: 'Renamed there'}]) {
            const {a} = await world()
            const opened = await a.engine.openSong('one')
            if (opened === null) throw new Error('no song')
            const first = await a.engine.saveEdited({...opened.song, bpm: 98}, opened.opened, copyName)
            await a.oldBuildSaves('one', change)
            const saved = await a.engine.saveEdited({...opened.song, bpm: 99}, first.opened, copyName)
            expect(saved.kind).toBe('saved')
            expect((await a.library.songs()).map(song => song.bpm)).toEqual([99])
            expect((await a.song('one')).name).toBe(change.name ?? opened.song.name)
        }
    })

    it('does not hold the edit beside an editor\'s save as if it were the Account\'s version', async () => {
        const {a, b} = await world()
        const opened = await a.engine.openSong('one')
        if (opened === null) throw new Error('no song')
        await b.library.writeSong({...(await b.song('one')), bpm: 98})
        await b.engine.songSaved('one')
        await b.engine.syncNow()
        await a.engine.syncNow()
        await a.oldBuildSaves('one', {bpm: 77})
        const saved = await a.engine.saveEdited({...opened.song, bpm: 99}, opened.opened, copyName)
        expect(saved.kind).toBe('copied')
        expect(a.engine.state.changedElsewhere).toEqual([])
        expect((await a.song('one')).bpm).toBe(77)
    })

    it('picks nothing once the version shown of this device was written over', async () => {
        const {a, b} = await world()
        for (const [device, bpm] of [[b, 98], [a, 99]] as const) {
            await device.library.writeSong({...(await device.song('one')), bpm})
            await device.engine.songSaved('one')
            await device.engine.syncNow()
        }
        const shown = await a.engine.versions('one')
        if (shown === null) throw new Error('not marked')
        const question = {account: shown.account, song: shown.device.song, held: shown.held.version, edit: shown.edit}
        await a.oldBuildSaves('one', {bpm: 77})
        expect(await a.engine.resolveConflict('one', 'account', copyName, question)).toEqual({kind: 'changed'})
        expect((await a.song('one')).bpm).toBe(77)
    })
})

describe('a Synced Song nobody edited', () => {
    it('is not sent because the old build opened and saved it, leaving out what it does not know', async () => {
        const {a, standIn, puts, later} = await world()
        const before = puts()
        await a.oldBuildSaves('one')
        expect(await a.song('one')).not.toHaveProperty('library')
        const engine = await a.start()
        expect(engine.state.songs.get('one')?.status).toBe('up-to-date')
        later(SEND_GAP_MS)
        await engine.syncNow()
        expect(puts()).toBe(before)
        // The Account keeps what the old build left out, and gives it back with the song.
        expect(standIn.song('one')?.song).toMatchObject({library: LIBRARY})
    })

    it('is not sent when its record is from before digests, and is watched from then on', async () => {
        const {a, puts, later} = await world()
        const before = puts()
        await a.memory.changeSong('one', stored => {
            if (stored === undefined) return undefined
            const {digest: _digest, ...older} = stored
            return {...older, digest: null}
        })
        const engine = await a.start()
        expect(engine.state.songs.get('one')?.status).toBe('up-to-date')
        later(SEND_GAP_MS)
        await engine.syncNow()
        expect(puts()).toBe(before)
        await a.oldBuildSaves('one', {bpm: 77})
        expect((await a.start()).state.songs.get('one')?.status).toBe('waiting')
    })

    it('is not sent when its digest was made in another form', async () => {
        const {a} = await world()
        await a.memory.changeSong('one', stored => stored && {...stored, digest: '1.4.3.2:abc'})
        expect((await a.start()).state.songs.get('one')?.status).toBe('up-to-date')
        expect(comparableDigest((await a.memory.song('one'))?.digest ?? null)).toBe(true)
    })

    it('is not sent when it left its folder because another device removed the folder', async () => {
        const {a, b, standIn, puts} = await world()
        await b.library.writeFolder({id: 'folder-1', name: 'Folder', sortOrder: 'date-created'})
        await b.library.writeSong({...(await b.song('one')), folderId: 'folder-1'})
        await b.engine.songSaved('one')
        await b.engine.syncNow()
        await a.engine.syncNow()
        expect((await a.song('one')).folderId).toBe('folder-1')
        await b.library.removeFolder('folder-1')
        await b.engine.folderRemoved('folder-1')
        await b.engine.syncNow()
        const before = puts()
        await a.engine.syncNow()
        expect((await a.song('one')).folderId).toBeNull()
        expect((await a.start()).state.songs.get('one')?.status).toBe('up-to-date')
        expect(puts()).toBe(before)
        expect(standIn.folder('folder-1')?.removed).toBe(true)
    })

    it('has one digest in every format it can be stored in', async () => {
        const stored: SerializedSong[] = [
            readFixture('composed-song-v4').serialized,
            {...buildRecordedSong().serialize(), id: 'recorded'},
            songOfToday('composed'),
        ]
        for (const song of stored) {
            const digest = await songDigest(song)
            const current = inCurrentFormat(song)
            expect(await songDigest(current)).toBe(digest)
            expect(await songDigest(JSON.parse(JSON.stringify(current)))).toBe(digest)
            expect(await songDigest(savedByOldBuild(current))).toBe(digest)
            expect(await songDigest({...current, bpm: 1})).not.toBe(digest)
        }
    })
})
