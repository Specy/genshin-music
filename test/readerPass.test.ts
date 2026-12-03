import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {RENEW_BEFORE_MS, ReaderPassKeeper, type CheckRun, type HumanCheck, type ListeningRefusal} from '../src/lib/music/library/readerPass'
import {musicAppStandIn, type StandInListening} from '../src/lib/music/standIn'
import {READER_PASS_SECONDS} from '../src/lib/music/contract'
import {STAND_IN_CHECK_TOKENS} from '../src/lib/music/library/readerCheck'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {buildComposedSong} from './builders'

// The Reader Pass kept in memory (src/lib/music/library/readerPass.ts) and the music service's
// stand-in of the Listening Limit (src/lib/music/standIn.ts): every read of a song's file carries
// the pass; it is asked for once and shared, renewed with less than five minutes left, dropped when
// who is signed in changes, and got again on PASS_NEEDED with the read once more, once; what is left
// of a refusal is said.

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}
const SMALL: StandInListening = {account: {hour: null, day: 3}, caller: {hour: 2, day: 4}, callerWithoutPass: {hour: 2, day: 1}}

let now = Date.parse('2026-12-03T10:00:00Z')

function songFile(name: string): File {
    const song = buildComposedSong()
    for (let column = 0; column < 60; column++) song.columns[column] = song.columns[0].clone()
    return new File([encodeSongFile({...song.serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
}

/** A check that answers `run` and counts its runs. */
function checkOf(run: CheckRun = {kind: 'token', token: STAND_IN_CHECK_TOKENS.passed}) {
    const check = {runs: 0, run: async () => { check.runs += 1; return run }}
    return check
}

async function world(listening: StandInListening = SMALL, check: HumanCheck | null = checkOf()) {
    const standIn = musicAppStandIn({clock: {now: () => now}, game: 'genshin', listening})
    standIn.addAuthor(BEN, 'ben_plays')
    const songs = []
    for (const title of ['One', 'Two', 'Three', 'Four', 'Five']) songs.push({id: await standIn.addSong({author: BEN.id, title, file: songFile(title)}), version: 1})
    let session = 0
    const said: ListeningRefusal[] = []
    const keeper = new ReaderPassKeeper({now: () => now, session: () => session, check: () => check, say: refusal => said.push(refusal)})
    const passCalls = () => standIn.calls.filter(call => call === 'library.readerPass').length
    return {standIn, songs, keeper, said, passCalls, newSession: () => { session += 1 }}
}

beforeEach(() => {
    now = Date.parse('2026-12-03T10:00:00Z')
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe('the pass, signed in', () => {
    it('is asked for with no check, carried by every read, and asked for once for reads that come together', async () => {
        const w = await world(SMALL, null)
        w.standIn.signInAs(ANA)
        const reads = await Promise.all(w.songs.slice(0, 2).map(song => w.keeper.readFile(w.standIn.service, song)))
        expect(reads.every(read => read.ok)).toBe(true)
        expect(w.passCalls()).toBe(1)
        const passes = w.standIn.fileReads.map(read => read.pass)
        expect(passes[0]).toMatch(/^stand-in-pass-/)
        expect(new Set(passes).size).toBe(1)
        expect(w.keeper.kept(w.standIn.service)).toBe(passes[0])
    })

    it('is renewed with less than five minutes left, and not before', async () => {
        const w = await world(SMALL, null)
        w.standIn.signInAs(ANA)
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        now += READER_PASS_SECONDS * 1000 - RENEW_BEFORE_MS - 1000
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        expect(w.passCalls()).toBe(1)
        now += 2000
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        expect(w.passCalls()).toBe(2)
        const [first, second, third] = w.standIn.fileReads.map(read => read.pass)
        expect(second).toBe(first)
        expect(third).not.toBe(first)
    })

    it('is dropped when who is signed in changes, and when asked to be', async () => {
        const w = await world(SMALL, null)
        w.standIn.signInAs(ANA)
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        w.newSession()
        expect(w.keeper.kept(w.standIn.service)).toBeNull()
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        expect(w.passCalls()).toBe(2)
        w.keeper.drop()
        expect(w.keeper.kept(w.standIn.service)).toBeNull()
        // Another service (the switch started again) has no pass of the last one's either.
        const other = musicAppStandIn({clock: {now: () => now}, game: 'genshin'})
        expect(w.keeper.kept(other.service)).toBeNull()
    })

    it('meets the day\'s limit of different songs, which a song already opened costs nothing of, and says it', async () => {
        const w = await world(SMALL, null)
        w.standIn.signInAs(ANA)
        for (const song of w.songs.slice(0, 3)) expect((await w.keeper.readFile(w.standIn.service, song)).ok).toBe(true)
        expect((await w.keeper.readFile(w.standIn.service, w.songs[0])).ok).toBe(true)
        const refused = await w.keeper.readFile(w.standIn.service, w.songs[3])
        expect(refused).toEqual({ok: false, error: {code: 'LISTENING_LIMIT_REACHED', signedIn: true, per: 'day', limit: 3, retryAfterSeconds: 14 * 60 * 60}})
        expect(w.said).toEqual([refused.ok ? null : refused.error])
    })
})

describe('the pass, signed out', () => {
    it('runs the check when the service asks for it, and asks again at once with its token', async () => {
        const check = checkOf()
        const w = await world(SMALL, check)
        expect((await w.keeper.readFile(w.standIn.service, w.songs[0])).ok).toBe(true)
        expect(check.runs).toBe(1)
        expect(w.passCalls()).toBe(2)
        expect(w.standIn.fileReads[0].pass).toMatch(/^stand-in-pass-/)
        await w.keeper.readFile(w.standIn.service, w.songs[1])
        expect(check.runs).toBe(1)
    })

    it('a check that did not pass offers signing in and reads nothing', async () => {
        const w = await world(SMALL, checkOf({kind: 'token', token: STAND_IN_CHECK_TOKENS.failed}))
        expect(await w.keeper.readFile(w.standIn.service, w.songs[0])).toEqual({ok: false, error: {code: 'CHECK_FAILED'}})
        expect(w.standIn.fileReads).toEqual([])
        expect(w.said).toEqual([{code: 'CHECK_FAILED'}])
    })

    it('a check that gives the service no answer still has its pass', async () => {
        const w = await world(SMALL, checkOf({kind: 'token', token: STAND_IN_CHECK_TOKENS.unavailable}))
        expect((await w.keeper.readFile(w.standIn.service, w.songs[0])).ok).toBe(true)
        expect(w.standIn.fileReads[0].pass).toMatch(/^stand-in-pass-/)
    })

    it('with no check to run (it could not load, or no library page is open), reads with no pass, and past the songs a day that need none, says to sign in', async () => {
        for (const check of [checkOf({kind: 'unavailable'}), null]) {
            const w = await world(SMALL, check)
            expect((await w.keeper.readFile(w.standIn.service, w.songs[0])).ok).toBe(true)
            expect(w.standIn.fileReads[0].pass).toBeUndefined()
            expect(await w.keeper.readFile(w.standIn.service, w.songs[1])).toEqual({ok: false, error: {code: 'PASS_NEEDED'}})
            // With no pass to be had, the read is not made once more.
            expect(w.standIn.fileReads).toHaveLength(2)
            expect(w.said).toEqual([{code: 'PASS_NEEDED'}])
        }
    })

    it('on PASS_NEEDED, as after moving to another network, gets a new pass, the check run again, and reads once more', async () => {
        const check = checkOf()
        // No song a day with no pass: the old pass, worth none on the new network, is refused.
        const w = await world({...SMALL, callerWithoutPass: {hour: 2, day: 0}}, check)
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        w.standIn.changeNetwork()
        expect((await w.keeper.readFile(w.standIn.service, w.songs[1])).ok).toBe(true)
        const [, refused, again] = w.standIn.fileReads
        expect(refused.pass).toBe(w.standIn.fileReads[0].pass)
        expect(again.pass).not.toBe(refused.pass)
        expect(check.runs).toBe(2)
        expect(w.said).toEqual([])
    })

    it('reads once more only once, and says what is left', async () => {
        const w = await world(SMALL, checkOf())
        vi.spyOn(w.standIn.service.public.songs, 'file').mockResolvedValue({ok: false, error: {code: 'PASS_NEEDED'}})
        expect(await w.keeper.readFile(w.standIn.service, w.songs[0])).toEqual({ok: false, error: {code: 'PASS_NEEDED'}})
        expect(w.standIn.service.public.songs.file).toHaveBeenCalledTimes(2)
        expect(w.said).toEqual([{code: 'PASS_NEEDED'}])
    })

    it('meets the hour\'s limit with a pass, which says to sign in or wait', async () => {
        const w = await world(SMALL, checkOf())
        for (const song of w.songs.slice(0, 2)) expect((await w.keeper.readFile(w.standIn.service, song)).ok).toBe(true)
        now += 10 * 60 * 1000
        const refused = await w.keeper.readFile(w.standIn.service, w.songs[2])
        expect(refused).toEqual({ok: false, error: {code: 'LISTENING_LIMIT_REACHED', signedIn: false, per: 'hour', limit: 2, retryAfterSeconds: 50 * 60}})
        expect(w.said).toHaveLength(1)
    })

    it('is never stored: no storage of the browser holds it', async () => {
        const w = await world(SMALL, checkOf())
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        const pass = w.standIn.fileReads[0].pass ?? 'none'
        for (const storage of [localStorage, sessionStorage])
            for (let at = 0; at < storage.length; at++) expect(storage.getItem(storage.key(at) ?? '')).not.toContain(pass)
    })
})
