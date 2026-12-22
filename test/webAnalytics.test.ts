import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {countedHost, countVisit, stopWebAnalytics} from '../src/lib/telemetry/webAnalytics'
import {usageCounts} from '../src/lib/telemetry/usageCounts.svelte'

// Cloudflare Web Analytics (ADR-0022): when the App loads its script, and when it must not.

const HOME = '/'
const SHARED = '/[shared=shared]/[id]/[[slug]]'
const scripts = () => [...document.querySelectorAll<HTMLScriptElement>('script[data-cf-beacon]')]
const reload = vi.fn()

function at(hostname: string) {
    vi.stubGlobal('location', {hostname, reload})
}

beforeEach(() => {
    reload.mockClear()
    at('sky-music.specy.app')
    usageCounts.set(true)
})

afterEach(() => {
    for (const script of scripts()) script.remove()
    usageCounts.set(true)
    vi.unstubAllGlobals()
})

describe('loading Cloudflare Web Analytics', () => {
    it('loads it once, however many pages are opened', () => {
        countVisit(HOME)
        countVisit('/player')
        expect(scripts()).toHaveLength(1)
        expect(scripts()[0].src).toBe('https://static.cloudflareinsights.com/beacon.min.js')
        expect(JSON.parse(scripts()[0].dataset.cfBeacon ?? '')).toEqual({token: expect.stringMatching(/^[0-9a-f]{32}$/)})
    })

    it('does not load it once the person turned the counts off', () => {
        usageCounts.set(false)
        countVisit(HOME)
        expect(scripts()).toEqual([])
    })

    it('does not load it on a shared page, and does after the person leaves it', () => {
        countVisit(SHARED)
        expect(scripts()).toEqual([])
        countVisit(HOME)
        expect(scripts()).toHaveLength(1)
    })

    it('adds none beside the one Cloudflare put in the page', () => {
        const automatic = document.createElement('script')
        automatic.dataset.cfBeacon = '{}'
        document.head.append(automatic)
        countVisit(HOME)
        expect(scripts()).toEqual([automatic])
    })

    it("counts only the Apps' own addresses", () => {
        for (const host of ['specy.app', 'genshin-music.specy.app', 'beta.sky-music.specy.app']) expect(countedHost(host)).toBe(true)
        for (const host of ['localhost', 'specy.github.io', 'notspecy.app', 'specy.app.example', 'sky-music.workers.dev']) expect(countedHost(host)).toBe(false)
        at('localhost')
        countVisit(HOME)
        expect(scripts()).toEqual([])
    })
})

describe('turning the counts off on the privacy page', () => {
    it('starts the page again when the script is in it', () => {
        countVisit(HOME)
        usageCounts.set(false)
        stopWebAnalytics()
        expect(reload).toHaveBeenCalledTimes(1)
    })

    it('leaves a page without the script alone', () => {
        usageCounts.set(false)
        stopWebAnalytics()
        expect(reload).not.toHaveBeenCalled()
    })
})
