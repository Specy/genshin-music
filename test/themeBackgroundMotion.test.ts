import {createRawSnippet, flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import AppBackground from '../src/lib/components/theme/AppBackground.svelte'
import ReadingBackground from '../src/lib/components/theme/ReadingBackground.svelte'
import ThemeVars from '../src/lib/components/theme/ThemeVars.svelte'
import {removeThemeCopy, themeCopyKey} from '../src/lib/components/theme/themeCopy'
import {ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'
import {Snow_Theme, Snow_Theme_Still} from '../src/lib/core/theme/themeImages'
import {APP_NAME} from '../src/lib/core/legacyConfig'

// The Snow theme's animated background (src/lib/core/theme/themeImages.ts) where the OS asks for
// less motion: Home's and the full-screen pages' background (AppBackground), the reading pages'
// (ReadingBackground) and the first paint's copy of the theme (ThemeVars) draw its still instead,
// and the drawn backgrounds follow the setting as it changes.

let target: HTMLDivElement
let mounted: ReturnType<typeof mount>[] = []
let reducedMotion = false
/** The `change` listeners of the media query lists handed out, to tell them the setting changed. */
let lists: EventTarget[] = []
const original = {
    matchMedia: window.matchMedia,
    main: ThemeProvider.getOther('backgroundImageMain'),
    composer: ThemeProvider.getOther('backgroundImageComposer'),
}

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted.push(mount(component, {target, props}))
    flushSync()
}

function setReducedMotion(reduce: boolean) {
    reducedMotion = reduce
    for (const list of lists) list.dispatchEvent(new Event('change'))
    flushSync()
}

const children = createRawSnippet(() => ({render: () => '<span>page</span>'}))

beforeEach(() => {
    reducedMotion = false
    lists = []
    window.matchMedia = (query: string) => {
        const list = Object.assign(new EventTarget(), {media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
        Object.defineProperty(list, 'matches', {get: () => reducedMotion && query.includes('prefers-reduced-motion: reduce')})
        lists.push(list)
        return list as unknown as MediaQueryList
    }
    target = document.createElement('div')
    document.body.append(target)
    ThemeProvider.setOther('backgroundImageMain', Snow_Theme)
    ThemeProvider.setOther('backgroundImageComposer', Snow_Theme)
})

afterEach(() => {
    for (const part of mounted) unmount(part)
    mounted = []
    target.remove()
    window.matchMedia = original.matchMedia
    ThemeProvider.setOther('backgroundImageMain', original.main)
    ThemeProvider.setOther('backgroundImageComposer', original.composer)
    ThemeProvider.loaded = false
    localStorage.clear()
    removeThemeCopy(document)
})

describe('the Snow background', () => {
    it('on Home and the full-screen pages, is the GIF, and the still while the OS asks for less motion', () => {
        show(AppBackground, {page: 'Main', children})
        const background = () => target.querySelector<HTMLElement>('.bg-image')?.style.backgroundImage ?? ''
        expect(background()).toContain(Snow_Theme)
        expect(background()).not.toContain(Snow_Theme_Still)
        setReducedMotion(true)
        expect(background()).toContain(Snow_Theme_Still)
        setReducedMotion(false)
        expect(background()).not.toContain(Snow_Theme_Still)
    })

    it('on a reading page, is the GIF, and the still while the OS asks for less motion', () => {
        show(ReadingBackground, {page: 'Composer', image: true})
        const background = () => target.querySelector<HTMLElement>('.reading-background-image')?.style.backgroundImage ?? ''
        expect(background()).toContain(Snow_Theme)
        expect(background()).not.toContain(Snow_Theme_Still)
        setReducedMotion(true)
        expect(background()).toContain(Snow_Theme_Still)
    })

    it('is kept for the next first paint as the still on a device that asks for less motion', () => {
        reducedMotion = true
        show(ThemeVars, {children})
        ThemeProvider.loaded = true
        flushSync()
        const kept = JSON.parse(localStorage.getItem(themeCopyKey(APP_NAME)) ?? 'null')
        expect(kept.css).toContain(JSON.stringify(Snow_Theme_Still))
        expect(kept.css).not.toContain(JSON.stringify(Snow_Theme))
    })

    it('is kept as the GIF on a device that does not', () => {
        show(ThemeVars, {children})
        ThemeProvider.loaded = true
        flushSync()
        const kept = JSON.parse(localStorage.getItem(themeCopyKey(APP_NAME)) ?? 'null')
        expect(kept.css).toContain(JSON.stringify(Snow_Theme))
    })
})
