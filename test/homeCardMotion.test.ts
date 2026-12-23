import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// Home's Player and Composer cards draw the theme's backgrounds, so under the Snow theme they show
// its still while the OS asks for less motion, like the page behind them (AppBackground).

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))

import HomeContent from '../src/lib/components/shell/HomeContent.svelte'
import {ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'
import {Snow_Theme, Snow_Theme_Still} from '../src/lib/core/theme/themeImages'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let reducedMotion = false
let lists: EventTarget[] = []
const original = {
    matchMedia: window.matchMedia,
    main: ThemeProvider.getOther('backgroundImageMain'),
    composer: ThemeProvider.getOther('backgroundImageComposer'),
}

function setReducedMotion(reduce: boolean) {
    reducedMotion = reduce
    for (const list of lists) list.dispatchEvent(new Event('change'))
    flushSync()
}

/** The background each card draws, Composer's first: Home renders it ahead of the Player's. */
function cardBackgrounds(): string[] {
    return [...target.querySelectorAll<HTMLElement>('.home-content-background [style*="background-image"]')]
        .map((element) => element.style.backgroundImage)
}

beforeEach(() => {
    reducedMotion = false
    lists = []
    window.matchMedia = (query: string) => {
        const list = Object.assign(new EventTarget(), {media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
        Object.defineProperty(list, 'matches', {get: () => reducedMotion && query.includes('prefers-reduced-motion: reduce')})
        lists.push(list)
        return list as unknown as MediaQueryList
    }
    localStorage.clear()
    target = document.createElement('div')
    document.body.append(target)
    ThemeProvider.setOther('backgroundImageMain', Snow_Theme)
    ThemeProvider.setOther('backgroundImageComposer', Snow_Theme)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    window.matchMedia = original.matchMedia
    ThemeProvider.setOther('backgroundImageMain', original.main)
    ThemeProvider.setOther('backgroundImageComposer', original.composer)
})

describe("Home's Player and Composer cards under the Snow theme", () => {
    it('draw the GIF, and the still while the OS asks for less motion', () => {
        mounted = mount(HomeContent, {target, props: {}})
        flushSync()
        const backgrounds = cardBackgrounds()
        expect(backgrounds).toHaveLength(2)
        for (const background of backgrounds) {
            expect(background).toContain(Snow_Theme)
            expect(background).not.toContain(Snow_Theme_Still)
        }
        setReducedMotion(true)
        for (const background of cardBackgrounds()) expect(background).toContain(Snow_Theme_Still)
        setReducedMotion(false)
        for (const background of cardBackgrounds()) expect(background).not.toContain(Snow_Theme_Still)
    })
})
