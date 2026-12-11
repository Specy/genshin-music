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
import {StorageStore, type StorageState, type StorageStoreOptions} from '$stores/StorageStore.svelte'
import {logger} from '$stores/LoggerStore.svelte'
import {SKIPPED_TOLD_KEY, saySongsSkippedOnce} from '$stores/storageMessages'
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

// Task 2.7 (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md): what the gate
// shows for each state of the library's table, with a store handed what the App's own reads from
// the library (the progress, the failure, the songs the move skipped, "Download my songs").
describe('the storage store, for the gate of task 2.7', () => {
    it('follows the move’s progress live, and has none in any other state', () => {
        const status = new StorageStatusCell('opening')
        const store = new StorageStore(status, {send: vi.fn()})
        expect(store.progress).toBeNull()
        status.set('moving', {progress: {position: 0, total: 3}})
        expect(store.progress).toEqual({position: 0, total: 3})
        status.set('moving', {progress: {position: 2, total: 3}})
        expect(store.progress).toEqual({position: 2, total: 3})
        status.set('ready')
        expect(store.progress).toBeNull()
    })

    it('tells the library’s own failure from a list’s, and a full disk however it came (F19)', () => {
        const status = new StorageStatusCell('ready')
        const store = new StorageStore(status, {send: vi.fn()})
        store.readFailed(new Error('a list'))
        expect([store.state, store.libraryFailed, store.noSpace]).toEqual(['failed', false, false])

        const other = new StorageStore(new StorageStatusCell('failed'), {send: vi.fn()})
        expect([other.libraryFailed, other.noSpace]).toEqual([true, false])

        status.set('failed', {failure: new DOMException('full', 'QuotaExceededError')})
        expect([store.libraryFailed, store.noSpace]).toEqual([true, true])
        const abort = Object.assign(new Error('aborted'), {name: 'AbortError', inner: new DOMException('full', 'QuotaExceededError')})
        status.set('failed', {failure: abort})
        expect(store.noSpace).toBe(true)
        status.set('failed', {failure: new DOMException('gone', 'UnknownError')})
        expect(store.noSpace).toBe(false)
        status.set('moving', {progress: {position: 1, total: 2}})
        expect([store.libraryFailed, store.noSpace]).toEqual([false, false])
    })

    it('reads the skipped songs once, the first time it is `ready`, and tells them only when there are some', async () => {
        const status = new StorageStatusCell('moving')
        const skippedSongs = vi.fn(async () => 2)
        const tellSkipped = vi.fn()
        const store = new StorageStore(status, {send: vi.fn(), skippedSongs, tellSkipped})
        expect(skippedSongs).not.toHaveBeenCalled()
        status.set('ready')
        await vi.waitFor(() => expect(store.skipped).toBe(2))
        status.set('failed')
        status.set('ready')
        expect(skippedSongs).toHaveBeenCalledTimes(1)
        expect(tellSkipped.mock.calls).toEqual([[2]])

        const none = vi.fn()
        const empty = new StorageStore(new StorageStatusCell('ready'), {send: vi.fn(), skippedSongs: async () => 0, tellSkipped: none})
        await vi.waitFor(() => expect(empty.skipped).toBe(0))
        expect(none).not.toHaveBeenCalled()
    })

    it('holds the damaged songs’ ids from the integrity check’s last answer and each later one', () => {
        let listener: (report: {damaged: readonly string[]}) => void = () => {}
        const store = new StorageStore(new StorageStatusCell('ready'), {
            send: vi.fn(),
            integrity: {last: {damaged: ['a']}, watch: next => ((listener = next), () => {})},
        })
        expect(store.damaged).toEqual(['a'])
        listener({damaged: ['a', 'b']})
        expect(store.damaged).toEqual(['a', 'b'])
    })
})

describe('the songs the update skipped, said once per device', () => {
    beforeEach(() => {
        localStorage.removeItem(SKIPPED_TOLD_KEY)
        logger.clearToasts()
    })
    afterEach(() => {
        localStorage.removeItem(SKIPPED_TOLD_KEY)
        logger.clearToasts()
    })

    it('says how many and where to restore them, once, through the App’s own store as the page loads again', async () => {
        for (const load of [1, 2]) {
            const status = new StorageStatusCell('moving')
            const store = new StorageStore(status, {send: vi.fn(), skippedSongs: async () => 3, tellSkipped: saySongsSkippedOnce})
            status.set('ready')
            await vi.waitFor(() => expect(store.skipped).toBe(3))
            const said = logger.toasts.map(toast => [toast.heading, toast.text])
            if (load === 1) {
                expect(said).toEqual([[
                    'Some songs could not be updated',
                    '3 songs were kept as they were. You can restore them from the Backup page.',
                ]])
            } else {
                expect(said).toEqual([])
            }
            logger.clearToasts()
        }
    })

    it('says one song in the singular', () => {
        saySongsSkippedOnce(1)
        expect(logger.toasts.map(toast => toast.text)).toEqual(['1 song was kept as it was. You can restore it from the Backup page.'])
    })
})

describe('the storage gate, for each state of task 2.7', () => {
    let target: HTMLDivElement
    let mounted: ReturnType<typeof mount> | null = null

    beforeEach(() => {
        target = document.createElement('div')
        document.body.append(target)
        logger.clearToasts()
    })

    afterEach(() => {
        if (mounted !== null) unmount(mounted)
        mounted = null
        target.remove()
        logger.clearToasts()
        ;(document.activeElement as HTMLElement | null)?.blur?.()
    })

    function gate(state: StorageState, options: StorageStoreOptions = {}) {
        const status = new StorageStatusCell(state)
        const retryLibrary = vi.fn()
        const store = new StorageStore(status, {send: vi.fn(), reload: vi.fn(), retryLibrary, ...options})
        mounted = mount(StorageGate, {target, props: {store, updateApp: vi.fn(async () => 'reloading' as const)}})
        flushSync()
        return {status, store, retryLibrary}
    }

    const text = () => target.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    const named = (element: Element, attribute: 'aria-labelledby' | 'aria-describedby') =>
        document.getElementById(element.getAttribute(attribute) ?? '')?.textContent?.trim()
    const buttons = () => [...target.querySelectorAll('button')].map(each => each.textContent?.trim())
    const button = (label: string) => {
        const found = [...target.querySelectorAll('button')].find(each => each.textContent?.trim() === label)
        if (found === undefined) throw new Error(`no "${label}" in: ${text()}`)
        return found
    }
    const toasts = () => logger.toasts.map(toast => toast.heading)

    it('draws nothing while `opening`', () => {
        gate('opening')
        expect(target.children).toHaveLength(0)
    })

    const covers = [
        ['waiting', "Close the App's other tabs", 'Your songs are about to be updated, and that can only start when no other tab or window of the App is open. If you have unsaved work in one, save it first. This page continues by itself.'],
        ['blocked', "Close the App's other tabs", 'The update of your songs is waiting for them. This page continues by itself once they are closed.'],
        ['moving', 'Updating your songs', 'This is done once. If you close the App, it continues the next time you open it.'],
    ] as const

    for (const [state, title, words] of covers) {
        it(`covers the App for \`${state}\` with no button, over every frame, and goes away by itself`, () => {
            const {status} = gate('opening')
            status.set(state, state === 'moving' ? {progress: {position: 0, total: 4}} : {})
            flushSync()
            const dialog = target.querySelector('[role="dialog"]')!
            expect(dialog).not.toBeNull()
            expect(dialog.getAttribute('aria-modal')).toBe('true')
            expect(named(dialog, 'aria-labelledby')).toBe(title)
            expect(named(dialog, 'aria-describedby')).toBe(words)
            expect(buttons()).toEqual([])
            expect(dialog.querySelector('.prompt-head-icon svg')).not.toBeNull()
            expect(Number(dialog.closest<HTMLElement>('.prompt-overlay')?.style.zIndex)).toBeGreaterThan(1000)

            // Escape closes nothing: it goes on by itself.
            window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}))
            flushSync()
            expect(target.querySelector('[role="dialog"]')).not.toBeNull()

            status.set('ready')
            flushSync()
            expect(target.querySelector('[role="dialog"]')).toBeNull()
            expect(text()).toBe('')
        })
    }

    it('shows the move’s progress live while `moving`', () => {
        const {status} = gate('moving')
        status.set('moving', {progress: {position: 3, total: 1200}})
        flushSync()
        const bar = target.querySelector('[role="progressbar"]')!
        expect(text()).toContain('Song 3 of 1,200')
        expect(bar.getAttribute('aria-valuenow')).toBe('3')
        expect(bar.getAttribute('aria-valuemax')).toBe('1200')
        expect(bar.getAttribute('aria-valuetext')).toBe('Song 3 of 1,200')
        status.set('moving', {progress: {position: 4, total: 1200}})
        flushSync()
        expect(text()).toContain('Song 4 of 1,200')
        expect(text()).not.toContain('Song 3 of')
        expect(bar.getAttribute('aria-valuenow')).toBe('4')
    })

    it('says the update could not finish, as the notice that stays, with Try again reaching the library’s retry', async () => {
        const {status, store, retryLibrary} = gate('moving')
        status.set('failed', {failure: new DOMException('gone', 'UnknownError')})
        flushSync()
        expect(target.querySelector('[role="dialog"]')).toBeNull()
        const alert = target.querySelector('[role="alert"]')!
        expect(named(alert, 'aria-labelledby')).toBe('The update of your songs could not finish')
        expect(named(alert, 'aria-describedby')).toBe('Your songs are safe on this device. Try again, or download them to keep a copy.')
        expect(buttons()).toEqual(['Download my songs', 'Try again'])
        expect(document.activeElement).toBe(button('Try again'))

        button('Try again').click()
        await vi.waitFor(() => expect(retryLibrary).toHaveBeenCalledTimes(1))
        status.set('moving', {progress: {position: 1, total: 2}})
        flushSync()
        expect(target.querySelector('[role="alert"]')).toBeNull()
        expect(store.state).toBe('moving')
    })

    it('says there is not enough free space when the failure is a full disk, with the same two buttons', () => {
        const {status} = gate('moving')
        const abort = Object.assign(new Error('aborted'), {name: 'AbortError', inner: new DOMException('full', 'QuotaExceededError')})
        status.set('failed', {failure: abort})
        flushSync()
        const alert = target.querySelector('[role="alert"]')!
        expect(named(alert, 'aria-labelledby')).toBe('Not enough free space to update your songs')
        expect(named(alert, 'aria-describedby')).toBe('Free some space on this device, then try again. Your songs are safe.')
        expect(buttons()).toEqual(['Download my songs', 'Try again'])
    })

    it('keeps a list’s failed read as it was: no Download my songs', () => {
        const {store} = gate('ready')
        store.readFailed(new Error('read failed'))
        flushSync()
        expect(named(target.querySelector('[role="alert"]')!, 'aria-labelledby')).toBe("Couldn't load your songs")
        expect(buttons()).toEqual(['Try again'])
    })

    it('downloads the songs on Download my songs and says what happened: downloaded, nothing, failed', async () => {
        const file = (songs: number) => ({file: songs === 0 ? null : new Blob(['[]']), songs, folders: 0, leftOut: []})
        const downloadCopy = vi.fn()
            .mockResolvedValueOnce(file(4))
            .mockResolvedValueOnce(file(0))
            .mockRejectedValueOnce(new Error('the copy could not be read'))
        gate('failed', {downloadCopy})

        button('Download my songs').click()
        await vi.waitFor(() => expect(toasts()).toEqual(['Downloaded your songs']))
        button('Download my songs').click()
        await vi.waitFor(() => expect(toasts()).toContain('There are no songs to download'))
        button('Download my songs').click()
        await vi.waitFor(() => expect(toasts()).toContain("Couldn't download your songs"))
        expect(downloadCopy).toHaveBeenCalledTimes(3)
    })

    // Review 3 of 2026-12-10, finding 12: the songs the update skipped were said once, in a toast, and
    // could wait for ever unseen while sync waited for them.
    it('says, for as long as songs the update skipped wait, that they wait on the Backup page and that sync waits for them, and goes once none waits', async () => {
        let count = 2
        const listeners = new Set<() => void>()
        const {store} = gate('ready', {
            skippedSongs: async () => count,
            watchSkipped: listener => {
                listeners.add(listener)
                return () => listeners.delete(listener)
            },
        })
        await vi.waitFor(() => expect(store.skipped).toBe(2))
        flushSync()
        const notice = target.querySelector('[role="status"]')!
        expect(named(notice, 'aria-labelledby')).toBe('Some songs could not be updated')
        expect(named(notice, 'aria-describedby')).toBe('2 songs are waiting on the Backup page. Until you restore them or continue without them, your songs are not synced with your account.')
        const link = target.querySelector('a')!
        expect(link.textContent?.trim()).toBe('Open the Backup page')
        expect(link.getAttribute('href')).toBe('/backup')
        // Not a cover: nothing to press but the way there, and no dialog.
        expect(buttons()).toEqual([])
        expect(target.querySelector('[role="dialog"]')).toBeNull()

        count = 1
        for (const listener of listeners) listener()
        await vi.waitFor(() => expect(store.skipped).toBe(1))
        flushSync()
        expect(text()).toContain('1 song is waiting on the Backup page. Until you restore it or continue without it')

        count = 0
        for (const listener of listeners) listener()
        await vi.waitFor(() => expect(store.skipped).toBe(0))
        flushSync()
        expect(target.children).toHaveLength(0)
    })
})
