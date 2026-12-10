// What the shell shows when the App cannot read the songs (plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 1.8): the store that
// follows the library and hears the lists' failed reads (src/lib/stores/StorageStore.svelte.ts),
// and the gate that says it (src/lib/components/shell/StorageGate.svelte). A list must never show
// empty without the message. How it looks on a phone, and what a screen reader says of it, are for
// a real browser; jsdom lays nothing out.
import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {EventWord} from '@specy/specy-client/events'
import {StorageNewer, StorageStatusCell} from '$core/Services/Database/songStorage'
import {StorageStore} from '$stores/StorageStore.svelte'
import type {AppUpdateOutcome} from '$lib/appUpdate'
import StorageGate from '../src/lib/components/shell/StorageGate.svelte'
import {APP_NAME} from './imports'

const NOTICE_KEY = APP_NAME + '_repeat_update_notice'

function newStore() {
    const status = new StorageStatusCell('ready')
    const send = vi.fn()
    const reload = vi.fn()
    const store = new StorageStore(status, {send, reload})
    return {status, store, send, reload}
}

describe('the storage store', () => {
    it('follows the library, and counts `newer` once a page load', () => {
        const {status, store, send} = newStore()
        expect(store.state).toBe('ready')
        status.set('newer')
        expect(store.state).toBe('newer')
        status.set('ready')
        status.set('newer')
        expect(send.mock.calls).toEqual([['app.storage.newer']])
    })

    it('takes a StorageNewer from a list as nothing more: the library says it itself', () => {
        const {store, send} = newStore()
        store.readFailed(new StorageNewer())
        expect(store.state).toBe('ready')
        expect(send).not.toHaveBeenCalled()
    })

    it('is `failed` on any other read that failed, keeps the error, and counts it once with its name as a word', () => {
        const {store, send} = newStore()
        const error = new DOMException('The disk is gone', 'UnknownError')
        store.readFailed(error)
        expect(store.state).toBe('failed')
        expect(store.error).toBe(error)
        store.readFailed(new TypeError('again'))
        expect(store.error).toBeInstanceOf(TypeError)
        expect(send.mock.calls).toEqual([['app.storage.failed', {detail: 'unknownerror'}]])
        expect(EventWord.safeParse(send.mock.calls[0][1].detail).success).toBe(true)
    })

    it('sends `unknown` for an error with no usable name', () => {
        const {store, send} = newStore()
        store.readFailed('a string thrown')
        expect(send.mock.calls).toEqual([['app.storage.failed', {detail: 'unknown'}]])
        const other = newStore()
        other.store.readFailed(Object.assign(new Error('x'), {name: 'Not A Word!'}))
        expect(other.send.mock.calls).toEqual([['app.storage.failed', {detail: 'unknown'}]])
    })

    it('shows `newer` over a failure of its own', () => {
        const {status, store} = newStore()
        store.readFailed(new Error('read failed'))
        status.set('newer')
        expect(store.state).toBe('newer')
    })

    it('runs again on retry the reads that failed, and is `ready` once they read', async () => {
        const {store, reload} = newStore()
        const songs = vi.fn().mockResolvedValue(undefined)
        const folders = vi.fn().mockResolvedValue(undefined)
        store.readFailed(new Error('songs'), songs)
        store.readFailed(new Error('folders'), folders)
        store.readFailed(new Error('songs again'), songs)

        await store.retry()

        expect(songs).toHaveBeenCalledTimes(1)
        expect(folders).toHaveBeenCalledTimes(1)
        expect(store.state).toBe('ready')
        expect(store.error).toBeNull()
        expect(reload).not.toHaveBeenCalled()
        // Nothing is left to run: a retry now does nothing.
        await store.retry()
        expect(songs).toHaveBeenCalledTimes(1)
    })

    it('stays `failed` with the new error when a read fails again, by rejecting or by telling readFailed', async () => {
        const {store, send} = newStore()
        const rejecting = vi.fn().mockRejectedValueOnce(new RangeError('still broken')).mockResolvedValue(undefined)
        store.readFailed(new Error('first'), rejecting)
        await store.retry()
        expect(store.state).toBe('failed')
        expect(store.error).toBeInstanceOf(RangeError)
        await store.retry()
        expect(store.state).toBe('ready')
        expect(rejecting).toHaveBeenCalledTimes(2)

        // A list's own sync that catches its error and tells it.
        const telling: () => Promise<void> = vi.fn(async () => store.readFailed(new SyntaxError('told'), telling))
        store.readFailed(new Error('second'), telling)
        await store.retry()
        expect(store.state).toBe('failed')
        expect(store.error).toBeInstanceOf(SyntaxError)
        // Counted once a page load, however often it fails.
        expect(send.mock.calls.filter(([name]) => name === 'app.storage.failed')).toHaveLength(1)
    })

    it('runs one retry at a time', async () => {
        const {store} = newStore()
        let finish = () => {}
        const read = vi.fn(() => new Promise<void>(resolve => (finish = resolve)))
        store.readFailed(new Error('x'), read)
        const first = store.retry()
        expect(store.retrying).toBe(true)
        await store.retry()
        expect(read).toHaveBeenCalledTimes(1)
        finish()
        await first
        expect(store.retrying).toBe(false)
        expect(store.state).toBe('ready')
    })

    it('loads the page again on retry when no failed read said how to read again', async () => {
        const {store, reload} = newStore()
        store.readFailed(new Error('x'))
        await store.retry()
        expect(reload).toHaveBeenCalledTimes(1)
    })
})

describe('the storage gate', () => {
    let target: HTMLDivElement
    let mounted: ReturnType<typeof mount> | null = null

    beforeEach(() => {
        target = document.createElement('div')
        document.body.append(target)
        localStorage.removeItem(NOTICE_KEY)
    })

    afterEach(() => {
        if (mounted !== null) unmount(mounted)
        mounted = null
        target.remove()
        localStorage.removeItem(NOTICE_KEY)
        ;(document.activeElement as HTMLElement | null)?.blur?.()
    })

    function gate(updateApp: () => Promise<AppUpdateOutcome> = vi.fn(async () => 'reloading' as const)) {
        const made = newStore()
        mounted = mount(StorageGate, {target, props: {store: made.store, updateApp}})
        flushSync()
        return {...made, updateApp}
    }

    const text = () => target.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    /** The accessible name and description an element takes from the ids it names. */
    const named = (element: Element, attribute: 'aria-labelledby' | 'aria-describedby') =>
        document.getElementById(element.getAttribute(attribute) ?? '')?.textContent?.trim()
    const button = (label: string) => {
        const found = [...target.querySelectorAll('button')].find(each => each.textContent?.trim() === label)
        if (found === undefined) throw new Error(`no "${label}" in: ${text()}`)
        return found
    }

    it('draws nothing while the songs can be read', () => {
        gate()
        expect(target.children).toHaveLength(0)
        expect(text()).toBe('')
    })

    it('covers the App for `newer`, as a dialog named by its title, with the focus on Update', async () => {
        const {status} = gate()
        status.set('newer')
        flushSync()
        const dialog = target.querySelector('[role="dialog"]')!
        expect(dialog).not.toBeNull()
        expect(dialog.getAttribute('aria-modal')).toBe('true')
        expect(named(dialog, 'aria-labelledby')).toBe('This version is out of date')
        expect(named(dialog, 'aria-describedby')).toBe(
            'A newer version of the App has been opened on this device. Your songs are safe. Update to see them.'
        )
        await vi.waitFor(() => expect(document.activeElement).toBe(button('Update')))
        // Over the screen that asks to turn the device (AppInit's `.rotate-screen`, z-index 1000):
        // a phone held upright must not show that screen alone.
        expect(Number(dialog.closest<HTMLElement>('.prompt-overlay')?.style.zIndex)).toBeGreaterThan(1000)
    })

    it('cannot be closed by Escape', () => {
        const {status} = gate()
        status.set('newer')
        flushSync()
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}))
        flushSync()
        expect(target.querySelector('[role="dialog"]')).not.toBeNull()
        expect(target.querySelector('button[aria-label]')).toBeNull()
    })

    it('updates on Update, with the update notice set before the page reloads', async () => {
        let noticeWhenCalled: string | null = null
        const updateApp = vi.fn(async (): Promise<AppUpdateOutcome> => {
            noticeWhenCalled = localStorage.getItem(NOTICE_KEY)
            return 'reloading'
        })
        const {status} = gate(updateApp)
        status.set('newer')
        flushSync()
        button('Update').click()
        flushSync()
        await vi.waitFor(() => expect(updateApp).toHaveBeenCalledTimes(1))
        expect(noticeWhenCalled).toBe('true')
        await vi.waitFor(() => expect(text()).toContain('Updating…'))
        expect(localStorage.getItem(NOTICE_KEY)).toBe('true')
    })

    it('says to connect when the update could not be reached, puts the notice back, and Update works again', async () => {
        localStorage.setItem(NOTICE_KEY, 'false')
        const updateApp = vi.fn(async (): Promise<AppUpdateOutcome> => 'offline')
        const {status} = gate(updateApp)
        status.set('newer')
        flushSync()
        const line = target.querySelector('[role="status"]')!
        expect(line.textContent).toBe('')

        button('Update').click()
        await vi.waitFor(() =>
            expect(line.textContent).toBe('The update could not be downloaded. Check your connection, then try again.')
        )
        expect(localStorage.getItem(NOTICE_KEY)).toBe('false')
        expect(document.activeElement).toBe(button('Update'))

        updateApp.mockResolvedValueOnce('reloading')
        button('Update').click()
        await vi.waitFor(() => expect(updateApp).toHaveBeenCalledTimes(2))
        await vi.waitFor(() => expect(line.textContent).toBe(''))
    })

    it('says so for `failed`, as an alert named by its title, with the focus on Try again, until a try reads', async () => {
        const {store} = gate()
        const read = vi.fn().mockResolvedValue(undefined)
        store.readFailed(new Error('read failed'), read)
        flushSync()
        const alert = target.querySelector('[role="alert"]')!
        expect(alert).not.toBeNull()
        expect(target.querySelector('[role="dialog"]')).toBeNull()
        expect(named(alert, 'aria-labelledby')).toBe("Couldn't load your songs")
        expect(named(alert, 'aria-describedby')).toBe('They have not been deleted. Try again to load them.')
        expect(document.activeElement).toBe(button('Try again'))

        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
        flushSync()
        expect(target.querySelector('[role="alert"]')).not.toBeNull()

        button('Try again').click()
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
        flushSync()
        await vi.waitFor(() => expect(target.querySelector('[role="alert"]')).toBeNull())
        expect(store.state).toBe('ready')
    })

    it('leaves the focus where the person has it when the notice appears', () => {
        const field = document.createElement('input')
        document.body.append(field)
        field.focus()
        const {store} = gate()
        store.readFailed(new Error('read failed'))
        flushSync()
        expect(target.querySelector('[role="alert"]')).not.toBeNull()
        expect(document.activeElement).toBe(field)
        field.remove()
    })
})
