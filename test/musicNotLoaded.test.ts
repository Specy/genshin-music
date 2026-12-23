import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// A part of accounts, sync or the Song Library that MusicOnly or MusicPart loads lazily, and that
// cannot be loaded (no connection on a first visit, say): the App's line for it with "Try again",
// which loads it again. With the switch off, nothing is shown and nothing is loaded.

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/library/author/x'), params: {library: 'library', id: 'x'}, state: {}, status: 500, error: {message: 'Internal Error'}, route: {id: '/[library=library]/author/[id]/[[slug]]'}}}))

import MusicOnly from '../src/lib/components/music/MusicOnly.svelte'
import MusicPart from '../src/lib/components/music/MusicPart.svelte'
import MusicNotLoaded, {heardNavigation} from '../src/lib/components/music/MusicNotLoaded.svelte'
import MusicPageError from '../src/lib/components/music/MusicPageError.svelte'
import {goto} from '$app/navigation'
import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

const text = () => target.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const tryAgain = () => {
    const found = [...target.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Try again')
    if (found === undefined) throw new Error(`no "Try again" in: ${text()}`)
    return found
}

/** A load that fails the first time, as with no connection, and loads `part` after. */
function failingOnce<T>(part: () => Promise<T>) {
    return vi.fn<() => Promise<T>>().mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module')).mockImplementation(part)
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    music.service = null
    music.signedIn = false
})

describe('a part that could not be loaded', () => {
    it('MusicOnly says so with "Try again", which loads it', async () => {
        music.service = musicAppStandIn({clock: {now: () => Date.now(), after: () => () => {}}, game: 'genshin'}).service
        const load = failingOnce<{default: Component}>(() => import('../src/lib/components/music/AccountDashboardPlaceholder.svelte'))
        mounted = mount(MusicOnly, {target, props: {load}})
        flushSync()
        await vi.waitFor(() => expect(text()).toBe('Couldn\'t load this. Try again'))
        expect(target.querySelector('[role="status"]')).not.toBeNull()
        tryAgain().click()
        flushSync()
        await vi.waitFor(() => expect(target.querySelector('.account-placeholder')).not.toBeNull())
        expect(text()).not.toContain('could not be loaded')
        expect(load).toHaveBeenCalledTimes(2)
    })

    it('MusicPart says so too, for a part that takes props', async () => {
        music.service = musicAppStandIn({clock: {now: () => Date.now(), after: () => () => {}}, game: 'genshin'}).service
        music.signedIn = true
        const load = failingOnce(() => import('../src/lib/components/inputs/AppButton.svelte'))
        mounted = mount(MusicPart, {target, props: {load, props: {ariaLabel: 'The part'}, signedIn: true}})
        flushSync()
        await vi.waitFor(() => expect(text()).toBe('Couldn\'t load this. Try again'))
        tryAgain().click()
        flushSync()
        await vi.waitFor(() => expect(target.querySelector('button[aria-label="The part"]')).not.toBeNull())
        expect(load).toHaveBeenCalledTimes(2)
    })

    it('once a try failed again with a connection, "Try again" loads the page again, as a browser that keeps the failed import needs', () => {
        const retry = vi.fn()
        const reload = vi.fn()
        mounted = mount(MusicNotLoaded, {target, props: {retry, retried: true, reload}})
        flushSync()
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
        tryAgain().click()
        expect(reload).toHaveBeenCalledTimes(1)
        expect(retry).not.toHaveBeenCalled()
        // With no connection, a load of the page would fail too: it tries in place.
        onLine.mockReturnValue(false)
        tryAgain().click()
        expect(retry).toHaveBeenCalledTimes(1)
        expect(reload).toHaveBeenCalledTimes(1)
        onLine.mockRestore()
    })

    it('in the place of a whole page with no connection, says so, with the way back, and loads again once the connection is back', async () => {
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        try {
            music.service = musicAppStandIn({clock: {now: () => Date.now(), after: () => () => {}}, game: 'genshin'}).service
            const load = vi.fn<() => Promise<{default: Component}>>().mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'))
            mounted = mount(MusicOnly, {target, props: {load, whole: true}})
            flushSync()
            await vi.waitFor(() => expect(text()).toContain('You\'re offline. This page will load when you reconnect.'))
            expect(text()).toContain('Try again')
            expect(text()).toContain('Go back')
            unmount(mounted)

            const reload = vi.fn()
            const retry = vi.fn()
            mounted = mount(MusicNotLoaded, {target, props: {retry, retried: false, reload, whole: true}})
            flushSync()
            // With no connection, a load of the page would fail too: it tries in place.
            tryAgain().click()
            expect(retry).toHaveBeenCalledTimes(1)
            expect(reload).not.toHaveBeenCalled()
            // The App opened at this page: the way back is the Home page.
            ;[...target.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Go back')?.click()
            expect(goto).toHaveBeenLastCalledWith('/')
            // From a page of the App's own, loaded already: back to it.
            heardNavigation({url: new URL('http://localhost/library')})
            const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
            ;[...target.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Go back')?.click()
            expect(back).toHaveBeenCalledTimes(1)
            expect(goto).toHaveBeenCalledTimes(1)
            back.mockRestore()

            onLine.mockReturnValue(true)
            window.dispatchEvent(new Event('online'))
            flushSync()
            expect(reload).toHaveBeenCalledTimes(1)
            expect(target.querySelector('h1')?.textContent?.trim()).toBe('Couldn\'t load this page.')
            expect(text()).toContain('Try again')
            expect(text()).toContain('Go back')
            // With a connection, "Try again" loads the page again at once.
            tryAgain().click()
            expect(reload).toHaveBeenCalledTimes(2)
        } finally {
            onLine.mockRestore()
        }
    })

    it('a whole page mounted online loads again by itself only when it failed offline, and once', () => {
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
        try {
            const reload = vi.fn()
            // Not known to have failed offline: no change from offline that it saw, no load.
            mounted = mount(MusicNotLoaded, {target, props: {retry: vi.fn(), retried: false, reload, whole: true}})
            flushSync()
            window.dispatchEvent(new Event('online'))
            flushSync()
            expect(reload).not.toHaveBeenCalled()
            unmount(mounted)
            // Failed offline, the connection back before it mounted: once, as on an online it saw.
            mounted = mount(MusicNotLoaded, {target, props: {retry: vi.fn(), retried: false, reload, whole: true, failedOffline: true}})
            flushSync()
            expect(reload).toHaveBeenCalledTimes(1)
            window.dispatchEvent(new Event('online'))
            flushSync()
            expect(reload).toHaveBeenCalledTimes(1)
            unmount(mounted)
            // A part, not a whole page, never loads the page by itself.
            mounted = mount(MusicNotLoaded, {target, props: {retry: vi.fn(), retried: false, reload, failedOffline: true}})
            flushSync()
            expect(reload).toHaveBeenCalledTimes(1)
        } finally {
            onLine.mockRestore()
        }
    })

    it("the error page of these features' routes says so in the App's page, not as a bare error", () => {
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        try {
            mounted = mount(MusicPageError, {target})
            flushSync()
            expect(target.querySelector('.default-page')).not.toBeNull()
            expect(text()).toContain('You\'re offline. This page will load when you reconnect.')
            expect(text()).toContain('Try again')
            expect(text()).not.toContain('Internal Error')
        } finally {
            onLine.mockRestore()
        }
    })

    it('with the switch off, neither shows anything nor loads', async () => {
        expect(music.on).toBe(false)
        const only = failingOnce<{default: Component}>(() => import('../src/lib/components/music/AccountDashboardPlaceholder.svelte'))
        const part = failingOnce(() => import('../src/lib/components/inputs/AppButton.svelte'))
        mounted = mount(MusicOnly, {target, props: {load: only}})
        const second = mount(MusicPart, {target, props: {load: part, props: {}}})
        flushSync()
        await vi.dynamicImportSettled()
        expect(text()).toBe('')
        expect(only).not.toHaveBeenCalled()
        expect(part).not.toHaveBeenCalled()
        unmount(second)
    })
})
