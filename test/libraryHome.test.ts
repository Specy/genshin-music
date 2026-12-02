import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

// Home's card for the Song Library (the owner's choice 1): wide and short under the two big cards,
// marked "New!" until the library is first opened, and there only while the music switch is on.
// What the card and the library load is tracked: with the switch off none of it is.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/library/LibraryHomeCard.svelte', track('LibraryHomeCard'))
vi.mock('../src/lib/components/music/library/LibraryPage.svelte', track('LibraryPage'))
vi.mock('../src/lib/music/library/download', track('download'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: ''}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))

import HomeContent from '../src/lib/components/shell/HomeContent.svelte'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {setPageVisited} from '../src/lib/stores/PageVisitStore.svelte'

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
        music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
        showHome()
        await vi.waitFor(() => expect(target.querySelector('.library-home-card')).not.toBeNull())
        const card = target.querySelector('.library-home-card')
        // Placed right after the two big cards, before the middle-sized ones.
        expect(card?.previousElementSibling?.classList.contains('home-content')).toBe(true)
        expect(card?.getAttribute('href')).toBe('/library')
        expect(card?.textContent).toContain('Song Library')
        expect(card?.textContent).toContain('Find songs other people made, listen to them and download them.')
        expect(card?.classList.contains('non-visited')).toBe(true)
        expect(card instanceof HTMLElement && card.style.getPropertyValue('--new-text').trim()).toBe('"New!"')
        setPageVisited('library')
        flushSync()
        expect(card?.classList.contains('non-visited')).toBe(false)
        // The card alone: nothing of the library's page comes with it.
        expect(loaded).toEqual(new Set(['LibraryHomeCard']))
    })
})
