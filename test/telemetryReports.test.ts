// Error Reports of the App's logs ($lib/telemetry/errorReports.ts, ADR-0022): the same error once,
// at most five a visit, the request ID of the failed call carried, and the code shown to the person;
// and the web vitals' arithmetic ($lib/telemetry/webVitals.ts).
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
    errorKey,
    onReportCode,
    recentReportCode,
    reportError,
    REPORTS_PER_VISIT,
    resetErrorReports,
} from '$lib/telemetry/errorReports'
import {requestIdOf, withRequestId} from '$lib/telemetry/requestIds'
import {setSinks} from '$lib/telemetry'
import {logsStore} from '$stores/LogsStore.svelte'
import {logger} from '$stores/LoggerStore.svelte'
import {openClientService} from '../src/lib/music/clientService'
import {clsOf, inpOf} from '$lib/telemetry/webVitals'

const REQUEST_ID = '0b9d3c6e-1f2a-4b3c-8d4e-5f6a7b8c9d0e'

function sender() {
    const sent: {failure: unknown; context?: {requestId?: string}}[] = []
    let next = 0
    return {
        sent,
        send: (failure: unknown, context?: {requestId?: string}) => {
            sent.push({failure, context})
            next += 1
            return `CODE${next}`
        },
    }
}

beforeEach(() => {
    resetErrorReports()
})

afterEach(() => {
    setSinks([])
    resetErrorReports()
    logsStore.clearLogs()
    logger.clearToasts()
    vi.restoreAllMocks()
})

describe('error reports', () => {
    it('sends the same error (name and message) once, and gives its code again', () => {
        const {sent, send} = sender()
        expect(reportError(new TypeError('boom'), 'TypeError: boom', send)).toBe('CODE1')
        expect(reportError(new TypeError('boom'), 'TypeError: boom (again)', send)).toBe('CODE1')
        expect(reportError(new RangeError('boom'), 'RangeError: boom', send)).toBe('CODE2')
        expect(reportError(undefined, 'a logged line', send)).toBe('CODE3')
        expect(reportError(undefined, 'a logged line', send)).toBe('CODE3')
        expect(sent).toHaveLength(3)
        expect(sent[2].failure).toBe('a logged line')
    })

    it('sends at most five a visit', () => {
        const {sent, send} = sender()
        const codes = Array.from({length: REPORTS_PER_VISIT + 3}, (_, i) =>
            reportError(new Error(`failure ${i}`), `failure ${i}`, send)
        )
        expect(sent).toHaveLength(REPORTS_PER_VISIT)
        expect(codes.slice(REPORTS_PER_VISIT)).toEqual([null, null, null])
        // One reported before still gets its code.
        expect(reportError(new Error('failure 0'), 'failure 0', send)).toBe('CODE1')
    })

    it('tries an error again when no code was given for it, and does not count it', () => {
        let given: string | null = null
        const send = () => given
        expect(reportError(new Error('early'), 'early', send)).toBeNull()
        given = 'LATER'
        expect(reportError(new Error('early'), 'early', send)).toBe('LATER')
    })

    it('carries the request ID the failure was tagged with, and none otherwise', () => {
        const {sent, send} = sender()
        const failed = withRequestId(new Error('no answer'), REQUEST_ID)
        expect(requestIdOf(failed)).toBe(REQUEST_ID)
        reportError(failed, 'no answer', send)
        reportError(new Error('other'), 'other', send)
        expect(sent[0].context).toEqual({requestId: REQUEST_ID})
        expect(sent[1].context).toBeUndefined()
    })

    it('tells one error from another by name and message', () => {
        expect(errorKey(new TypeError('x'), 'ignored')).not.toBe(errorKey(new Error('x'), 'ignored'))
        expect(errorKey(undefined, 'line')).toBe(errorKey(undefined, 'line'))
    })

    it('gives the code of a report just sent to a toast shown now, and says each new code', () => {
        const {send} = sender()
        const heard: string[] = []
        const stop = onReportCode(code => heard.push(code))
        let now = 0
        reportError(new Error('a'), 'a', send, () => now)
        expect(recentReportCode(() => now + 100)).toBe('CODE1')
        expect(recentReportCode(() => now + 5000)).toBeNull()
        now = 10
        stop()
        reportError(new Error('b'), 'b', send, () => now)
        expect(heard).toEqual(['CODE1'])
    })

    it('reports each log, keeps its code on the log, and shows it on the error toast', () => {
        const report = vi.fn(() => 'ABCD2345')
        setSinks([], report)
        logsStore.addLog({error: new Error('broken'), message: 'Error: broken', source: 'uncaught'})
        logger.error('There was an error with the app!')
        logsStore.addLog({error: new Error('broken'), message: 'Error: broken', source: 'console'})
        expect(report).toHaveBeenCalledTimes(1)
        expect(logsStore.logs.at(-1)?.code).toBe('ABCD2345')
        const toast = logger.toasts.at(-1)
        expect(toast?.type).toBe('error')
        expect(toast?.code).toBe('ABCD2345')
    })

    it('gives an error toast shown just before its report the report code', () => {
        setSinks([], () => 'LATE2345')
        logger.error('Could not do it')
        logsStore.addLog({error: new Error('late'), message: 'Error: late', source: 'console'})
        expect(logger.toasts.at(-1)?.code).toBe('LATE2345')
    })
})

describe('the request ID of a failed music call', () => {
    it('is on the failure the App logs, and is the one the call was sent with', async () => {
        const headers: (string | null)[] = []
        const service = openClientService('https://music.example', async (_url, init) => {
            headers.push(new Headers(init.headers).get('x-request-id'))
            throw new TypeError('Failed to fetch')
        })
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const got = await service.notices.list()
        expect(got).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        const failure = logged.mock.calls.find(call => call[0] === 'music: the service gave no answer')?.[1]
        expect(headers[0]).toMatch(/^[0-9a-f-]{36}$/)
        expect(requestIdOf(failure)).toBe(headers[0])
    })

    it('leaves a mark for the trail of a report made later, with the code the call ended with', async () => {
        const marks: [string, string | undefined][] = []
        setSinks([{send: () => {}, mark: (name, detail) => marks.push([name, detail])}])
        const service = openClientService('https://music.example', async () => {
            throw new TypeError('Failed to fetch')
        })
        vi.spyOn(console, 'error').mockImplementation(() => {})
        expect(await service.notices.list()).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        expect(marks).toEqual([['call.failed', 'no_answer']])
    })

    it('is none for a public read, which is sent without one', async () => {
        const service = openClientService('https://music.example', async () => {
            throw new TypeError('Failed to fetch')
        })
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        await service.public.songs.get({id: 'abc'} as never)
        const failure = logged.mock.calls.find(call => call[0] === 'music: the service gave no answer')?.[1]
        expect(failure).toBeDefined()
        expect(requestIdOf(failure)).toBeUndefined()
    })
})

describe('web vitals', () => {
    it('takes the largest window of layout shifts not caused by input', () => {
        const shift = (startTime: number, value: number, hadRecentInput = false) => ({startTime, value, hadRecentInput})
        expect(clsOf([])).toBe(0)
        expect(clsOf([shift(0, 0.1), shift(500, 0.1), shift(3000, 0.05), shift(3100, 0.3, true)])).toBeCloseTo(0.2)
        // A window ends 5 s after its first shift, however close the shifts.
        expect(clsOf([shift(0, 0.1), shift(900, 0.1), shift(1800, 0.1), shift(2700, 0.1), shift(3600, 0.1), shift(4500, 0.1), shift(5400, 0.1)])).toBeCloseTo(0.6)
    })

    it('takes the longest interaction, one left out for every 50', () => {
        expect(inpOf([])).toBeNull()
        expect(inpOf([{interactionId: 0, duration: 500}])).toBeNull()
        expect(inpOf([{interactionId: 1, duration: 40}, {interactionId: 1, duration: 120}, {interactionId: 2, duration: 80}])).toBe(120)
        const many = Array.from({length: 100}, (_, i) => ({interactionId: i + 1, duration: i}))
        expect(inpOf(many)).toBe(97)
    })
})
