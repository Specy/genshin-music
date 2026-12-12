// The App's error log ($stores/LogsStore.svelte.ts over createErrorLog of @specy/specy-client/errors,
// ADR-0022): the same error reported once, at most five a page, the request ID of the failed call in
// the report and never in the entry, the code shown to the person, toasts and sync lines kept by their
// i18n key, the window's errors heard, entries kept across a reload and old logs moved once; and the
// web vitals' arithmetic ($lib/telemetry/webVitals.ts).
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ReportCode, type ReportSnapshot} from '@specy/specy-client/events'
import {RecentErrors} from '@specy/specy-client/errors'
import {REPORT_TOAST_MS} from '$lib/telemetry/errorReports'
import {requestIdOf, withRequestId} from '$lib/telemetry/requestIds'
import {setSinks, type Reporter} from '$lib/telemetry'
import {BUILD_NUMBER} from '$lib/telemetry/config'
import {OLD_STORE_KEY, logsStore} from '$stores/LogsStore.svelte'
import {logger} from '$stores/LoggerStore.svelte'
import {i18n} from '$i18n/i18n'
import {keyOf, keysOf, NO_KEY} from '$i18n/keyOf'
import {entriesOfOldLogs} from '$stores/oldErrorLogs'
import {openClientService} from '../src/lib/music/clientService'
import {clsOf, inpOf} from '$lib/telemetry/webVitals'

const REQUEST_ID = '0b9d3c6e-1f2a-4b3c-8d4e-5f6a7b8c9d0e'
const NO_SNAPSHOT: ReportSnapshot = {steps: [], state: null, screen: null}

function code(n: number): ReportCode {
    return ReportCode.parse(`ABCD-${String(2340 + n)}`)
}

/** A stand-in for the Collector's client: each report gets the next code. */
function reporter(snapshot: () => ReportSnapshot = () => NO_SNAPSHOT) {
    const sent: {failure: unknown; context?: {requestId?: string}}[] = []
    const fake: Reporter = {
        report: (failure, context) => {
            sent.push({failure, context})
            return code(sent.length)
        },
        snapshot,
    }
    return {sent, fake}
}

beforeEach(() => {
    localStorage.clear()
    logsStore.restart()
})

afterEach(() => {
    setSinks([])
    logsStore.clearLogs()
    logsStore.restart()
    logger.clearToasts()
    vi.restoreAllMocks()
})

describe('the error log', () => {
    it('reports the same error (name and message) once, gives its code again, and counts it', () => {
        const {sent, fake} = reporter()
        setSinks([], fake)
        expect(logsStore.capture(new TypeError('boom'))).toBe(code(1))
        expect(logsStore.capture(new TypeError('boom'))).toBe(code(1))
        expect(logsStore.capture(new RangeError('boom'))).toBe(code(2))
        expect(sent).toHaveLength(2)
        expect(logsStore.logs.map(log => [log.message.split('\n')[0], log.count, log.code])).toEqual([
            ['TypeError: boom', 2, code(1)],
            ['RangeError: boom', 1, code(2)],
        ])
    })

    it('reports at most five while the page stays loaded, and keeps every error', () => {
        const {sent, fake} = reporter()
        setSinks([], fake)
        const codes = Array.from({length: 8}, (_, i) => logsStore.capture(new Error(`failure ${i}`)))
        expect(sent).toHaveLength(5)
        expect(codes.slice(5)).toEqual([null, null, null])
        expect(logsStore.entries).toHaveLength(8)
        // One reported before still gets its code.
        expect(logsStore.capture(new Error('failure 0'))).toBe(code(1))
    })

    it('reports nothing and keeps the error before telemetry has started', () => {
        expect(logsStore.capture(new Error('early'))).toBeNull()
        expect(logsStore.entries.map(entry => entry.code)).toEqual([undefined])
    })

    it('carries the request ID the failure was tagged with in its report, and never in the entry', () => {
        const {sent, fake} = reporter()
        setSinks([], fake)
        const failed = withRequestId(new Error('no answer'), REQUEST_ID)
        expect(requestIdOf(failed)).toBe(REQUEST_ID)
        logsStore.capture(failed)
        logsStore.capture(new Error('other'))
        expect(sent[0].context).toEqual({requestId: REQUEST_ID})
        expect(sent[1].context).toBeUndefined()
        expect(JSON.stringify(logsStore.entries)).not.toContain(REQUEST_ID)
        expect(JSON.stringify(logsStore.document())).not.toContain(REQUEST_ID)
    })

    it('keeps with each error the steps and state its report had', () => {
        const steps: ReportSnapshot['steps'] = [{name: 'screen.view', detail: 'composer', ago: 'seconds'}]
        const {fake} = reporter(() => ({steps, state: null, screen: 'composer'}))
        setSinks([], fake)
        logsStore.capture(new Error('broken'))
        expect(logsStore.entries[0]).toMatchObject({steps, screen: 'composer'})
    })

    it('hears the window: an uncaught error and an unhandled rejection', () => {
        const {fake} = reporter()
        setSinks([], fake)
        const thrown = new TypeError('cannot read x')
        window.dispatchEvent(new ErrorEvent('error', {error: thrown, message: thrown.message}))
        window.dispatchEvent(Object.assign(new Event('unhandledrejection'), {reason: new Error('lost')}))
        expect(logsStore.logs.map(log => [log.source, log.message.split('\n')[0], log.code])).toEqual([
            ['uncaught', 'TypeError: cannot read x', code(1)],
            ['rejection', 'Error: lost', code(2)],
        ])
    })

    it('cleans each error as it is taken: no query, ID or quoted name', () => {
        logsStore.capture(new Error('Could not open "Love letter to Anna" from /shared/Ab3dEf_hIjKlMnOpQrStUv?x=1'))
        const [entry] = logsStore.entries
        expect(entry.message).not.toContain('Anna')
        expect(entry.message).not.toContain('Ab3dEf_hIjKlMnOpQrStUv')
        expect(entry.message).not.toContain('?x=1')
    })

    it('shows an error on the /error page with its name and message once, whatever the browser', () => {
        const v8 = Object.assign(new TypeError('x is undefined'), {stack: 'TypeError: x is undefined\n    at f (https://a.test/_app/immutable/chunks/A1.js:1:2)'})
        const webkit = Object.assign(new RangeError('too far'), {stack: 'g@https://a.test/_app/immutable/chunks/A1.js:3:4'})
        logsStore.capture(v8)
        logsStore.capture(webkit)
        expect(logsStore.logs.map(log => log.message)).toEqual([
            'TypeError: x is undefined\n    at f (https://a.test/_app/immutable/chunks/A1.js:1:2)',
            'RangeError: too far\ng@https://a.test/_app/immutable/chunks/A1.js:3:4',
        ])
    })

    it('makes the Recent Errors a message sends, of this build', () => {
        expect(logsStore.document()).toBeNull()
        logsStore.capture(new Error('broken'))
        const document = RecentErrors.parse(logsStore.document())
        expect(document.build).toBe(BUILD_NUMBER)
        expect(document.errors.map(entry => [entry.kind, entry.name, entry.message, entry.build])).toEqual([
            ['logged', 'Error', 'broken', BUILD_NUMBER],
        ])
    })

    it('keeps its entries and their codes across a reload, and clears them on the device too', () => {
        const {fake} = reporter()
        setSinks([], fake)
        logsStore.capture(new Error('before the reload'))
        logsStore.restart()
        expect(logsStore.logs.map(log => [log.message.split('\n')[0], log.code])).toEqual([
            ['Error: before the reload', code(1)],
        ])
        logsStore.clearLogs()
        logsStore.restart()
        expect(logsStore.entries).toEqual([])
    })

    it('moves the logs builds before it kept into its store once, cleaned, and deletes the old key', () => {
        const at = Date.UTC(2026, 11, 1, 10, 30, 12, 345)
        localStorage.setItem(OLD_STORE_KEY, JSON.stringify([
            {message: 'TypeError: x is undefined\n    at f (https://genshin.specy.app/_app/immutable/chunks/A1.js:1:2)', source: 'uncaught', time: at, page: '/composer?song=Ab3dEf_hIjKlMnOpQrStUv', count: 3, code: 'ABCD-2349'},
            {message: 'Unhandled rejection: Error: lost', source: 'rejection', time: at, page: '/', count: 1},
            {message: 'Song not imported: Error importing song "My song"', source: 'toast', time: at, page: '/player', count: 1},
            {message: 42, source: 'console', time: at, page: '/', count: 1},
        ]))
        logsStore.restart()
        expect(localStorage.getItem(OLD_STORE_KEY)).toBeNull()
        const entries = logsStore.entries
        expect(entries.map(entry => [entry.kind, entry.source, entry.name, entry.count, entry.page, entry.code, entry.build])).toEqual([
            ['uncaught', undefined, 'TypeError', 3, '/composer', 'ABCD-2349', undefined],
            ['rejection', undefined, 'Error', 1, '/', undefined, undefined],
            ['shown', 'toast', 'Toast', 1, '/player', undefined, undefined],
        ])
        expect(entries[0].message).toBe('x is undefined')
        expect(entries[0].stack).toContain('_app/immutable/chunks/A1.js:1:2')
        expect(entries[0].firstAt).toBe(Date.UTC(2026, 11, 1, 10, 30))
        expect(JSON.stringify(entries)).not.toContain('My song')
        // Moved once: nothing is moved again.
        logsStore.restart()
        expect(logsStore.entries).toHaveLength(3)
        expect(entriesOfOldLogs('not a list')).toEqual([])
    })
})

describe('toasts and sync lines in the error log', () => {
    it('keeps an error toast by the i18n keys of its words, never the words, and reports none', () => {
        const {sent, fake} = reporter()
        setSinks([], fake)
        logger.error(i18n.t('toast:song_not_imported'), i18n.t('logs:error_importing_song', {song_name: 'Love letter to Anna'}))
        logger.warn('Only a warning')
        expect(logsStore.logs.map(log => [log.source, log.message.split('\n')[0]])).toEqual([
            ['toast', 'Toast: toast:song_not_imported: logs:error_importing_song'],
        ])
        expect(logsStore.entries[0].kind).toBe('shown')
        expect(JSON.stringify(logsStore.entries)).not.toContain('Anna')
        expect(sent).toEqual([])
    })

    it('reads a key back from its words: whole, filled in, or before what the App added', () => {
        expect(keyOf(i18n.t('toast:song_not_imported'))).toBe('toast:song_not_imported')
        expect(keyOf(i18n.t('logs:error_importing_song', {song_name: 'x'}))).toBe('logs:error_importing_song')
        expect(keyOf(`${i18n.t('logs:error_importing_song', {song_name: 'x'})} | SyntaxError: bad`)).toBe('logs:error_importing_song')
        expect(keyOf('MIDI device disconnected from Anna')).toBeNull()
        expect(keysOf('MIDI device disconnected from Anna')).toBe(NO_KEY)
    })

    it('gives the code of a report just sent to an error toast shown now', () => {
        const {fake} = reporter()
        setSinks([], fake)
        logsStore.capture(new Error('broken'))
        logger.error('There was an error with the app!')
        expect(logger.toasts.at(-1)?.code).toBe(code(1))
    })

    it('gives the code of a report sent just after an error toast to that toast', () => {
        const {fake} = reporter()
        setSinks([], fake)
        logger.error('Could not do it')
        logsStore.capture(new Error('late'))
        expect(logger.toasts.at(-1)?.code).toBe(code(1))
    })

    it('gives no code to a toast shown long after the report', () => {
        vi.useFakeTimers()
        try {
            // The error log reads the clock it was started with.
            logsStore.restart()
            const {fake} = reporter()
            setSinks([], fake)
            logsStore.capture(new Error('broken'))
            vi.advanceTimersByTime(REPORT_TOAST_MS + 1)
            logger.error('Later')
            expect(logger.toasts.at(-1)?.code).toBeUndefined()
        } finally {
            vi.useRealTimers()
        }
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
