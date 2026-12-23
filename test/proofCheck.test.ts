import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {fallbackCheck, NEXT_CHECK_MS, pageCheck, STAND_IN_CHECK_TOKENS, standInCheck, TURNSTILE_FIRST_MS, WORK_MS, workCheck, workersFor, type CheckMemory, type ProofWorker, type WorkPlace} from '../src/lib/music/library/readerCheck'
import {proofAnswerOf, proofRequestOf, serveProofWork, type ProofRequest, type ProofScope} from '../src/lib/music/library/proofWork'
import {CHECK_BUDGET_MS, ReaderPassKeeper, type CheckRun, type CheckWatch, type HumanCheck} from '../src/lib/music/library/readerPass'
import {musicAppStandIn, STAND_IN_WORK, type MusicStandInOptions, type StandInListening} from '../src/lib/music/standIn'
import {solveReaderChallenge, readerProofToken} from '@specy/specy-client/music/proof'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {buildComposedSong} from './builders'

// Proof of work for a Reader Pass with no sign-in, where Turnstile cannot load [0046]
// (src/lib/music/library/readerCheck.ts and proofWork.ts): the Web Workers' half, the check that
// asks the service for a challenge and shares it between workers, the checks in the order the service
// names, the keeper's budget while the device works, one new challenge after a token that failed,
// and the stand-in's half of it, which the demo runs.

const SMALL: StandInListening = {account: {hour: null, day: 3}, caller: {hour: 5, day: 9}, callerWithWork: {hour: 2, day: 3}, callerWithoutPass: {hour: 2, day: 0}}

let now = Date.parse('2026-12-07T10:00:00Z')

beforeEach(() => {
    now = Date.parse('2026-12-07T10:00:00Z')
})

afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
})

function standInOf(options: Partial<MusicStandInOptions> = {}) {
    return musicAppStandIn({clock: {now: () => now}, game: 'genshin', listening: SMALL, ...options})
}

/** What the keeper tells a run of the check, with what the check told it. */
function watchOf(service = standInOf().service, checks: CheckWatch['checks'] = null) {
    const stop = new AbortController()
    const told = {asking: 0, extended: [] as (number | null)[]}
    const watch: CheckWatch = {service, checks, asking: () => { told.asking += 1 }, extend: ms => { told.extended.push(ms) }, signal: stop.signal}
    return {watch, stop, told}
}

/**
 * Web Workers run in this thread: each is proofWork.ts's own half behind a worker's face, unless
 * `silent`, when it takes what it is sent and never answers. Keeps what each was sent and whether it
 * was ended.
 */
function workersHere(cores: number | undefined = 4, silent = false) {
    const started: {sent: ProofRequest[], ended: boolean}[] = []
    const place: WorkPlace = {
        cores: () => cores,
        worker: async () => {
            const log = {sent: [] as ProofRequest[], ended: false}
            started.push(log)
            const toPage: ((event: MessageEvent<unknown>) => void)[] = []
            const toWorker: ((event: MessageEvent<unknown>) => void)[] = []
            const scope: ProofScope = {
                addEventListener: (_type, listener) => { toWorker.push(listener) },
                postMessage: message => {
                    if (!log.ended) for (const listener of toPage) listener(new MessageEvent('message', {data: message}))
                },
            }
            if (!silent) serveProofWork(scope)
            const worker: ProofWorker = {
                postMessage: message => {
                    log.sent.push(message)
                    for (const listener of toWorker) listener(new MessageEvent('message', {data: message}))
                },
                terminate: () => { log.ended = true },
                addEventListener: (type: 'message' | 'error', listener: (event: MessageEvent<unknown>) => void) => {
                    if (type === 'message') toPage.push(listener)
                },
            }
            return worker
        },
    }
    return {place, started}
}

/** A Turnstile stand-in that answers `run` after `ms`, or never, saying it asks when `asks`. */
function turnstileOf(answer: CheckRun | 'never', options: {ms?: number, asks?: boolean} = {}) {
    const turnstile = {runs: 0, signals: [] as AbortSignal[], run: (watch: CheckWatch) => {
        turnstile.runs += 1
        turnstile.signals.push(watch.signal)
        if (options.asks === true) watch.asking()
        return answer === 'never' ? new Promise<CheckRun>(() => {}) : new Promise<CheckRun>(resolve => setTimeout(() => resolve(answer), options.ms ?? 0))
    }}
    return turnstile
}

/** A check of proof of work that answers `run`, counting its runs and the checks it was told. */
function workOf(run: CheckRun = {kind: 'token', token: 'work-token', by: 'work'}) {
    const work = {runs: 0, told: [] as CheckWatch['checks'][], run: async (watch: CheckWatch) => { work.runs += 1; work.told.push(watch.checks); return run }}
    return work
}

const freshMemory = (): CheckMemory => ({turnstileGone: false})
const TURNSTILE_TOKEN: CheckRun = {kind: 'token', token: STAND_IN_CHECK_TOKENS.passed}

describe('the workers\' half', () => {
    it('works out a challenge from its own counter, its step apart, and answers the counter that solves it', async () => {
        const standIn = standInOf()
        const answer = await standIn.service.library.readerChallenge()
        if (!answer.ok) throw new Error('no challenge')
        const {challenge} = answer.value
        expect(challenge.parameters).toMatchObject({algorithm: 'PBKDF2/SHA-256', cost: STAND_IN_WORK.cost, keyLength: 32})
        const whole = await solveReaderChallenge(challenge)
        expect(whole?.counter).toBeLessThan(STAND_IN_WORK.tries)
        const answered: unknown[] = []
        const listeners: ((event: MessageEvent<unknown>) => void)[] = []
        serveProofWork({addEventListener: (_type, listener) => { listeners.push(listener) }, postMessage: message => { answered.push(message) }})
        const send = (data: unknown) => { for (const listener of listeners) listener(new MessageEvent('message', {data})) }
        // Two workers share the counters: the one whose counters hold the solution finds it.
        const step = 2
        send({kind: 'solve', challenge, start: (whole?.counter ?? 0) % step, step})
        await vi.waitFor(() => expect(answered).toHaveLength(1))
        expect(proofAnswerOf(answered[0])).toMatchObject({counter: whole?.counter, derivedKey: whole?.derivedKey})
        // What is not a request is left alone.
        send({kind: 'solve', challenge: {parameters: {}}, start: 0, step: 1})
        send('nonsense')
        expect(proofRequestOf({kind: 'solve', challenge, start: 0, step: 0})).toBeNull()
        expect(proofRequestOf({kind: 'stop'})).toEqual({kind: 'stop'})
        expect(proofAnswerOf({solution: null})).toBeNull()
        expect(proofAnswerOf({other: 1})).toBeUndefined()
    })

    it('stops on `stop`, answering nothing', async () => {
        const standIn = standInOf()
        const answer = await standIn.service.library.readerChallenge()
        if (!answer.ok) throw new Error('no challenge')
        // A prefix no key has: the work would go on to the last counter.
        const endless = {...answer.value.challenge, parameters: {...answer.value.challenge.parameters, keyPrefix: 'zz'}}
        const answered: unknown[] = []
        const listeners: ((event: MessageEvent<unknown>) => void)[] = []
        serveProofWork({addEventListener: (_type, listener) => { listeners.push(listener) }, postMessage: message => { answered.push(message) }})
        for (const data of [{kind: 'solve', challenge: endless, start: 0, step: 1}, {kind: 'stop'}]) for (const listener of listeners) listener(new MessageEvent('message', {data}))
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(answered).toEqual([])
    })
})

describe('the check of proof of work', () => {
    it('runs one worker for each core, at most four, two where the browser does not say', () => {
        expect([workersFor(1), workersFor(3), workersFor(8), workersFor(undefined), workersFor(0)]).toEqual([1, 3, 4, 2, 2])
    })

    it('asks for a challenge, shares it between the workers on counters a step apart, ends them all at the first solution, and its token gives a pass for work', async () => {
        const standIn = standInOf()
        const workers = workersHere(3)
        const {watch, told} = watchOf(standIn.service)
        const run = await workCheck(workers.place).run(watch)
        expect(run).toMatchObject({kind: 'token', by: 'work'})
        expect(run.kind === 'token' && run.token.startsWith('altcha-')).toBe(true)
        expect(standIn.calls).toContain('library.readerChallenge')
        expect(workers.started.map(worker => worker.sent[0])).toEqual([0, 1, 2].map(start => expect.objectContaining({kind: 'solve', start, step: 3})))
        expect(workers.started.every(worker => worker.ended)).toBe(true)
        // The work sets its own deadline.
        expect(told.extended).toEqual([null])
        // The service takes the token once, for a pass that reads songs under the limits for work.
        const pass = await standIn.service.library.readerPass({check: run.kind === 'token' ? run.token : ''})
        expect(pass.ok).toBe(true)
        expect(await standIn.service.library.readerPass({check: run.kind === 'token' ? run.token : ''})).toEqual({ok: false, error: {code: 'CHECK_FAILED'}})
    })

    it('answers nothing, and starts no worker, when the service offers no work, is limited or does not answer', async () => {
        const workers = workersHere()
        const noWork = standInOf({readerChecks: ['turnstile']})
        expect(await noWork.service.library.readerChallenge()).toEqual({ok: false, error: {code: 'WORK_NOT_OFFERED'}})
        expect(await workCheck(workers.place).run(watchOf(noWork.service).watch)).toEqual({kind: 'unavailable'})
        const limited = standInOf()
        limited.limitCall('library.readerChallenge', 60)
        expect(await workCheck(workers.place).run(watchOf(limited.service).watch)).toEqual({kind: 'unavailable'})
        const broken = standInOf()
        vi.spyOn(broken.service.library, 'readerChallenge').mockRejectedValue(new Error('down'))
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        expect(await workCheck(workers.place).run(watchOf(broken.service).watch)).toEqual({kind: 'unavailable'})
        expect(workers.started).toEqual([])
    })

    it('stops, ending every worker, when the keeper stops it, and after WORK_MS including the challenge request', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const stopped = workersHere(2, true)
        const {watch, stop} = watchOf()
        const running = workCheck(stopped.place).run(watch)
        await vi.waitFor(() => expect(stopped.started).toHaveLength(2))
        stop.abort()
        expect(await running).toEqual({kind: 'unavailable'})
        expect(stopped.started.every(worker => worker.ended && worker.sent.at(-1)?.kind === 'stop')).toBe(true)

        const delay = 3_000
        const service = standInOf().service
        const answer = await service.library.readerChallenge()
        vi.spyOn(service.library, 'readerChallenge').mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(answer), delay)))
        vi.useFakeTimers()
        const capped = workersHere(2, true)
        const late = workCheck(capped.place).run(watchOf(service).watch)
        await vi.advanceTimersByTimeAsync(delay)
        expect(capped.started).toHaveLength(2)
        await vi.advanceTimersByTimeAsync(WORK_MS - delay - 1)
        expect(capped.started.some(worker => worker.ended)).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect(await late).toEqual({kind: 'unavailable'})
        expect(capped.started.every(worker => worker.ended)).toBe(true)
    })
})

describe('the checks in turn', () => {
    it('tries Turnstile and then the work when the service names no order, and the work not at all after a token', async () => {
        const work = workOf()
        expect(await fallbackCheck(turnstileOf(TURNSTILE_TOKEN), work, freshMemory()).run(watchOf().watch)).toEqual(TURNSTILE_TOKEN)
        expect(work.runs).toBe(0)
        const unavailable = turnstileOf({kind: 'unavailable'})
        expect(await fallbackCheck(unavailable, work, freshMemory()).run(watchOf().watch)).toMatchObject({by: 'work'})
        expect([unavailable.runs, work.runs]).toEqual([1, 1])
    })

    it('follows the order the service names: the work first from mainland China, and never the work where it is not offered', async () => {
        const turnstile = turnstileOf(TURNSTILE_TOKEN)
        const work = workOf({kind: 'unavailable'})
        expect(await fallbackCheck(turnstile, work, freshMemory()).run(watchOf(undefined, ['work', 'turnstile']).watch)).toEqual(TURNSTILE_TOKEN)
        expect([work.runs, turnstile.runs]).toEqual([1, 1])
        const failing = turnstileOf({kind: 'unavailable'})
        const unused = workOf()
        expect(await fallbackCheck(failing, unused, freshMemory()).run(watchOf(undefined, ['turnstile']).watch)).toEqual({kind: 'unavailable'})
        expect(unused.runs).toBe(0)
    })

    it('gives Turnstile TURNSTILE_FIRST_MS before the work, then goes to the work first for the rest of the page', async () => {
        vi.useFakeTimers()
        const memory = freshMemory()
        const turnstile = turnstileOf('never')
        const work = workOf()
        const {watch, told} = watchOf()
        const check = fallbackCheck(turnstile, work, memory)
        const run = check.run(watch)
        await vi.advanceTimersByTimeAsync(TURNSTILE_FIRST_MS - 1)
        expect(work.runs).toBe(0)
        await vi.advanceTimersByTimeAsync(1)
        expect(await run).toMatchObject({by: 'work'})
        // Turnstile was stopped, and the work given the keeper's budget anew.
        expect(turnstile.signals[0].aborted).toBe(true)
        expect(told.extended).toEqual([NEXT_CHECK_MS])
        expect(memory.turnstileGone).toBe(true)
        expect(await check.run(watchOf().watch)).toMatchObject({by: 'work'})
        expect([turnstile.runs, work.runs]).toEqual([1, 2])
        // Unless the service offers no work: Turnstile alone, under the keeper's budget.
        void check.run(watchOf(undefined, ['turnstile']).watch)
        await vi.advanceTimersByTimeAsync(0)
        expect([turnstile.runs, work.runs]).toEqual([2, 2])
    })

    it('waits for Turnstile that shows its checkbox, and does not take it for one that cannot load', async () => {
        vi.useFakeTimers()
        const memory = freshMemory()
        const work = workOf({kind: 'unavailable'})
        const {watch, told} = watchOf()
        const run = fallbackCheck(turnstileOf(TURNSTILE_TOKEN, {asks: true, ms: 60_000}), work, memory).run(watch)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(await run).toEqual(TURNSTILE_TOKEN)
        expect([told.asking, work.runs]).toEqual([1, 0])
        // A checkbox that then fails: the work, with Turnstile still tried first next time.
        const failed = fallbackCheck(turnstileOf({kind: 'unavailable'}, {asks: true}), work, memory).run(watchOf().watch)
        await vi.advanceTimersByTimeAsync(0)
        expect(await failed).toEqual({kind: 'unavailable'})
        expect(work.runs).toBe(1)
        expect(memory.turnstileGone).toBe(false)
    })

    it('stops at once when the keeper stops it', async () => {
        const {watch, stop} = watchOf()
        const work = workOf()
        const run = fallbackCheck(turnstileOf('never'), work, freshMemory()).run(watch)
        stop.abort()
        expect(await run).toEqual({kind: 'unavailable'})
        expect(work.runs).toBe(0)
    })
})

describe('the keeper with proof of work', () => {
    function songFile(name: string): File {
        const song = buildComposedSong()
        for (let column = 0; column < 60; column++) song.columns[column] = song.columns[0].clone()
        return new File([encodeSongFile({...song.serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
    }

    async function world(check: HumanCheck, options: Partial<MusicStandInOptions> = {}) {
        const standIn = standInOf(options)
        standIn.addAuthor({id: 'profile-ben-00000001', displayName: 'Ben'}, 'ben_plays')
        const songs = []
        for (const title of ['One', 'Two', 'Three', 'Four']) songs.push({id: await standIn.addSong({author: 'profile-ben-00000001', title, file: songFile(title)}), version: 1})
        const keeper = new ReaderPassKeeper({now: () => now, session: () => 0, check: () => check, say: () => {}})
        return {standIn, songs, keeper}
    }

    it('passes on the order CHECK_NEEDED named, and the service\'s own when it named none', async () => {
        const told: CheckWatch['checks'][] = []
        const check: HumanCheck = {run: async watch => { told.push(watch.checks); return {kind: 'unavailable'} }}
        for (const readerChecks of [undefined, ['work', 'turnstile'] as const, null]) {
            const w = await world(check, {readerChecks})
            await w.keeper.passFor(w.standIn.service)
        }
        expect(told).toEqual([['turnstile', 'work'], ['work', 'turnstile'], null])
    })

    it('waits past CHECK_BUDGET_MS for work that asked for the time, and reads with its pass under the limits for work', async () => {
        vi.useFakeTimers()
        const w = await world({run: async watch => {
            watch.extend(WORK_MS)
            await new Promise(resolve => setTimeout(resolve, CHECK_BUDGET_MS * 2))
            return workCheck(workersHere().place).run(watch)
        }})
        const reading = Promise.all(w.songs.map(song => w.keeper.readFile(w.standIn.service, song)))
        await vi.advanceTimersByTimeAsync(CHECK_BUDGET_MS * 2)
        vi.useRealTimers()
        const reads = await reading
        expect(reads.map(read => read.ok)).toEqual([true, true, false, false])
        expect(reads[2]).toMatchObject({ok: false, error: {code: 'LISTENING_LIMIT_REACHED', per: 'hour', limit: 2}})
    })

    it('still gives up at the budget on work that did not ask for more', async () => {
        vi.useFakeTimers()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        let stopped = false
        const w = await world({run: watch => new Promise<CheckRun>(() => { watch.signal.addEventListener('abort', () => { stopped = true }) })})
        const outcome = w.keeper.passFor(w.standIn.service)
        await vi.advanceTimersByTimeAsync(CHECK_BUDGET_MS)
        expect(await outcome).toEqual({kind: 'none'})
        expect(stopped).toBe(true)
    })

    it('stops a stalled challenge request even after a Turnstile checkbox expires', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const workers = workersHere()
        const untilExpiry = 60_000
        const turnstile = turnstileOf({kind: 'unavailable'}, {asks: true, ms: untilExpiry})
        const w = await world(fallbackCheck(turnstile, workCheck(workers.place), freshMemory()))
        const library = w.standIn.service.library
        const answer = await library.readerChallenge()
        const pending = Promise.withResolvers<typeof answer>()
        const requested = vi.spyOn(library, 'readerChallenge').mockReturnValue(pending.promise)
        vi.useFakeTimers()
        const outcome = w.keeper.passFor(w.standIn.service)
        await vi.advanceTimersByTimeAsync(untilExpiry - 1)
        expect(requested).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(WORK_MS)
        expect(requested.mock.calls[0]?.[0]?.aborted).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect(await outcome).toEqual({kind: 'none'})
        expect(requested.mock.calls[0]?.[0]?.aborted).toBe(true)
        pending.resolve(answer)
        await vi.advanceTimersByTimeAsync(0)
        expect(workers.started).toEqual([])
    })

    it('gives Turnstile a fresh budget after work times out and can run checks again in the same session', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const slow = workersHere(2, true)
        const turnstile = {
            run: vi.fn<HumanCheck['run']>()
                .mockImplementationOnce(turnstileOf({kind: 'unavailable'}, {ms: NEXT_CHECK_MS - 1}).run)
                .mockImplementationOnce(turnstileOf(TURNSTILE_TOKEN, {ms: NEXT_CHECK_MS - 1}).run),
        }
        const w = await world(fallbackCheck(turnstile, workCheck(slow.place), freshMemory()), {readerChecks: ['work', 'turnstile']})
        const answer = await w.standIn.service.library.readerChallenge()
        vi.spyOn(w.standIn.service.library, 'readerChallenge').mockResolvedValue(answer)
        vi.useFakeTimers()
        const outcome = w.keeper.passFor(w.standIn.service)
        await vi.advanceTimersByTimeAsync(WORK_MS - 1)
        expect(slow.started).toHaveLength(2)
        expect(slow.started.some(worker => worker.ended)).toBe(false)
        expect(turnstile.run).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(slow.started.every(worker => worker.ended)).toBe(true)
        expect(turnstile.run).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(NEXT_CHECK_MS - 1)
        expect(await outcome).toEqual({kind: 'none'})
        const next = w.keeper.passFor(w.standIn.service)
        await vi.advanceTimersByTimeAsync(WORK_MS + NEXT_CHECK_MS - 1)
        expect(await next).toMatchObject({kind: 'pass'})
        expect(slow.started).toHaveLength(4)
        expect(turnstile.run).toHaveBeenCalledTimes(2)
    })

    it('works out one new challenge after a token of work that failed, as on another network, and only once', async () => {
        let runs = 0
        const told: CheckWatch['checks'][] = []
        let standIn = standInOf()
        const work = workCheck(workersHere().place)
        // The phone moves to another network while it works out its first challenge.
        const check: HumanCheck = {run: async watch => {
            runs += 1
            told.push(watch.checks)
            const run = await work.run(watch)
            if (runs === 1) standIn.changeNetwork()
            return run
        }}
        const w = await world(check)
        standIn = w.standIn
        expect(await w.keeper.passFor(w.standIn.service)).toMatchObject({kind: 'pass'})
        expect(told).toEqual([['turnstile', 'work'], ['work']])

        // A token that fails again is not worked out a third time; nor is Turnstile's tried again.
        runs = 0
        const failing = await world({run: async () => { runs += 1; return {kind: 'token', token: 'altcha-nonsense', by: 'work'} }})
        expect(await failing.keeper.passFor(failing.standIn.service)).toEqual({kind: 'none'})
        expect(runs).toBe(2)
        runs = 0
        const turnstile = await world({run: async () => { runs += 1; return {kind: 'token', token: STAND_IN_CHECK_TOKENS.failed} }})
        expect(await turnstile.keeper.passFor(turnstile.standIn.service)).toEqual({kind: 'none'})
        expect(runs).toBe(1)
    })
})

describe('the stand-in\'s proof of work', () => {
    async function solvedToken(standIn: ReturnType<typeof standInOf>) {
        const answer = await standIn.service.library.readerChallenge()
        if (!answer.ok) throw new Error('no challenge')
        const solution = await solveReaderChallenge(answer.value.challenge)
        if (solution === null) throw new Error('not solved')
        return readerProofToken(answer.value.challenge, solution)
    }

    it('names its checks in CHECK_NEEDED, none as a service from before, and offers no work where they leave it out', async () => {
        expect(await standInOf().service.library.readerPass({})).toEqual({ok: false, error: {code: 'CHECK_NEEDED', checks: ['turnstile', 'work']}})
        expect(await standInOf({readerChecks: ['work', 'turnstile']}).service.library.readerPass({})).toEqual({ok: false, error: {code: 'CHECK_NEEDED', checks: ['work', 'turnstile']}})
        expect(await standInOf({readerChecks: null}).service.library.readerPass({})).toEqual({ok: false, error: {code: 'CHECK_NEEDED'}})
        const noWork = standInOf({readerChecks: ['turnstile']})
        const other = standInOf()
        expect(await noWork.service.library.readerPass({check: await solvedToken(other)})).toEqual({ok: false, error: {code: 'CHECK_FAILED'}})
    })

    it('takes a solved token once, from the network its challenge was given to, before it runs out', async () => {
        const standIn = standInOf()
        expect((await standIn.service.library.readerPass({check: await solvedToken(standIn)})).ok).toBe(true)
        const moved = await solvedToken(standIn)
        standIn.changeNetwork()
        expect(await standIn.service.library.readerPass({check: moved})).toEqual({ok: false, error: {code: 'CHECK_FAILED'}})
        const late = await solvedToken(standIn)
        now += 5 * 60 * 1000
        expect(await standIn.service.library.readerPass({check: late})).toEqual({ok: false, error: {code: 'CHECK_FAILED'}})
        // A solution that is not one: the counter's key is not the challenge's.
        const answer = await standIn.service.library.readerChallenge()
        if (!answer.ok) throw new Error('no challenge')
        const wrong = readerProofToken(answer.value.challenge, {counter: STAND_IN_WORK.tries + 1, derivedKey: '00', time: 1})
        expect(await standIn.service.library.readerPass({check: wrong})).toEqual({ok: false, error: {code: 'CHECK_FAILED'}})
        const notACounter = readerProofToken(answer.value.challenge, {counter: -1, derivedKey: '00', time: 1})
        expect(await standIn.service.library.readerPass({check: notACounter})).toEqual({ok: false, error: {code: 'CHECK_FAILED'}})
        const solution = await solveReaderChallenge(answer.value.challenge)
        if (solution === null) throw new Error('not solved')
        expect((await standIn.service.library.readerPass({check: readerProofToken(answer.value.challenge, solution)})).ok).toBe(true)
    })

    it('gives only one pass for concurrent submissions of the same solved challenge', async () => {
        const standIn = standInOf()
        const check = await solvedToken(standIn)
        const answers = await Promise.all([
            standIn.service.library.readerPass({check}),
            standIn.service.library.readerPass({check}),
        ])
        expect(answers.filter(answer => answer.ok)).toHaveLength(1)
        expect(answers.filter(answer => !answer.ok)).toEqual([{ok: false, error: {code: 'CHECK_FAILED'}}])
    })
})

describe('the page\'s check', () => {
    it('in the demo\'s `cannot-load`, works out the stand-in\'s proof of work in Turnstile\'s place; in `nothing-loads`, runs nothing', async () => {
        const standIn = standInOf()
        const workers = workersHere(2)
        const container = document.createElement('div')
        const run = await pageCheck(container, '', 'cannot-load', workCheck(workers.place)).run(watchOf(standIn.service).watch)
        expect(run).toMatchObject({kind: 'token', by: 'work'})
        expect((await standIn.service.library.readerPass({check: run.kind === 'token' ? run.token : ''})).ok).toBe(true)

        const quiet = standInOf()
        const none = workersHere()
        expect(await pageCheck(container, '', 'nothing-loads', workCheck(none.place)).run(watchOf(quiet.service).watch)).toEqual({kind: 'unavailable'})
        expect(quiet.calls).not.toContain('library.readerChallenge')
        expect(none.started).toEqual([])
        expect(await standInCheck('nothing-loads').run(watchOf().watch)).toEqual({kind: 'unavailable'})
    })

    it('starts nothing until it runs: no worker, no script, no call', () => {
        const workers = workersHere()
        const standIn = standInOf()
        const check = pageCheck(document.createElement('div'), 'site-key', null, workCheck(workers.place))
        check.close()
        expect(workers.started).toEqual([])
        expect(standIn.calls).toEqual([])
        expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull()
    })

    it('aborts a pending challenge on close and starts no workers even if it answers later', async () => {
        const service = standInOf().service
        const answer = await service.library.readerChallenge()
        const pending = Promise.withResolvers<typeof answer>()
        const requested = vi.spyOn(service.library, 'readerChallenge').mockReturnValue(pending.promise)
        const workers = workersHere()
        const check = pageCheck(document.createElement('div'), '', 'cannot-load', workCheck(workers.place))
        const {watch} = watchOf(service, ['work'])
        const run = check.run(watch)
        expect(requested).toHaveBeenCalledTimes(1)
        check.close()
        expect(await run).toEqual({kind: 'unavailable'})
        expect(requested.mock.calls[0]?.[0]?.aborted).toBe(true)
        pending.resolve(answer)
        expect(await check.run(watch)).toEqual({kind: 'unavailable'})
        expect(requested).toHaveBeenCalledTimes(1)
        expect(workers.started).toEqual([])
    })

    it('terminates every running worker on close', async () => {
        const workers = workersHere(2, true)
        const check = pageCheck(document.createElement('div'), '', 'cannot-load', workCheck(workers.place))
        const run = check.run(watchOf(undefined, ['work']).watch)
        await vi.waitFor(() => expect(workers.started).toHaveLength(2))
        check.close()
        expect(await run).toEqual({kind: 'unavailable'})
        expect(workers.started.every(worker => worker.ended && worker.sent.at(-1)?.kind === 'stop')).toBe(true)
    })
})
