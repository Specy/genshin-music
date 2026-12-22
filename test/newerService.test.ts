import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {messageOf, musicText} from '../src/lib/music/messages'
import {readAnswer} from '../src/lib/music/publicReads'
import {musicContract, musicPublicContract} from '@specy/specy-client/music'
import {catchUpAfter} from '../src/lib/sync/rules'
import type {Change} from '../src/lib/sync/service'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {syncStore} from '../src/lib/stores/SyncStore.svelte'
import {sayOutOfDate} from '../src/lib/music/outOfDate'
import {declared, json, PROFILE, serviceAnswering, twoDevices} from './newerService'

// What an installed App makes of a service newer than itself: an answer is read by the App's own
// Contract, an error it does not know holds back what it is about and nothing else, a sync change it
// does not know is passed over, and APP_OUT_OF_DATE ends sync and offers the update.

vi.mock('../src/lib/music/outOfDate', () => ({sayOutOfDate: vi.fn()}))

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
            declared('ACCOUNT_REFUSED', {reason: 'paused'}, 403),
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
        for (const id of ['s1', 's2']) {
            await b.library.removeSong(id)
            await b.engine.songRemoved(id)
        }
        await b.add('s3')
        await b.engine.syncNow()
        expect(standIn.song('s1')?.state).toBe('synced')
        expect(standIn.song('s2')?.state).toBe('deleted')
        expect(standIn.song('s3')?.state).toBe('synced')
        expect(b.engine.state.activity.offline).toBe(false)
        newer.instead = () => null
        later(10_000)
        await b.engine.syncNow()
        expect(standIn.song('s1')?.state).toBe('deleted')
        expect(b.engine.state.activity.retryAt).toBeNull()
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
