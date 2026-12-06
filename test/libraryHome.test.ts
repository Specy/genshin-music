import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// Home's card for the Song Library (the owner's choice 1): wide and short under the two big cards,
// marked "New!" until the library is first opened, and there only while the music switch is on.
// The card is plain markup, a link; what the library's page loads is tracked: none of it comes
// with the card, with the switch off or on.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/library/LibraryPage.svelte', track('LibraryPage'))
vi.mock('../src/lib/music/library/download', track('download'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))

import HomeContent from '../src/lib/components/shell/HomeContent.svelte'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {setPageVisited} from '../src/lib/stores/PageVisitStore.svelte'
import {APP_NAME} from '$core/legacyConfig'
import {
    GOOGLE_ANALYTICS_CONSENT_KEY,
    watchGoogleAnalyticsConsent
} from '../src/lib/telemetry/googleAnalyticsConsent.svelte'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

function showHome() {
    mounted = mount(HomeContent, {target, props: {}})
    flushSync()
}

beforeEach(async () => {
    // jsdom has no media queries; Home asks one whether the App runs installed.
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    localStorage.clear()
    target = document.createElement('div')
    document.body.append(target)
    expect(await startMusic()).toBe(false)
    expect(music.on).toBe(false)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    music.service = null
})

describe('the Song Library on Home', () => {
    it('is not there with the switch off, and nothing of it is loaded', () => {
        showHome()
        expect(target.querySelector('.home-content')).not.toBeNull()
        expect(target.querySelector('.library-home-card')).toBeNull()
        expect(target.textContent).not.toContain('Song Library')
        expect(loaded).toEqual(new Set())
    })

    it('is a card under the two big ones once the switch is on, marked "New!" until the library is opened', async () => {
        // Someone who has opened the App before: on a first visit nothing is new (PageVisitStore).
        localStorage.setItem(`${APP_NAME}_Visited`, 'true')
        music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
        showHome()
        await vi.waitFor(() => expect(target.querySelector('.library-home-card')).not.toBeNull())
        const card = target.querySelector('.library-home-card')
        // Placed right after the two big cards, before the middle-sized ones.
        expect(card?.previousElementSibling?.classList.contains('home-content')).toBe(true)
        expect(card?.getAttribute('href')).toBe('/library')
        expect(card?.textContent).toContain('Song Library')
        expect(card?.textContent).toContain('Find, listen to and download songs from other players.')
        expect(card?.classList.contains('non-visited')).toBe(true)
        expect(card instanceof HTMLElement && card.style.getPropertyValue('--new-text').trim()).toBe('"New!"')
        setPageVisited('library')
        flushSync()
        expect(card?.classList.contains('non-visited')).toBe(false)
        // Nothing of the library's page comes with the card.
        expect(loaded).toEqual(new Set())
    })
})

describe('usage analytics in the welcome screen', () => {
    let stopWatching: () => void

    beforeEach(() => {
        stopWatching = watchGoogleAnalyticsConsent(() => {})
    })

    afterEach(() => {
        stopWatching()
    })

    it('shows the new welcome to a returning visitor and keeps analytics off on Continue', async () => {
        localStorage.setItem(APP_NAME + '_Visited', 'true')
        showHome()
        const choice = target.querySelector<HTMLInputElement>('.home-analytics input')
        expect(choice?.checked).toBe(true)
        expect(target.querySelector('.home-analytics')?.textContent).toContain('Google Analytics')
        expect(localStorage.getItem(GOOGLE_ANALYTICS_CONSENT_KEY)).toBeNull()

        target.querySelector<HTMLButtonElement>('.home-welcome-button:not(.home-welcome-allow)')?.click()
        flushSync()
        expect(target.querySelector('.home-analytics')).toBeNull()
        expect(target.querySelector('.home-privacy-link')?.getAttribute('href')).toBe('/privacy')
        expect(JSON.parse(localStorage.getItem(GOOGLE_ANALYTICS_CONSENT_KEY) ?? 'null')).toMatchObject({
            allowed: false
        })

        if (mounted !== null) await unmount(mounted)
        showHome()
        expect(target.querySelector('.home-analytics')).toBeNull()
    })

    it('stores consent only after Allow and continue', () => {
        showHome()
        const choice = target.querySelector<HTMLInputElement>('.home-analytics input')
        const allow = target.querySelector<HTMLButtonElement>('.home-welcome-allow')
        expect(choice?.checked).toBe(true)

        choice?.click()
        flushSync()
        expect(allow?.disabled).toBe(true)
        choice?.click()
        flushSync()
        expect(allow?.disabled).toBe(false)
        expect(localStorage.getItem(GOOGLE_ANALYTICS_CONSENT_KEY)).toBeNull()

        allow?.click()
        flushSync()
        expect(JSON.parse(localStorage.getItem(GOOGLE_ANALYTICS_CONSENT_KEY) ?? 'null')).toMatchObject({
            allowed: true
        })
    })
})
