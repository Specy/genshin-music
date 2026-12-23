import {createRawSnippet, flushSync, mount, unmount} from 'svelte'
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The root error page (src/routes/+error.svelte), with the music switch off: a page of the App's own
// whose code could not be fetched with no connection, as reached by a link to a page not opened
// before, says so in the App's own page with Home, "Try again" and, after a page of the App's own,
// the way back; it loads again by itself once the connection that it saw gone is back. An address
// that is no page shows the App's 404; every other error is drawn as it was, status and message.
//
// The root layout is mounted as the App mounts it (with AppInit and the dormant Home popup left
// out, which jsdom cannot run): what tells the way back is what the layout hears of a navigation,
// as SvelteKit tells it. The reload is the browser's own; jsdom reports one as a navigation it
// cannot do.

const kit = vi.hoisted(() => ({heard: [] as ((navigation: {from: {url: URL} | null}) => void)[]}))
vi.mock('$app/navigation', () => ({
    goto: vi.fn(),
    afterNavigate: vi.fn(),
    beforeNavigate: vi.fn(),
    preloadData: vi.fn(),
    onNavigate: vi.fn((callback: (navigation: {from: {url: URL} | null}) => void) => kit.heard.push(callback)),
}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$lib/components/shell/AppInit.svelte', () => ({default: () => {}}))
vi.mock('$lib/components/shell/Home.svelte', () => ({default: () => {}}))
const state = vi.hoisted(() => {
    const page: {url: URL; state: object; status: number; error: App.Error | null; route: {id: string}; params: object; data: object} = {url: new URL('http://localhost/composer'), state: {}, status: 500, error: {message: 'Internal Error'}, route: {id: '/composer'}, params: {}, data: {}}
    // No navigation runs: the layout's bar for a slow one (NavigationProgress) shows nothing.
    return {page, navigating: {to: null}}
})
vi.mock('$app/state', () => state)

import Layout from '../src/routes/+layout.svelte'
import ErrorPage from '../src/routes/+error.svelte'
import {goto} from '$app/navigation'
import {music} from '../src/lib/music/switch.svelte'

let layout: ReturnType<typeof mount> | null = null
let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let network = true
const text = () => target.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const buttons = () => [...target.querySelectorAll('button')].map(button => button.textContent?.trim())
const press = (name: string) => [...target.querySelectorAll('button')].find(button => button.textContent?.trim() === name)?.click()

/** SvelteKit tells the layout of a navigation, from the page before: null as the App opens. */
function navigated(from: string | null) {
    for (const heard of kit.heard) heard({from: from === null ? null : {url: new URL(from, 'http://localhost')}})
}

/** The connection, as the browser reports it. */
function connection(online: boolean) {
    network = online
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
    flushSync()
}

/** The page's reloads, as jsdom reports each: a navigation it cannot do. */
let reloads = 0
const reported = process.stderr.write.bind(process.stderr)

function show(status: number, error: App.Error | null) {
    state.page.status = status
    state.page.error = error
    mounted = mount(ErrorPage, {target})
    flushSync()
}

beforeAll(() => {
    // jsdom has no matchMedia, which the layout's NavigationProgress asks about motion with.
    window.matchMedia ??= (query: string) =>
        Object.assign(new EventTarget(), {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}}) as unknown as MediaQueryList
    const holder = document.createElement('div')
    document.body.append(holder)
    layout = mount(Layout, {target: holder, props: {children: createRawSnippet(() => ({render: () => '<span></span>'}))}})
    flushSync()
    expect(kit.heard).toHaveLength(1)
})

afterAll(() => {
    if (layout !== null) unmount(layout)
})

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    expect(music.on).toBe(false)
    network = true
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => network)
    reloads = 0
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array, ...rest: never[]) => {
        if (String(chunk).includes('navigation to another Document')) {
            reloads += 1
            return true
        }
        return reported(chunk, ...rest)
    })
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    vi.mocked(goto).mockClear()
    vi.restoreAllMocks()
})

describe('the root error page', () => {
    it('draws an unexpected error inside DefaultPage with its status, message, and recovery actions', () => {
        show(500, {message: 'Internal Error'})
        expect(target.querySelector('.default-page')).not.toBeNull()
        expect(target.querySelector('h1')?.textContent?.trim()).toBe('Something went wrong')
        expect(text()).toContain('500')
        expect(text()).toContain('500 /composer: Internal Error')
        expect(buttons()).toContain('Reload page')
        expect(buttons()).toContain('Copy')
    })

    it("shows the App's 404 for an address that is no page", () => {
        show(404, {message: 'Not Found'})
        expect(text()).toContain('404')
        expect(target.querySelector('.default-page')).not.toBeNull()
        expect(text()).not.toContain('could not be loaded')
    })

    it("says a page whose code was not fetched with no connection could not be loaded, in the App's page, with Home and \"Try again\"", () => {
        // The App opened at Home, with no page before it: no way back.
        navigated(null)
        network = false
        show(500, {message: 'Internal Error', notLoaded: true})
        expect(target.querySelector('.default-page')).not.toBeNull()
        expect(target.querySelector('h1')?.textContent?.trim()).toBe('You\'re offline')
        expect(target.querySelector('[role="status"]')?.textContent).toContain('You\'re offline. This page will load when you reconnect.')
        expect(buttons().slice(-2)).toEqual(['Try again', 'Home'])
        press('Home')
        expect(goto).toHaveBeenLastCalledWith('/')
        // With no connection, "Try again" asks for the page's code again in place.
        press('Try again')
        expect(goto).toHaveBeenLastCalledWith(state.page.url.href, {replace: true, refreshAll: true})
        expect(reloads).toBe(0)
    })

    it('loads the page again by itself when the connection it saw gone is back, once', () => {
        network = false
        show(500, {message: 'Internal Error', notLoaded: true})
        connection(true)
        expect(reloads).toBe(1)
        expect(target.querySelector('h1')?.textContent?.trim()).toBe('Couldn\'t load this page.')
        // Online, "Try again" loads the whole page again: the browser keeps a failed import failed.
        press('Try again')
        expect(reloads).toBe(2)
    })

    it('never loads again by itself on an online while the browser still says it is offline', () => {
        // Chromium tells an online, with navigator.onLine still false, as a page is left.
        network = false
        show(500, {message: 'Internal Error', notLoaded: true})
        window.dispatchEvent(new Event('online'))
        flushSync()
        expect(reloads).toBe(0)
        expect(target.querySelector('[role="status"] p')?.textContent?.trim()).toBe('You\'re offline. This page will load when you reconnect.')
    })

    it('loads again once when the connection came back after the error was marked offline and before the page mounted', () => {
        // The client's handleError marked the error with no connection; the connection is back as
        // the framework mounts the page: a change from offline that the page itself could not see.
        network = true
        show(500, {message: 'Internal Error', notLoaded: true})
        expect(reloads).toBe(1)
        // Once: an online with no change from offline that it saw loads nothing more.
        connection(true)
        expect(reloads).toBe(1)
        connection(false)
        connection(true)
        expect(reloads).toBe(2)
    })

    it('offers the way back to the page of the App that the link was followed from', () => {
        navigated('/')
        network = false
        show(500, {message: 'Internal Error', notLoaded: true})
        expect(buttons().slice(-3)).toEqual(['Try again', 'Go back', 'Home'])
        const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
        press('Go back')
        expect(back).toHaveBeenCalledTimes(1)
    })
})
