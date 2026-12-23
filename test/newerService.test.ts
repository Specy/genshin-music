import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {messageOf, musicText} from '../src/lib/music/messages'
import {readAnswer} from '../src/lib/music/publicReads'
import {musicContract, musicPublicContract} from '@specy/specy-client/music'
import {catchUpAfter} from '../src/lib/sync/rules'
import type {Change} from '../src/lib/sync/service'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {syncStore} from '../src/lib/stores/SyncStore.svelte'
import {sayOutOfDate} from '../src/lib/music/outOfDate'
import {gzipSync} from 'node:zlib'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {songRefusalText} from '../src/lib/music/refusals'
import {buildComposedSong} from './builders'
import {declared, json, PROFILE, serviceAnswering, twoDevices} from './newerService'

// What an installed App makes of a service newer than itself: an answer is read by the App's own
// Contract, an error it does not know holds back what it is about and nothing else, a sync change it
// does not know is passed over, and APP_OUT_OF_DATE ends sync and offers the update.

vi.mock('../src/lib/music/outOfDate', () => ({sayOutOfDate: vi.fn()}))

const MINUTE = 60_000
const REFUSED = {ok: false, error: {code: 'INPUT_REFUSED'}}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => {
    asyncPromptStore.clearAll()
    vi.restoreAllMocks()
})

describe('an answer', () => {
    it('reaches the App as its Contract reads it, and not as it came', async () => {
        const service = serviceAnswering(() => json(200, {json: {signedIn: false, future: true}}))
        expect(await service.signIn.current()).toEqual({ok: true, value: {signedIn: false}})
        const read = await readAnswer({id: 'song-1', version: 1, future: true}, musicContract.songs.put)
        expect(read?.value).toEqual({id: 'song-1', version: 1})
    })
})

describe('an error this build does not know', () => {
    it('is an input refused, with words for it: a new code, a new reason, or data that does not fit', async () => {
        const answers = [
            declared('SONG_BLOCKED'),
            declared('NOT_A_SONG', {reason: 'unknown-instrument'}, 422),
            declared('RATE_LIMITED', {retryAfter: 'soon'}, 429),
            // Declared by the Contract, and not for this call.
            declared('HANDLE_TAKEN'),
            // A name every object has is no code of the Contract.
            declared('constructor'),
        ]
        for (const answer of answers) {
            const got = await serviceAnswering(() => answer).notices.list()
            expect(got).toEqual(REFUSED)
            const message = got.ok ? null : messageOf(got.error)
            expect(message && musicText(message)).toContain('update the app')
        }
        expect(await serviceAnswering(() => declared('TOO_MANY_LAYERS', {layers: 300})).public.songs.get({id: 'song00000000000001'})).toEqual(REFUSED)
        expect(await serviceAnswering(() => declared('SIGN_IN_PAUSED')).signIn.start({returnTo: 'https://app.example/'})).toEqual(REFUSED)
    })

    it('is told apart from a limit on calls, which every call can meet', () => {
        const limits = (contract: object): string[] => Object.entries(contract).flatMap(([name, part]) =>
            '~orpc' in part ? ('RATE_LIMITED' in part['~orpc'].errorMap ? [] : [name]) : limits(part))
        expect([...limits(musicContract), ...limits(musicPublicContract)]).toEqual([])
    })

    it('holds back the one song it is about: the others sync, and nothing is said to be offline', async () => {
        const {b, standIn, newer} = await twoDevices()
        newer.instead = (path, id) => path === 'songs/put' && id === 's1' ? declared('SONG_BLOCKED', {until: 'later'}, 422) : null
        for (const id of ['s1', 's2', 's3']) await b.add(id)
        await b.engine.syncNow()
        expect(['s1', 's2', 's3'].filter((id) => standIn.song(id) !== null)).toEqual(['s2', 's3'])
        expect(b.engine.state.songs.get('s1')).toMatchObject({status: 'refused', refusal: {code: 'INPUT_REFUSED'}})
        expect(b.engine.state.activity).toMatchObject({offline: false, retryAt: null})
    })

    it('to a deletion holds back that deletion alone, which is tried again later', async () => {
        const {b, standIn, newer, later} = await twoDevices()
        for (const id of ['s1', 's2']) await b.add(id)
        await b.engine.syncNow()
        newer.instead = (path, id) => path === 'songs/delete' && id === 's1' ? declared('SONG_LOCKED') : null
        for (const id of ['s1', 's2']) await b.remove(id)
        await b.add('s3')
        await b.engine.syncNow()
        expect(standIn.song('s1')?.state).toBe('synced')
        expect(standIn.song('s2')?.state).toBe('deleted')
        expect(standIn.song('s3')?.state).toBe('synced')
        // The pass ended well: the next save goes at once, and the deletion is not asked for again.
        expect(b.engine.state.activity).toMatchObject({offline: false, retryAt: null})
        expect(b.engine.state.leaving).toBe(1)
        await b.edit('s3', 99)
        await b.engine.sendNow('s3')
        expect(standIn.song('s3')?.song?.bpm).toBe(99)
        expect(newer.calls.filter((path) => path === 'songs/delete')).toHaveLength(2)
        newer.instead = () => null
        later(15 * MINUTE)
        await b.engine.syncNow()
        expect(standIn.song('s1')?.state).toBe('deleted')
        expect(b.engine.state.leaving).toBe(0)
    })

    describe('to getting a song', () => {
        // As the service answers for a file it has lost.
        const missing = () => declared('SONG_FILE_MISSING', undefined, 500)
        // And by a code later than this build.
        const unknown = () => declared('SONG_ASLEEP', undefined, 500)

        it.each([['a lost file', missing], ['an unknown code', unknown]])('holds back that song alone, asked for less and less often, until it is given: %s', async (_name, refused) => {
            const {a, b, standIn, newer, pass} = await twoDevices()
            await b.add('mine')
            await b.engine.syncNow()
            for (const id of ['s1', 's2']) await a.add(id)
            await a.engine.syncNow()
            newer.instead = (path, id) => path === 'songs/get' && id === 's1' ? refused() : null
            await b.engine.syncNow()
            await b.edit('mine', 99)
            await b.add('new')
            await pass(24 * 60 * MINUTE)
            expect(await b.names()).toEqual(['mine', 'new', 's2'])
            expect(standIn.song('mine')?.song?.bpm).toBe(99)
            expect(standIn.song('new')?.state).toBe('synced')
            expect(b.engine.state.activity).toMatchObject({offline: false, retryAt: null})
            // Once for each song, then the first again after 15 minutes, 30, an hour and so on.
            expect(newer.calls.filter((path) => path === 'songs/get')).toHaveLength(8)
            newer.instead = () => null
            await pass(24 * 60 * MINUTE)
            expect(await b.names()).toEqual(['mine', 'new', 's1', 's2'])
        })

        it('neither writes over the version it would not give nor lets the Account go of it', async () => {
            const {a, b, standIn, newer, pass} = await twoDevices()
            await a.add('s1')
            await a.engine.syncNow()
            await b.engine.syncNow()
            await a.edit('s1', 200)
            await a.engine.syncNow()
            newer.instead = (path) => path === 'songs/get' ? missing() : null
            await b.edit('s1', 77)
            await b.engine.sendNow('s1')
            await pass(60 * MINUTE)
            const mark = b.engine.state.songs.get('s1')
            expect(mark).toMatchObject({status: 'refused', refusal: {code: 'VERSION_NOT_READ', version: 2, refused: true}})
            expect(mark?.refusal && songRefusalText(mark.refusal, 's1', null)).toContain('will try again later')
            expect(await b.engine.moveToDevice(['s1'])).toMatchObject({kind: 'moved', done: [], waiting: [], refused: []})
            expect(standIn.song('s1')).toMatchObject({state: 'synced', version: 2, song: {bpm: 200}})
            newer.instead = () => null
            await pass(24 * 60 * MINUTE)
            expect(b.engine.state.changedElsewhere).toEqual(['s1'])
            expect([(await b.library.song('s1'))?.bpm, (await b.engine.heldVersion('s1'))?.bpm]).toEqual([77, 200])
        })

        it('forgets neither a deletion nor a move of a song no version of which was agreed on yet', async () => {
            for (const leave of ['delete', 'move'] as const) {
                const {a, b, standIn, newer, pass} = await twoDevices()
                await a.add('s1')
                await a.engine.syncNow()
                newer.instead = (path) => path === 'songs/get' ? missing() : null
                // The same song, as a put whose answer was lost leaves it: no version agreed on yet.
                await b.add('s1')
                await b.engine.syncNow()
                expect(b.engine.state.songs.get('s1')?.refusal).toMatchObject({code: 'VERSION_NOT_READ', version: 1})
                if (leave === 'delete') await b.remove('s1')
                else expect(await b.engine.moveToDevice(['s1'])).toMatchObject({kind: 'moved', done: []})
                await pass(60 * MINUTE)
                expect(standIn.song('s1')?.state).toBe('synced')
                expect(await b.memory.song('s1')).toBeDefined()
                newer.instead = () => null
                await pass(24 * 60 * MINUTE)
                // It comes back rather than being deleted unseen, or is up to date.
                expect(await b.names()).toEqual(['s1'])
                expect(b.engine.state.songs.get('s1')?.status).toBe('up-to-date')
                // And it moves, now that what the Account holds is known.
                expect(await b.engine.moveToDevice(['s1'])).toMatchObject({done: ['s1']})
                expect(standIn.song('s1')?.state).toBe('local')
            }
        })

        it('leaves a Local Song under the same ID waiting for a pick, and in no Account it left', async () => {
            const {a, b, standIn, newer, pass} = await twoDevices()
            await a.add('s1')
            await a.engine.syncNow()
            await b.library.writeSong({...buildComposedSong().serialize(), id: 's1', name: 's1', bpm: 77, folderId: null})
            newer.instead = (path) => path === 'songs/get' ? missing() : null
            await b.engine.syncNow()
            expect(b.engine.state.songs.get('s1')?.status).toBe('refused')
            await a.remove('s1')
            await a.engine.syncNow()
            newer.instead = () => null
            await pass(60 * MINUTE)
            expect(b.engine.state.songs.has('s1')).toBe(false)
            expect((await b.library.song('s1'))?.bpm).toBe(77)
            expect(standIn.song('s1')?.state).toBe('deleted')
        })
    })

    // As a deploy of the service that refuses what it should take, and is mended.
    const refusals: [string, () => Response][] = [
        ['a new code', () => declared('SAVING_PAUSED', undefined, 503)],
        ['a new reason', () => declared('NOT_A_SONG', {reason: 'unknown-instrument'}, 422)],
        ['its input', () => json(400, {json: {defined: false, code: 'BAD_REQUEST', message: 'Input validation failed'}})],
    ]

    it.each(refusals)('holds a song back no longer than about the time the refusal lasted: %s', async (_name, answer) => {
        const {b, standIn, newer, pass} = await twoDevices()
        await b.add('s1')
        await b.engine.syncNow()
        await b.edit('s1', 99)
        newer.instead = (path) => path === 'songs/put' ? answer() : null
        await b.engine.syncNow()
        const puts = () => newer.calls.filter((path) => path === 'songs/put').length
        const before = puts()
        // Neither "Sync now" nor hiding the page sends the file again and again.
        await b.engine.syncByHand()
        await b.engine.sendNow()
        expect(puts()).toBe(before)
        expect(b.engine.state.songs.get('s1')?.status).toBe('refused')
        await pass(60 * MINUTE)
        expect(puts()).toBe(before + 2)
        newer.instead = () => null
        await pass(60 * MINUTE)
        expect(standIn.song('s1')?.song?.bpm).toBe(99)
        expect(b.engine.state.songs.get('s1')?.status).toBe('up-to-date')
    })

    it('sends a song it refused again at once with the next edit, and with the next build', async () => {
        const {b, standIn, newer, updated} = await twoDevices()
        for (const id of ['s1', 's2']) await b.add(id)
        newer.instead = (path) => path === 'songs/put' ? declared('SAVING_PAUSED') : null
        await b.engine.syncNow()
        newer.instead = () => null
        await b.edit('s1', 99)
        await b.engine.syncNow()
        expect(standIn.song('s1')?.song?.bpm).toBe(99)
        expect(standIn.song('s2')).toBeNull()
        await updated()
        expect(standIn.song('s2')?.state).toBe('synced')
    })

    it('sends a folder it refused again later, and with the next build, and takes one off that it would not let go', async () => {
        const {b, standIn, newer, later, updated} = await twoDevices()
        for (const id of ['f1', 'f2']) {
            await b.library.writeFolder({id, name: id, sortOrder: 'alphabetical'})
            await b.add(`in-${id}`, id, id)
        }
        newer.instead = (path) => path === 'folders/put' ? declared('FOLDERS_PAUSED') : null
        await b.engine.syncNow()
        expect(b.engine.state.refusedFolders).toEqual([{id: 'f1', name: 'f1', retried: true}, {id: 'f2', name: 'f2', retried: true}])
        expect(b.engine.state.activity).toMatchObject({offline: false, retryAt: null})
        const sent = newer.calls.length
        await b.engine.sendNow()
        expect(newer.calls.length).toBe(sent)
        newer.instead = (path, id) => path === 'folders/put' && id === 'f2' ? declared('FOLDERS_PAUSED') : null
        later(15 * MINUTE)
        await b.engine.syncNow()
        expect([standIn.folder('f1')?.name, standIn.folder('f2')]).toEqual(['f1', null])
        const next = await updated()
        expect(standIn.folder('f2')?.name).toBe('f2')
        expect(next.engine.state.refusedFolders).toEqual([])
    })

    it('to the removal of a folder holds back that removal alone', async () => {
        const {b, standIn, newer, later} = await twoDevices()
        await b.library.writeFolder({id: 'f1', name: 'f1', sortOrder: 'alphabetical'})
        await b.add('s1', 's1', 'f1')
        await b.engine.syncNow()
        newer.instead = (path) => path === 'folders/remove' ? declared('FOLDER_LOCKED') : null
        await b.engine.folderRemoved('f1')
        await b.edit('s1', 99)
        await b.library.patchSong('s1', (song) => ({...song, folderId: null}))
        await b.library.removeFolder('f1')
        await b.engine.syncNow()
        expect(standIn.folder('f1')?.removed).toBe(false)
        expect(standIn.song('s1')?.song?.bpm).toBe(99)
        expect(b.engine.state.activity).toMatchObject({offline: false, retryAt: null})
        newer.instead = () => null
        later(15 * MINUTE)
        await b.engine.syncNow()
        expect(standIn.folder('f1')?.removed).toBe(true)
    })
})

describe('a clock that was ahead for a while', () => {
    const YEAR = 365 * 24 * 60 * MINUTE

    it('stops neither the reads nor the sends once it is right again', async () => {
        const {a, b, standIn, newer, later, pass} = await twoDevices()
        for (const id of ['s1', 's2', 's3']) await b.add(id)
        await b.engine.syncNow()
        await a.engine.syncNow()
        later(YEAR)
        // A read, a put, a refusal and a call with no answer, each noted at that time.
        await b.edit('s1', 98)
        await b.edit('s2', 98)
        newer.instead = (path, id) => id === 's2' ? declared('SAVING_PAUSED') : null
        await b.engine.syncNow()
        await b.edit('s1', 99)
        newer.instead = () => json(500, {})
        await b.edit('s3', 98)
        await b.engine.syncNow()
        newer.instead = () => null
        later(-YEAR)
        await a.add('other')
        await a.engine.syncNow()
        // By a restart or a save, and by itself from then on.
        await b.edit('s3', 99)
        await pass(60 * MINUTE)
        expect(['s1', 's2', 's3'].map((id) => standIn.song(id)?.song?.bpm)).toEqual([99, 98, 99])
        expect(await b.names()).toContain('other')
        expect(b.engine.state.activity).toMatchObject({offline: false, retryAt: null})
    })
})

describe('a song saved by a newer App in a form this build cannot read', () => {
    const forms: [string, (song: object) => Uint8Array][] = [
        ['a new type', (song) => gzipSync(JSON.stringify({...song, type: 'chart2'}))],
        ['a field of another type', (song) => gzipSync(JSON.stringify({...song, bpm: [[0, 120]]}))],
        ['another compression', (song) => new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, ...Buffer.from(JSON.stringify(song))])],
    ]

    /** A song both devices hold, which the first then saves in `form`. */
    async function savedNewer(form: (song: object) => Uint8Array) {
        const devices = await twoDevices()
        const {a, b, newer} = devices
        await a.add('s1')
        await a.engine.syncNow()
        await b.engine.syncNow()
        await a.edit('s1', 222)
        await a.engine.syncNow()
        a.engine.stop()
        newer.file = form
        return devices
    }

    it.each(forms)('is not written over by an edit here, which is kept, and waits for an update that reads it: %s', async (_name, form) => {
        const {b, standIn, newer, pass, updated} = await savedNewer(form)
        // Sent before the change is read, and again after it: neither goes over the newer version.
        await b.edit('s1', 77)
        await b.engine.sendNow('s1')
        await pass(24 * 60 * MINUTE)
        await b.edit('s1', 78)
        await b.engine.syncByHand()
        expect(standIn.song('s1')).toMatchObject({version: 2, song: {bpm: 222}})
        expect(newer.calls.filter((path) => path === 'songs/put')).toHaveLength(1)
        expect((await b.library.song('s1'))?.bpm).toBe(78)
        const mark = b.engine.state.songs.get('s1')
        expect(mark).toMatchObject({status: 'refused', refusal: {code: 'VERSION_NOT_READ', version: 2}})
        expect(mark?.refusal && songRefusalText(mark.refusal, 's1', null)).toContain('newer version of the app')
        const next = await updated()
        expect(next.engine.state.changedElsewhere).toEqual(['s1'])
        expect((await next.engine.heldVersion('s1'))?.bpm).toBe(222)
        expect((await next.library.song('s1'))?.bpm).toBe(78)
    })

    it('says so on a song with no edit here, and arrives with the update, also where the song never was', async () => {
        const {a, b, standIn, updated} = await savedNewer(forms[0][1])
        await a.add('s2')
        await standIn.service.songs.put({id: 's2', startedFrom: 0, file: new File([new Uint8Array(encodeSongFile({...buildComposedSong().serialize(), id: 's2', name: 's2'}))], 's2')})
        await b.engine.syncNow()
        expect(b.engine.state.songs.get('s1')).toMatchObject({status: 'refused', refusal: {code: 'VERSION_NOT_READ'}})
        expect(b.engine.state.songs.has('s2')).toBe(true)
        expect(b.engine.state.waiting).toBe(0)
        expect(await b.names()).toEqual(['s1'])
        const next = await updated()
        expect((await next.library.song('s1'))?.bpm).toBe(222)
        expect(await next.names()).toEqual(['s1', 's2'])
        expect(next.engine.state.songs.get('s1')?.status).toBe('up-to-date')
    })

    it('is not deleted unseen by a deletion here, which waits with no calls made over and over, and comes back with the update', async () => {
        const {b, standIn, newer, pass, updated} = await savedNewer(forms[0][1])
        await b.remove('s1')
        const before = newer.calls.length
        await b.engine.syncNow()
        await pass(60 * MINUTE)
        // The version it met, then the deletion and that version again, twice in the hour.
        expect(newer.calls.slice(before).filter((path) => path !== 'changes/read'))
            .toEqual(['songs/get', 'songs/delete', 'songs/get', 'songs/delete', 'songs/get'])
        expect(newer.calls.length - before).toBeLessThan(12)
        expect(standIn.song('s1')?.state).toBe('synced')
        expect(b.engine.state).toMatchObject({leaving: 1, activity: {offline: false}})
        const next = await updated()
        expect((await next.library.song('s1'))?.bpm).toBe(222)
        expect(next.engine.state.leaving).toBe(0)
    })

    it('does not leave the Account by a move back to this device, which says so', async () => {
        const {b, standIn, updated} = await savedNewer(forms[0][1])
        const outcome = await b.engine.moveToDevice(['s1'])
        expect(outcome).toMatchObject({kind: 'moved', done: [], waiting: [], refused: [{id: 's1', refusal: {code: 'VERSION_NOT_READ', version: 2}}]})
        expect(standIn.song('s1')).toMatchObject({state: 'synced', version: 2, song: {bpm: 222}})
        expect(b.engine.state.songs.get('s1')).toMatchObject({status: 'refused', refusal: {code: 'VERSION_NOT_READ'}})
        const next = await updated()
        expect((await next.library.song('s1'))?.bpm).toBe(222)
        expect(await next.engine.moveToDevice(['s1'])).toMatchObject({done: ['s1']})
    })

    it('is sent from here once the Account holds it no more', async () => {
        const {b, standIn, later} = await savedNewer(forms[0][1])
        await b.edit('s1', 77)
        await b.engine.syncNow()
        await standIn.service.songs.makeLocal({id: 's1', startedFrom: 2})
        later(15 * MINUTE)
        await b.engine.syncNow()
        await b.engine.syncNow()
        expect(b.engine.state.songs.get('s1')?.status ?? 'local').not.toBe('refused')
        expect((await b.library.song('s1'))?.bpm).toBe(77)
    })
})

describe('a sync change this build does not know', () => {
    const unknown = (id: string): Change => ({kind: 'unknown', position: 1, id})

    it('strikes its ID off a catch-up, whether it is a song\'s or a folder\'s', () => {
        const catchUp = {songs: ['s1', 's2'], folders: ['f1', 'f2'], links: ['s1']}
        expect(catchUpAfter(catchUp, unknown('s1'))).toEqual({songs: ['s2'], folders: ['f1', 'f2'], links: ['s1']})
        expect(catchUpAfter(catchUp, unknown('f2'))).toEqual({songs: ['s1', 's2'], folders: ['f1'], links: ['s1']})
    })

    it('is passed over, for a song the device has and for one it has not, and the changes after it are taken', async () => {
        const {a, device, standIn} = await twoDevices()
        for (const id of ['s1', 's2', 's3']) await a.add(id)
        await a.engine.syncNow()
        const changes: Change[] = []
        const read = await standIn.service.changes.read({after: 0})
        if (!read.ok) throw new Error(read.error.code)
        for (const change of read.value.changes)
            changes.push(change.id === 's2' ? {kind: 'unknown', position: change.position, id: 's2'} : change)
        const c = await device({
            ...standIn.service,
            changes: {read: async () => ({ok: true, value: {...read.value, changes}})},
        })
        await c.engine.syncNow()
        expect(await c.names()).toEqual(['s1', 's3'])
        expect(c.engine.state.activity).toMatchObject({offline: false, retryAt: null})
        expect((await c.memory.account(PROFILE.id)).position).toBe(read.value.next)
    })
})

describe('the service no longer serving this build', () => {
    const TOO_OLD = {ok: false, error: {code: 'APP_OUT_OF_DATE'}}
    // As a service would answer it for every call, as one whose Contract declares it would, and as
    // something in front of the service would, which knows nothing of the form of its answers.
    const forms = [
        () => json(426, {json: {defined: false, code: 'APP_OUT_OF_DATE', message: 'APP_OUT_OF_DATE'}}),
        () => declared('APP_OUT_OF_DATE', undefined, 426),
        () => json(426, {code: 'APP_OUT_OF_DATE'}),
        () => new Response(null, {status: 426}),
        () => new Response('<h1>Upgrade Required</h1>', {status: 426, headers: {'content-type': 'text/html'}}),
        () => declared('ACCOUNT_REFUSED', {reason: 'closed'}, 426),
    ]

    it.each(forms)('is told by the status of the answer, whatever its body and whatever was asked', async (form) => {
        const service = serviceAnswering(form)
        vi.mocked(sayOutOfDate).mockClear()
        expect(await service.profile.get()).toEqual(TOO_OLD)
        expect(sayOutOfDate).toHaveBeenCalledOnce()
        expect(await service.signIn.start({returnTo: 'https://app.example/'})).toEqual(TOO_OLD)
        expect(await service.public.songs.get({id: 'song00000000000001'})).toEqual(TOO_OLD)
        expect(await service.accountData?.download()).toEqual(TOO_OLD)
        expect(sayOutOfDate).toHaveBeenCalledTimes(4)
        // What the App asks by itself, signed in or not, asks nothing of the person.
        expect(await service.signIn.current()).toEqual(TOO_OLD)
        expect(await service.public.songs.versions({ids: ['song00000000000001']})).toEqual(TOO_OLD)
        expect(sayOutOfDate).toHaveBeenCalledTimes(4)
        const message = messageOf({code: 'APP_OUT_OF_DATE'})
        expect(message && musicText(message)).toContain('out of date')
    })

    it('stops sync with no failure counted and no call after it, also by hand, and loses no song', async () => {
        const {b, newer, later} = await twoDevices()
        await b.add('s1')
        newer.instead = forms[0]
        const before = newer.calls.length
        await b.engine.syncNow()
        expect(newer.calls.length).toBe(before + 1)
        expect(b.engine.state.activity).toEqual({busy: false, offline: false, limited: false, outOfDate: true, retryAt: null})
        expect(await b.memory.account(PROFILE.id)).toMatchObject({failures: 0, retryAt: 0})
        later(60 * 60_000)
        await b.engine.syncNow()
        await b.engine.syncByHand()
        await b.engine.sendNow()
        expect(newer.calls.length).toBe(before + 1)
        expect(await b.names()).toEqual(['s1'])
        expect(b.engine.state.songs.get('s1')?.status).toBe('waiting')
    })

    it('is said at the start to someone signed in, and not to someone who is signed out and asked nothing', async () => {
        const {standIn} = await twoDevices()
        const {service} = standIn
        const tooOld = {...service, signIn: {...service.signIn, current: serviceAnswering(forms[0]).signIn.current}}
        const storage = `out-of-date-${Math.random()}`
        vi.mocked(sayOutOfDate).mockClear()
        try {
            await syncStore.start(tooOld, storage)
            expect(syncStore.state.activity.outOfDate).toBe(true)
            expect(sayOutOfDate).not.toHaveBeenCalled()
            syncStore.stop()
            await syncStore.start(service, storage)
            expect(syncStore.state.session.kind).toBe('signed-in')
            syncStore.stop()
            await syncStore.start(tooOld, storage)
            expect(sayOutOfDate).toHaveBeenCalled()
        } finally {
            syncStore.stop()
        }
    })

    it('stops sync from the first call of all, who is signed in', async () => {
        const {device, standIn} = await twoDevices()
        const c = await device({
            ...standIn.service,
            signIn: {...standIn.service.signIn, current: serviceAnswering(forms[0]).signIn.current},
        })
        expect(c.engine.state.activity).toMatchObject({offline: false, outOfDate: true, retryAt: null})
    })
})
