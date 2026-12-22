/** The warning that the browser may delete the songs: never as one is saved, and not on every visit. */
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {
    REMINDER_EVERY_MS,
    rememberStorageNotKept,
    sayStorageNotKept,
} from '../src/lib/components/shell/storageNotice'
import {keepStorage, whenStorageNotKept} from '../src/lib/core/Services/Database/keepStorage'
import {logger} from '../src/lib/stores/LoggerStore.svelte'

const START = 1_800_000_000_000
let persisted = false

beforeEach(() => {
    localStorage.clear()
    logger.clearToasts()
    persisted = false
    Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {persist: async () => persisted, persisted: async () => persisted},
    })
})
afterEach(() => {
    Reflect.deleteProperty(navigator, 'storage')
    vi.restoreAllMocks()
})

describe('the warning that the browser may delete the songs', () => {
    it('is not said as a song is saved, but at the next start, and then every three weeks at most', async () => {
        whenStorageNotKept(rememberStorageNotKept)
        expect(await keepStorage()).toBe(false)
        expect(logger.toasts).toHaveLength(0)

        await sayStorageNotKept(START)
        expect(logger.toasts.map(toast => [toast.type, toast.heading])).toEqual([['warn', 'Keep your songs safe']])
        expect(logger.toasts[0].text).toBe(
            'Your browser may delete your songs when space runs low. Add the app to your home screen or make a backup.'
        )

        logger.clearToasts()
        rememberStorageNotKept()
        await sayStorageNotKept(START + REMINDER_EVERY_MS - 1)
        expect(logger.toasts).toHaveLength(0)
        await sayStorageNotKept(START + REMINDER_EVERY_MS)
        expect(logger.toasts).toHaveLength(1)
    })

    it('is not said when nothing was refused', async () => {
        await sayStorageNotKept(START)
        expect(logger.toasts).toHaveLength(0)
    })

    it('is not said once the browser keeps the songs, as after the App was put on the home screen', async () => {
        rememberStorageNotKept()
        persisted = true
        await sayStorageNotKept(START)
        expect(logger.toasts).toHaveLength(0)
    })
})
