import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

// A part of accounts, sync or the Song Library that MusicOnly or MusicPart loads lazily, and that
// cannot be loaded (no connection on a first visit, say): the App's line for it with "Try again",
// which loads it again. With the switch off, nothing is shown and nothing is loaded.

import MusicOnly from '../src/lib/components/music/MusicOnly.svelte'
import MusicPart from '../src/lib/components/music/MusicPart.svelte'
import MusicNotLoaded from '../src/lib/components/music/MusicNotLoaded.svelte'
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
        const load = failingOnce<{default: Component}>(() => import('../src/lib/components/music/AccountPlaceholder.svelte'))
        mounted = mount(MusicOnly, {target, props: {load}})
        flushSync()
        await vi.waitFor(() => expect(text()).toBe('This could not be loaded. Try again'))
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
        await vi.waitFor(() => expect(text()).toBe('This could not be loaded. Try again'))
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

    it('with the switch off, neither shows anything nor loads', async () => {
        expect(music.on).toBe(false)
        const only = failingOnce<{default: Component}>(() => import('../src/lib/components/music/AccountPlaceholder.svelte'))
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
