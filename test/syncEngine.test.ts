import {describe, expect, it, vi} from 'vite-plus/test'
import {PickFailed, SyncEngine, type ChosenPlace, type EditedSave, type PageVisibility, type SyncClock, type SyncEngineParts} from '../src/lib/sync/engine'
import {inMemoryDevice, type DeviceLibrary, type InMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory, parseAccountRecord, parseDeviceRecord, type SyncMemory} from '../src/lib/sync/memory'
import {indexedDbSyncMemory} from '../src/lib/sync/indexedDbMemory'
import {READ_ON_RETURN_MS, SEND_GAP_MS, SEND_HOLD_MS, SIGNED_OUT_CHECK_EVERY_MS, SIGNED_OUT_CHECK_ON_ACCOUNT_MS, type OpenedVersion} from '../src/lib/sync/rules'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {musicServiceStandIn, type MusicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock, type SyncLock} from '../src/lib/sync/tabs'
import {MemoryReplaced} from '../src/lib/sync/replaced'
import {missedWrites} from '../src/lib/sync/outsideMemory'
import {SaveTurns} from '../src/lib/music/saveTurns'
import {sameSong} from '../src/lib/sync/songFile'
import {CHANGES_KEPT_DAYS, type MusicService} from '../src/lib/sync/service'
import {gzipSync, strToU8} from 'fflate'
import {buildComposedSong} from './builders'
import {readFixture} from './golden'
import {VsrgSong} from './imports'

// The sync engine against the stand-in of the music App Service: devices that each have their own
// songs and memory, and tabs of one device that share them. Timers never fire on their own here:
// each test makes the engine read and send by calling it, and moves the clock itself.

const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}

/** The name keeping both gives a copy, as the interface words it in English. */
const copyName = (name: string) => `${name} (this device)`

/** A lock within one tab that counts the tasks waiting for it, so a test can see one wait. */
function countedLock(): SyncLock & {readonly waiting: number} {
    const inner = inTabLock()
    let waiting = 0
    return {
        get waiting() { return waiting },
        run<T>(task: () => Promise<T>): Promise<T> {
            waiting += 1
            return inner.run(() => {
                waiting -= 1
                return task()
            })
        },
    }
}

/** `place`, as a prompt answers it on `engine`: asked for the Account signed in there now. */
function chosen(place: 'account' | 'device', engine: SyncEngine): ChosenPlace {
    const {session} = engine.state
    return {place, account: session.kind === 'signed-out' ? null : session.profile.id}
}

function world() {
    let now = 1_700_000_000_000
    const clock: SyncClock = {now: () => now, after: () => () => {}}
    const standIn = musicServiceStandIn(clock)
    function device(options: {memory?: SyncMemory, service?: MusicService, refused?: SyncEngineParts['refused'], missed?: SyncEngineParts['missed']} = {}) {
        const memory = options.memory ?? inMemorySyncMemory()
        const library = inMemoryDevice()
        const lock = countedLock()
        const songLock = countedLock()
        const tabs = inMemoryTabs()
        const tab = () => new SyncEngine({
            service: options.service ?? standIn.service, memory, device: library, lock, songLock, clock, tabs: tabs.channel(),
            refused: options.refused, missed: options.missed,
        })
        const engine = tab()
        return {
            memory, library, engine, tab,
            /** Whether a task waits for one of this device's locks. */
            waiting: () => lock.waiting > 0 || songLock.waiting > 0,
            /** A song made on this device, as a prompt or a copy adds it. */
            async add(id: string, name: string, place?: 'account' | 'device', on = engine) {
                await library.writeSong({...buildComposedSong().serialize(), id, name, folderId: null})
                await on.songAdded(id, place === undefined ? undefined : chosen(place, on))
            },
            /** A song made on this device in the folder `folderId`, as a prompt adds it. */
            async addIn(id: string, name: string, folderId: string, place?: 'account' | 'device') {
                await library.writeSong({...buildComposedSong().serialize(), id, name, folderId})
                await engine.songAdded(id, place === undefined ? undefined : chosen(place, engine))
            },
            /** Moves a song to the folder `folderId`, or out of every folder, as the Songs Panel does. */
            async file(id: string, folderId: string | null) {
                const song = await library.song(id)
                if (song === null) throw new Error(`no song ${id}`)
                await library.writeSong({...song, folderId})
                await engine.songSaved(id)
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

type TestDevice = ReturnType<ReturnType<typeof world>['device']>

/** A composed song as an older build stored it, in format v4, which the service does not read. */
function olderSong(id: string, name: string): SerializedSong {
    return {...readFixture('composed-song-v4').serialized, id, name, folderId: null}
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

describe('songs written while sync did not listen, as when its start failed', () => {
    /** Two devices holding one song of the Account, the first of which then runs with no sync. */
    async function apart() {
        localStorage.clear()
        const missed = missedWrites('missed-writes-test')
        const w = world()
        w.standIn.signInAs(PROFILE)
        const a = w.device({missed})
        const b = w.device()
        await a.engine.start()
        await a.add('s1', 'Together', 'account')
        await a.engine.syncNow()
        await b.engine.start()
        await b.engine.syncNow()
        expect(await b.name('s1')).toBe('Together')
        a.engine.stop()
        /** The App's write with nothing listening (syncHooks.written). */
        const writeAlone = async (name: string) => {
            const song = await a.library.song('s1')
            if (song === null) throw new Error('no song')
            missed.note('s1', 'content')
            await a.library.writeSong({...song, name})
        }
        return {...w, a, b, missed, writeAlone}
    }

    it('go to the Account from the next start', async () => {
        const {a, b, missed, writeAlone} = await apart()
        await writeAlone('Edited alone')
        const next = a.tab()
        await next.start()
        expect(next.state.songs.get('s1')?.status).toBe('waiting')
        expect(missed.all().size).toBe(0)
        await next.syncNow()
        await b.engine.syncNow()
        expect(await b.name('s1')).toBe('Edited alone')
    })

    it('are never written over by a version another device sent meanwhile: the person picks', async () => {
        const {a, b, writeAlone} = await apart()
        await writeAlone('Edited alone')
        await b.edit('s1', 'Edited on the other')
        await b.engine.syncNow()
        const next = a.tab()
        await next.start()
        await next.syncNow()
        expect(await a.name('s1')).toBe('Edited alone')
        expect(next.state.changedElsewhere).toEqual(['s1'])
        expect((await next.heldVersion('s1'))?.name).toBe('Edited on the other')
    })

    it('are noted before an editor is told that sync runs, so that a song it opens then is saved into, not kept apart', async () => {
        const {a, writeAlone} = await apart()
        await writeAlone('Edited alone')
        const next = a.tab()
        const opening = new Promise<Awaited<ReturnType<SyncEngine['openSong']>>>(resolve => {
            const stop = next.subscribe(() => {
                if (!next.stateRead) return
                queueMicrotask(() => stop())
                resolve(next.openSong('s1'))
            })
        })
        await next.start()
        const opened = await opening
        if (opened === null) throw new Error('no song')
        const saved = await next.saveEdited({...opened.song, name: 'Edited again'}, opened.opened, copyName)
        expect(saved.kind).toBe('saved')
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

    it('sends one song held back at once when asked for it alone, as Share asks, and holds the others', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'Shared', 'account')
        await a.add('s2', 'Other', 'account')
        await a.engine.nudge()
        expect(standIn.song('s1')).toBeNull()
        await a.engine.syncNow('s1')
        expect(standIn.song('s1')).toMatchObject({version: 1, song: {name: 'Shared'}})
        expect(standIn.song('s2')).toBeNull()
        expect(a.engine.state.songs.get('s2')?.status).toBe('waiting')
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
        // Random text barely compresses, so the file stays over the limit. It goes in a field the
        // song keeps: a key the format does not have is left out before the song is sent.
        const noise = Array.from({length: 1_600_000}, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join('')
        if (!('tracks' in song)) throw new Error('not a composed song')
        const [first, ...rest] = song.tracks
        if (first === undefined) throw new Error('no track')
        await a.library.writeSong({...song, tracks: [{...first, instrument: {...first.instrument, alias: noise}}, ...rest]})
        await a.engine.songSaved('big')
        await a.engine.syncNow()
        expect(standIn.calls).not.toContain('songs.put')
        expect(a.engine.state.songs.get('big')).toEqual({status: 'refused', refusal: {code: 'FILE_TOO_LARGE', edit: 2}})
        await a.library.writeSong({...song, name: 'small again'})
        await a.engine.songSaved('big')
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

    it('goes up in the current format when the device keeps the song in an older one, and the device copy stays as it is', async () => {
        const {a, b, standIn} = await signedIn()
        await a.library.writeSong(olderSong('old', 'Older format'))
        await a.engine.songAdded('old', chosen('account', a.engine))
        await a.engine.syncNow()
        expect(standIn.song('old')).toMatchObject({state: 'synced', song: {name: 'Older format', version: 5}})
        expect(a.engine.state.songs.get('old')?.status).toBe('up-to-date')
        expect((await a.library.song('old'))?.version).toBe(4)
        await b.engine.syncNow()
        expect((await b.library.song('old'))?.version).toBe(5)
    })

    it('sends again, once asked, a song refused as no song before it went in the current format', async () => {
        const {a, standIn} = await signedIn()
        await a.library.writeSong(olderSong('old', 'Refused before'))
        await a.engine.songAdded('old', chosen('account', a.engine))
        // As an earlier build left it: sent as stored, and refused for its older format.
        await a.memory.changeSong('old', (stored) => stored && {
            ...stored, refusal: {code: 'NOT_A_SONG', reason: 'old-version', edit: stored.edit},
        })
        await a.engine.syncNow()
        expect(standIn.song('old')).toBeNull()
        expect(await a.engine.retryRefused()).toBe(1)
        await a.engine.syncNow()
        expect(standIn.song('old')).toMatchObject({state: 'synced', song: {name: 'Refused before', version: 5}})
        expect(a.engine.state.songs.get('old')?.status).toBe('up-to-date')
        expect(await a.engine.retryRefused()).toBe(0)
    })

    it('tells of each song the service did not take, with its name and why', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const told: unknown[] = []
        const a = w.device({refused: (song, refusal) => told.push({song, refusal})})
        await a.engine.start()
        await a.library.writeSong({...buildComposedSong().serialize(), id: 'newer', name: 'From the future', folderId: null, version: 999})
        await a.engine.songAdded('newer', chosen('account', a.engine))
        await a.add('fine', 'Fine', 'account')
        await a.engine.syncNow()
        expect(told).toEqual([{song: {id: 'newer', name: 'From the future'}, refusal: {code: 'NOT_A_SONG', reason: 'newer-version', edit: 1}}])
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
        await b.engine.resolveConflict('s1', 'device', copyName)
        await b.engine.syncNow()
        expect(standIn.song('s1')).toMatchObject({version: 3, song: {name: 'From B'}})
        await a.engine.syncNow()
        expect(await a.name('s1')).toBe('From B')
    })

    it('keep the Account\'s: this device takes it', async () => {
        const {b, standIn} = await conflict()
        await b.engine.resolveConflict('s1', 'account', copyName)
        await b.engine.syncNow()
        expect(await b.name('s1')).toBe('From A')
        expect(b.engine.state.songs.get('s1')?.status).toBe('up-to-date')
        expect(standIn.song('s1')?.version).toBe(2)
    })

    it('keep both: this device\'s becomes a separate Local Song, named as the owner chose', async () => {
        const {b} = await conflict()
        await b.engine.resolveConflict('s1', 'both', copyName)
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
        await b.engine.resolveConflict('s1', 'both', copyName)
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

    describe('a move back to a device that has not heard of a newer version', () => {
        /** Both hold s1; B then changes it, and signs out: the Account holds the only copy of the change. */
        async function changedAndSignedOut() {
            const w = await signedIn()
            await w.a.add('s1', 'Shared', 'account')
            await w.a.engine.syncNow()
            await w.b.engine.syncNow()
            await w.b.edit('s1', 'Better')
            expect(await w.b.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
            w.standIn.signInAs(PROFILE)
            return w
        }

        it('moves the newer version, not the one it had', async () => {
            const {a, standIn} = await changedAndSignedOut()
            expect(await a.engine.moveToDevice(['s1'])).toMatchObject({kind: 'moved', done: ['s1']})
            expect(standIn.song('s1')?.state).toBe('local')
            expect(await a.name('s1')).toBe('Better')
            expect(a.engine.state.songs.has('s1')).toBe(false)
        })

        it('does so too when the change lands just before the move is sent', async () => {
            const w = await signedIn()
            const {songs} = w.standIn.service
            let raced = false
            const c = w.device({service: {...w.standIn.service, songs: {...songs, makeLocal: async (input) => {
                if (!raced) {
                    raced = true
                    await w.b.edit('s1', 'Better')
                    await w.b.engine.syncNow()
                }
                return songs.makeLocal(input)
            }}}})
            await c.engine.start()
            await c.add('s1', 'Shared', 'account')
            await c.engine.syncNow()
            await w.b.engine.syncNow()
            expect(await c.engine.moveToDevice(['s1'])).toMatchObject({kind: 'moved', done: ['s1']})
            expect(w.standIn.song('s1')).toMatchObject({state: 'local', version: 3})
            expect(await c.name('s1')).toBe('Better')
        })

        it('moves nothing with an edit not sent here, and the person picks a version first', async () => {
            const {a, standIn} = await changedAndSignedOut()
            await a.edit('s1', 'Mine')
            expect(await a.engine.moveToDevice(['s1'])).toEqual({kind: 'choose-first', songs: ['s1']})
            expect(standIn.song('s1')).toMatchObject({state: 'synced', song: {name: 'Better'}})
            expect(await a.name('s1')).toBe('Mine')
            expect((await a.engine.heldVersion('s1'))?.name).toBe('Better')
            await a.engine.resolveConflict('s1', 'account', copyName)
            expect(await a.engine.moveToDevice(['s1'])).toMatchObject({done: ['s1']})
            expect(await a.name('s1')).toBe('Better')
        })

        it('holds both when the song was edited here while the move waited for a connection', async () => {
            const w = await signedIn()
            await w.a.add('s1', 'Shared', 'account')
            await w.a.engine.syncNow()
            await w.b.engine.syncNow()
            w.standIn.setOffline(true)
            expect(await w.a.engine.moveToDevice(['s1'])).toMatchObject({waiting: ['s1']})
            await w.a.edit('s1', 'Mine')
            w.standIn.setOffline(false)
            await w.b.edit('s1', 'Better')
            await w.b.engine.syncNow()
            w.later(60_000)
            await w.a.engine.syncNow()
            expect(w.standIn.song('s1')).toMatchObject({state: 'synced', song: {name: 'Better'}})
            expect(await w.a.name('s1')).toBe('Mine')
            expect(w.a.engine.state.changedElsewhere).toEqual(['s1'])
        })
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

    it('a song moved back to the Account before the device read its own move is put there at once', async () => {
        const {a, b, standIn} = await signedIn()
        await a.add('s1', 'Back and forth', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await a.engine.moveToDevice(['s1'])).toMatchObject({done: ['s1']})
        const from = standIn.calls.length
        expect(await a.engine.moveToAccount(['s1'])).toMatchObject({done: ['s1']})
        expect(standIn.calls.slice(from)).toEqual(['changes.read', 'songs.put', 'changes.read'])
        expect(standIn.song('s1')).toMatchObject({state: 'synced', version: 3})
        expect(a.engine.state.songs.get('s1')?.status).toBe('up-to-date')
        expect(a.engine.state.allowance).toEqual(standIn.allowance())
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

    it('says when the Account was last read, which a send alone does not move', async () => {
        const {a, later} = await signedIn()
        const started = a.engine.state.readAt
        expect(started).not.toBeNull()
        later(60_000)
        await a.add('s1', 'Read', 'account')
        await a.engine.syncNow()
        const read = a.engine.state.readAt
        expect(read).toBeGreaterThan(started!)
        later(60_000)
        await a.edit('s1', 'Sent alone')
        await a.engine.sendNow()
        expect(a.engine.state.readAt).toBe(read)
        later(60_000)
        await a.engine.syncByHand()
        expect(a.engine.state.readAt).toBeGreaterThan(read!)
    })

    it('a press of "Sync now" tries again at once after no answer, where the timed pass waits', async () => {
        const {a, standIn, later} = await signedIn()
        standIn.setOffline(true)
        await a.add('s1', 'Pressed', 'account')
        await a.engine.syncNow()
        expect(a.engine.state.activity.offline).toBe(true)
        expect(a.engine.state.activity.retryAt).not.toBeNull()
        standIn.setOffline(false)
        later(100)
        const calls = standIn.calls.length
        await a.engine.syncNow()
        expect(standIn.calls.length).toBe(calls)
        await a.engine.syncByHand()
        expect(standIn.song('s1')?.song?.name).toBe('Pressed')
        expect(a.engine.state.activity).toMatchObject({offline: false, retryAt: null})
    })

    it('a press of "Sync now" keeps to a limit on calls, in a tab that did not meet it too', async () => {
        const {a, standIn, later} = await signedIn()
        await a.add('s1', 'Limited', 'account')
        standIn.limitFor(30)
        await a.engine.syncNow()
        expect(a.engine.state.activity.limited).toBe(true)
        later(100)
        const other = a.tab()
        await other.start()
        expect(other.state.activity.limited).toBe(true)
        const calls = standIn.calls.length
        await a.engine.syncByHand()
        await other.syncByHand()
        expect(standIn.calls.length).toBe(calls)
        later(31_000)
        await a.engine.syncByHand()
        expect(standIn.song('s1')?.state).toBe('synced')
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

    it('a put whose answer was lost is recognised as its own when the device keeps the song in an older format', async () => {
        const {a, standIn, later} = await signedIn()
        await a.library.writeSong(olderSong('s1', 'Lost answer'))
        await a.engine.songAdded('s1', chosen('account', a.engine))
        standIn.loseNextAnswer()
        await a.engine.syncNow()
        later(60_000)
        await a.engine.syncNow()
        expect(a.engine.state.changedElsewhere).toEqual([])
        expect(a.engine.state.songs.get('s1')?.status).toBe('up-to-date')
        expect(standIn.song('s1')?.version).toBe(1)
        expect((await a.library.song('s1'))?.version).toBe(4)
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
        // 205 songs added and synced one by one: under two seconds alone, and past the default
        // five with the whole suite running beside it.
    }, 30000)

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
        // A sent its deletion without reading after it (ADR-0025): it reads it back with its next read.
        await a.engine.syncNow()
        const {position} = await a.memory.account(PROFILE.id)
        expect(await b.memory.account(PROFILE.id)).toMatchObject({position, catchUp: null})
        // And it reads on from its place again.
        await a.edit('kept', 'Kept, then edited')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(answers.at(-1)).toBe('page')
        expect(await b.name('kept')).toBe('Kept, then edited')
    })

    it('a song deleted elsewhere meanwhile stays here as a Local Song, in its folder, as nothing says it was not moved back there', async () => {
        const {a, b, standIn, later} = await twoDevices()
        await addFolder(a, 'Favourites')
        await a.addIn('gone', 'Gone', 'folder-1', 'account')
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
        expect(await b.name('gone')).toBe('Gone')
        expect(await b.memory.song('gone')).toBeUndefined()
        expect(b.engine.state.songs.has('gone')).toBe(false)
        expect(b.engine.state.keptAsLocal).toEqual([])
        // The folder it is in stays too, as this device's own.
        expect(b.library.foldersById.has('folder-1')).toBe(true)
        expect((await b.library.song('gone'))?.folderId).toBe('folder-1')
        expect(await b.memory.folder('folder-1')).toBeUndefined()
        expect(await b.name('stays')).toBe('Stays')
        // It takes no room in the Account, and goes back there only when the person says so.
        expect(b.engine.state.allowance?.used).toBe(1)
        await b.engine.syncNow()
        expect(standIn.song('gone')).toBeNull()
        expect(standIn.folder('folder-1')).toBeNull()
        expect((await b.engine.moveToAccount(['gone'])).kind).toBe('moved')
        expect(standIn.song('gone')).not.toBeNull()
        expect(b.engine.state.songs.get('gone')?.status).toBe('up-to-date')
        expect(b.engine.state.allowance?.used).toBe(2)
        await a.engine.syncNow()
        expect(await a.name('gone')).toBe('Gone')
    })

    it('a folder deleted elsewhere meanwhile leaves this device when no song that stays is in it', async () => {
        const {a, b, later} = await twoDevices()
        await addFolder(a, 'Favourites')
        await a.addIn('s1', 'Song', 'folder-1', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await a.file('s1', null)
        await a.library.removeFolder('folder-1')
        await a.engine.folderRemoved('folder-1')
        await a.engine.syncNow()
        later(AWAY)
        await b.engine.syncNow()
        expect(b.library.foldersById.has('folder-1')).toBe(false)
        expect(await b.name('s1')).toBe('Song')
        expect(b.engine.state.songs.get('s1')?.status).toBe('up-to-date')
    })

    it('a song edited here meanwhile and deleted elsewhere stays here, as a Local Song', async () => {
        const {a, b, standIn, later} = await twoDevices()
        await addFolder(a, 'Favourites')
        await a.addIn('s1', 'Shared', 'folder-1', 'account')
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

    it('learns the Share Links again from the start, and drops one that ended while it was away [0047]', async () => {
        const {a, b, standIn, answers, later} = await twoDevices()
        await a.add('kept', 'Kept', 'account')
        await a.add('ended', 'Ended', 'account')
        await a.engine.syncNow()
        const kept = standIn.shareLinks.share('kept')
        const ended = standIn.shareLinks.share('ended')
        await b.engine.syncNow()
        expect(b.engine.state.links).toEqual(new Map([['kept', kept], ['ended', ended]]))
        // Ended while B is away, longer than the service keeps the notice of it.
        expect(standIn.shareLinks.unshare('ended')).toBe(true)
        later(AWAY)
        await a.engine.syncNow()
        expect(a.engine.state.links).toEqual(new Map([['kept', kept]]))
        await b.engine.syncNow()
        expect(answers).toContain('PLACE_FORGOTTEN')
        expect(b.engine.state.links).toEqual(new Map([['kept', kept]]))
        expect((await b.memory.account(PROFILE.id)).catchUp).toBeNull()
        expect(await b.name('ended')).toBe('Ended')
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
        expect((await b.memory.account(PROFILE.id)).catchUp).toEqual({songs: ['gone'], folders: [], links: []})
        later(60_000)
        await b.engine.syncNow()
        expect(answers.filter(answer => answer === 'PLACE_FORGOTTEN')).toHaveLength(1)
        expect(await b.name('gone')).toBe('Gone')
        expect(b.engine.state.songs.has('gone')).toBe(false)
        expect(await b.name('early')).toBe('Early')
        expect(b.engine.state.songs.get('early')?.status).toBe('up-to-date')
        expect(b.library.songsById.size).toBe(207)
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
        // Read before it was deleted, so it is on this device, which keeps it as a Local Song.
        expect(await c.name('one')).toBe('Song one')
        expect(c.engine.state.songs.has('one')).toBe(false)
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
        expect(await b.name('s1')).toBe('Private')
        expect(b.engine.state.songs.has('s1')).toBe(false)
        expect(await b.name('stays')).toBe('Stays')
        expect((await b.memory.account(PROFILE.id)).catchUp).toBeNull()
    })
})

describe('a song that waits for a pick since a sign-in, gone from the Account while the device was away', () => {
    it('stays on the device as a Local Song, also through a sign-out', async () => {
        const {a, b, standIn, later} = await signedIn()
        await a.add('s1', 'Shared', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await b.edit('s1', 'Mine')
        standIn.setOffline(true)
        expect(await b.engine.signOut()).toMatchObject({kind: 'waiting'})
        await b.engine.finishSignOut(true)
        standIn.setOffline(false)
        await b.engine.refreshSignIn()
        standIn.signInAs(PROFILE)
        await b.engine.refreshSignIn()
        await b.engine.syncNow()
        expect(b.engine.state.changedElsewhere).toEqual(['s1'])
        await a.library.removeSong('s1')
        await a.engine.songRemoved('s1')
        await a.engine.syncNow()
        later((CHANGES_KEPT_DAYS + 1) * 24 * 60 * 60_000)
        await a.add('later', 'Later', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(b.engine.state.songs.has('s1')).toBe(false)
        await b.engine.signOut()
        expect(await b.name('s1')).toBe('Mine')
    })
})

describe('a service put back to an earlier time after a fault', () => {
    it('is read again from the start by a device that is ahead of it, which then hears every change', async () => {
        const {a, b, standIn} = await signedIn()
        await a.add('before', 'Before', 'account')
        await a.engine.syncNow()
        const restore = standIn.bookmark()
        await a.edit('before', 'Edited once more')
        await a.engine.syncNow()
        await a.edit('before', 'And again')
        await a.add('after', 'After', 'account')
        await a.engine.syncNow()
        // It hears its own change back, and so has read to the end of the order.
        await a.engine.syncNow()
        restore()
        // Another device's song takes a place that this one has passed already.
        await b.add('from-b', 'From B', 'account')
        await b.engine.syncNow()
        expect(standIn.song('from-b')?.version).toBe(1)
        await a.engine.syncNow()
        expect(await a.name('from-b')).toBe('From B')
        expect(await a.name('before')).toBe('And again')
        // The service no longer knows it: the device's copy is the only one left, and stays.
        expect(await a.name('after')).toBe('After')
        expect(await a.memory.song('after')).toBeUndefined()
        const {allowance: _allowance, ...place} = await a.memory.account(PROFILE.id)
        expect(place).toMatchObject({position: 2, catchUp: null})
        await b.edit('from-b', 'From B, better')
        await b.engine.syncNow()
        await a.engine.syncNow()
        expect(await a.name('from-b')).toBe('From B, better')
    })

    it('leaves a song on the device that was deleted or moved out of the Account then, and is back in it since', async () => {
        const {a, standIn} = await signedIn()
        for (const id of ['deleted', 'moved']) await a.add(id, id, 'account')
        await a.engine.syncNow()
        await a.library.removeSong('deleted')
        await a.engine.songRemoved('deleted')
        await a.engine.moveToDevice(['moved'])
        const restore = standIn.bookmark()
        await a.engine.restoreDeleted('deleted')
        await a.engine.moveToAccount(['moved'])
        await a.edit('deleted', 'Edited since')
        await a.engine.syncNow()
        await a.engine.syncNow()
        restore()
        await a.engine.syncNow()
        // The Account holds neither: they are Local Songs, which a sign-out leaves alone.
        expect([...a.engine.state.songs.keys()]).toEqual([])
        expect(await a.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(await a.name('deleted')).toBe('Edited since')
        expect(await a.name('moved')).toBe('moved')
    })

    it('takes an edit of a song it no longer knows, at the version it knows', async () => {
        const {a, b, standIn} = await signedIn()
        const restore = standIn.bookmark()
        await a.add('s1', 'Song', 'account')
        await a.engine.syncNow()
        await a.edit('s1', 'Edited')
        await a.engine.syncNow()
        restore()
        // Another device's songs take every place this one has passed: it does not hear of the restore.
        for (const id of ['b1', 'b2', 'b3']) await b.add(id, id, 'account')
        await b.engine.syncNow()
        await a.edit('s1', 'Edited again')
        const from = standIn.calls.length
        await a.engine.syncNow()
        expect(standIn.song('s1')).toMatchObject({version: 1, state: 'synced', song: {name: 'Edited again'}})
        expect(a.engine.state.songs.get('s1')?.status).toBe('up-to-date')
        expect(standIn.calls.slice(from).filter(call => call === 'songs.put')).toHaveLength(2)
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

    const TWO = {id: 'profile-two-abcdef', displayName: 'Two'}

    /** The first Account's sign-in ended, as its deletion ends it too, and another Account signed in. */
    async function replaced() {
        const w = await signedIn()
        const {a, standIn} = w
        await a.library.writeFolder({id: 'f', name: 'Theirs', sortOrder: 'alphabetical'})
        await a.addIn('sent', 'Sent', 'f', 'account')
        await a.add('edited', 'Edited', 'account')
        await a.add('local', 'Local', 'device')
        await a.engine.syncNow()
        standIn.endSignIn()
        await a.engine.syncNow()
        await a.edit('edited', 'Edited once more')
        standIn.signInAs(TWO)
        await a.engine.refreshSignIn()
        return w
    }

    it('another Account signing in keeps the first one\'s songs as Local Songs, and names them for the person to say', async () => {
        const {a, standIn} = await replaced()
        expect(a.engine.state.session).toMatchObject({kind: 'signed-in', profile: TWO})
        expect(a.engine.state.leftSongs).toEqual(['sent', 'edited'])
        expect(a.engine.state.songs.size).toBe(0)
        // The device's copies are all that stays when they say to keep them, or never answer.
        await a.engine.settleLeftSongs(false)
        expect(a.engine.state.leftSongs).toEqual([])
        expect([...a.library.songsById.keys()].sort()).toEqual(['edited', 'local', 'sent'])
        expect(await a.name('edited')).toBe('Edited once more')
        expect(a.library.foldersById.has('f')).toBe(true)
        expect(standIn.song('sent')).toBeNull()
    })

    it('removes them, and their folder with them, when the person says so', async () => {
        const {a} = await replaced()
        await a.engine.settleLeftSongs(true)
        expect([...a.library.songsById.keys()]).toEqual(['local'])
        expect(a.library.foldersById.has('f')).toBe(false)
        expect(a.engine.state.leftSongs).toEqual([])
    })

    it('removes none that was edited since, or moved to the Account signed in now', async () => {
        const {a} = await replaced()
        await a.edit('edited', 'Edited by the other person')
        await a.engine.moveToAccount(['sent'])
        await a.engine.settleLeftSongs(true)
        expect([...a.library.songsById.keys()].sort()).toEqual(['edited', 'local', 'sent'])
        expect(a.library.foldersById.has('f')).toBe(true)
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

    it('brings the songs back at once when the person signs in again a moment later', async () => {
        const {a, standIn, later} = await signedIn()
        await a.add('s1', 'Mine', 'account')
        await a.engine.signOut()
        expect(await a.library.song('s1')).toBeNull()
        later(60_000)
        standIn.signInAs(PROFILE)
        await a.engine.start(true)
        expect(await a.name('s1')).toBe('Mine')
    })

    // The deletion of an Account ends its sign-ins: the App hears that the sign-in ended, or that the
    // Account is refused, and cannot tell what the Account still holds.
    for (const [heard, stop] of [
        ['ended', (standIn: MusicServiceStandIn) => standIn.endSignIn()],
        ['was refused', (standIn: MusicServiceStandIn) => standIn.refuseAccount('removed')],
    ] as const)
        it(`once the sign-in ${heard}, asks about every Synced Song before it removes one`, async () => {
            const {a, standIn} = await signedIn()
            await a.add('sent', 'Sent', 'account')
            await a.engine.syncNow()
            await a.add('local', 'Local', 'device')
            // Heard only at the sign-out itself.
            stop(standIn)
            expect(await a.engine.signOut()).toEqual({kind: 'unsure', songs: ['sent']})
            expect(await a.name('sent')).toBe('Sent')
            await a.engine.cancelSignOut()
            expect(await a.name('sent')).toBe('Sent')
            // Heard before it.
            expect(await a.engine.signOut()).toEqual({kind: 'unsure', songs: ['sent']})
            expect(await a.engine.finishSignOut(true)).toEqual({kind: 'signed-out', kept: []})
            expect(await a.name('sent')).toBe('Sent')
            expect(a.engine.state.session.kind).toBe('signed-out')
            expect(await a.memory.songs()).toEqual([])
        })

    it('after an ended sign-in, removes the songs the person said to, but none edited since they were asked', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'One', 'account')
        await a.add('s2', 'Two', 'account')
        await a.engine.syncNow()
        standIn.endSignIn()
        expect(await a.engine.signOut()).toEqual({kind: 'unsure', songs: ['s1', 's2']})
        await a.edit('s2', 'Two, edited')
        expect(await a.engine.finishSignOut(false)).toEqual({kind: 'signed-out', kept: ['s2']})
        expect([...a.library.songsById.keys()]).toEqual(['s2'])
    })

    it('after an ended sign-in, asks nothing when the Account has no songs here', async () => {
        const {a, standIn} = await signedIn()
        await a.add('local', 'Local', 'device')
        standIn.endSignIn()
        expect(await a.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(await a.name('local')).toBe('Local')
    })

    it('songs kept at an ended sign-in are the Account\'s again, each once, when the person signs in again', async () => {
        const {a, standIn} = await signedIn()
        await a.add('same', 'Same', 'account')
        await a.engine.syncNow()
        standIn.endSignIn()
        await a.engine.signOut()
        await a.engine.finishSignOut(true)
        standIn.signInAs(PROFILE)
        await a.engine.refreshSignIn()
        await a.engine.syncNow()
        expect(a.engine.state.songs.get('same')?.status).toBe('up-to-date')
        expect([...a.library.songsById.keys()]).toEqual(['same'])
        expect(a.engine.state.changedElsewhere).toEqual([])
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
        await a.engine.start(true)
        expect(standIn.calls.slice(calls)).not.toContain('signIn.end')
        expect(a.engine.state.session).toEqual({kind: 'signed-in', profile: PROFILE})
    })
})

describe('asking who is signed in as the App starts', () => {
    // A signed-out visitor called the service at every page loaded; a device that heard nobody is
    // signed in now trusts it for a day, but for the return of a sign-in and the account's page.
    const asked = (calls: readonly string[], from: number) => calls.slice(from).filter(call => call === 'signIn.current').length

    it('a device that never asked asks, and so does one whose memory was wiped while the service\'s sign-in lived on', async () => {
        const w = world()
        const a = w.device()
        await a.engine.start()
        expect(asked(w.standIn.calls, 0)).toBe(1)
        expect(a.engine.state.session.kind).toBe('signed-out')
        expect((await a.memory.device()).signedOutSeenAt).toEqual(expect.any(Number))
        w.standIn.signInAs(PROFILE)
        const wiped = w.device()
        await wiped.engine.start()
        expect(wiped.engine.state.session).toEqual({kind: 'signed-in', profile: PROFILE})
    })

    it('a device that heard nobody is signed in asks again only a day later, or at the return of a sign-in', async () => {
        const w = world()
        const a = w.device()
        await a.engine.start()
        let calls = w.standIn.calls.length
        await a.tab().start()
        // A sign-in made where this App does not hear its return, as in the other game's App.
        w.standIn.signInAs(PROFILE)
        await a.tab().start()
        expect(asked(w.standIn.calls, calls)).toBe(0)
        expect(a.engine.state.session.kind).toBe('signed-out')
        w.later(SIGNED_OUT_CHECK_EVERY_MS)
        const late = a.tab()
        await late.start()
        expect(asked(w.standIn.calls, calls)).toBe(1)
        expect(late.state.session).toEqual({kind: 'signed-in', profile: PROFILE})

        const r = world()
        const b = r.device()
        await b.engine.start()
        // The accounts site signs the person in, and the App opens on the return.
        r.standIn.signInAs(PROFILE)
        calls = r.standIn.calls.length
        const returned = b.tab()
        await returned.start(true)
        expect(asked(r.standIn.calls, calls)).toBe(1)
        expect(returned.state.session).toEqual({kind: 'signed-in', profile: PROFILE})
    })

    it('a sign-in started here is asked about at the next start, whether its return was lost or the return\'s check did not come', async () => {
        const w = world()
        const a = w.device()
        await a.engine.start()
        // Sign in is pressed; the accounts site signs the person in, but the return never lands.
        expect(await a.engine.settleSignOut()).toBe(true)
        w.standIn.signInAs(PROFILE)
        let calls = w.standIn.calls.length
        const lost = a.tab()
        await lost.start()
        expect(asked(w.standIn.calls, calls)).toBe(1)
        expect(lost.state.session).toEqual({kind: 'signed-in', profile: PROFILE})

        const r = world()
        const b = r.device()
        await b.engine.start()
        r.standIn.signInAs(PROFILE)
        // The return lands, from a sign-in started in another App, but its check gets no answer.
        r.standIn.setOffline(true)
        await b.tab().start(true)
        r.standIn.setOffline(false)
        calls = r.standIn.calls.length
        const next = b.tab()
        await next.start()
        expect(asked(r.standIn.calls, calls)).toBe(1)
        expect(next.state.session).toEqual({kind: 'signed-in', profile: PROFILE})
    })

    it("the account's page asks again once the start's word is a minute old; a device signed in asks nothing there", async () => {
        const w = world()
        const a = w.device()
        await a.engine.start()
        w.standIn.signInAs(PROFILE)
        const calls = w.standIn.calls.length
        await a.engine.recheckSignedOut(SIGNED_OUT_CHECK_ON_ACCOUNT_MS)
        expect(asked(w.standIn.calls, calls)).toBe(0)
        w.later(SIGNED_OUT_CHECK_ON_ACCOUNT_MS)
        await a.engine.recheckSignedOut(SIGNED_OUT_CHECK_ON_ACCOUNT_MS)
        expect(asked(w.standIn.calls, calls)).toBe(1)
        expect(a.engine.state.session).toEqual({kind: 'signed-in', profile: PROFILE})
        expect((await a.memory.device()).signedOutSeenAt).toBeUndefined()
        w.later(SIGNED_OUT_CHECK_EVERY_MS)
        await a.engine.recheckSignedOut(SIGNED_OUT_CHECK_ON_ACCOUNT_MS)
        expect(asked(w.standIn.calls, calls)).toBe(1)
    })

    it('a sign-out made here and told is trusted as the service\'s word; one still owed to the service is not', async () => {
        const told = await signedIn()
        await told.a.engine.signOut()
        let calls = told.standIn.calls.length
        await told.a.tab().start()
        expect(asked(told.standIn.calls, calls)).toBe(0)

        const owed = await signedIn()
        owed.standIn.setOffline(true)
        await owed.a.engine.signOut()
        owed.standIn.setOffline(false)
        calls = owed.standIn.calls.length
        await owed.a.tab().start()
        expect(owed.standIn.calls.slice(calls)).toEqual(expect.arrayContaining(['signIn.end', 'signIn.current']))
    })

    it('the word is kept in the device\'s memory; a record from before has none', () => {
        const record = {session: {kind: 'signed-out'}, endOwed: false, deletedElsewhere: []}
        expect(parseDeviceRecord({...record, signedOutSeenAt: 1_700_000_000_000})).toEqual({...record, signedOutSeenAt: 1_700_000_000_000})
        expect(parseDeviceRecord(record)).toEqual(record)
        expect(parseDeviceRecord({...record, signedOutSeenAt: 'yesterday'})).toEqual(record)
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

    it('a song defaulted to this device stays local without changing the last choice', async () => {
        const {a, standIn} = await signedIn()
        await a.library.writeSong({...buildComposedSong().serialize(), id: 's1', name: 'Downloaded', folderId: null})
        expect(await a.engine.songAdded('s1', 'device')).toEqual({place: 'device', notKept: null})
        await a.engine.syncNow()
        expect(a.engine.state.songs.size).toBe(0)
        expect(standIn.song('s1')).toBeNull()
        expect(a.engine.state.lastPlace).toBe('account')
        // Signed out: nothing to say about a place.
        await a.engine.signOut()
        await a.library.writeSong({...buildComposedSong().serialize(), id: 's2', name: 'Downloaded Signed Out', folderId: null})
        expect(await a.engine.songAdded('s2', 'device')).toBeNull()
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

    async function folder(device: TestDevice, id: string, name = id) {
        await device.library.writeFolder({id, name, sortOrder: 'alphabetical'})
        await device.engine.folderSaved(id)
    }

    it('a folder of Local Songs only stays on its device, and goes to the Account with its first Synced Song', async () => {
        const {a, b, standIn} = await signedIn()
        await folder(a, 'empty')
        await folder(a, 'mine')
        await a.addIn('l1', 'Mine', 'mine', 'device')
        await a.add('s1', 'Shared', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(standIn.folder('empty')).toBeNull()
        expect(standIn.folder('mine')).toBeNull()
        expect([...b.library.foldersById.keys()]).toEqual([])
        // A Synced Song moved into it, or a song in it moved to the Account, takes it there.
        await a.file('s1', 'empty')
        await a.engine.moveToAccount(['l1'])
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(standIn.folder('empty')).toMatchObject({name: 'empty', removed: false})
        expect(standIn.folder('mine')).toMatchObject({name: 'mine', removed: false})
        expect([...b.library.foldersById.keys()].sort()).toEqual(['empty', 'mine'])
        expect((await b.library.song('s1'))?.folderId).toBe('empty')
        expect((await b.library.song('l1'))?.folderId).toBe('mine')
    })

    it('a folder emptied of Synced Songs here leaves the Account and stays here, and elsewhere only while a Local Song is in it', async () => {
        const {a, b, standIn} = await signedIn()
        await folder(a, 'moved-out')
        await folder(a, 'moved-back')
        await folder(a, 'deleted-from')
        await a.addIn('s1', 'One', 'moved-out', 'account')
        await a.addIn('s2', 'Two', 'moved-back', 'account')
        await a.addIn('s3', 'Three', 'deleted-from', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect([...b.library.foldersById.keys()].sort()).toEqual(['deleted-from', 'moved-back', 'moved-out'])
        // B files a song of its own in one of them, which A never knew of.
        await b.addIn('b-local', 'B only', 'moved-out', 'device')
        await a.file('s1', null)
        await a.engine.moveToDevice(['s2'])
        await a.library.removeSong('s3')
        await a.engine.songRemoved('s3')
        await a.engine.syncNow()
        for (const id of ['moved-out', 'moved-back', 'deleted-from'])
            expect(standIn.folder(id), id).toMatchObject({removed: true})
        expect([...a.library.foldersById.keys()].sort()).toEqual(['deleted-from', 'moved-back', 'moved-out'])
        expect((await a.library.song('s2'))?.folderId).toBe('moved-back')
        await b.engine.syncNow()
        expect([...b.library.foldersById.keys()]).toEqual(['moved-out'])
        expect((await b.library.song('b-local'))?.folderId).toBe('moved-out')
        expect((await b.library.song('s1'))?.folderId).toBeNull()
        // Kept as its own, B does not send it back; given a Synced Song again, A does.
        await b.engine.syncNow()
        expect(standIn.folder('moved-out')).toMatchObject({removed: true})
        await a.file('s1', 'moved-out')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(standIn.folder('moved-out')).toMatchObject({removed: false})
        expect((await b.library.song('s1'))?.folderId).toBe('moved-out')
    })

    it('a folder emptied and filled again before a pass stays on the Account', async () => {
        const {a, standIn} = await signedIn()
        await folder(a, 'f')
        await a.addIn('s1', 'One', 'f', 'account')
        await a.add('s2', 'Two', 'account')
        await a.engine.syncNow()
        await a.file('s1', null)
        await a.file('s2', 'f')
        await a.engine.syncNow()
        expect(standIn.folder('f')).toMatchObject({removed: false})
        expect(await a.memory.folder('f')).toMatchObject({pending: null, held: true})
    })

    async function inFolders() {
        const w = await signedIn()
        await folder(w.a, 'f')
        await folder(w.a, 'mine')
        await w.a.addIn('s1', 'One', 'f', 'account')
        await w.a.addIn('l1', 'Local', 'mine', 'device')
        await w.a.engine.syncNow()
        await w.b.engine.syncNow()
        const clearSongs = () => w.a.engine.songsCleared(async () => w.a.library.songsById.clear())
        const clearFolders = () => w.a.engine.foldersCleared(async () => w.a.library.foldersById.clear())
        /** As it was on the Account and on the other device: the song in its folder. */
        async function untouched() {
            expect(w.standIn.folder('f')).toMatchObject({removed: false})
            await w.b.engine.syncNow()
            expect([...w.b.library.foldersById.keys()]).toEqual(['f'])
            expect((await w.b.library.song('s1'))?.folderId).toBe('f')
        }
        return {...w, clearSongs, clearFolders, untouched}
    }

    it('"Delete all songs" on one device leaves the folders of the Account, and they come back with its songs', async () => {
        const {a, clearSongs, clearFolders, untouched} = await inFolders()
        await clearSongs()
        await clearFolders()
        await a.engine.syncNow()
        await a.engine.syncNow()
        await untouched()
        expect([...a.library.foldersById.keys()]).toEqual(['f'])
        expect([...a.library.songsById.keys()]).toEqual(['s1'])
        expect((await a.library.song('s1'))?.folderId).toBe('f')
    })

    it('the same with a pass between the songs and the folders', async () => {
        const {a, clearSongs, clearFolders, untouched} = await inFolders()
        await clearSongs()
        await a.engine.syncNow()
        await clearFolders()
        await a.engine.syncNow()
        await untouched()
        expect([...a.library.foldersById.keys()]).toEqual(['f'])
    })

    it('the songs alone deleted, as the error page does, empties no folder of the Account', async () => {
        const {a, standIn, clearSongs, untouched} = await inFolders()
        await clearSongs()
        await a.engine.syncNow()
        await untouched()
        await a.engine.syncNow()
        await untouched()
        // A folder emptied by hand afterwards leaves the Account as before.
        await a.file('s1', null)
        await a.engine.syncNow()
        expect(standIn.folder('f')).toMatchObject({removed: true})
    })

    it('a folder removed by hand before everything was deleted still leaves the Account', async () => {
        const {a, b, standIn, clearSongs, clearFolders} = await inFolders()
        await a.library.removeFolder('f')
        await a.engine.folderRemoved('f')
        await clearSongs()
        await clearFolders()
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(standIn.folder('f')).toMatchObject({removed: true})
        expect(a.library.foldersById.has('f')).toBe(false)
    })

    it('a folder emptied on this device by a change read from the Account is not taken off by this device', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const {songs} = w.standIn.service
        // B cannot read s2, as a build that does not know a song's format cannot.
        const get: MusicService['songs']['get'] = async input => {
            const answer = await songs.get(input)
            return answer.ok && input.id === 's2' ? {ok: true, value: {...answer.value, file: new File(['not a song'], 's2.json.gz')}} : answer
        }
        const a = w.device()
        const b = w.device({service: {...w.standIn.service, songs: {...songs, get}}})
        await a.engine.start()
        await b.engine.start()
        await folder(a, 'f')
        await a.addIn('s1', 'One', 'f', 'account')
        await a.addIn('s2', 'Two', 'f', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.library.song('s2')).toBeNull()
        await a.file('s1', null)
        await a.engine.syncNow()
        await b.engine.syncNow()
        await b.engine.syncNow()
        expect(w.standIn.folder('f')).toMatchObject({removed: false})
        expect(await b.memory.folder('f')).toMatchObject({pending: null, held: false})
        await a.engine.syncNow()
        expect((await a.library.song('s2'))?.folderId).toBe('f')
        expect(a.library.foldersById.has('f')).toBe(true)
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

/** A point a step waits at until the test lets it go on, and whether the step reached it. */
function gate() {
    let open = () => {}
    let reached = false
    const opened = new Promise<void>(resolve => { open = resolve })
    return {
        opened,
        open,
        get reached() { return reached },
        /** Waits here until the test opens the gate. */
        async pass() {
            reached = true
            await opened
        },
    }
}
type Gate = ReturnType<typeof gate>

/**
 * An editor, as the Composer is one, holding the song `id` open in a tab (`engine`): it keeps the
 * version it opened, each save says which version it was made from, and it goes on with the song
 * its save was written to. Its saves take turns as the App's editors' do (SaveTurns): each takes
 * the song as the editor holds it and the version it holds as it begins.
 */
async function openIn(engine: SyncEngine, id: string) {
    const first = await engine.openSong(id)
    if (first === null) throw new Error(`no song ${id}`)
    let song = first.song
    let opened: OpenedVersion = first.opened
    const turns = new SaveTurns<string, EditedSave>()
    return {
        get opened() { return opened },
        get song() { return song },
        /** Saves the song as the editor holds it, with `patch`, which stands for any edit made now. */
        save(patch: Partial<SerializedSong>, on = engine): Promise<EditedSave> {
            song = {...song, ...patch}
            return turns.ask('editor', async () => {
                const saved = await on.saveEdited(song, opened, copyName)
                opened = saved.opened
                song = {...song, id: opened.id, name: opened.name, folderId: opened.folderId}
                if (saved.kind === 'copied') song = {...song, library: saved.song.library}
                return saved
            })
        },
        /** Opens the song again, as an editor with no unsaved change does when a newer version came. */
        async reopen() {
            const again = await engine.openSong(opened.id)
            if (again === null) throw new Error(`no song ${opened.id}`)
            song = again.song
            opened = again.opened
        },
    }
}

/** Writes `patch` over the song `id` on `device` as the App's list of songs does: read inside the lock. */
function writeAsTheList(device: {library: DeviceLibrary, engine: SyncEngine}, id: string, patch: Partial<SerializedSong>) {
    return device.engine.songWritten(id, async () => {
        const now = await device.library.song(id)
        if (now !== null) await device.library.writeSong({...now, ...patch})
    }, false)
}

/** An edit of the song `id` made on `device` outside any editor, with `patch`. */
async function editOn(device: {library: DeviceLibrary, engine: SyncEngine}, id: string, patch: Partial<SerializedSong>) {
    const song = await device.library.song(id)
    if (song === null) throw new Error(`no song ${id}`)
    await device.library.writeSong({...song, ...patch})
    await device.engine.songSaved(id)
}

/**
 * Every song a person could still find of the song `id`: on each device, with its copies and the
 * version it holds beside the song, and in the Account, as it is there or as it was deleted.
 */
async function everything(devices: {library: InMemoryDevice, memory: SyncMemory}[], standIn: {song(id: string): {song: SerializedSong | null} | null}, id: string) {
    const songs: SerializedSong[] = []
    for (const device of devices) {
        songs.push(...await device.library.songs())
        const held = (await device.memory.song(id))?.other?.song
        if (held !== undefined) songs.push(held)
    }
    const account = standIn.song(id)?.song
    if (account !== undefined && account !== null) songs.push(account)
    return songs
}

describe('an editor that holds a song open [0037]', () => {
    /** s1 in the Account and on both devices, B's editor holding it open as it was then. */
    async function opened() {
        const w = await signedIn()
        await w.a.add('s1', 'Base', 'account')
        await w.a.engine.syncNow()
        await w.b.engine.syncNow()
        const editor = await openIn(w.b.engine, 's1')
        return {...w, editor}
    }

    it('a save made from the version on the device is an edit as any other, sent to the Account', async () => {
        const {b, editor, standIn} = await opened()
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'saved'})
        expect((await b.library.song('s1'))?.bpm).toBe(111)
        expect(b.engine.state.songs.get('s1')?.status).toBe('waiting')
        await b.engine.syncNow()
        expect(standIn.song('s1')?.song?.bpm).toBe(111)
        // Its own save sent does not make the next one look older than the device.
        expect(await editor.save({bpm: 112})).toMatchObject({kind: 'saved'})
        expect(b.engine.state.changedElsewhere).toEqual([])
    })

    it('a save made from a version older than one taken from the Account since is kept as this device\'s, the Account\'s held beside it', async () => {
        const {a, b, editor, standIn} = await opened()
        await editOn(a, 's1', {bpm: 233})
        await a.engine.syncNow()
        // B had no edit of its own, so it took A's version without asking, under the open editor.
        await b.engine.syncNow()
        expect((await b.library.song('s1'))?.bpm).toBe(233)
        expect(await b.engine.changedSince(editor.opened)).toBe(true)
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'kept-apart', opened: {id: 's1'}})
        expect((await b.library.song('s1'))?.bpm).toBe(111)
        expect((await b.engine.heldVersion('s1'))?.bpm).toBe(233)
        expect(b.engine.state.changedElsewhere).toEqual(['s1'])
        // Nothing is sent until the person picks.
        await b.engine.syncNow()
        expect(standIn.song('s1')?.song?.bpm).toBe(233)
        // The editor goes on from the version it saved, which is this device's now.
        expect(await editor.save({bpm: 112})).toMatchObject({kind: 'saved'})
        const versions = await b.engine.versions('s1')
        // The time the Account's version was written there is the service's, kept to show.
        expect(versions?.held.changedAt).toEqual(expect.any(Number))
        expect(versions?.device.song.bpm).toBe(112)
        await b.engine.resolveConflict('s1', 'device', copyName)
        await b.engine.syncNow()
        expect(standIn.song('s1')?.song?.bpm).toBe(112)
    })

    it('kept apart, the person can keep both: the editor\'s becomes a separate Local Song', async () => {
        const {a, b, editor} = await opened()
        await editOn(a, 's1', {bpm: 233})
        await a.engine.syncNow()
        await b.engine.syncNow()
        await editor.save({bpm: 111})
        expect(await b.engine.resolveConflict('s1', 'both', copyName)).toEqual({kind: 'resolved'})
        expect((await b.library.song('s1'))?.bpm).toBe(233)
        const copy = [...b.library.songsById.values()].find(song => song.id !== 's1')
        expect(copy).toMatchObject({name: 'Base (this device)', bpm: 111})
        // The editor holds a version older than the device's again: its next save is kept apart.
        expect(await b.engine.changedSince(editor.opened)).toBe(true)
    })

    it('an editor with no unsaved change sees that a newer version came, and opens it', async () => {
        const {a, b, editor} = await opened()
        expect(await b.engine.changedSince(editor.opened)).toBe(false)
        await editOn(a, 's1', {bpm: 233})
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.engine.changedSince(editor.opened)).toBe(true)
        await editor.reopen()
        expect(editor.song.bpm).toBe(233)
        expect(await b.engine.changedSince(editor.opened)).toBe(false)
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'saved'})
        expect(b.engine.state.changedElsewhere).toEqual([])
    })

    it('a song deleted on another device while it was open: the save is kept as a song only on this device, which the editor goes on with', async () => {
        const {a, b, editor, standIn} = await opened()
        await a.library.removeSong('s1')
        await a.engine.songRemoved('s1')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.library.song('s1')).toBeNull()
        const saved = await editor.save({bpm: 111})
        expect(saved).toMatchObject({kind: 'copied', why: 'deleted-elsewhere', name: 'Base'})
        expect(editor.opened.id).not.toBe('s1')
        expect(await b.library.song(editor.opened.id)).toMatchObject({name: 'Base', bpm: 111})
        expect(b.engine.state.songs.has(editor.opened.id)).toBe(false)
        await b.engine.syncNow()
        expect(standIn.song('s1')?.state).toBe('deleted')
        // Said once: the next save is an edit of a Local Song as any other.
        expect(await editor.save({bpm: 112})).toMatchObject({kind: 'saved'})
    })

    it('a song deleted on another device while it was open with an edit not sent stays here, and the save is said', async () => {
        const {a, b, editor} = await opened()
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'saved'})
        await a.library.removeSong('s1')
        await a.engine.songRemoved('s1')
        await a.engine.syncNow()
        await b.engine.nudge()
        expect(b.engine.state.keptAsLocal).toEqual(['s1'])
        expect(await editor.save({bpm: 112})).toMatchObject({kind: 'kept-local', opened: {id: 's1'}})
        expect((await b.library.song('s1'))?.bpm).toBe(112)
    })

    it('a song deleted here, in another tab, is not brought back, and the save is not dropped: it is a new Local Song, said', async () => {
        const {b, editor} = await opened()
        const other = b.tab()
        expect(await other.songRemoving('s1', () => b.library.removeSong('s1'), await other.seen('s1'))).toBe('removed')
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'copied', why: 'gone'})
        expect(await b.library.song('s1')).toBeNull()
        expect(await b.library.song(editor.opened.id)).toMatchObject({name: 'Base', bpm: 111})
    })

    it('a song taken off this device by a sign-out: the save is kept as a new Local Song, said', async () => {
        const {b, editor, standIn} = await opened()
        expect(await b.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(await b.library.song('s1')).toBeNull()
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'copied', why: 'gone'})
        expect(await b.library.song(editor.opened.id)).toMatchObject({name: 'Base', bpm: 111})
        expect(standIn.song('s1')?.song?.bpm).not.toBe(111)
    })

    it('a song deleted elsewhere before the editor opened it is not said to be deleted as it is saved', async () => {
        const {a, b, standIn} = await opened()
        await editOn(b, 's1', {bpm: 99})
        await a.library.removeSong('s1')
        await a.engine.songRemoved('s1')
        await a.engine.syncNow()
        await b.engine.nudge()
        const editor = await openIn(b.engine, 's1')
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'saved'})
        expect(standIn.song('s1')?.state).toBe('deleted')
    })

    it('two editors that opened the same version: the second save writes over neither, and goes on as a separate Local Song', async () => {
        const {b, editor} = await opened()
        const tab = b.tab()
        const second = await openIn(tab, 's1')
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'saved'})
        const saved = await second.save({bpm: 122})
        expect(saved).toMatchObject({kind: 'copied', why: 'changed', name: 'Base (this device)'})
        expect((await b.library.song('s1'))?.bpm).toBe(111)
        expect(await b.library.song(second.opened.id)).toMatchObject({name: 'Base (this device)', bpm: 122})
        expect(b.engine.state.songs.has(second.opened.id)).toBe(false)
        // Each goes on with its own song.
        expect(await second.save({bpm: 123})).toMatchObject({kind: 'saved'})
        expect(await editor.save({bpm: 112})).toMatchObject({kind: 'saved'})
        expect((await b.library.song('s1'))?.bpm).toBe(112)
    })

    it('two editors of a song deleted elsewhere: the first save keeps it, the second is kept beside it', async () => {
        const {a, b, editor} = await opened()
        const second = await openIn(b.tab(), 's1')
        await a.library.removeSong('s1')
        await a.engine.songRemoved('s1')
        await a.engine.syncNow()
        await b.engine.syncNow()
        const first = await editor.save({bpm: 111})
        expect(first).toMatchObject({kind: 'copied', why: 'deleted-elsewhere'})
        const kept = await second.save({bpm: 122})
        // The song deleted elsewhere is said once; the second save is a song of its own as well.
        expect(kept).toMatchObject({kind: 'copied', why: 'gone'})
        const bpms = (await b.library.songs()).map(song => song.bpm)
        expect(bpms).toEqual(expect.arrayContaining([111, 122]))
    })

    it('a rename or a move to a folder made meanwhile is no conflict: the save keeps them, "no folder" too', async () => {
        const {a, b, editor, standIn} = await opened()
        await writeAsTheList(b, 's1', {name: 'Renamed', folderId: 'folder-1'})
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'saved'})
        expect(await b.library.song('s1')).toMatchObject({name: 'Renamed', folderId: 'folder-1', bpm: 111})
        expect(editor.song).toMatchObject({name: 'Renamed', folderId: 'folder-1'})
        // Taken out of every folder, in another tab: the editor's save does not put it back.
        await writeAsTheList({library: b.library, engine: b.tab()}, 's1', {folderId: null})
        expect(await editor.save({bpm: 112})).toMatchObject({kind: 'saved'})
        expect((await b.library.song('s1'))?.folderId).toBeNull()
        // A rename from the Account is kept the same way, and what the editor renames itself is its own.
        await b.engine.syncNow()
        await a.engine.syncNow()
        await writeAsTheList(a, 's1', {name: 'Renamed on A'})
        await a.engine.syncNow()
        const editorA = await openIn(a.engine, 's1')
        await b.engine.syncNow()
        expect((await b.library.song('s1'))?.name).toBe('Renamed on A')
        // A version from the Account that changes only the name is no conflict either.
        expect(await editor.save({bpm: 113})).toMatchObject({kind: 'saved'})
        expect(await b.library.song('s1')).toMatchObject({name: 'Renamed on A', bpm: 113})
        expect(await editorA.save({name: 'Mine'})).toMatchObject({kind: 'saved'})
        expect((await a.library.song('s1'))?.name).toBe('Mine')
        expect(standIn.song('s1')?.song?.name).toBe('Renamed on A')
    })

    it('a held version never holds work of this device\'s own: a rename on a version taken, then a save from an older one, keeps both apart', async () => {
        const {a, b, editor, standIn} = await opened()
        await editOn(a, 's1', {bpm: 233})
        await a.engine.syncNow()
        await b.engine.syncNow()
        // A rename from the list of songs, on top of A's version, not sent yet.
        await writeAsTheList(b, 's1', {name: 'Renamed on B'})
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'copied', why: 'changed', name: 'Renamed on B (this device)'})
        expect(await b.engine.heldVersion('s1')).toBeNull()
        expect(await b.library.song('s1')).toMatchObject({name: 'Renamed on B', bpm: 233})
        // A newer version from the Account, then a sign-out: nothing of this device's is lost.
        await editOn(a, 's1', {bpm: 234})
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.engine.signOut()).toMatchObject({kind: 'waiting'})
        expect(await b.engine.finishSignOut(true)).toMatchObject({kind: 'signed-out'})
        const all = await everything([a, b], standIn, 's1')
        expect(all.some(song => song.name === 'Renamed on B' && song.bpm === 233)).toBe(true)
        expect(all.some(song => song.bpm === 111)).toBe(true)
        expect(all.some(song => song.bpm === 234)).toBe(true)
    })

    it('moved back to a device elsewhere after this one took a newer version: the editor\'s save is kept apart, the song stays as it is', async () => {
        const {a, b, editor} = await opened()
        await editOn(a, 's1', {bpm: 233})
        await a.engine.syncNow()
        await b.engine.syncNow()
        await a.engine.moveToDevice(['s1'])
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(b.engine.state.songs.has('s1')).toBe(false)
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'copied', why: 'changed'})
        expect((await b.library.song('s1'))?.bpm).toBe(233)
        expect((await b.library.song(editor.opened.id))?.bpm).toBe(111)
    })

    it('a pick that fails after the copy was made says what it did', async () => {
        const {a, b, editor} = await opened()
        await editOn(a, 's1', {bpm: 233})
        await a.engine.syncNow()
        await b.engine.syncNow()
        await editor.save({bpm: 111})
        b.library.writeSong = async () => { throw new Error('the disk is full') }
        const failed = await b.engine.resolveConflict('s1', 'both', copyName).then(() => null, (error: unknown) => error)
        expect(failed).toBeInstanceOf(PickFailed)
        expect(failed).toMatchObject({copy: 'Base (this device)', replaced: false})
        expect([...b.library.songsById.values()].find(song => song.id !== 's1')?.bpm).toBe(111)
    })

    describe('a song\'s mark is noted before the song is written [third reading]', () => {
        it('a save whose mark cannot be noted writes nothing, and fails, so that the editor keeps its work', async () => {
            const {b, editor} = await opened()
            const changeWrites = b.memory.changeWrites.bind(b.memory)
            b.memory.changeWrites = async () => { throw new Error('the disk is full') }
            await expect(editor.save({bpm: 111})).rejects.toThrow('the disk is full')
            b.memory.changeWrites = changeWrites
            expect((await b.library.song('s1'))?.bpm).not.toBe(111)
        })

        it('a save whose song cannot be written leaves a newer mark: an older editor\'s save is kept apart, not written over it', async () => {
            const {b, editor} = await opened()
            const older = await openIn(b.tab(), 's1')
            const write = b.library.writeSong.bind(b.library)
            b.library.writeSong = async () => { throw new Error('the disk is full') }
            await expect(editor.save({bpm: 111})).rejects.toThrow('the disk is full')
            b.library.writeSong = write
            expect(await older.save({bpm: 122})).toMatchObject({kind: 'copied', why: 'changed'})
            expect((await b.library.song(older.opened.id))?.bpm).toBe(122)
        })

        it('a song written with no mark since an editor opened it with none: the save compares what it opened, and is kept apart', async () => {
            const w = world()
            const a = w.device()
            await a.engine.start()
            await a.library.writeSong({...buildComposedSong().serialize(), id: 'mine', name: 'Mine', folderId: null})
            const editor = await openIn(a.engine, 'mine')
            expect(editor.opened.content).toBeNull()
            // A tab of an older build writes it, noting no mark.
            const now = await a.library.song('mine')
            if (now === null) throw new Error('no song')
            await a.library.writeSong({...now, bpm: 199})
            expect(await a.engine.changedSince(editor.opened)).toBe(true)
            expect(await editor.save({bpm: 111})).toMatchObject({kind: 'copied', why: 'changed', name: 'Mine (this device)'})
            expect((await a.library.song('mine'))?.bpm).toBe(199)
            // With nothing written meanwhile, a save with no mark is written as it was.
            const fresh = await openIn(a.engine, 'mine')
            expect(await fresh.save({bpm: 200})).toMatchObject({kind: 'saved'})
        })
    })

    it('two saves of one editor asked at once take turns: the second writes the newest edit, over the first, never as a separate song', async () => {
        const {b, editor} = await opened()
        const held = gate()
        const write = b.library.writeSong.bind(b.library)
        b.library.writeSong = async song => {
            if (song.bpm === 111) await held.pass()
            return write(song)
        }
        const first = editor.save({bpm: 111})
        await vi.waitFor(() => expect(held.reached).toBe(true))
        const second = editor.save({bpm: 112})
        // Asked again before the second began: it joins it.
        const third = editor.save({bpm: 113})
        held.open()
        expect(await first).toMatchObject({kind: 'saved'})
        expect(await second).toMatchObject({kind: 'saved'})
        expect(await third).toBe(await second)
        expect((await b.library.song('s1'))?.bpm).toBe(113)
        expect((await b.library.songs()).map(song => song.id)).toEqual(['s1'])
    })

    it('a chart the generator made, deleted in another tab, then rolled again: the roll writes nothing over the record that is gone', async () => {
        const w = world()
        const a = w.device()
        await a.engine.start()
        await a.add('chart', 'Generated')
        // Its first mark comes back as the dialog reads it, just made.
        const seen = await a.engine.seen('chart')
        expect(seen.mark).not.toBeNull()
        const tab = a.tab()
        expect(await tab.songRemoving('chart', () => a.library.removeSong('chart'), await tab.seen('chart'))).toBe('removed')
        const write = vi.fn(async () => a.library.writeSong({...buildComposedSong().serialize(), id: 'chart', name: 'Generated', folderId: null, bpm: 144}))
        expect(await a.engine.replaceUnchanged('chart', seen, write)).toBeNull()
        expect(write).not.toHaveBeenCalled()
        expect(await a.library.song('chart')).toBeNull()
        // Not deleted: a roll replaces it, and gives the next roll its mark.
        await a.add('chart-2', 'Generated')
        const before = await a.engine.seen('chart-2')
        const after = await a.engine.replaceUnchanged('chart-2', before, async () => {})
        expect(after?.mark).not.toBe(before.mark)
    })

    it('the version held is the Account\'s exactly, and a folder this device cleared since stays cleared when the person keeps it', async () => {
        const {a, b, editor, standIn} = await opened()
        await a.library.writeFolder({id: 'folder-1', name: 'Festival', sortOrder: 'date-created'})
        await a.engine.folderSaved('folder-1')
        await editOn(a, 's1', {bpm: 233, folderId: 'folder-1'})
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.library.song('s1')).toMatchObject({bpm: 233, folderId: 'folder-1'})
        // The folder removed on A: B takes its songs out of it; the Account's song still names it.
        await a.library.removeFolder('folder-1')
        await a.engine.folderRemoved('folder-1')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect((await b.library.song('s1'))?.folderId).toBeNull()
        expect(await editor.save({bpm: 111})).toMatchObject({kind: 'kept-apart'})
        const held = await b.engine.heldVersion('s1')
        const account = standIn.song('s1')?.song
        expect(held !== null && account !== null && account !== undefined && sameSong(held, account)).toBe(true)
        expect(await b.engine.resolveConflict('s1', 'account', copyName)).toEqual({kind: 'resolved'})
        expect(await b.library.song('s1')).toMatchObject({bpm: 233, folderId: null})
        // And what this device gave it is sent.
        expect(b.engine.state.songs.get('s1')?.status).not.toBe('changed-elsewhere')
        await b.engine.syncNow()
        expect(standIn.song('s1')?.song).toMatchObject({bpm: 233, folderId: null})
    })

    it('a copy forgets what its original was published as, and the editor that goes on with it does too', async () => {
        const {b, editor} = await opened()
        const published = {publishedAs: {id: 'published-song-0001'}}
        await writeAsTheList(b, 's1', {library: published})
        const other = await openIn(b.tab(), 's1')
        await other.save({bpm: 99})
        const copied = await editor.save({bpm: 111, library: published})
        expect(copied).toMatchObject({kind: 'copied', why: 'changed'})
        expect(editor.song.library).toBeUndefined()
        expect(await editor.save({bpm: 112})).toMatchObject({kind: 'saved'})
        expect((await b.library.song(editor.opened.id))?.library).toBeUndefined()
    })

    it('"Delete all songs" waits for a save under way, removes the marks of what it removes, and a save after it keeps its song as a new one only on this device', async () => {
        const {b, editor} = await opened()
        const held = gate()
        const write = b.library.writeSong.bind(b.library)
        b.library.writeSong = async song => {
            if (song.bpm === 111) await held.pass()
            return write(song)
        }
        const saving = editor.save({bpm: 111})
        await vi.waitFor(() => expect(held.reached).toBe(true))
        let cleared = false
        const clearing = b.engine.songsCleared(async () => {
            for (const song of await b.library.songs()) if (song.id !== null) await b.library.removeSong(song.id)
            cleared = true
        })
        await vi.waitFor(() => expect(b.waiting()).toBe(true))
        expect(cleared).toBe(false)
        held.open()
        expect(await saving).toMatchObject({kind: 'saved'})
        await clearing
        expect(await b.library.songs()).toEqual([])
        expect(await b.memory.writes('s1')).toBeUndefined()
        expect(await editor.save({bpm: 112})).toMatchObject({kind: 'copied', why: 'gone'})
        expect((await b.library.song(editor.opened.id))?.bpm).toBe(112)
    })

    it('a write that changes nothing gives no new mark, so that a deletion asked meanwhile still goes on', async () => {
        const {b} = await opened()
        const seen = await b.engine.seen('s1')
        await writeAsTheList(b, 's1', {name: 'Base', folderId: null})
        expect(await b.engine.songRemoving('s1', () => b.library.removeSong('s1'), seen)).toBe('removed')
    })

    it('a pick done, when a step after it fails, answers that it was done', async () => {
        const {a, b, editor} = await opened()
        await editOn(a, 's1', {bpm: 233})
        await a.engine.syncNow()
        await b.engine.syncNow()
        await editor.save({bpm: 111})
        b.library.refreshed = () => { throw new Error('the list of songs') }
        expect(await b.engine.resolveConflict('s1', 'account', copyName)).toEqual({kind: 'resolved'})
        expect((await b.library.song('s1'))?.bpm).toBe(233)
    })

    describe('a deletion acts on the song as the person was asked about it', () => {
        it('not once it was written since: it stays', async () => {
            const {b, editor} = await opened()
            const seen = await b.engine.seen('s1')
            await editor.save({bpm: 111})
            expect(await b.engine.songRemoving('s1', () => b.library.removeSong('s1'), seen)).toBe('changed')
            expect((await b.library.song('s1'))?.bpm).toBe(111)
            expect(b.engine.state.songs.get('s1')?.status).toBe('waiting')
        })

        it('not once a version from the Account made it changed on another device: it stays, marked', async () => {
            const {a, b} = await opened()
            await editOn(b, 's1', {bpm: 99})
            const seen = await b.engine.seen('s1')
            await editOn(a, 's1', {bpm: 233})
            await a.engine.syncNow()
            await b.engine.syncNow()
            expect(b.engine.state.changedElsewhere).toEqual(['s1'])
            expect(await b.engine.songRemoving('s1', () => b.library.removeSong('s1'), seen)).toBe('changed')
            expect((await b.library.song('s1'))?.bpm).toBe(99)
        })

        it('and a save under way when it is asked is kept, whichever goes first', async () => {
            const {b, editor} = await opened()
            const seen = await b.engine.seen('s1')
            const held = gate()
            const write = b.library.writeSong.bind(b.library)
            b.library.writeSong = async song => {
                if (song.bpm === 111) await held.pass()
                return write(song)
            }
            const saving = editor.save({bpm: 111})
            await vi.waitFor(() => expect(held.reached).toBe(true))
            const removing = b.engine.songRemoving('s1', () => b.library.removeSong('s1'), seen)
            await vi.waitFor(() => expect(b.waiting()).toBe(true))
            held.open()
            expect(await saving).toMatchObject({kind: 'saved'})
            expect(await removing).toBe('changed')
            // Never a song both there and to be deleted.
            expect((await b.library.song('s1'))?.bpm).toBe(111)
            expect((await b.memory.song('s1'))?.intent).toBe('synced')
        })
    })

    describe('saves and versions that cross', () => {
        it('a version that arrives while the save is under way', async () => {
            const {a, b, editor, standIn} = await opened()
            await editOn(a, 's1', {bpm: 233})
            await a.engine.syncNow()
            // B's write of A's version waits until the editor's save has begun.
            const write = b.library.writeSong.bind(b.library)
            const held = gate()
            b.library.writeSong = async song => {
                if (song.bpm === 233 && !held.reached) await held.pass()
                return write(song)
            }
            const reading = b.engine.syncNow()
            await vi.waitFor(() => expect(held.reached).toBe(true))
            const saving = editor.save({bpm: 111})
            await vi.waitFor(() => expect(b.waiting()).toBe(true))
            held.open()
            const [, saved] = await Promise.all([reading, saving])
            expect(saved.kind).toBe('kept-apart')
            expect((await b.library.song('s1'))?.bpm).toBe(111)
            expect((await b.engine.heldVersion('s1'))?.bpm).toBe(233)
            expect(standIn.song('s1')?.song?.bpm).toBe(233)
        })

        it('a save made while the version is fetched, before it is written', async () => {
            const w = await signedIn()
            const fetched = gate()
            let gated = false
            const service: MusicService = {
                ...w.standIn.service,
                songs: {
                    ...w.standIn.service.songs,
                    get: async input => {
                        if (gated) await fetched.pass()
                        return w.standIn.service.songs.get(input)
                    },
                },
            }
            const c = w.device({service})
            await c.engine.start()
            await w.a.add('s1', 'Base', 'account')
            await w.a.engine.syncNow()
            await c.engine.syncNow()
            const editor = await openIn(c.engine, 's1')
            gated = true
            await editOn(w.a, 's1', {bpm: 233})
            await w.a.engine.syncNow()
            const reading = c.engine.syncNow()
            await vi.waitFor(() => expect(fetched.reached).toBe(true))
            expect(await editor.save({bpm: 111})).toMatchObject({kind: 'saved'})
            fetched.open()
            await reading
            expect((await c.library.song('s1'))?.bpm).toBe(111)
            expect((await c.engine.heldVersion('s1'))?.bpm).toBe(233)
            expect(c.engine.state.changedElsewhere).toEqual(['s1'])
        })

        it('an edit saved while a deletion from elsewhere is read keeps the song, as a Local Song', async () => {
            const {a, b} = await opened()
            await a.library.removeSong('s1')
            await a.engine.songRemoved('s1')
            await a.engine.syncNow()
            await Promise.all([b.engine.syncNow(), writeAsTheList(b, 's1', {name: 'Saved as it went'})])
            expect(await b.name('s1')).toBe('Saved as it went')
            expect(b.engine.state.songs.has('s1')).toBe(false)
        })
    })

    describe('the pick holds only for the versions the person was shown', () => {
        async function marked() {
            const w = await opened()
            await editOn(w.a, 's1', {bpm: 233})
            await w.a.engine.syncNow()
            await editOn(w.b, 's1', {bpm: 99})
            await w.b.engine.syncNow()
            const versions = await w.b.engine.versions('s1')
            if (versions === null) throw new Error('not marked')
            return {...w, question: {account: versions.account, song: versions.device.song, held: versions.held.version, edit: versions.edit}}
        }

        it('and does nothing once this device\'s version changed since', async () => {
            const {b, question} = await marked()
            await editOn(b, 's1', {bpm: 98})
            expect(await b.engine.resolveConflict('s1', 'account', copyName, question)).toEqual({kind: 'changed'})
            expect((await b.library.song('s1'))?.bpm).toBe(98)
            expect(b.engine.mustChooseFirst('s1')).toBe(true)
        })

        it('and does nothing once the Account\'s version changed since', async () => {
            const {a, b, question} = await marked()
            await editOn(a, 's1', {bpm: 234})
            await a.engine.syncNow()
            await b.engine.syncNow()
            expect((await b.engine.heldVersion('s1'))?.bpm).toBe(234)
            expect(await b.engine.resolveConflict('s1', 'account', copyName, question)).toEqual({kind: 'changed'})
            expect((await b.library.song('s1'))?.bpm).toBe(99)
        })

        it('and for the Account it was asked for, and says when there is nothing left to pick', async () => {
            const {b, question} = await marked()
            expect(await b.engine.resolveConflict('s1', 'account', copyName, {...question, account: 'profile-other-000001'})).toEqual({kind: 'account-changed'})
            expect(await b.engine.resolveConflict('s1', 'device', copyName, question)).toEqual({kind: 'resolved'})
            expect(await b.engine.resolveConflict('s1', 'device', copyName, question)).toEqual({kind: 'not-marked'})
            expect(await b.engine.versions('s1')).toBeNull()
        })
    })
})

describe('nothing a person made is lost, in any order of events [0037]', () => {
    // Each pair of these, in both orders and each inside the other's wait. On this device (b), three
    // tabs each hold the song open in an editor, at the same version, the third saving twice at
    // once ('save-twice'); a fourth made it with the chart generator and rolls it again
    // ('re-roll'); a is another device.
    const EVENTS = ['save-a', 'save-b', 'save-twice', 'arrives', 'rename', 'folder', 'delete-here', 'delete-elsewhere', 'delete-all', 're-roll', 'sign-out'] as const
    type EventName = (typeof EVENTS)[number]

    /** How to find each event's work in a song. */
    const FIND: Partial<Record<EventName, (song: SerializedSong) => boolean>> = {
        'save-a': song => song.bpm === 111,
        'save-b': song => song.bpm === 122,
        // The second of the two saves, which holds the edit of both.
        'save-twice': song => song.bpm === 132,
        'arrives': song => song.bpm === 233,
        'rename': song => song.name.startsWith('Renamed'),
        'folder': song => song.folderId === 'folder-1',
        're-roll': song => song.bpm === 144,
    }

    /** A piece of work; exempt once the person deleted it knowingly. */
    interface Work {
        readonly label: EventName
        exempt: boolean
    }

    async function scene() {
        const w = world()
        w.standIn.signInAs(PROFILE)
        let ending: Gate | null = null
        const service: MusicService = {
            ...w.standIn.service,
            signIn: {
                ...w.standIn.service.signIn,
                end: async () => {
                    await ending?.pass()
                    return w.standIn.service.signIn.end()
                },
            },
        }
        const a = w.device()
        const b = w.device({service})
        await a.engine.start()
        await b.engine.start()
        await a.add('s1', 'Base', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        const tab = b.tab()
        await tab.start()
        const third = b.tab()
        await third.start()
        const editors = {'save-a': await openIn(b.engine, 's1'), 'save-b': await openIn(tab, 's1'), 'save-twice': await openIn(third, 's1')}
        // The generator's chart, as it last wrote it.
        const rolled = await b.library.song('s1')
        if (rolled === null) throw new Error('no song s1')
        const rollSeen = await b.engine.seen('s1')
        // A step waits at its own write, inside the song's lock.
        const pauses: {bpm: number, gate: Gate}[] = []
        const pause = async (song: SerializedSong) => {
            const at = pauses.findIndex(one => one.bpm === song.bpm)
            if (at === -1) return
            const [{gate: held}] = pauses.splice(at, 1)
            await held.pass()
        }
        // What each write of s1 left on this device, by the mark it was noted under (before it).
        const written = new Map<string, SerializedSong>()
        const write = b.library.writeSong.bind(b.library)
        const copy = b.library.copySong.bind(b.library)
        b.library.writeSong = async song => {
            await pause(song)
            await write(song)
            const mark = (await b.memory.writes('s1'))?.mark
            const now = await b.library.song('s1')
            if (song.id === 's1' && mark !== undefined && now !== null) written.set(mark, now)
        }
        b.library.copySong = async song => { await pause(song); return copy(song) }
        /** The works the song held as it was then: deleted knowingly when it is deleted. */
        const heldIn = (song: SerializedSong | null | undefined) => new Set(EVENTS.filter(event => {
            const find = FIND[event]
            return song !== null && song !== undefined && find !== undefined && find(song)
        }))
        const works: Work[] = []
        const told: string[] = []
        const BPM = {'save-a': 111, 'save-b': 122}
        /** Takes the works in `known` as deleted knowingly, the ones done since too. */
        const deletedKnowingly = (known: ReadonlySet<EventName>) => { for (const work of works) if (known.has(work.label)) work.exempt = true }
        const exemptLater = new Set<EventName>()
        const done = (label: EventName) => works.push({label, exempt: exemptLater.has(label)})

        /** Does `event`, waiting at `held` at its own point of waiting when given. */
        async function run(event: EventName, held: Gate | null) {
            switch (event) {
                case 'save-a':
                case 'save-b': {
                    const bpm = BPM[event]
                    if (held !== null) pauses.push({bpm, gate: held})
                    const saved = await editors[event].save({bpm})
                    if (saved.kind !== 'saved') told.push(saved.kind)
                    done(event)
                    return
                }
                case 'save-twice': {
                    // The second is asked for while the first is under way.
                    if (held !== null) pauses.push({bpm: 131, gate: held})
                    const first = editors[event].save({bpm: 131})
                    const second = editors[event].save({bpm: 132})
                    for (const saved of await Promise.all([first, second])) if (saved.kind !== 'saved') told.push(saved.kind)
                    done(event)
                    return
                }
                case 're-roll': {
                    if (held !== null) pauses.push({bpm: 144, gate: held})
                    const roll = {...rolled, bpm: 144}
                    const replaced = await b.engine.replaceUnchanged('s1', rollSeen, () => b.library.writeSong(roll))
                    // Written since, or gone: the roll is a chart of its own (VsrgGenerateDialog).
                    if (replaced === null) {
                        await b.library.copySong({...roll, id: null})
                        told.push('rolled-apart')
                    }
                    done(event)
                    return
                }
                case 'arrives':
                case 'delete-elsewhere': {
                    // The other device acts; this one reads it once the wait is over.
                    const there = await a.library.song('s1')
                    if (there !== null && event === 'arrives') {
                        await editOn(a, 's1', {bpm: 233})
                        await a.engine.syncNow()
                        done(event)
                    }
                    if (there !== null && event === 'delete-elsewhere') {
                        await a.library.removeSong('s1')
                        await a.engine.songRemoved('s1')
                        await a.engine.syncNow()
                    }
                    await held?.pass()
                    await b.engine.syncNow()
                    if (b.engine.state.keptAsLocal.includes('s1')) told.push('kept-as-local')
                    return
                }
                case 'rename':
                case 'folder': {
                    let applied = false
                    await b.engine.songWritten('s1', async () => {
                        await held?.pass()
                        const now = await b.library.song('s1')
                        if (now === null) return
                        applied = true
                        await b.library.writeSong(event === 'rename' ? {...now, name: 'Renamed'} : {...now, folderId: 'folder-1'})
                    }, false)
                    // A rename or a move of a song no longer on the device is no work.
                    if (applied) done(event)
                    return
                }
                case 'delete-here': {
                    const seen = await b.engine.seen('s1')
                    // What the song held as the person was asked is what they delete.
                    const known = seen.mark === null ? new Set<EventName>() : heldIn(written.get(seen.mark))
                    await held?.pass()
                    const removed = await b.engine.songRemoving('s1', () => b.library.removeSong('s1'), seen)
                    if (removed === 'changed') told.push('not-removed')
                    else {
                        deletedKnowingly(known)
                        for (const label of known) exemptLater.add(label)
                    }
                    return
                }
                case 'delete-all': {
                    // Asked, then done: every song on this device as it is when it is done is deleted
                    // knowingly; a save that waits for it is kept as a new song.
                    await held?.pass()
                    let known = new Set<EventName>()
                    await b.engine.songsCleared(async () => {
                        known = heldIn(await b.library.song('s1'))
                        for (const song of await b.library.songs()) if (song.id !== null) await b.library.removeSong(song.id)
                    })
                    deletedKnowingly(known)
                    for (const label of known) exemptLater.add(label)
                    return
                }
                case 'sign-out': {
                    ending = held
                    let out = await b.engine.signOut()
                    if (out.kind === 'waiting') {
                        told.push('sign-out-asks')
                        out = await b.engine.finishSignOut(true)
                    }
                    if (out.kind === 'signed-out' && out.kept.length > 0) told.push('kept-as-local')
                    return
                }
            }
        }

        return {
            run,
            works,
            told,
            /** Whether a task waits for one of this device's locks. */
            waiting: () => b.waiting(),
            /** Both devices read and send, as they would on their own. */
            async settle() {
                for (const engine of [b.engine, a.engine, b.engine]) await engine.syncNow()
            },
            everything: () => everything([a, b], w.standIn, 's1'),
            /** The songs made on this device beside the song itself: copies a save went to. */
            copies: async () => (await b.library.songs()).filter(song => song.id !== 's1'),
        }
    }

    async function play(first: EventName, second: EventName, how: 'after' | 'inside') {
        const s = await scene()
        if (how === 'after') {
            await s.run(first, null)
            await s.run(second, null)
        } else {
            const held = gate()
            let firstDone = false
            const one = s.run(first, held).finally(() => { firstDone = true })
            await vi.waitFor(() => expect(held.reached || firstDone).toBe(true))
            let secondDone = false
            const two = s.run(second, null).finally(() => { secondDone = true })
            // The second goes as far as it can while the first waits: to its end, or to a lock.
            await vi.waitFor(() => expect(secondDone || s.waiting()).toBe(true))
            held.open()
            await Promise.all([one, two])
        }
        await s.settle()
        const all = await s.everything()
        for (const work of s.works) {
            const find = FIND[work.label]
            if (!work.exempt && find !== undefined) expect(all.some(find), `the work of ${work.label}`).toBe(true)
        }
        // Every song made beside it was said: a save that went to a separate song, a roll kept apart.
        expect((await s.copies()).length).toBeLessThanOrEqual(s.told.filter(said => said === 'copied' || said === 'rolled-apart').length)
        return s
    }

    for (const [index, first] of EVENTS.entries())
        for (const second of EVENTS.slice(index + 1))
            describe(`${first} and ${second}`, () => {
                it(`${first}, then ${second}`, () => play(first, second, 'after'))
                it(`${second}, then ${first}`, () => play(second, first, 'after'))
                it(`${second} while ${first} waits`, () => play(first, second, 'inside'))
                it(`${first} while ${second} waits`, () => play(second, first, 'inside'))
            })

    it('two saves of different editors, the second inside the first: both are kept, and the second is said', async () => {
        const s = await play('save-a', 'save-b', 'inside')
        expect(s.told).toEqual(['copied'])
    })

    it('two saves of one editor, the second asked while the first is under way: both are written over each other, none set aside', async () => {
        const s = await play('save-twice', 'save-twice', 'inside')
        expect(s.told).toEqual([])
    })
})

describe('Share Links [0047]', () => {
    it('reach every device of the Account through its changes, made and ended', async () => {
        const {a, b, standIn} = await signedIn()
        await a.add('s1', 'Shared', 'account')
        await a.add('s2', 'Not shared', 'account')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(b.engine.state.links.size).toBe(0)
        const link = standIn.shareLinks.share('s1')
        expect(link).not.toBeNull()
        // Sharing again answers the same link.
        expect(standIn.shareLinks.share('s1')).toBe(link)
        await a.engine.syncNow()
        await b.engine.syncNow()
        for (const device of [a, b]) expect(device.engine.state.links).toEqual(new Map([['s1', link]]))
        expect(standIn.shareLinks.unshare('s1')).toBe(true)
        await b.engine.syncNow()
        expect(b.engine.state.links.size).toBe(0)
        // Sharing after stopping makes a new address.
        const again = standIn.shareLinks.share('s1')
        expect(again).not.toBe(link)
        await b.engine.syncNow()
        expect(b.engine.state.links).toEqual(new Map([['s1', again]]))
    })

    it('end with the song\'s deletion: gone at once on the device that deleted it, then on the others', async () => {
        const {a, b, standIn} = await signedIn()
        await a.add('s1', 'Shared', 'account')
        await a.engine.syncNow()
        const link = standIn.shareLinks.share('s1')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await a.library.removeSong('s1')
        await a.engine.songRemoved('s1')
        expect(a.engine.state.links.size).toBe(0)
        await a.engine.syncNow()
        expect(standIn.shareLinkOf('s1')).toBeNull()
        expect(standIn.shareLinks.open(link ?? '')).toBeNull()
        await b.engine.syncNow()
        expect(b.engine.state.links.size).toBe(0)
        expect((await b.memory.account(PROFILE.id)).links).toEqual([])
    })

    it('end with the song\'s move back to its device', async () => {
        const {a, b, standIn} = await signedIn()
        await a.add('s1', 'Shared', 'account')
        await a.engine.syncNow()
        standIn.shareLinks.share('s1')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await a.engine.moveToDevice(['s1'])
        expect(a.engine.state.links.size).toBe(0)
        await a.engine.syncNow()
        expect(standIn.shareLinkOf('s1')).toBeNull()
        await b.engine.syncNow()
        expect(b.engine.state.links.size).toBe(0)
    })

    it('are forgotten at sign-out, and learned again from the start at the next sign-in', async () => {
        const {a, standIn} = await signedIn()
        await a.add('s1', 'Shared', 'account')
        await a.engine.syncNow()
        const link = standIn.shareLinks.share('s1')
        await a.engine.syncNow()
        expect(a.engine.state.links).toEqual(new Map([['s1', link]]))
        await a.engine.signOut()
        expect(a.engine.state.links.size).toBe(0)
        expect((await a.memory.account(PROFILE.id)).links).toEqual([])
        standIn.signInAs(PROFILE)
        await a.engine.refreshSignIn()
        await a.engine.syncNow()
        expect(a.engine.state.links).toEqual(new Map([['s1', link]]))
    })

    it('are kept in the device\'s memory in IndexedDB', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const memory = indexedDbSyncMemory(`sync-test-${Math.random()}`)
        const a = w.device({memory})
        await a.engine.start()
        await a.add('s1', 'Shared', 'account')
        await a.engine.syncNow()
        const link = w.standIn.shareLinks.share('s1')
        await a.engine.syncNow()
        expect((await memory.account(PROFILE.id)).links).toEqual([{song: 's1', link}])
        const later = w.device({memory}).engine
        await later.start()
        expect(later.state.links).toEqual(new Map([['s1', link]]))
    })

    it('read from a record of an older build as none, and a catch-up of one as knowing none', () => {
        const older = {profile: PROFILE.id, position: 4, catchUp: {songs: ['s1'], folders: []}, allowance: null, lastPlace: 'account', retryAt: 0, failures: 0}
        expect(parseAccountRecord(older)).toMatchObject({links: [], catchUp: {songs: ['s1'], folders: [], links: []}})
        // A song named twice keeps its first link.
        const twice = {...older, links: [{song: 's1', link: 'one'}, {song: 's1', link: 'two'}, {song: 7}]}
        expect(parseAccountRecord(twice)?.links).toEqual([{song: 's1', link: 'one'}])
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

describe('what the Account cannot take as it is', () => {
    /** Names the folder `id`, made with a Synced Song in it the first time, so that it goes to the Account. */
    async function folderNamed(device: TestDevice, id: string, name: string) {
        const made = device.library.foldersById.has(id)
        await device.library.writeFolder({id, name, sortOrder: 'alphabetical'})
        await device.engine.folderSaved(id)
        if (!made) await device.addIn(`${id}-in-it`, 'In it', id, 'account')
    }

    it('sends a folder\'s name made one the Account keeps, the name on the device left as typed', async () => {
        const {a, standIn} = await signedIn()
        const names = {
            tab: ['Tab\there', 'Tab here'],
            zero: ['Zero\u{200B}width', 'Zerowidth'],
            half: ['Half \u{1F3B5}'.slice(0, -1) + 'note', 'Half note'],
            joined: ['Family \u{1F468}\u{200D}\u{1F469}', 'Family \u{1F468}\u{200D}\u{1F469}'],
            long: ['x'.repeat(99) + '\u{1F3B5}', 'x'.repeat(99)],
        } as const
        for (const [id, [typed]] of Object.entries(names)) await folderNamed(a, id, typed)
        await a.add('s1', 'Tune', 'account')
        await a.engine.syncNow()
        for (const [id, [typed, kept]] of Object.entries(names)) {
            expect(standIn.folder(id)?.name, id).toBe(kept)
            expect(a.library.foldersById.get(id)?.name, id).toBe(typed)
        }
        expect(standIn.song('s1')?.state).toBe('synced')
        expect(a.engine.state.refusedFolders).toEqual([])
        expect(a.engine.state.activity.offline).toBe(false)
    })

    it('sets aside a folder whose name holds nothing it can keep, says so, and sends everything else', async () => {
        const {a, standIn} = await signedIn()
        await folderNamed(a, 'blank', '\u{200B}\t\u{202E}')
        await folderNamed(a, 'fine', 'Fine')
        await a.add('s1', 'Tune', 'account')
        await a.engine.syncNow()
        expect(standIn.folder('blank')).toBeNull()
        expect(standIn.folder('fine')?.name).toBe('Fine')
        expect(standIn.song('s1')?.state).toBe('synced')
        expect(a.engine.state.refusedFolders).toEqual([{id: 'blank', name: '\u{200B}\t\u{202E}', retried: false}])
        expect(a.engine.state.activity).toMatchObject({offline: false, retryAt: null})
        // Renamed, it is sent again.
        await folderNamed(a, 'blank', 'Named now')
        await a.engine.syncNow()
        expect(standIn.folder('blank')?.name).toBe('Named now')
        expect(a.engine.state.refusedFolders).toEqual([])
    })

    it('sets aside a folder the service still refuses, and a song, and goes on: none of it is being offline', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const service: MusicService = {
            ...w.standIn.service,
            folders: {
                ...w.standIn.service.folders,
                put: async input => input.id === 'odd' ? {ok: false, error: {code: 'INPUT_REFUSED'}} : w.standIn.service.folders.put(input),
            },
            songs: {
                ...w.standIn.service.songs,
                put: async input => input.id === 'odd-song' ? {ok: false, error: {code: 'INPUT_REFUSED'}} : w.standIn.service.songs.put(input),
            },
        }
        const a = w.device({service})
        await a.engine.start()
        await folderNamed(a, 'odd', 'Odd')
        await folderNamed(a, 'fine', 'Fine')
        await a.add('odd-song', 'Odd song', 'account')
        await a.add('s1', 'Tune', 'account')
        await a.engine.syncNow()
        expect(w.standIn.folder('fine')?.name).toBe('Fine')
        expect(w.standIn.song('s1')?.state).toBe('synced')
        expect(a.engine.state.refusedFolders).toEqual([{id: 'odd', name: 'Odd', retried: true}])
        expect(a.engine.state.songs.get('odd-song')).toMatchObject({status: 'refused', refusal: {code: 'INPUT_REFUSED', edit: 1}})
        expect(a.engine.state.activity).toMatchObject({offline: false, retryAt: null})
    })

    it('waits after a read the service could not take, without saying it is offline', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const service: MusicService = {...w.standIn.service, changes: {read: async () => ({ok: false, error: {code: 'INPUT_REFUSED'}})}}
        const a = w.device({service})
        await a.engine.start()
        await a.engine.syncNow()
        expect(a.engine.state.activity.offline).toBe(false)
        expect(a.engine.state.activity.retryAt).not.toBeNull()
    })

    it('sends a song\'s name of more than the song format holds cut by whole characters, the song on the device keeping it', async () => {
        const {a, standIn} = await signedIn()
        const long = 'x'.repeat(254) + '\u{1F3B5}' + 'y'.repeat(20)
        await a.add('s1', long, 'account')
        await a.engine.syncNow()
        expect(standIn.song('s1')).toMatchObject({state: 'synced', song: {name: 'x'.repeat(254)}})
        expect(await a.name('s1')).toBe(long)
        expect(a.engine.state.songs.get('s1')?.status).toBe('up-to-date')
    })

    it('a limit on one call holds sync back until it ends, says so, and the reads still go', async () => {
        const {a, standIn, later} = await signedIn()
        await a.add('s1', 'Patient', 'account')
        standIn.limitCall('songs.put', 60)
        await a.engine.syncNow()
        expect(standIn.calls).toContain('changes.read')
        expect(standIn.song('s1')).toBeNull()
        expect(a.engine.state.activity).toMatchObject({offline: false, limited: true})
        expect(a.engine.state.activity.retryAt).not.toBeNull()
        const calls = standIn.calls.length
        later(30_000)
        await a.engine.syncNow()
        expect(standIn.calls.length).toBe(calls)
        later(31_000)
        await a.engine.syncNow()
        expect(standIn.song('s1')?.state).toBe('synced')
        expect(a.engine.state.activity).toMatchObject({limited: false, retryAt: null})
    })
})

describe('the stand-in, as the server answers', () => {
    const songFile = (name: string) => new File([gzipSync(strToU8(JSON.stringify({...buildComposedSong().serialize(), id: null, name, folderId: null})))], 'song.json.gz')

    it('keeps no more deleted songs than the Allowance: the one deleted longest ago goes for good, its notice staying', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const {service} = w.standIn
        w.standIn.setAllowed(2)
        for (const id of ['s1', 's2', 's3']) {
            w.standIn.setAllowed(3)
            expect((await service.songs.put({id, startedFrom: 0, file: songFile(id)})).ok).toBe(true)
        }
        w.standIn.setAllowed(2)
        for (const id of ['s1', 's2', 's3']) {
            w.later(1000)
            expect((await service.songs.delete({id, startedFrom: 1})).ok).toBe(true)
        }
        const listed = await service.deletedSongs.list()
        expect(listed.ok && listed.value.songs.map(song => song.id)).toEqual(['s3', 's2'])
        expect(await service.deletedSongs.restore({id: 's1'})).toEqual({ok: false, error: {code: 'SONG_NOT_FOUND'}})
        expect(await service.deletedSongs.get({id: 's1'})).toEqual({ok: false, error: {code: 'SONG_NOT_FOUND'}})
        const read = await service.changes.read({after: 0})
        expect(read.ok && read.value.changes.filter(change => change.id === 's1')).toEqual([{kind: 'song-deleted', position: 4, id: 's1', version: 2}])
    })

    it('keeps no more notices than its most, the oldest going for good: a device behind them starts again', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const {service} = w.standIn
        w.standIn.keepNotices(2)
        for (const id of ['s1', 's2', 's3']) await service.songs.put({id, startedFrom: 0, file: songFile(id)})
        for (const id of ['s1', 's2', 's3']) await service.songs.delete({id, startedFrom: 1})
        expect(await service.changes.read({after: 3})).toEqual({ok: false, error: {code: 'PLACE_FORGOTTEN'}})
        expect((await service.changes.read({after: 4})).ok).toBe(true)
    })

    it('lists a kept song by the name its file had, cut as the server keeps it', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const {service} = w.standIn
        // 256 code units: kept as 254, never cut through the emoji.
        const name = 'n'.repeat(254) + '\u{1F3B5}'
        expect((await service.songs.put({id: 's1', startedFrom: 0, file: songFile(name)})).ok).toBe(true)
        await service.songs.delete({id: 's1', startedFrom: 1})
        const listed = await service.deletedSongs.list()
        expect(listed.ok && listed.value.songs[0]?.name).toBe('n'.repeat(254))
    })

    it('refuses a file too large before it asks who is signed in, as the server does', async () => {
        const w = world()
        const big = new File([new Uint8Array(1024 * 1024 + 1)], 'big.json.gz')
        expect(await w.standIn.service.songs.put({id: 's1', startedFrom: 0, file: big})).toEqual({ok: false, error: {code: 'FILE_TOO_LARGE', maxBytes: 1024 * 1024}})
        expect(await w.standIn.service.songs.put({id: 's1', startedFrom: 0, file: songFile('x')})).toEqual({ok: false, error: {code: 'SIGNED_OUT'}})
    })

    it('answers INPUT_REFUSED for what the Contract\'s schemas refuse, a folder\'s name by the rules of text', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const {service} = w.standIn
        for (const name of ['', 'Tab\there', 'Zero\u{200B}', 'Half \u{1F3B5}'.slice(0, -1), 'x'.repeat(101)])
            expect(await service.folders.put({id: 'f1', name, sortOrder: 'alphabetical'}), name).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect((await service.folders.put({id: 'f1', name: ' Spaces kept \u{1F468}\u{200D}\u{1F469} ', sortOrder: 'alphabetical'})).ok).toBe(true)
        expect(w.standIn.folder('f1')?.name).toBe(' Spaces kept \u{1F468}\u{200D}\u{1F469} ')
        expect(await service.songs.put({id: 'not an id', startedFrom: 0, file: songFile('x')})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect(await service.changes.read({after: -1})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
    })

    it('limits one call at a time, as each of the server\'s limits counts its own calls', async () => {
        const w = world()
        w.standIn.signInAs(PROFILE)
        const {service} = w.standIn
        w.standIn.limitCall('folders.put', 30)
        expect(await service.folders.put({id: 'f1', name: 'F', sortOrder: 'alphabetical'})).toEqual({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        expect((await service.songs.put({id: 's1', startedFrom: 0, file: songFile('x')})).ok).toBe(true)
        w.later(30_000)
        expect((await service.folders.put({id: 'f1', name: 'F', sortOrder: 'alphabetical'})).ok).toBe(true)
    })
})

/**
 * A device whose timers run as the test moves its clock, each awaited in turn, and whose page the
 * test hides and shows: for how often sync calls the service (ADR-0025).
 */
function timedDevice() {
    let now = 1_700_000_000_000
    let timers: {readonly at: number, readonly task: () => Promise<void>}[] = []
    const clock: SyncClock = {
        now: () => now,
        after(ms, task) {
            const timer = {at: now + ms, task}
            timers.push(timer)
            return () => { timers = timers.filter(other => other !== timer) }
        },
    }
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    const memory = inMemorySyncMemory()
    const library = inMemoryDevice()
    const lock = inTabLock()
    const songLock = inTabLock()
    const tabs = inMemoryTabs()
    let shown = true
    const watching = new Set<() => Promise<void>>()
    const page: PageVisibility = {
        visible: () => shown,
        onChange(changed) {
            watching.add(changed)
            return () => { watching.delete(changed) }
        },
    }
    const tab = () => new SyncEngine({service: standIn.service, memory, device: library, lock, songLock, clock, tabs: tabs.channel(), page})
    const engine = tab()
    return {
        standIn, library, memory, engine, tab,
        /** The calls made since the `from`th, or how many of them were `name`. */
        since: (from: number) => standIn.calls.slice(from),
        count: (name: string, from: number) => standIn.calls.slice(from).filter(call => call === name).length,
        /** Moves the clock on by `ms`, running each timer that comes due on the way, in order. */
        async run(ms: number) {
            const end = now + ms
            for (;;) {
                const next = timers.filter(timer => timer.at <= end).sort((x, y) => x.at - y.at)[0]
                if (next === undefined) break
                timers = timers.filter(timer => timer !== next)
                now = Math.max(now, next.at)
                await next.task()
            }
            now = end
        },
        async hide() {
            shown = false
            for (const changed of [...watching]) await changed()
        },
        async show() {
            shown = true
            for (const changed of [...watching]) await changed()
        },
        async add(id: string, name: string, folderId: string | null = null) {
            await library.writeSong({...buildComposedSong().serialize(), id, name, folderId})
            await engine.songAdded(id, chosen('account', engine))
        },
        /** A save of the song, as the Composer's autosave makes one. */
        async save(id: string, patch: Partial<SerializedSong>) {
            const song = await library.song(id)
            if (song === null) throw new Error(`no song ${id}`)
            await library.writeSong({...song, ...patch})
            await engine.songSaved(id)
        },
    }
}

describe('how often sync calls the service (ADR-0025)', () => {
    it('puts a song being edited about every 5 minutes and reads twice an hour, however fast it is saved', async () => {
        for (const every of [12_000, 3_000]) {
            const d = timedDevice()
            await d.engine.start()
            await d.add('s1', 'Draft')
            await d.run(SEND_HOLD_MS)
            expect(d.standIn.song('s1')?.version).toBe(1)
            const from = d.standIn.calls.length
            for (let at = 0; at < 3_600_000; at += every) {
                await d.save('s1', {name: `Draft ${at}`})
                await d.run(every)
            }
            expect(d.count('songs.put', from), `saved every ${every} ms`).toBe(12)
            expect(d.count('changes.read', from), `saved every ${every} ms`).toBe(2)
            expect(d.since(from)).toHaveLength(14)
            expect(d.standIn.song('s1')?.song?.name).toBe(`Draft ${3_600_000 - every}`)
        }
    }, 30000)

    it('reads twice in an idle hour while the page is shown, and not at all while it is hidden', async () => {
        const d = timedDevice()
        await d.engine.start()
        const from = d.standIn.calls.length
        await d.run(3_600_000)
        expect(d.since(from)).toEqual(['changes.read', 'changes.read'])
        await d.hide()
        const hidden = d.standIn.calls.length
        await d.run(3_600_000)
        expect(d.since(hidden)).toEqual([])
    })

    it('reads as the page is shown again only when the last read is 5 minutes old', async () => {
        const d = timedDevice()
        await d.engine.start()
        await d.hide()
        await d.run(READ_ON_RETURN_MS - 1_000)
        const from = d.standIn.calls.length
        await d.show()
        expect(d.since(from)).toEqual([])
        await d.hide()
        await d.run(2_000)
        await d.show()
        expect(d.since(from)).toEqual(['changes.read'])
    })

    it('sends what waits as the page is hidden, and a hidden page still sends, all without reading', async () => {
        const d = timedDevice()
        await d.engine.start()
        await d.add('s1', 'Draft')
        await d.run(SEND_HOLD_MS)
        await d.save('s1', {name: 'Edited'})
        let from = d.standIn.calls.length
        await d.hide()
        expect(d.since(from)).toEqual(['songs.put'])
        expect(d.standIn.song('s1')?.song?.name).toBe('Edited')
        // Saved in a tab left composing in the background: it goes after the gap.
        await d.save('s1', {name: 'Later'})
        from = d.standIn.calls.length
        await d.run(SEND_GAP_MS)
        expect(d.since(from)).toEqual(['songs.put'])
        expect(d.standIn.song('s1')?.song?.name).toBe('Later')
    })

    it('sends a song at once when asked, as Save asks, and calls nothing when nothing waits', async () => {
        const d = timedDevice()
        await d.engine.start()
        await d.add('s1', 'Draft')
        await d.run(SEND_HOLD_MS)
        await d.save('s1', {name: 'Saved'})
        const from = d.standIn.calls.length
        await d.engine.sendNow('s1')
        expect(d.since(from)).toEqual(['songs.put'])
        await d.engine.sendNow('s1')
        await d.engine.sendNow()
        expect(d.since(from)).toEqual(['songs.put'])
        expect(d.engine.state.songs.get('s1')?.status).toBe('up-to-date')
    })

    it('reads first, and after, when what it sends is more than an edit of a song the Account holds', async () => {
        const d = timedDevice()
        await d.engine.start()
        let from = d.standIn.calls.length
        await d.add('s1', 'New')
        await d.engine.sendNow('s1')
        expect(d.since(from)).toEqual(['changes.read', 'songs.put', 'changes.read'])
        // A folder the song goes to with it.
        from = d.standIn.calls.length
        await d.library.writeFolder({id: 'folder-1', name: 'Favourites', sortOrder: 'alphabetical'})
        await d.engine.folderSaved('folder-1')
        await d.save('s1', {folderId: 'folder-1'})
        await d.engine.sendNow('s1')
        expect(d.since(from)).toEqual(['changes.read', 'folders.put', 'songs.put', 'changes.read'])
        // A read from the start under way.
        await d.memory.changeAccount(PROFILE.id, (stored) => ({...stored, catchUp: {songs: [], folders: [], links: []}}))
        await d.save('s1', {name: 'Caught up'})
        from = d.standIn.calls.length
        await d.engine.sendNow('s1')
        expect(d.since(from)[0]).toBe('changes.read')
        // A deletion, which empties the folder of Synced Songs: it leaves the Account too.
        from = d.standIn.calls.length
        await d.library.removeSong('s1')
        await d.engine.songRemoved('s1')
        await d.engine.sendNow()
        expect(d.since(from)).toEqual(['changes.read', 'folders.remove', 'songs.delete', 'changes.read'])
    })

    it('sends a deletion with no read before or after it, nor a move back to the device after it, and counts each off the Allowance', async () => {
        const d = timedDevice()
        await d.engine.start()
        for (const id of ['s1', 's2', 's3', 's4']) await d.add(id, `Song ${id}`, 'account')
        await d.engine.syncNow()
        const used = d.engine.state.allowance?.used ?? 0
        expect(used).toBe(4)
        // A few songs deleted together: one call each, in one pass.
        let from = d.standIn.calls.length
        for (const id of ['s1', 's2', 's3']) {
            await d.library.removeSong(id)
            await d.engine.songRemoved(id)
        }
        await d.engine.sendNow()
        expect(d.since(from)).toEqual(['songs.delete', 'songs.delete', 'songs.delete'])
        expect(d.engine.state.allowance?.used).toBe(1)
        // A move the person asks for reads first, as it always did; nothing is read after it.
        from = d.standIn.calls.length
        await d.engine.moveToDevice(['s4'])
        await d.engine.sendNow()
        expect(d.since(from)).toEqual(['changes.read', 'songs.makeLocal'])
        expect(d.engine.state.allowance?.used).toBe(0)
        // The next read finds the Account as this device counted it.
        await d.engine.syncNow()
        expect(d.engine.state.allowance).toEqual(d.standIn.allowance())
    })

    it('asks once for a song neither the device nor the Account holds, as after "Delete all songs"', async () => {
        const d = timedDevice()
        await d.engine.start()
        await d.add('s1', 'Song')
        await d.engine.syncNow()
        await d.save('s1', {name: 'Edited'})
        await d.standIn.service.songs.delete({id: 's1', startedFrom: 1})
        await d.engine.songsCleared(async () => { d.library.songsById.clear() })
        const from = d.standIn.calls.length
        await d.run(20 * 60_000)
        expect(d.count('songs.get', from)).toBe(1)
        expect(d.engine.state.songs.size).toBe(0)
        expect(d.engine.state.waiting).toBe(0)
    })

    it('reads once for two tabs of one device', async () => {
        const d = timedDevice()
        await d.engine.start()
        const other = d.tab()
        const from = d.standIn.calls.length
        await other.start()
        expect(d.since(from)).toEqual(['signIn.current'])
        await d.run(3_600_000)
        expect(d.count('changes.read', from)).toBe(2)
    })

    it('says which song is being put while its call is on its way', async () => {
        const d = timedDevice()
        await d.engine.start()
        await d.add('s1', 'Draft')
        const seen: boolean[] = []
        const stop = d.engine.subscribe(state => seen.push(state.sending.has('s1')))
        await d.engine.sendNow('s1')
        stop()
        expect(seen).toContain(true)
        expect(seen.at(-1)).toBe(false)
        expect(d.engine.state.sending.size).toBe(0)
    })
})

describe('an edit sent without reading first ends as it would after a read (ADR-0025)', () => {
    type Devices = Awaited<ReturnType<typeof signedIn>>

    /** What device A holds, remembers and says, and what the Account holds of s1. */
    async function endOf(w: Devices) {
        // When it last read is the one thing the two ways leave apart.
        const {readAt: _readAt, ...account} = await w.a.memory.account(PROFILE.id)
        return {
            songs: [...w.a.library.songsById.values()],
            folders: [...w.a.library.foldersById.values()],
            records: await w.a.memory.songs(),
            account,
            marks: [...w.a.engine.state.songs],
            changedElsewhere: w.a.engine.state.changedElsewhere,
            keptAsLocal: w.a.engine.state.keptAsLocal,
            inAccount: w.standIn.song('s1'),
        }
    }

    /**
     * Device B does `elsewhere` to s1 after both took it, then A's edit of it is sent: reading first,
     * as every pass did before, and without. Both ways end the same; answers each way's end.
     */
    async function bothWays(elsewhere: (w: Devices) => Promise<void>, inFolder = false) {
        const ends: (Awaited<ReturnType<typeof endOf>> & {calls: string[]})[] = []
        for (const readFirst of [true, false]) {
            const w = await signedIn()
            if (inFolder) {
                await w.a.library.writeFolder({id: 'folder-1', name: 'Favourites', sortOrder: 'alphabetical'})
                await w.a.engine.folderSaved('folder-1')
                await w.a.addIn('s1', 'Base', 'folder-1', 'account')
            } else await w.a.add('s1', 'Base', 'account')
            await w.a.engine.syncNow()
            await w.b.engine.syncNow()
            await elsewhere(w)
            await w.a.edit('s1', 'Edited on A')
            const from = w.standIn.calls.length
            await (readFirst ? w.a.engine.syncNow('s1') : w.a.engine.sendNow('s1'))
            ends.push({...(await endOf(w)), calls: w.standIn.calls.slice(from)})
        }
        const [read, sent] = ends
        const {calls: _readCalls, ...readEnd} = read
        const {calls: sentCalls, ...sentEnd} = sent
        expect(sentEnd).toEqual(readEnd)
        expect(sentCalls[0]).toBe('songs.put')
        return {read, sent}
    }

    it('changed on another device: the two versions wait for the person to pick', async () => {
        const {sent} = await bothWays(async ({b}) => {
            await b.edit('s1', 'Edited on B')
            await b.engine.syncNow()
        })
        expect(sent.changedElsewhere).toEqual(['s1'])
        expect(sent.inAccount?.song?.name).toBe('Edited on B')
    })

    it('deleted on another device: the edit stays here, as a Local Song', async () => {
        const {sent} = await bothWays(async ({b}) => {
            await b.library.removeSong('s1')
            await b.engine.songRemoved('s1')
            await b.engine.syncNow()
        })
        expect(sent.keptAsLocal).toEqual(['s1'])
        expect(sent.records).toEqual([])
        expect(sent.inAccount?.state).toBe('deleted')
        expect(sent.songs.map(song => song.name)).toEqual(['Edited on A'])
    })

    it('moved back to another device: the song stays here, as a Local Song', async () => {
        const {sent} = await bothWays(async ({b}) => {
            await b.engine.moveToDevice(['s1'])
            await b.engine.syncNow()
        })
        expect(sent.records).toEqual([])
        expect(sent.inAccount?.state).toBe('local')
        expect(sent.songs.map(song => song.name)).toEqual(['Edited on A'])
    })

    it('its folder removed on another device: the song left the folder there, so the versions wait for a pick', async () => {
        const {sent} = await bothWays(async ({b}) => {
            await b.library.removeFolder('folder-1')
            await b.engine.folderRemoved('folder-1')
            await b.engine.songSaved('s1')
            await b.engine.syncNow()
        }, true)
        expect(sent.changedElsewhere).toEqual(['s1'])
        expect(sent.folders).toEqual([])
    })

    it('nothing changed elsewhere: the edit is one call', async () => {
        const {read, sent} = await bothWays(async () => {})
        expect(read.calls).toEqual(['changes.read', 'songs.put'])
        expect(sent.calls).toEqual(['songs.put'])
        expect(sent.inAccount?.song?.name).toBe('Edited on A')
    })
})

describe('a deletion sent without reading first ends as it would after a read', () => {
    type Devices = Awaited<ReturnType<typeof signedIn>>

    /** What device A holds, remembers and says, and what the Account holds of s1. */
    async function endOf(w: Devices) {
        const {readAt: _readAt, ...account} = await w.a.memory.account(PROFILE.id)
        return {
            songs: [...w.a.library.songsById.values()],
            records: await w.a.memory.songs(),
            account,
            marks: [...w.a.engine.state.songs],
            changedElsewhere: w.a.engine.state.changedElsewhere,
            keptAsLocal: w.a.engine.state.keptAsLocal,
            inAccount: w.standIn.song('s1'),
        }
    }

    /**
     * Device B does `elsewhere` to s1 after both took it, then A deletes it and sends the deletion:
     * reading first, and without. Both ways end the same once A reads again, its place in the
     * Account's changes included; answers each way's calls and end.
     */
    async function bothWays(elsewhere: (w: Devices) => Promise<void>) {
        const ends: (Awaited<ReturnType<typeof endOf>> & {calls: string[]})[] = []
        for (const readFirst of [true, false]) {
            const w = await signedIn()
            await w.a.add('s1', 'Base', 'account')
            await w.a.add('s2', 'Other', 'account')
            await w.a.engine.syncNow()
            await w.b.engine.syncNow()
            await elsewhere(w)
            await w.a.library.removeSong('s1')
            await w.a.engine.songRemoved('s1')
            const from = w.standIn.calls.length
            await (readFirst ? w.a.engine.syncNow() : w.a.engine.sendNow())
            const calls = w.standIn.calls.slice(from)
            await w.a.engine.syncNow()
            ends.push({...(await endOf(w)), calls})
        }
        const [read, sent] = ends
        const {calls: _readCalls, ...readEnd} = read
        const {calls: sentCalls, ...sentEnd} = sent
        expect(sentEnd).toEqual(readEnd)
        expect(sentCalls[0]).toBe('songs.delete')
        return {read, sent}
    }

    it('changed on another device: its version comes back rather than being deleted unseen', async () => {
        const {sent} = await bothWays(async ({b}) => {
            await b.edit('s1', 'Edited on B')
            await b.engine.syncNow()
        })
        expect(sent.songs.map(song => song.name).sort()).toEqual(['Edited on B', 'Other'])
        expect(sent.inAccount?.state).toBe('synced')
    })

    it('deleted on another device: it is gone here too', async () => {
        const {sent} = await bothWays(async ({b}) => {
            await b.library.removeSong('s1')
            await b.engine.songRemoved('s1')
            await b.engine.syncNow()
        })
        expect(sent.songs.map(song => song.name)).toEqual(['Other'])
        expect(sent.records.map(record => record.id)).toEqual(['s2'])
        expect(sent.inAccount?.state).toBe('deleted')
    })

    it('moved back to another device: it is gone here, and stays on that device', async () => {
        const {sent} = await bothWays(async ({b}) => {
            await b.engine.moveToDevice(['s1'])
            await b.engine.syncNow()
        })
        expect(sent.songs.map(song => song.name)).toEqual(['Other'])
        expect(sent.records.map(record => record.id)).toEqual(['s2'])
        expect(sent.inAccount?.state).toBe('local')
    })

    it('nothing changed elsewhere: the deletion is one call, and the Allowance counts it at once', async () => {
        const {read, sent} = await bothWays(async () => {})
        expect(read.calls).toEqual(['changes.read', 'songs.delete'])
        expect(sent.calls).toEqual(['songs.delete'])
        expect(sent.inAccount?.state).toBe('deleted')
        expect(sent.account.allowance?.used).toBe(1)
    })
})
