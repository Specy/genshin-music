import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {loadTurnstile, standInCheck, STAND_IN_CHECK_TOKENS, TURNSTILE_SCRIPT, turnstileCheck, type TurnstileApi, type TurnstileOptions} from '../src/lib/music/library/readerCheck'
import {READER_PASS_CHECK_ACTION} from '../src/lib/music/contract'
import {demoCheckVerdict} from '../src/lib/music/demoChoice'
import {READER_CHECK_SITE_KEY} from '../src/lib/sync/config'

// The check of a reader with no sign-in (src/lib/music/library/readerCheck.ts): Turnstile, in the
// interaction-only appearance with the action the service checks, a widget for each token; and the
// stand-in of the demo and of a build with no site key, whose tokens name their verdict.

afterEach(() => {
    document.head.querySelectorAll('script').forEach(script => script.remove())
    vi.useRealTimers()
})

/** What the keeper tells a run of the check. */
function watchOf(asking: () => void = () => {}) {
    const stop = new AbortController()
    return {watch: {asking, signal: stop.signal}, stop}
}

/** A Turnstile that answers each render through `answer`. */
function fakeTurnstile(answer: (options: TurnstileOptions) => void) {
    const rendered: TurnstileOptions[] = []
    const removed: string[] = []
    const api: TurnstileApi = {
        render: (_container, options) => {
            rendered.push(options)
            queueMicrotask(() => answer(options))
            return `widget-${rendered.length}`
        },
        remove: widget => { removed.push(widget) },
    }
    return {api, rendered, removed}
}

describe('the stand-in check', () => {
    it('gives the token of its verdict, or nothing when it cannot load', async () => {
        expect(await standInCheck('passed').run(watchOf().watch)).toEqual({kind: 'token', token: STAND_IN_CHECK_TOKENS.passed})
        expect(await standInCheck('failed').run(watchOf().watch)).toEqual({kind: 'token', token: 'stand-in-check-failed'})
        expect(await standInCheck('unavailable').run(watchOf().watch)).toEqual({kind: 'token', token: 'stand-in-check-unavailable'})
        expect(await standInCheck('cannot-load').run(watchOf().watch)).toEqual({kind: 'unavailable'})
    })

    it('is the one with no site key in the build, as in every build until the owner sets it; the demo\'s is chosen in its address', () => {
        expect(READER_CHECK_SITE_KEY).toBe('')
        const storage = new Map<string, string>()
        const kept = {getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value) }, removeItem: (key: string) => { storage.delete(key) }}
        expect(demoCheckVerdict(new URL('http://localhost/library?music-demo-check=failed'), kept)).toBe('failed')
        expect(demoCheckVerdict(new URL('http://localhost/library'), kept)).toBe('failed')
        expect(demoCheckVerdict(new URL('http://localhost/library?music-demo-check=nonsense'), kept)).toBe('passed')
    })
})

describe('Turnstile', () => {
    it('renders the widget, interaction-only, with the site key and the action the service checks, and answers its token', async () => {
        const turnstile = fakeTurnstile(options => options.callback('token-1'))
        const check = turnstileCheck(document.createElement('div'), 'site-key', {api: () => turnstile.api, document})
        expect(await check.run(watchOf().watch)).toEqual({kind: 'token', token: 'token-1'})
        expect(turnstile.rendered[0]).toMatchObject({sitekey: 'site-key', action: READER_PASS_CHECK_ACTION, appearance: 'interaction-only'})
        expect(READER_PASS_CHECK_ACTION).toBe('library-files')
        // A token is for one use: the next run renders a new widget, the last one taken away.
        await check.run(watchOf().watch)
        expect(turnstile.removed).toEqual(['widget-1'])
        check.close()
        expect(turnstile.removed).toEqual(['widget-1', 'widget-2'])
    })

    it('answers nothing when the widget errors, its challenge times out, or the browser cannot run it: the read goes with no pass', async () => {
        for (const callback of ['error-callback', 'timeout-callback', 'unsupported-callback', 'expired-callback'] as const) {
            const turnstile = fakeTurnstile(options => { options[callback]() })
            expect(await turnstileCheck(document.createElement('div'), 'k', {api: () => turnstile.api, document}).run(watchOf().watch)).toEqual({kind: 'unavailable'})
        }
    })

    it('answers nothing at once when closed with its checkbox shown: the page that showed it was left', async () => {
        const turnstile = fakeTurnstile(options => { options['before-interactive-callback']() })
        const asked: string[] = []
        const check = turnstileCheck(document.createElement('div'), 'k', {api: () => turnstile.api, document})
        const running = check.run(watchOf(() => asked.push('asking')).watch)
        await vi.waitFor(() => expect(asked).toEqual(['asking']))
        check.close()
        expect(await running).toEqual({kind: 'unavailable'})
        expect(turnstile.removed).toEqual(['widget-1'])
    })

    it('says when it shows its checkbox, and when stopped (the budget ran out), takes its widget away and answers nothing', async () => {
        const turnstile = fakeTurnstile(options => { options['before-interactive-callback']() })
        const asked: string[] = []
        const {watch, stop} = watchOf(() => asked.push('asking'))
        const check = turnstileCheck(document.createElement('div'), 'k', {api: () => turnstile.api, document})
        const run = check.run(watch)
        await vi.waitFor(() => expect(asked).toEqual(['asking']))
        stop.abort()
        expect(await run).toEqual({kind: 'unavailable'})
        expect(turnstile.removed).toEqual(['widget-1'])
        // Stopped before Turnstile is there, it renders nothing.
        const early = watchOf()
        early.stop.abort()
        expect(await check.run(early.watch)).toEqual({kind: 'unavailable'})
        expect(turnstile.rendered).toHaveLength(1)
    })

    it('loads its script once, from Cloudflare, and answers nothing when it cannot load', async () => {
        let api: TurnstileApi | null = null
        const loading = loadTurnstile({api: () => api, document})
        const again = loadTurnstile({api: () => api, document})
        const scripts = [...document.head.querySelectorAll('script')]
        expect(scripts.map(script => script.src)).toEqual([TURNSTILE_SCRIPT])
        scripts[0].dispatchEvent(new Event('error'))
        expect(await loading).toBeNull()
        expect(await again).toBeNull()
        // Tried again on the next page; loaded, its API.
        api = fakeTurnstile(() => {}).api
        expect(await loadTurnstile({api: () => api, document})).toBe(api)
    })
})
