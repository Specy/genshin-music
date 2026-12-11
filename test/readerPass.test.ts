import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {CHECK_BUDGET_MS, RENEW_BEFORE_MS, ReaderPassKeeper, tabPassStore, type CheckRun, type CheckWatch, type HumanCheck, type ListeningRefusal} from '../src/lib/music/library/readerPass'
import {musicAppStandIn, type StandInListening} from '../src/lib/music/standIn'
import {READER_PASS_SECONDS} from '../src/lib/music/contract'
import {STAND_IN_CHECK_TOKENS, TURNSTILE_LOAD_MS, turnstileCheck, type TurnstileApi, type TurnstileOptions} from '../src/lib/music/library/readerCheck'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {buildComposedSong} from './builders'

// The Reader Pass kept in memory (src/lib/music/library/readerPass.ts) and the music service's
// stand-in of the Listening Limit (src/lib/music/standIn.ts): every read of a song's file carries
// the pass; it is asked for once and shared, renewed with less than five minutes left, dropped when
// who is signed in changes, and got again on PASS_NEEDED with the read once more, once; what is left
// of a refusal is said.

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}
const SMALL: StandInListening = {account: {hour: null, day: 3}, caller: {hour: 2, day: 4}, callerWithWork: {hour: 2, day: 3}, callerWithoutPass: {hour: 2, day: 1}}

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
    vi.useRealTimers()
})

/** A check that never answers unless `answer` does, keeping each run's watch. */
function hangingCheck(answer: (watch: CheckWatch) => Promise<CheckRun> = () => new Promise(() => {})) {
    const watches: CheckWatch[] = []
    const check = {watches, run: (watch: CheckWatch) => { watches.push(watch); return answer(watch) }}
    return check
}

/** The real timer, taken before any test fakes it. */
const realTimeout = globalThis.setTimeout

/**
 * Whether `promise` has settled once what is pending now has run. A read of a file signs its
 * Library Receipt with WebCrypto, which answers on the event loop and on no timer, faked or not:
 * so a few real turns are given to it, with no faked time passing.
 */
async function settled(promise: Promise<unknown>): Promise<boolean> {
    let done = false
    void promise.then(() => { done = true }, () => { done = true })
    await vi.advanceTimersByTimeAsync(0)
    for (let turn = 0; turn < 10 && !done; turn++) {
        await new Promise<void>(resolve => realTimeout(resolve, 5))
        await vi.advanceTimersByTimeAsync(0)
    }
    return done
}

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

describe('the pass across a change of who is signed in', () => {
    it('come for the Account just signed out is never sent: the read asks again for who is signed in now', async () => {
        const w = await world()
        w.standIn.signInAs(ANA)
        const real = w.standIn.service.library.readerPass
        let release: () => void = () => {}
        const gate = new Promise<void>(resolve => { release = resolve })
        let anasPass: string | null = null
        vi.spyOn(w.standIn.service.library, 'readerPass').mockImplementationOnce(async input => {
            const answer = await real(input)
            if (answer.ok) anasPass = answer.value.pass
            await gate
            return answer
        })
        const reading = w.keeper.readFile(w.standIn.service, w.songs[0])
        await vi.waitFor(() => expect(anasPass).not.toBeNull())
        // Signed out in another tab while Ana's pass is on its way.
        w.standIn.endSignIn()
        w.newSession()
        release()
        expect((await reading).ok).toBe(true)
        const sent = w.standIn.fileReads.map(read => read.pass)
        expect(sent).toHaveLength(1)
        expect(sent[0]).toMatch(/^stand-in-pass-/)
        expect(sent[0]).not.toBe(anasPass)
        expect(w.keeper.kept(w.standIn.service)).toBe(sent[0])
    })

    it('says no refusal that came for whoever was signed in before, and reads again for who is now', async () => {
        const w = await world()
        w.standIn.signInAs(ANA)
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        const real = w.standIn.service.public.songs.file
        vi.spyOn(w.standIn.service.public.songs, 'file').mockImplementationOnce(async input => {
            w.newSession()
            await real(input)
            return {ok: false, error: {code: 'LISTENING_LIMIT_REACHED', signedIn: true, per: 'day', limit: 3, retryAfterSeconds: 60}}
        })
        const reads = w.standIn.fileReads.length
        const answer = await w.keeper.readFile(w.standIn.service, w.songs[1])
        expect(w.said).toEqual([])
        // the refusal was Ana's before: the file is read once more, for who is signed in now
        expect(answer.ok).toBe(true)
        expect(w.standIn.fileReads.length).toBe(reads + 2)
    })

    it('answers a file that came while who is signed in changed, read once', async () => {
        const w = await world()
        const real = w.standIn.service.public.songs.file
        vi.spyOn(w.standIn.service.public.songs, 'file').mockImplementationOnce(async input => {
            const answer = await real(input)
            // sync starts as the file comes, and reads that Ana is signed in on this device
            w.standIn.signInAs(ANA)
            w.newSession()
            return answer
        })
        const answer = await w.keeper.readFile(w.standIn.service, w.songs[0])
        expect(answer.ok).toBe(true)
        expect(w.standIn.fileReads).toHaveLength(1)
        expect(w.said).toEqual([])
    })

    it('gives up with no answer when who is signed in keeps changing with every read', async () => {
        const w = await world()
        const real = w.standIn.service.public.songs.file
        vi.spyOn(w.standIn.service.public.songs, 'file').mockImplementation(async input => {
            await real(input)
            w.newSession()
            return {ok: false, error: {code: 'LISTENING_LIMIT_REACHED', signedIn: false, per: 'day', limit: 3, retryAfterSeconds: 60}}
        })
        expect(await w.keeper.readFile(w.standIn.service, w.songs[0])).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        expect(w.standIn.fileReads).toHaveLength(3)
        expect(w.said).toEqual([])
    })
})

describe('a renewal that fails', () => {
    it('leaves the pass in use until it runs out, and then none is sent', async () => {
        const w = await world(SMALL, null)
        w.standIn.signInAs(ANA)
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        const first = w.standIn.fileReads[0].pass
        now += READER_PASS_SECONDS * 1000 - 4 * 60 * 1000
        const renew = vi.spyOn(w.standIn.service.library, 'readerPass').mockResolvedValue({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        expect((await w.keeper.readFile(w.standIn.service, w.songs[1])).ok).toBe(true)
        expect(renew).toHaveBeenCalledTimes(1)
        expect(w.standIn.fileReads[1].pass).toBe(first)
        // No answer at all leaves it in use too.
        renew.mockResolvedValue({ok: false, error: {code: 'NO_ANSWER'}})
        await w.keeper.readFile(w.standIn.service, w.songs[1])
        expect(w.standIn.fileReads[2].pass).toBe(first)
        // Run out, it is sent no more.
        now += 4 * 60 * 1000
        await w.keeper.readFile(w.standIn.service, w.songs[1])
        expect(w.standIn.fileReads[3].pass).toBeUndefined()
    })
})

describe('the check of a page left with its checkbox unanswered', () => {
    it('answers nothing as its widget goes, and the check of the page open now runs in its place', async () => {
        const removed: string[] = []
        const api: TurnstileApi = {
            render: (_container, options: TurnstileOptions) => {
                queueMicrotask(() => options['before-interactive-callback']())
                return 'widget-1'
            },
            remove: widget => { removed.push(widget) },
        }
        const left = turnstileCheck(document.createElement('div'), 'site-key', {api: () => api, document})
        const next = checkOf()
        let open: HumanCheck = left
        const standIn = musicAppStandIn({clock: {now: () => now}, game: 'genshin', listening: SMALL})
        const keeper = new ReaderPassKeeper({now: () => now, session: () => 0, check: () => open, say: () => {}})
        const asking = keeper.passFor(standIn.service)
        await vi.waitFor(() => expect(standIn.calls.filter(call => call === 'library.readerPass')).toHaveLength(1))
        await new Promise(resolve => setTimeout(resolve, 0))
        // The person goes on to another library page: its check is registered, the last one closed.
        open = next
        left.close()
        const outcome = await asking
        expect(removed).toEqual(['widget-1'])
        expect(next.runs).toBe(1)
        expect(outcome.kind).toBe('pass')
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

    it('a check that did not pass still reads with no pass: the songs opened today and the few a day that need none come, and only past them is signing in offered', async () => {
        const w = await world(SMALL, checkOf({kind: 'token', token: STAND_IN_CHECK_TOKENS.failed}))
        expect((await w.keeper.readFile(w.standIn.service, w.songs[0])).ok).toBe(true)
        expect(w.standIn.fileReads[0].pass).toBeUndefined()
        expect(w.said).toEqual([])
        expect(await w.keeper.readFile(w.standIn.service, w.songs[1])).toEqual({ok: false, error: {code: 'PASS_NEEDED'}})
        expect(w.said).toEqual([{code: 'PASS_NEEDED'}])
        // A song already opened today costs nothing, and comes with no pass too.
        expect((await w.keeper.readFile(w.standIn.service, w.songs[0])).ok).toBe(true)
        expect(w.said).toHaveLength(1)
        // A refused read with no pass is not made once more.
        expect(w.standIn.fileReads).toHaveLength(3)
    })

    it('a pass refused, and a check that does not pass for a new one, is not read again: a refused pass counts as none', async () => {
        let verdict: string = STAND_IN_CHECK_TOKENS.passed
        const w = await world({...SMALL, callerWithoutPass: {hour: 2, day: 0}}, {run: async () => ({kind: 'token', token: verdict})})
        await w.keeper.readFile(w.standIn.service, w.songs[0])
        w.standIn.changeNetwork()
        verdict = STAND_IN_CHECK_TOKENS.failed
        expect(await w.keeper.readFile(w.standIn.service, w.songs[1])).toEqual({ok: false, error: {code: 'PASS_NEEDED'}})
        expect(w.standIn.fileReads).toHaveLength(2)
        expect(w.said).toEqual([{code: 'PASS_NEEDED'}])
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

/** A Storage of the tab, in memory, that `refuses` makes throw. */
function tabStorage() {
    const items = new Map<string, string>()
    const storage = {
        refuses: false,
        items,
        getItem: (key: string) => { if (storage.refuses) throw new Error('refused'); return items.get(key) ?? null },
        setItem: (key: string, value: string) => { if (storage.refuses) throw new Error('refused'); items.set(key, value) },
        removeItem: (key: string) => { if (storage.refuses) throw new Error('refused'); items.delete(key) },
    }
    return storage
}

describe('the pass kept for the tab\'s life', () => {
    const KEY = 'test_reader_pass'

    /** A keeper of the page loaded in the tab, as the App's, on `storage`. */
    function pageKeeper(w: Awaited<ReturnType<typeof world>>, storage: ReturnType<typeof tabStorage>, signedOut: () => boolean) {
        return new ReaderPassKeeper({
            now: () => now, session: () => 0, check: () => checkOf(), say: () => {},
            store: tabPassStore(KEY, () => storage as unknown as Storage), signedOut,
        })
    }

    it('keeps a pass that took a check: a page loaded again in the tab reads with it, and asks for no pass', async () => {
        const w = await world()
        const storage = tabStorage()
        expect((await pageKeeper(w, storage, () => true).readFile(w.standIn.service, w.songs[0])).ok).toBe(true)
        expect(w.passCalls()).toBe(2)
        expect(storage.items.has(KEY)).toBe(true)
        // The page loads again in the tab: a new keeper, the same storage.
        expect((await pageKeeper(w, storage, () => true).readFile(w.standIn.service, w.songs[1])).ok).toBe(true)
        expect(w.passCalls()).toBe(2)
        const passes = w.standIn.fileReads.map(read => read.pass)
        expect(passes[1]).toBe(passes[0])
    })

    it('is not used until the App knows nobody is signed in, nor with less than five minutes left', async () => {
        const w = await world()
        const kept = tabStorage()
        await pageKeeper(w, kept, () => true).readFile(w.standIn.service, w.songs[0])
        const first = w.standIn.fileReads[0].pass
        expect(pageKeeper(w, kept, () => false).kept(w.standIn.service)).toBeNull()
        now += READER_PASS_SECONDS * 1000 - RENEW_BEFORE_MS
        expect(pageKeeper(w, kept, () => true).kept(w.standIn.service)).toBeNull()
        now -= 1
        expect(pageKeeper(w, kept, () => true).kept(w.standIn.service)).toBe(first)
    })

    it('never keeps a pass for an Account, and forgets the kept one when one comes', async () => {
        const w = await world()
        const kept = tabStorage()
        let signedOut = true
        let session = 0
        const keeper = new ReaderPassKeeper({
            now: () => now, session: () => session, check: () => checkOf(), say: () => {},
            store: tabPassStore(KEY, () => kept as unknown as Storage), signedOut: () => signedOut,
        })
        await keeper.readFile(w.standIn.service, w.songs[0])
        expect(kept.items.has(KEY)).toBe(true)
        w.standIn.signInAs(ANA)
        signedOut = false
        session += 1
        expect((await keeper.readFile(w.standIn.service, w.songs[1])).ok).toBe(true)
        expect(kept.items.has(KEY)).toBe(false)
    })

    it('forgets a kept pass the service refused, and keeps the new one', async () => {
        // No read without a pass is let through, so that the pass refused is seen.
        const w = await world({...SMALL, callerWithoutPass: {hour: 2, day: 0}})
        const kept = tabStorage()
        await pageKeeper(w, kept, () => true).readFile(w.standIn.service, w.songs[0])
        const first = w.standIn.fileReads[0].pass
        // The phone moved to another network: the pass kept is refused on the page loaded again.
        w.standIn.changeNetwork()
        expect((await pageKeeper(w, kept, () => true).readFile(w.standIn.service, w.songs[1])).ok).toBe(true)
        const renewed = w.standIn.fileReads.at(-1)?.pass
        expect(renewed).toMatch(/^stand-in-pass-/)
        expect(renewed).not.toBe(first)
        expect(tabPassStore(KEY, () => kept as unknown as Storage).read()?.pass).toBe(renewed)
    })

    it('keeps nothing, and reads nothing back, where the storage refuses or holds something else', () => {
        const storage = tabStorage()
        const store = tabPassStore(KEY, () => storage as unknown as Storage)
        const pass = {pass: 'stand-in-pass-1', expiresAt: new Date(now + 60_000)}
        store.write(pass)
        expect(store.read()).toEqual(pass)
        storage.items.set(KEY, '{"pass": 3}')
        expect(store.read()).toBeNull()
        storage.items.set(KEY, 'not json')
        expect(store.read()).toBeNull()
        storage.refuses = true
        expect(() => store.write(pass)).not.toThrow()
        expect(store.read()).toBeNull()
        expect(tabPassStore(KEY, () => null).read()).toBeNull()
    })
})

describe('a check that hangs instead of failing', () => {
    it(`is waited for ${CHECK_BUDGET_MS / 1000} seconds at most, then stopped, and the read goes with no pass`, async () => {
        vi.useFakeTimers()
        const check = hangingCheck()
        const w = await world(SMALL, check)
        const read = w.keeper.readFile(w.standIn.service, w.songs[0])
        await vi.advanceTimersByTimeAsync(CHECK_BUDGET_MS - 1)
        expect(await settled(read)).toBe(false)
        expect(check.watches[0].signal.aborted).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect((await read).ok).toBe(true)
        expect(check.watches[0].signal.aborted).toBe(true)
        expect(w.standIn.fileReads[0].pass).toBeUndefined()
        expect(w.said).toEqual([])
    })

    it('is not run again on that page, so the next listens do not wait: only once who is signed in changes', async () => {
        vi.useFakeTimers()
        const check = hangingCheck()
        const w = await world(SMALL, check)
        const first = w.keeper.readFile(w.standIn.service, w.songs[0])
        await vi.advanceTimersByTimeAsync(CHECK_BUDGET_MS)
        await first
        // The next listen reads at once, with no pass and no check.
        const next = w.keeper.readFile(w.standIn.service, w.songs[0])
        expect(await settled(next)).toBe(true)
        expect((await next).ok).toBe(true)
        expect(check.watches).toHaveLength(1)
        // Signed in and out again, the check is tried once more.
        w.newSession()
        const later = w.keeper.readFile(w.standIn.service, w.songs[0])
        await vi.advanceTimersByTimeAsync(0)
        expect(check.watches).toHaveLength(2)
        await vi.advanceTimersByTimeAsync(CHECK_BUDGET_MS)
        await later
    })

    it('a check that asks the person something (a checkbox) has the time they take', async () => {
        vi.useFakeTimers()
        const check = hangingCheck(watch => new Promise(resolve => {
            watch.asking()
            setTimeout(() => resolve({kind: 'token', token: STAND_IN_CHECK_TOKENS.passed}), 30_000)
        }))
        const w = await world(SMALL, check)
        const read = w.keeper.readFile(w.standIn.service, w.songs[0])
        await vi.advanceTimersByTimeAsync(CHECK_BUDGET_MS * 2)
        expect(await settled(read)).toBe(false)
        await vi.advanceTimersByTimeAsync(30_000)
        expect((await read).ok).toBe(true)
        expect(w.standIn.fileReads[0].pass).toMatch(/^stand-in-pass-/)
        expect(check.watches[0].signal.aborted).toBe(false)
    })

    it('a check that throws is the same as one that cannot run', async () => {
        vi.useFakeTimers()
        const w = await world(SMALL, {run: () => { throw new Error('broken') }})
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        expect((await w.keeper.readFile(w.standIn.service, w.songs[0])).ok).toBe(true)
        expect(w.standIn.fileReads[0].pass).toBeUndefined()
    })
})

describe('Turnstile that hangs, in the flow of a listen', () => {
    /** A Turnstile whose widgets never answer, as one whose challenge hangs. */
    function silentTurnstile() {
        const rendered: TurnstileOptions[] = []
        const removed: string[] = []
        const api: TurnstileApi = {
            render: (_container, options) => { rendered.push(options); return `widget-${rendered.length}` },
            remove: widget => { removed.push(widget) },
        }
        return {api, rendered, removed}
    }

    it('a widget that never answers: the listen waits the budget, reads with no pass, the widget is taken away, and the next listen renders none', async () => {
        vi.useFakeTimers()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const turnstile = silentTurnstile()
        const check = turnstileCheck(document.createElement('div'), 'site-key', {api: () => turnstile.api, document})
        const w = await world(SMALL, check)
        const listen = w.keeper.readFile(w.standIn.service, w.songs[0])
        await vi.advanceTimersByTimeAsync(CHECK_BUDGET_MS - 1)
        expect(turnstile.rendered).toHaveLength(1)
        expect(await settled(listen)).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect((await listen).ok).toBe(true)
        expect(w.standIn.fileReads[0].pass).toBeUndefined()
        expect(turnstile.removed).toEqual(['widget-1'])
        const next = w.keeper.readFile(w.standIn.service, w.songs[1])
        expect(await settled(next)).toBe(true)
        expect(turnstile.rendered).toHaveLength(1)
    })

    it('a widget that shows its checkbox is waited for while the person presses it', async () => {
        vi.useFakeTimers()
        let options: TurnstileOptions | null = null
        const api: TurnstileApi = {render: (_container, given) => { options = given; queueMicrotask(() => given['before-interactive-callback']()); return 'widget-1' }, remove: () => {}}
        const w = await world(SMALL, turnstileCheck(document.createElement('div'), 'site-key', {api: () => api, document}))
        const listen = w.keeper.readFile(w.standIn.service, w.songs[0])
        await vi.advanceTimersByTimeAsync(CHECK_BUDGET_MS * 4)
        expect(await settled(listen)).toBe(false)
        const shown: TurnstileOptions | null = options
        shown?.callback(STAND_IN_CHECK_TOKENS.passed)
        expect((await listen).ok).toBe(true)
        expect(w.standIn.fileReads[0].pass).toMatch(/^stand-in-pass-/)
    })

    it('a script that never loads: the listen waits the budget, and the next listen does not wait for it again', async () => {
        vi.useFakeTimers()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const w = await world(SMALL, turnstileCheck(document.createElement('div'), 'site-key', {api: () => null, document}))
        const listen = w.keeper.readFile(w.standIn.service, w.songs[0])
        await vi.advanceTimersByTimeAsync(CHECK_BUDGET_MS)
        expect((await listen).ok).toBe(true)
        expect(w.standIn.fileReads[0].pass).toBeUndefined()
        expect(await settled(w.keeper.readFile(w.standIn.service, w.songs[0]))).toBe(true)
        // The script's own wait ends too, leaving the page as it was.
        await vi.advanceTimersByTimeAsync(TURNSTILE_LOAD_MS)
        document.head.querySelectorAll('script').forEach(script => script.remove())
    })
})
