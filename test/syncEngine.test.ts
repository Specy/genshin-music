import {describe, expect, it} from 'vitest'
import {SyncEngine, type ChosenPlace, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory, type SyncMemory} from '../src/lib/sync/memory'
import {indexedDbSyncMemory} from '../src/lib/sync/indexedDbMemory'
import {SEND_HOLD_MS} from '../src/lib/sync/rules'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import {CHANGES_KEPT_DAYS, type MusicService} from '../src/lib/sync/service'
import {gzipSync, strToU8} from 'fflate'
import {buildComposedSong} from './builders'
import {VsrgSong} from './imports'

// The sync engine against the stand-in of the music App Service: devices that each have their own
// songs and memory, and tabs of one device that share them. Timers never fire on their own here:
// each test makes the engine read and send by calling it, and moves the clock itself.

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}

/** `place`, as a prompt answers it on `engine`: asked for the Account signed in there now. */
function chosen(place: 'account' | 'device', engine: SyncEngine): ChosenPlace {
    const {session} = engine.state
    return {place, account: session.kind === 'signed-out' ? null : session.profile.id}
}

function world() {
    let now = 1_700_000_000_000
    const clock: SyncClock = {now: () => now, after: () => () => {}}
    const standIn = musicServiceStandIn(clock)
    function device(options: {memory?: SyncMemory, service?: MusicService} = {}) {
        const memory = options.memory ?? inMemorySyncMemory()
        const library = inMemoryDevice()
        const lock = inTabLock()
        const tabs = inMemoryTabs()
        const tab = () => new SyncEngine({
            service: options.service ?? standIn.service, memory, device: library, lock, clock, tabs: tabs.channel(),
        })
        const engine = tab()
        return {
            memory, library, engine, tab,
            /** A song made on this device, as a prompt or a copy adds it. */
            async add(id: string, name: string, place?: 'account' | 'device', on = engine) {
                await library.writeSong({...buildComposedSong().serialize(), id, name, folderId: null})
                await on.songAdded(id, place === undefined ? undefined : chosen(place, on))
            },
            async edit(id: string, name: string, on = engine) {
                const song = await library.song(id)
                if (song === null) throw new Error(`no song ${id}`)
                await library.writeSong({...song, name})
                await on.songSaved(id)
            },
            async name(id: string) {
                return (await library.song(id))?.name ?? null
            },
        }
    }
    return {standIn, device, later: (ms: number) => { now += ms }}
}

async function signedIn() {
    const w = world()
    w.standIn.signInAs(PROFILE)
    const a = w.device()
    const b = w.device()
    await a.engine.start()
    await b.engine.start()
    return {...w, a, b}
}

describe('the stand-in', () => {
    it('refuses what the service refuses as no song, as the service does', async () => {
        const {standIn} = world()
        standIn.signInAs(PROFILE)
        const put = (file: File) => standIn.service.songs.put({id: 's1', startedFrom: 0, file})
        expect(await put(new File([gzipSync(strToU8('{}'))], 's1.json.gz'))).toEqual({ok: false, error: {code: 'NOT_A_SONG', reason: 'not-a-song'}})
        expect(await put(new File(['{}'], 's1.json.gz'))).toEqual({ok: false, error: {code: 'NOT_A_SONG', reason: 'not-compressed'}})
        expect(await put(new File([gzipSync(strToU8('{no'))], 's1.json.gz'))).toEqual({ok: false, error: {code: 'NOT_A_SONG', reason: 'not-json'}})
        expect(standIn.song('s1')).toBeNull()
    })
})

describe('with no Account', () => {
    it('does nothing, and every song stays a Local Song', async () => {
        const w = world()
        const a = w.device()
        await a.engine.start()
        await a.add('s1', 'Mine', 'account')
        await a.engine.syncNow()
        expect(a.engine.state.session.kind).toBe('signed-out')
        expect(a.engine.state.songs.size).toBe(0)
        expect(w.standIn.calls).toEqual(['signIn.current'])
        expect(await a.name('s1')).toBe('Mine')
    })
})

describe('a song kept in the Account', () => {
    it('is put after the hold, as one call for many saves', async () => {
        const {a, standIn, later} = await signedIn()
        await a.add('s1', 'Draft', 'account')
        await a.edit('s1', 'Draft 2')
        await a.edit('s1', 'Draft 3')
        await a.engine.nudge()
        expect(standIn.song('s1')).toBeNull()
        expect(a.engine.state.songs.get('s1')?.status).toBe('waiting')
        later(SEND_HOLD_MS)
        await a.engine.nudge()
        expect(standIn.calls.filter(call => call === 'songs.put')).toHaveLength(1)
        expect(standIn.song('s1')).toMatchObject({version: 1, state: 'synced', song: {name: 'Draft 3'}})
        expect(a.engine.state.songs.get('s1')?.status).toBe('up-to-date')
        expect(a.engine.state.waiting).toBe(0)
    })

    it('reaches another device, which takes a newer version without asking', async () => {
        const {a, b, standIn} = await signedIn()
        await a.add('s1', 'Tune', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.name('s1')).toBe('Tune')
        await a.edit('s1', 'Tune, better')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.name('s1')).toBe('Tune, better')
        expect(b.engine.state.songs.get('s1')?.status).toBe('up-to-date')
        expect(standIn.song('s1')?.version).toBe(2)
    })

    it('is put whole and compressed, and refused locally over 1 MB, waiting for a smaller edit', async () => {
        const {a, standIn} = await signedIn()
        await a.add('big', 'x'.repeat(10), 'account')
        const song = await a.library.song('big')
        if (song === null) throw new Error('no song')
        // Random text barely compresses, so the file stays over the limit.
        const noise = Array.from({length: 1_600_000}, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join('')
        await a.library.writeSong({...song, name: noise})
        await a.engine.songSaved('big')
        await a.engine.syncNow()
        expect(standIn.calls).not.toContain('songs.put')
        expect(a.engine.state.songs.get('big')).toEqual({status: 'refused', refusal: {code: 'FILE_TOO_LARGE', edit: 2}})
        await a.edit('big', 'small again')
        await a.engine.syncNow()
        expect(standIn.song('big')?.song?.name).toBe('small again')
    })

    it('is refused when the service does not read it as a song, without holding up the others, until an edit it reads', async () => {
        const {a, standIn} = await signedIn()
        // A song saved by a newer version of the app, which the service does not read yet.
        await a.library.writeSong({...buildComposedSong().serialize(), id: 'newer', name: 'From the future', folderId: null, version: 999})
        await a.engine.songAdded('newer', chosen('account', a.engine))
        await a.add('fine', 'Fine', 'account')
        await a.engine.syncNow()
        expect(a.engine.state.songs.get('newer')).toEqual({status: 'refused', refusal: {code: 'NOT_A_SONG', reason: 'newer-version', edit: 1}})
        expect(standIn.song('newer')).toBeNull()
        expect(standIn.song('fine')).toMatchObject({state: 'synced', song: {name: 'Fine'}})
        // Not sent again while it is the same song.
        const puts = standIn.calls.filter(call => call === 'songs.put').length
        await a.engine.syncNow()
        expect(standIn.calls.filter(call => call === 'songs.put')).toHaveLength(puts)
        await a.library.writeSong({...buildComposedSong().serialize(), id: 'newer', name: 'Saved again', folderId: null})
        await a.engine.songSaved('newer')
        await a.engine.syncNow()
        expect(standIn.song('newer')).toMatchObject({state: 'synced', song: {name: 'Saved again'}})
        expect(a.engine.state.songs.get('newer')?.status).toBe('up-to-date')
    })

    it('keeps a refusal of a file that is not a song in the memory of the device', async () => {
        const memory = indexedDbSyncMemory(`not-a-song-${Math.random()}`)
        await memory.changeSong('s1', () => ({
            id: 's1', account: PROFILE.id, intent: 'synced', version: 0, changed: true, edit: 3, editedAt: 0, other: null,
            refusal: {code: 'NOT_A_SONG', reason: 'invalid', edit: 3},
        }))
        expect((await memory.song('s1'))?.refusal).toEqual({code: 'NOT_A_SONG', reason: 'invalid', edit: 3})
    })
})

describe('changed on another device [0037]', () => {
    async function conflict() {
        const w = await signedIn()
        await w.a.add('s1', 'Base', 'account')
        await w.a.engine.syncNow()
        await w.b.engine.syncNow()
        await w.a.edit('s1', 'From A')
        await w.a.engine.syncNow()
        await w.b.edit('s1', 'From B')
        await w.b.engine.syncNow()
        return w
    }

    it('keeps this device\'s edit and holds the Account\'s beside it, until the person picks', async () => {
        const {b, standIn} = await conflict()
        expect(await b.name('s1')).toBe('From B')
        expect(b.engine.state.changedElsewhere).toEqual(['s1'])
        expect(b.engine.mustChooseFirst('s1')).toBe(true)
        expect((await b.engine.heldVersion('s1'))?.name).toBe('From A')
        expect(standIn.song('s1')?.song?.name).toBe('From A')
    })

    it('keep this device\'s: it replaces the Account\'s', async () => {
        const {a, b, standIn} = await conflict()
        await b.engine.resolveConflict('s1', 'device', 'this device')
        await b.engine.syncNow()
        expect(standIn.song('s1')).toMatchObject({version: 3, song: {name: 'From B'}})
        await a.engine.syncNow()
        expect(await a.name('s1')).toBe('From B')
    })

    it('keep the Account\'s: this device takes it', async () => {
        const {b, standIn} = await conflict()
        await b.engine.resolveConflict('s1', 'account', 'this device')
        await b.engine.syncNow()
        expect(await b.name('s1')).toBe('From A')
        expect(b.engine.state.songs.get('s1')?.status).toBe('up-to-date')
        expect(standIn.song('s1')?.version).toBe(2)
    })

    it('keep both: this device\'s becomes a separate Local Song, named as the owner chose', async () => {
        const {b} = await conflict()
        await b.engine.resolveConflict('s1', 'both', 'this device')
        await b.engine.syncNow()
        expect(await b.name('s1')).toBe('From A')
        const copy = [...b.library.songsById.values()].find(song => song.id !== 's1')
        expect(copy?.name).toBe('From B (this device)')
        expect(b.engine.state.songs.has(copy?.id ?? '')).toBe(false)
    })

    it('keep both: the copy keeps where a Download came from and forgets what was published', async () => {
        const library = {downloadedFrom: {id: 'Downloaded_from-0123', version: 2}, publishedAs: {id: 'Published_as-012345'}}
        const {a, b, standIn} = await signedIn()
        await a.add('s1', 'Base', 'account')
        const base = await a.library.song('s1')
        if (base === null) throw new Error('no song s1')
        await a.library.writeSong({...base, library})
        await a.engine.songSaved('s1')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await a.edit('s1', 'From A')
        await a.engine.syncNow()
        await b.edit('s1', 'From B')
        await b.engine.syncNow()
        await b.engine.resolveConflict('s1', 'both', 'this device')
        await b.engine.syncNow()
        expect(standIn.song('s1')?.song?.library).toEqual(library)
        expect((await b.library.song('s1'))?.library).toEqual(library)
        const copy = [...b.library.songsById.values()].find(song => song.id !== 's1')
        expect(copy?.name).toBe('From B (this device)')
        expect(copy?.library).toEqual({downloadedFrom: library.downloadedFrom})
    })

    it('refuses to move the song before the pick', async () => {
        const {b} = await conflict()
        expect(await b.engine.moveToDevice(['s1'])).toEqual({kind: 'choose-first', songs: ['s1']})
    })
})

describe('deleting and moving between the two kinds', () => {
    it('a deletion reaches every device, and the song is kept to be brought back', async () => {
        const {a, b, standIn} = await signedIn()
        await a.add('s1', 'Oops', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await a.library.removeSong('s1')
        await a.engine.songRemoved('s1')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.library.song('s1')).toBeNull()
        expect(standIn.song('s1')?.state).toBe('deleted')
        expect((await a.engine.recentlyDeleted())?.map(song => song.id)).toEqual(['s1'])
        expect(await a.engine.restoreDeleted('s1')).toBeNull()
        await b.engine.syncNow()
        expect(await a.name('s1')).toBe('Oops')
        expect(await b.name('s1')).toBe('Oops')
    })

    it('a song deleted elsewhere while this device has an edit of it stays here, as a Local Song', async () => {
        const {a, b} = await signedIn()
        await a.add('s1', 'Shared', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await b.edit('s1', 'Edited on B')
        await a.library.removeSong('s1')
        await a.engine.songRemoved('s1')
        await a.engine.syncNow()
        await b.engine.nudge()
        expect(await b.name('s1')).toBe('Edited on B')
        expect(b.engine.state.songs.has('s1')).toBe(false)
        expect(b.engine.state.keptAsLocal).toEqual(['s1'])
    })

    it('a song moved back to its device leaves the Account, and the others keep their copy as Local', async () => {
        const {a, b, standIn} = await signedIn()
        await a.add('s1', 'Private', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await a.engine.moveToDevice(['s1'])
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(standIn.song('s1')?.state).toBe('local')
        expect(standIn.allowance().used).toBe(0)
        for (const device of [a, b]) {
            expect(await device.name('s1')).toBe('Private')
            expect(device.engine.state.songs.has('s1')).toBe(false)
        }
    })

    it('a song moved back to the Account is put again over its move', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'Back and forth', 'account')
        await a.engine.syncNow()
        await a.engine.moveToDevice(['s1'])
        await a.engine.syncNow()
        await a.engine.moveToAccount(['s1'])
        await a.engine.syncNow()
        expect(standIn.song('s1')).toMatchObject({state: 'synced', version: 3})
        expect(a.engine.state.songs.get('s1')?.status).toBe('up-to-date')
    })

    it('a chart moves to the Account with the song it is played over', async () => {
        const {a, standIn} = await signedIn()
        await a.add('tune', 'Tune', 'device')
        const chart = new VsrgSong('Chart')
        chart.audioSongId = 'tune'
        await a.library.writeSong({...chart.serialize(), id: 'chart', folderId: null})
        await a.engine.moveToAccount(['chart'])
        await a.engine.syncNow()
        expect(standIn.song('chart')?.state).toBe('synced')
        expect(standIn.song('tune')?.state).toBe('synced')
    })

    it('a song cleared from the device\'s database is fetched again, never deleted everywhere', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'Precious', 'account')
        await a.engine.syncNow()
        a.library.songsById.clear()
        await a.engine.syncNow()
        expect(await a.name('s1')).toBe('Precious')
        expect(standIn.song('s1')?.state).toBe('synced')
    })
})

describe('the Allowance', () => {
    it('refuses a song new to the count when full, and the song waits as refused', async () => {
        const {a, standIn} = await signedIn()
        // Full before this device has read it: both songs go, and the service refuses the second.
        standIn.setAllowed(1)
        await a.add('s1', 'One', 'account')
        await a.add('s2', 'Two', 'account')
        await a.engine.syncNow()
        expect(a.engine.placeForNewSong(true)).toEqual({place: 'device', accountAvailable: false})
        expect(a.engine.state.songs.get('s2')).toEqual({status: 'refused', refusal: {code: 'ALLOWANCE_FULL'}})
        expect(a.engine.state.allowance).toEqual({allowed: 1, used: 1})
        standIn.setAllowed(2)
        await a.engine.syncNow()
        await a.engine.syncNow()
        expect(standIn.song('s2')?.state).toBe('synced')
    })

    it('keeps a new song on this device when the Allowance it knows has no room, and says why', async () => {
        const {a, standIn} = await signedIn()
        standIn.setAllowed(2)
        await a.engine.syncNow()
        await a.add('s1', 'One', 'account')
        // The room counts the songs still on their way, and everything that moves together: a
        // new chart needs room for the song it is played over too.
        await a.library.writeSong({...buildComposedSong().serialize(), id: 'tune', name: 'Tune', folderId: null})
        const chart = new VsrgSong('Chart')
        chart.audioSongId = 'tune'
        await a.library.writeSong({...chart.serialize(), id: 'chart', folderId: null})
        expect(await a.engine.songAdded('chart', chosen('account', a.engine))).toEqual({
            place: 'device',
            notKept: {kind: 'no-room', allowance: {allowed: 2, used: 0}, needed: 2, room: 1},
        })
        expect(a.engine.state.songs.has('chart')).toBe(false)
        expect(a.engine.state.songs.has('tune')).toBe(false)
        await a.add('s2', 'Two', 'account')
        await a.engine.syncNow()
        await a.library.writeSong({...buildComposedSong().serialize(), id: 's3', name: 'Three', folderId: null})
        expect(await a.engine.songAdded('s3', chosen('account', a.engine))).toEqual({
            place: 'device',
            notKept: {kind: 'no-room', allowance: {allowed: 2, used: 2}, needed: 1, room: 0},
        })
        expect(a.engine.state.songs.has('s3')).toBe(false)
        expect(standIn.allowance()).toEqual({allowed: 2, used: 2})
    })

    it('decides the place of a song added with no prompt by the last choice', async () => {
        const {a} = await signedIn()
        await a.add('s1', 'Chosen', 'device')
        await a.add('s2', 'Imported')
        expect(a.engine.state.songs.has('s2')).toBe(false)
        await a.add('s3', 'Chosen again', 'account')
        await a.add('s4', 'Copied')
        expect(a.engine.state.songs.has('s4')).toBe(true)
    })
})

describe('refusals, silence and failures half way', () => {
    it('a call refused for a while waits until then and tries again', async () => {
        const {a, standIn, later} = await signedIn()
        await a.add('s1', 'Patient', 'account')
        standIn.limitFor(30)
        await a.engine.syncNow()
        expect(a.engine.state.activity.retryAt).not.toBeNull()
        const calls = standIn.calls.length
        later(10_000)
        await a.engine.syncNow()
        expect(standIn.calls.length).toBe(calls)
        later(21_000)
        await a.engine.syncNow()
        expect(standIn.song('s1')?.state).toBe('synced')
        expect(a.engine.state.activity.retryAt).toBeNull()
    })

    it('offline, nothing is lost and everything is sent once back', async () => {
        const {a, standIn, later} = await signedIn()
        standIn.setOffline(true)
        await a.add('s1', 'Offline song', 'account')
        await a.engine.syncNow()
        expect(a.engine.state.activity.offline).toBe(true)
        expect(a.engine.state.songs.get('s1')?.status).toBe('waiting')
        standIn.setOffline(false)
        later(60_000)
        await a.engine.syncNow()
        expect(a.engine.state.activity.offline).toBe(false)
        expect(standIn.song('s1')?.song?.name).toBe('Offline song')
    })

    it('a put whose answer was lost is recognised as its own, with no conflict', async () => {
        const {a, standIn, later} = await signedIn()
        await a.add('s1', 'Lost answer', 'account')
        standIn.loseNextAnswer()
        await a.engine.syncNow()
        later(60_000)
        await a.engine.syncNow()
        expect(a.engine.state.changedElsewhere).toEqual([])
        expect(a.engine.state.songs.get('s1')?.status).toBe('up-to-date')
        expect(standIn.song('s1')?.version).toBe(1)
    })

    it('reading changes stopped half way goes on from the last change taken', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const a = w.device()
        await a.engine.start()
        await a.add('s1', 'First', 'account')
        await a.add('s2', 'Second', 'account')
        await a.engine.syncNow()
        let gets = 0
        const flaky: MusicService = {
            ...w.standIn.service,
            songs: {
                ...w.standIn.service.songs,
                get: async input => (gets++ === 1 ? {ok: false, error: {code: 'NO_ANSWER'}} : w.standIn.service.songs.get(input)),
            },
        }
        const b = w.device({service: flaky})
        await b.engine.start()
        expect(await b.name('s1')).toBe('First')
        expect(await b.name('s2')).toBeNull()
        const {position} = await b.memory.account(PROFILE.id)
        expect(position).toBe(1)
        w.later(60_000)
        await b.engine.syncNow()
        expect(await b.name('s2')).toBe('Second')
    })

    it('reads the order of changes a page at a time', async () => {
        const {a, b, standIn} = await signedIn()
        standIn.setAllowed(300)
        await a.engine.syncNow()
        for (let i = 0; i < 205; i++) await a.add(`s${i}`, `Song ${i}`, 'account')
        await a.engine.syncNow()
        const before = standIn.calls.filter(call => call === 'changes.read').length
        await b.engine.syncNow()
        expect(standIn.calls.filter(call => call === 'changes.read').length - before).toBe(2)
        expect(b.library.songsById.size).toBe(205)
    })

    it('a sign-in the service ended removes nothing', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'Still here', 'account')
        await a.engine.syncNow()
        standIn.endSignIn()
        await a.edit('s1', 'Still here, edited')
        await a.engine.syncNow()
        expect(a.engine.state.session.kind).toBe('ended')
        expect(await a.name('s1')).toBe('Still here, edited')
        expect(a.engine.state.songs.get('s1')?.status).toBe('waiting')
        standIn.signInAs(PROFILE)
        await a.engine.refreshSignIn()
        await a.engine.syncNow()
        expect(standIn.song('s1')?.song?.name).toBe('Still here, edited')
    })
})

describe('a device away longer than the service keeps deletions', () => {
    const AWAY = (CHANGES_KEPT_DAYS + 1) * 24 * 60 * 60 * 1000

    /**
     * Two devices signed in. B reads changes through a service that notes each answer, and that
     * can cut a catch-up off with no answer after its first page from the start.
     */
    async function twoDevices() {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const answers: string[] = []
        let cut = false
        const read: MusicService['changes']['read'] = async input => {
            const catchingUp = answers.at(-2) === 'PLACE_FORGOTTEN' && answers.at(-1) === 'page from the start'
            if (cut && input.after > 0 && catchingUp) {
                cut = false
                answers.push('NO_ANSWER')
                return {ok: false, error: {code: 'NO_ANSWER'}}
            }
            const answer = await w.standIn.service.changes.read(input)
            answers.push(answer.ok ? (input.after === 0 ? 'page from the start' : 'page') : answer.error.code)
            return answer
        }
        const a = w.device()
        const b = w.device({service: {...w.standIn.service, changes: {read}}})
        await a.engine.start()
        await b.engine.start()
        return {...w, a, b, answers, cutCatchUp: () => { cut = true }}
    }

    type Device = Awaited<ReturnType<typeof twoDevices>>['a']

    async function addFolder(device: Device, name: string) {
        await device.library.writeFolder({id: 'folder-1', name, sortOrder: 'alphabetical'})
        await device.engine.folderSaved('folder-1')
    }

    async function remove(device: Device, songId: string, folder: boolean) {
        await device.library.removeSong(songId)
        await device.engine.songRemoved(songId)
        if (!folder) return
        await device.library.removeFolder('folder-1')
        await device.engine.folderRemoved('folder-1')
    }

    it('catches up from the start, and holds what the Account holds, as before', async () => {
        const {a, b, answers, later} = await twoDevices()
        await a.add('kept', 'Kept', 'account')
        await a.add('changed', 'Changed', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        // While B is away, A edits, adds, and deletes a song B never had.
        await a.edit('changed', 'Changed on A')
        await a.add('new', 'New', 'account')
        await a.add('brief', 'Brief', 'account')
        await a.engine.syncNow()
        await remove(a, 'brief', false)
        await a.engine.syncNow()
        later(AWAY)
        await b.engine.syncNow()
        expect(answers.slice(-2)).toEqual(['PLACE_FORGOTTEN', 'page from the start'])
        expect(await b.name('kept')).toBe('Kept')
        expect(await b.name('changed')).toBe('Changed on A')
        expect(await b.name('new')).toBe('New')
        expect(await b.library.song('brief')).toBeNull()
        expect([...b.engine.state.songs.values()].map(mark => mark.status)).toEqual(['up-to-date', 'up-to-date', 'up-to-date'])
        expect(b.engine.state.keptAsLocal).toEqual([])
        const {position} = await a.memory.account(PROFILE.id)
        expect(await b.memory.account(PROFILE.id)).toMatchObject({position, catchUp: null})
        // And it reads on from its place again.
        await a.edit('kept', 'Kept, then edited')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(answers.at(-1)).toBe('page')
        expect(await b.name('kept')).toBe('Kept, then edited')
    })

    it('a song and a folder deleted elsewhere meanwhile leave this device, as a deletion read late', async () => {
        const {a, b, standIn, later} = await twoDevices()
        await addFolder(a, 'Favourites')
        await a.add('gone', 'Gone', 'account')
        await a.add('stays', 'Stays', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.name('gone')).toBe('Gone')
        expect(b.library.foldersById.has('folder-1')).toBe(true)
        await remove(a, 'gone', true)
        await a.engine.syncNow()
        later(AWAY)
        await b.engine.syncNow()
        expect(standIn.song('gone')).toBeNull()
        expect(await b.library.song('gone')).toBeNull()
        expect(await b.memory.song('gone')).toBeUndefined()
        expect(b.engine.state.keptAsLocal).toEqual([])
        expect(b.library.foldersById.has('folder-1')).toBe(false)
        expect(await b.memory.folder('folder-1')).toBeUndefined()
        expect(await b.name('stays')).toBe('Stays')
        await b.engine.syncNow()
        expect(standIn.song('gone')).toBeNull()
        expect(standIn.folder('folder-1')).toBeNull()
    })

    it('a song edited here meanwhile and deleted elsewhere stays here, as a Local Song', async () => {
        const {a, b, standIn, later} = await twoDevices()
        await addFolder(a, 'Favourites')
        await a.add('s1', 'Shared', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await b.edit('s1', 'Edited on B')
        await addFolder(b, 'Renamed on B')
        await remove(a, 's1', true)
        await a.engine.syncNow()
        later(AWAY)
        await b.engine.syncNow()
        expect(await b.name('s1')).toBe('Edited on B')
        expect(b.engine.state.songs.has('s1')).toBe(false)
        expect(b.engine.state.keptAsLocal).toEqual(['s1'])
        expect(standIn.song('s1')).toBeNull()
        expect(standIn.allowance().used).toBe(0)
        // A folder renamed here goes back to the Account: the last write to reach it wins.
        expect(b.library.foldersById.get('folder-1')?.name).toBe('Renamed on B')
        expect(standIn.folder('folder-1')).toMatchObject({name: 'Renamed on B', removed: false})
    })

    it('loses nothing when the catch-up is cut off half way, and goes on from where it stopped', async () => {
        const {a, b, standIn, answers, later, cutCatchUp} = await twoDevices()
        standIn.setAllowed(300)
        await a.add('early', 'Early', 'account')
        await a.add('gone', 'Gone', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await remove(a, 'gone', false)
        await a.engine.syncNow()
        for (let i = 0; i < 205; i++) await a.add(`s${i}`, `Song ${i}`, 'account')
        await a.engine.syncNow()
        later(AWAY)
        cutCatchUp()
        await b.engine.syncNow()
        expect(answers.slice(-3)).toEqual(['PLACE_FORGOTTEN', 'page from the start', 'NO_ANSWER'])
        expect(b.engine.state.activity.offline).toBe(true)
        // Nothing is settled before the read reaches the end, and the first page named 'early'.
        expect(await b.name('gone')).toBe('Gone')
        expect(await b.name('early')).toBe('Early')
        expect((await b.memory.account(PROFILE.id)).catchUp).toEqual({songs: ['gone'], folders: []})
        later(60_000)
        await b.engine.syncNow()
        expect(answers.filter(answer => answer === 'PLACE_FORGOTTEN')).toHaveLength(1)
        expect(await b.library.song('gone')).toBeNull()
        expect(await b.name('early')).toBe('Early')
        expect(b.engine.state.songs.get('early')?.status).toBe('up-to-date')
        expect(b.library.songsById.size).toBe(206)
        expect(b.engine.state.keptAsLocal).toEqual([])
        expect((await b.memory.account(PROFILE.id)).catchUp).toBeNull()
    })

    it('a new device that reads from the start over several pages is not told to start again on a later page', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const a = w.device()
        await a.engine.start()
        for (const id of ['old-1', 'old-2', 'old-3', 'brief']) await a.add(id, `Song ${id}`, 'account')
        await a.engine.syncNow()
        await remove(a, 'brief', false)
        await a.engine.syncNow()
        // The service forgets the deletion, whose place is after the end of a first page of two.
        w.later(AWAY)
        const reads: {after: number, reading: string | undefined, answer: string}[] = []
        const read: MusicService['changes']['read'] = async input => {
            if (reads.length >= 30) throw new Error('the read from the start does not end')
            // Pages of two here, as a long collection has pages of 200.
            const answer = await w.standIn.service.changes.read({...input, limit: 2})
            reads.push({after: input.after, reading: input.reading, answer: answer.ok ? 'page' : answer.error.code})
            return answer
        }
        const c = w.device({service: {...w.standIn.service, changes: {read}}})
        await c.engine.start()
        await c.engine.syncNow()
        expect(reads.map(r => r.answer)).not.toContain('PLACE_FORGOTTEN')
        // The first page of a read sends nothing, and each later page what the page before answered.
        expect(reads.slice(0, 2).map(r => r.after)).toEqual([0, 2])
        expect(reads[0]?.reading).toBeUndefined()
        expect(reads[1]?.reading).toMatch(/^0\./)
        for (const id of ['old-1', 'old-2', 'old-3']) expect(await c.name(id)).toBe(`Song ${id}`)
        expect(await c.library.song('brief')).toBeNull()
        expect((await c.memory.account(PROFILE.id)).catchUp).toBeNull()

        // A read from a later place does the same, and a new run of it starts a new read.
        for (const id of ['new-1', 'new-2', 'new-3']) await a.add(id, `Song ${id}`, 'account')
        await a.engine.syncNow()
        const before = reads.length
        await c.engine.syncNow()
        const later = reads.slice(before)
        const from = later[0]?.after ?? 0
        expect(from).toBeGreaterThan(0)
        expect(later.length).toBeGreaterThan(1)
        expect(later[0]?.reading).toBeUndefined()
        expect(later.slice(1).every(r => r.reading?.startsWith(`${from}.`) === true)).toBe(true)
        expect(await c.name('new-3')).toBe('Song new-3')
    })

    it('a read from the start during which a deletion is forgotten starts again, and misses nothing', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const a = w.device()
        await a.engine.start()
        for (const id of ['one', 'two', 'three']) await a.add(id, `Song ${id}`, 'account')
        await a.engine.syncNow()
        const answers: string[] = []
        let between = true
        const read: MusicService['changes']['read'] = async input => {
            if (answers.length >= 30) throw new Error('the read does not end')
            // After the first page from the start, the song it gave is deleted elsewhere and the
            // notice of it removed for good, before the next page is asked for.
            if (between && input.after > 0) {
                between = false
                await remove(a, 'one', false)
                await a.engine.syncNow()
                w.later(AWAY)
            }
            const answer = await w.standIn.service.changes.read({...input, limit: 1})
            answers.push(answer.ok ? 'page' : answer.error.code)
            return answer
        }
        const c = w.device({service: {...w.standIn.service, changes: {read}}})
        await c.engine.start()
        await c.engine.syncNow()
        expect(answers.filter(answer => answer === 'PLACE_FORGOTTEN')).toHaveLength(1)
        expect(await c.library.song('one')).toBeNull()
        expect(await c.name('two')).toBe('Song two')
        expect(await c.name('three')).toBe('Song three')
        expect((await c.memory.account(PROFILE.id)).catchUp).toBeNull()
    })

    it('a song moved back to its device elsewhere is forgotten as a deletion is, and this device keeps its copy', async () => {
        const {a, b, standIn, answers, later} = await twoDevices()
        await a.add('s1', 'Private', 'account')
        await a.add('stays', 'Stays', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await a.engine.moveToDevice(['s1'])
        await a.engine.syncNow()
        later(AWAY)
        await b.engine.syncNow()
        expect(answers.slice(-2)).toEqual(['PLACE_FORGOTTEN', 'page from the start'])
        expect(standIn.song('s1')).toBeNull()
        expect(await b.name('stays')).toBe('Stays')
        expect((await b.memory.account(PROFILE.id)).catchUp).toBeNull()
    })
})

describe('when the service refuses the Account, or another signs in', () => {
    it('an Account refused is said so, and nothing is removed', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'Kept', 'account')
        await a.engine.syncNow()
        standIn.refuseAccount('suspended')
        await a.engine.syncNow()
        expect(a.engine.state.session).toEqual({kind: 'refused', profile: PROFILE, reason: 'suspended'})
        expect(await a.name('s1')).toBe('Kept')
    })

    it('another Account signing in after a sign-in ended takes the first one\'s songs off the device', async () => {
        const {a, standIn} = await signedIn()
        await a.add('sent', 'Sent', 'account')
        await a.engine.syncNow()
        standIn.endSignIn()
        await a.engine.syncNow()
        await a.edit('sent', 'Sent, then edited')
        await a.add('local', 'Local', 'device')
        standIn.signInAs({id: 'profile-two-abcdef', displayName: 'Two'})
        await a.engine.refreshSignIn()
        expect(a.engine.state.session).toMatchObject({kind: 'signed-in', profile: {id: 'profile-two-abcdef'}})
        expect(await a.name('sent')).toBe('Sent, then edited')
        expect(a.engine.state.songs.has('sent')).toBe(false)
        expect(await a.name('local')).toBe('Local')
    })
})

describe('signing out [0037]', () => {
    it('sends what waits, then removes the Account\'s songs and keeps the Local Songs', async () => {
        const {a, standIn} = await signedIn()
        await a.add('synced', 'In the account', 'account')
        await a.add('local', 'On the device', 'device')
        expect(await a.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(standIn.song('synced')?.song?.name).toBe('In the account')
        expect(await a.library.song('synced')).toBeNull()
        expect(await a.name('local')).toBe('On the device')
        expect(a.engine.state.session.kind).toBe('signed-out')
        expect(standIn.calls).toContain('signIn.end')
    })

    it('when what waits cannot be sent, says which and keeps them as Local Songs if asked', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'Unsent', 'account')
        standIn.setOffline(true)
        const outcome = await a.engine.signOut()
        expect(outcome).toEqual({kind: 'waiting', songs: ['s1']})
        expect(a.engine.state.signOut).toEqual({waiting: ['s1']})
        await a.engine.finishSignOut(true)
        expect(await a.name('s1')).toBe('Unsent')
        expect(a.engine.state.session.kind).toBe('signed-out')
        expect((await a.memory.device()).endOwed).toBe(true)
        standIn.setOffline(false)
        await a.engine.refreshSignIn()
        expect(standIn.calls.at(-2)).toBe('signIn.end')
    })

    it('removes them when the person says so', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'Unsent', 'account')
        standIn.setOffline(true)
        await a.engine.signOut()
        expect(await a.engine.finishSignOut(false)).toEqual({kind: 'signed-out', kept: []})
        expect(await a.library.song('s1')).toBeNull()
    })

    it('removes only the songs the person was asked about as they were: what changed since stays, as a Local Song', async () => {
        const {a, standIn} = await signedIn()
        await a.add('asked', 'Asked about', 'account')
        await a.add('edited', 'Edited later', 'account')
        standIn.setOffline(true)
        expect(await a.engine.signOut()).toEqual({kind: 'waiting', songs: ['asked', 'edited']})
        // While the question is open, another tab edits one of them and adds a song of its own.
        const other = a.tab()
        await a.edit('edited', 'Edited after the question', other)
        await a.add('added', 'Added after the question', 'account', other)
        expect(await a.engine.finishSignOut(false)).toEqual({kind: 'signed-out', kept: ['edited', 'added']})
        expect(await a.library.song('asked')).toBeNull()
        expect(await a.name('edited')).toBe('Edited after the question')
        expect(await a.name('added')).toBe('Added after the question')
        // Kept as Local Songs: the signed-out device has no record of them.
        expect(a.engine.state.session.kind).toBe('signed-out')
        expect((await a.memory.songs()).map(record => record.id)).toEqual([])
    })

    it('does nothing when another Account was signed in while the person was asked', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'Unsent', 'account')
        standIn.setOffline(true)
        await a.engine.signOut()
        // Another tab signs in to another Account meanwhile.
        standIn.setOffline(false)
        const other = a.tab()
        const TWO = {id: 'profile-two-abcdef', displayName: 'Two'}
        standIn.signInAs(TWO)
        await other.refreshSignIn()
        await a.add('theirs', 'The other Account\'s', 'account', other)
        const calls = standIn.calls.length
        expect(await a.engine.finishSignOut(false)).toEqual({kind: 'account-changed'})
        expect(standIn.calls.slice(calls)).not.toContain('signIn.end')
        expect(a.engine.state.session).toMatchObject({kind: 'signed-in', profile: TWO})
        expect(a.engine.state.signOut).toBeNull()
        expect(await a.name('theirs')).toBe('The other Account\'s')
        // A sign-out asked for the first Account is refused the same way.
        expect(await a.engine.signOut(PROFILE.id)).toEqual({kind: 'account-changed'})
        expect(a.engine.state.session.kind).toBe('signed-in')
    })

    it('owes the service the end of a sign-out made offline, and pays it before a new sign-in', async () => {
        const {a, standIn} = await signedIn()
        standIn.setOffline(true)
        expect(await a.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect((await a.memory.device()).endOwed).toBe(true)
        expect(await a.engine.settleSignOut()).toBe(false)
        standIn.setOffline(false)
        expect(await a.engine.settleSignOut()).toBe(true)
        expect((await a.memory.device()).endOwed).toBe(false)
        // The sign-in that follows is not ended when the App opens on its return.
        standIn.signInAs(PROFILE)
        const calls = standIn.calls.length
        await a.engine.start()
        expect(standIn.calls.slice(calls)).not.toContain('signIn.end')
        expect(a.engine.state.session).toEqual({kind: 'signed-in', profile: PROFILE})
    })
})

describe('the first sign-in on a device with songs', () => {
    it('offers once to move them, newest first, up to the Allowance', async () => {
        const w = world()
        w.standIn.setAllowed(2)
        const a = w.device()
        await a.engine.start()
        for (const id of ['old', 'middle', 'new']) await a.add(id, id)
        w.standIn.signInAs(PROFILE)
        await a.engine.refreshSignIn()
        expect(a.engine.state.songs.size).toBe(0)
        expect(a.engine.state.firstSignInOffer).toEqual({songs: ['new', 'middle', 'old'], preselected: ['new', 'middle'], allFit: false, room: 2})
        await a.engine.answerFirstSignInOffer(['new', 'middle'], {account: PROFILE.id})
        await a.engine.syncNow()
        expect(w.standIn.allowance()).toEqual({allowed: 2, used: 2})
        expect(a.engine.state.firstSignInOffer).toBeNull()
    })

    /** A device with `ids`' songs, the oldest first, and PROFILE signed in on it for the first time. */
    async function firstSignIn(ids: string[], allowed = 50) {
        const w = world()
        w.standIn.setAllowed(allowed)
        const a = w.device()
        await a.engine.start()
        for (const id of ids) await a.add(id, id)
        w.standIn.signInAs(PROFILE)
        await a.engine.refreshSignIn()
        return {...w, a}
    }

    it('"Move all" read when the offer opened moves nothing once the room has shrunk, and it is offered again', async () => {
        const {a, standIn} = await firstSignIn(['old', 'middle', 'new'], 3)
        const all = a.engine.state.firstSignInOffer?.songs ?? []
        expect(a.engine.state.firstSignInOffer?.allFit).toBe(true)
        // Another device fills a place while the person reads the offer.
        await standIn.service.songs.put({id: 'elsewhere', startedFrom: 0, file: new File([gzipSync(strToU8(JSON.stringify({...buildComposedSong().serialize(), id: 'elsewhere'})))], 'elsewhere.json.gz')})
        await a.engine.syncNow()
        expect(await a.engine.answerFirstSignInOffer(all, {account: PROFILE.id})).toEqual({kind: 'no-room', allowance: {allowed: 3, used: 1}, needed: 3, room: 2})
        expect([...a.engine.state.songs.keys()]).toEqual(['elsewhere'])
        expect(a.engine.state.firstSignInOffer).toMatchObject({allFit: false, room: 2})
        expect(await a.engine.answerFirstSignInOffer(['new', 'middle'], {account: PROFILE.id})).toMatchObject({kind: 'moved', songs: ['new', 'middle']})
        expect(a.engine.state.firstSignInOffer).toBeNull()
    })

    it('a chart and the song it is played over count together against the room', async () => {
        const {a} = await firstSignIn(['tune'], 1)
        const chart = new VsrgSong('Chart')
        chart.audioSongId = 'tune'
        await a.library.writeSong({...chart.serialize(), id: 'chart', folderId: null})
        expect(await a.engine.answerFirstSignInOffer(['chart'], {account: PROFILE.id})).toMatchObject({kind: 'no-room', needed: 2, room: 1})
        expect(a.engine.state.firstSignInOffer).not.toBeNull()
    })

    it('an answer given for another Account, or for songs all gone, does nothing, and the offer stays', async () => {
        const {a} = await firstSignIn(['old', 'new'])
        expect(await a.engine.answerFirstSignInOffer(['new'], {account: 'profile-two-abcdef'})).toEqual({kind: 'account-changed'})
        expect(await a.engine.answerFirstSignInOffer([], {account: null})).toEqual({kind: 'account-changed'})
        await a.library.removeSong('new')
        await a.engine.songRemoved('new')
        expect(await a.engine.answerFirstSignInOffer(['new'], {account: PROFILE.id})).toEqual({kind: 'song-changed', songs: ['new']})
        expect(a.engine.state.songs.size).toBe(0)
        expect(a.engine.state.firstSignInOffer?.songs).toEqual(['old'])
    })

    it('two tabs that both answer it act once: the second answer does nothing', async () => {
        const {a} = await firstSignIn(['old', 'new'])
        const other = a.tab()
        await other.start()
        expect(other.state.firstSignInOffer).not.toBeNull()
        const [first, second] = await Promise.all([
            a.engine.answerFirstSignInOffer([], {account: PROFILE.id}),
            other.answerFirstSignInOffer(['old', 'new'], {account: PROFILE.id}),
        ])
        expect(first).toEqual({kind: 'later'})
        expect(second).toEqual({kind: 'answered'})
        await a.engine.syncNow()
        expect(a.engine.state.songs.size).toBe(0)
        // The other tab heard it: its offer is gone too.
        expect(other.state.firstSignInOffer).toBeNull()
    })
})

describe('an answer holds only for the Account it was asked for', () => {
    it('a new song chosen for another Account, or asked while nobody was signed in, stays on this device', async () => {
        const {a, standIn} = await signedIn()
        await a.library.writeSong({...buildComposedSong().serialize(), id: 's1', name: 'One', folderId: null})
        await a.library.writeSong({...buildComposedSong().serialize(), id: 's2', name: 'Two', folderId: null})
        expect(await a.engine.songAdded('s1', {place: 'account', account: 'profile-two-abcdef'})).toEqual({place: 'device', notKept: {kind: 'account-changed'}})
        expect(await a.engine.songAdded('s2', {place: 'device', account: null})).toEqual({place: 'device', notKept: {kind: 'account-changed'}})
        await a.engine.syncNow()
        expect(a.engine.state.songs.size).toBe(0)
        expect(standIn.song('s1')).toBeNull()
        // The last choice of the Account signed in is not the other one's.
        expect(a.engine.state.lastPlace).toBe('account')
    })

    it('a choice for the Account signed in once it signed out puts the song on this device', async () => {
        const {a} = await signedIn()
        const asked = chosen('account', a.engine)
        await a.engine.signOut()
        await a.library.writeSong({...buildComposedSong().serialize(), id: 's1', name: 'One', folderId: null})
        expect(await a.engine.songAdded('s1', asked)).toEqual({place: 'device', notKept: {kind: 'account-changed'}})
        // Asked for nobody, and nobody signed in: nothing to say.
        expect(await a.engine.songAdded('s1', {place: 'device', account: null})).toBeNull()
    })

    it('songs chosen to move for another Account do not move', async () => {
        const {a} = await signedIn()
        await a.add('s1', 'One', 'device')
        expect(await a.engine.moveToAccount(['s1'], {account: 'profile-two-abcdef'})).toEqual({kind: 'account-changed'})
        expect(a.engine.state.songs.size).toBe(0)
        expect(await a.engine.moveToAccount(['s1'], {account: PROFILE.id})).toMatchObject({kind: 'moved', done: ['s1']})
    })
})

describe('folders', () => {
    it('travel with Synced Songs, and a removal leaves the songs out of the folder', async () => {
        const {a, b} = await signedIn()
        await a.library.writeFolder({id: 'folder-1', name: 'Favourites', sortOrder: 'alphabetical'})
        await a.engine.folderSaved('folder-1')
        await a.library.writeSong({...buildComposedSong().serialize(), id: 's1', name: 'In it', folderId: 'folder-1'})
        await a.engine.songAdded('s1', chosen('account', a.engine))
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(b.library.foldersById.get('folder-1')?.name).toBe('Favourites')
        expect((await b.library.song('s1'))?.folderId).toBe('folder-1')
        await b.library.removeFolder('folder-1')
        await b.engine.folderRemoved('folder-1')
        await b.engine.songSaved('s1')
        await b.engine.syncNow()
        await a.engine.syncNow()
        expect(a.library.foldersById.has('folder-1')).toBe(false)
        expect((await a.library.song('s1'))?.folderId).toBeNull()
        expect(a.engine.state.changedElsewhere).toEqual([])
    })
})

describe('two tabs of one device', () => {
    it('do not send the same change twice', async () => {
        const {a, standIn} = await signedIn()
        const other = a.tab()
        await other.start()
        await a.add('s1', 'Once', 'account')
        await Promise.all([a.engine.syncNow(), other.syncNow(), a.engine.syncNow()])
        expect(standIn.calls.filter(call => call === 'songs.put')).toHaveLength(1)
    })

    it('do not fetch one change twice, and each sees what the other did', async () => {
        const {a, b, standIn} = await signedIn()
        const other = b.tab()
        await other.start()
        await a.add('s1', 'Arrives', 'account')
        await a.engine.syncNow()
        const gets = standIn.calls.filter(call => call === 'songs.get').length
        await Promise.all([b.engine.syncNow(), other.syncNow()])
        expect(standIn.calls.filter(call => call === 'songs.get').length - gets).toBe(1)
        expect(other.state.songs.get('s1')?.status).toBe('up-to-date')
    })

    it('an edit in one tab while the other sends is not lost', async () => {
        const {a, standIn, later} = await signedIn()
        const other = a.tab()
        await other.start()
        await a.add('s1', 'v1', 'account')
        later(SEND_HOLD_MS)
        const sending = other.nudge()
        await a.edit('s1', 'v2')
        await sending
        later(SEND_HOLD_MS)
        await a.engine.nudge()
        expect(standIn.song('s1')?.song?.name).toBe('v2')
        expect(a.engine.state.songs.get('s1')?.status).toBe('up-to-date')
    })
})

describe('the device\'s memory in IndexedDB', () => {
    it('serves the engine as the memory in this tab does', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const a = w.device({memory: indexedDbSyncMemory(`sync-test-${Math.random()}`)})
        await a.engine.start()
        await a.add('s1', 'Stored', 'account')
        await a.engine.syncNow()
        expect(w.standIn.song('s1')?.version).toBe(1)
        expect(await a.memory.song('s1')).toMatchObject({account: PROFILE.id, intent: 'synced', version: 1, changed: false})
        expect((await a.memory.account(PROFILE.id)).position).toBe(1)
    })
})
