import {readFileSync} from 'node:fs'
import {createRawSnippet, flushSync, mount, unmount, type Component} from 'svelte'
import {compile} from 'svelte/compiler'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The reading pages' shell (src/lib/components/shell/DefaultPage.svelte) and what it draws: the
// in-theme background (src/lib/components/theme/ReadingBackground.svelte), which gives way to a
// theme's own background image for the page (HANDOFF.md, section 5) and on Home leaves that image
// to Home, the column and its options, and the glass card (src/lib/components/layout/Card.svelte).
//
// jsdom gets none of a component's CSS unless the component injects it, and ReadingBackground does
// not: its own rules are compiled here, with the scoping class it was mounted with, so that
// getComputedStyle reads them.

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/changelog'), state: {}, status: 200}}))
// Home's rail and content are not what is tested here: only the background it draws.
vi.mock('../src/lib/components/shell/SimpleMenu.svelte', () => ({default: () => {}}))
vi.mock('../src/lib/components/shell/HomeContent.svelte', () => ({default: () => {}}))
vi.mock('../src/lib/components/shell/HomeAbout.svelte', () => ({default: () => {}}))

import DefaultPage from '../src/lib/components/shell/DefaultPage.svelte'
import HomePage from '../src/lib/components/shell/HomePage.svelte'
import ReadingBackground from '../src/lib/components/theme/ReadingBackground.svelte'
import Card from '../src/lib/components/layout/Card.svelte'
import {ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount>[] = []
/** The theme's own background images as they were before the test, put back after it. */
let images: {main: string, composer: string}
/** ReadingBackground's own rules, once a test has asked for them. */
let ownStyles: HTMLStyleElement | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted.push(mount(component, {target, props}))
    flushSync()
}

/** A snippet of one element, as a page passes its own content in. */
const snippet = (html: string) => createRawSnippet(() => ({render: () => html}))
/** The page's own menu, standing in for the rail. */
const menu = snippet('<nav class="test-menu"></nav>')
const one = <E extends Element = HTMLElement>(selector: string): E => {
    const found = target.querySelector<E>(selector)
    if (found === null) throw new Error(`no ${selector} in: ${target.innerHTML}`)
    return found
}

/** Puts ReadingBackground's own rules in the document, scoped with the class `drawn` carries. */
function withOwnStyles(drawn: Element) {
    const scope = [...drawn.classList].find(name => name.startsWith('svelte-'))
    if (scope === undefined) throw new Error(`no scoping class on: ${drawn.outerHTML}`)
    const path = 'src/lib/components/theme/ReadingBackground.svelte'
    const {css} = compile(readFileSync(path, 'utf8'), {filename: path, cssHash: () => scope})
    ownStyles = document.createElement('style')
    ownStyles.textContent = css?.code ?? ''
    document.head.append(ownStyles)
}

/** The veil HomePage lays over the theme's image, in the page's colour: from --background, which the first paint's theme copy sets too. */
const veil = () => 'color-mix(in srgb, var(--background) 90%, transparent)'

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    images = {main: ThemeProvider.getOther('backgroundImageMain'), composer: ThemeProvider.getOther('backgroundImageComposer')}
    ThemeProvider.setOther('backgroundImageMain', '')
    ThemeProvider.setOther('backgroundImageComposer', '')
})

afterEach(() => {
    for (const part of mounted) unmount(part)
    mounted = []
    target.remove()
    ownStyles?.remove()
    ownStyles = null
    ThemeProvider.setOther('backgroundImageMain', images.main)
    ThemeProvider.setOther('backgroundImageComposer', images.composer)
})

describe('the reading pages\' background', () => {
    it('is drawn first on a page, under everything, and a screen reader hears none of it', () => {
        show(DefaultPage, {menu, children: snippet('<p>Changelog</p>')})
        const background = one('.default-page > .reading-background')
        expect(one('.default-page').firstElementChild).toBe(background)
        expect(background.getAttribute('aria-hidden')).toBe('true')
        // The glow and the pattern's four tiles.
        expect(background.querySelectorAll('.reading-background-glow, .reading-background-tile')).toHaveLength(5)
        expect(target.querySelector('.reading-background-image')).toBeNull()
    })

    it('holds its four tiles in a layer of their own, which scrolls with the page rather than being fixed to the window', () => {
        show(DefaultPage, {menu, children: snippet('<p>Changelog</p>')})
        const tiles = one('.reading-background > .reading-background-tiles')
        withOwnStyles(tiles)
        // One tile for each colour of the pattern: the lines and the notes' sparkles in the page's
        // text colour, the notes in the icon colour and in the accent.
        expect(tiles.children).toHaveLength(4)
        expect(tiles.querySelectorAll(':scope > .reading-background-tile')).toHaveLength(4)
        expect(tiles.querySelectorAll(':scope > .reading-background-notes-icon')).toHaveLength(1)
        expect(tiles.querySelectorAll(':scope > .reading-background-notes-accent')).toHaveLength(1)
        // The glow is not part of the tiles' layer.
        expect(tiles.querySelector('.reading-background-glow')).toBeNull()
        expect(getComputedStyle(tiles).position).toBe('absolute')
        expect(getComputedStyle(one('.reading-background')).position).toBe('absolute')
    })

    it('on a reading page, gives way to the theme\'s own background image: drawn over the whole window under a veil of the page\'s colour, and the pattern back when the image is taken away', () => {
        ThemeProvider.setOther('backgroundImageMain', 'https://example.com/rain.png')
        show(DefaultPage, {menu, children: snippet('<p>Changelog</p>')})
        expect(target.querySelector('.reading-background')).toBeNull()
        const image = one('.default-page > .reading-background-image')
        expect(one('.default-page').firstElementChild).toBe(image)
        expect(image.getAttribute('aria-hidden')).toBe('true')
        expect(image.style.backgroundImage).toBe(`linear-gradient(${veil()}, ${veil()}), url("https://example.com/rain.png")`)
        withOwnStyles(image)
        // Covering the window and staying put while the page scrolls, as on Home.
        expect(getComputedStyle(image).position).toBe('fixed')
        expect(target.querySelector('main p')).not.toBeNull()

        ThemeProvider.setOther('backgroundImageMain', '')
        flushSync()
        expect(target.querySelector('.reading-background-image')).toBeNull()
        expect(target.querySelectorAll('.reading-background .reading-background-tiles > .reading-background-tile')).toHaveLength(4)
    })

    it('without `image`, draws nothing when the theme has its own image: the page draws that image itself', () => {
        ThemeProvider.setOther('backgroundImageMain', 'https://example.com/rain.png')
        show(ReadingBackground, {})
        expect(target.querySelector('.reading-background, .reading-background-image')).toBeNull()
    })

    it('reads the image of its own page: the composer\'s image is drawn on a composer\'s background, not on the others\'', () => {
        ThemeProvider.setOther('backgroundImageComposer', 'https://example.com/rain.png')
        show(ReadingBackground, {page: 'Composer', image: true})
        show(ReadingBackground, {image: true})
        expect(target.querySelectorAll('.reading-background')).toHaveLength(1)
        expect(target.querySelectorAll('.reading-background-image')).toHaveLength(1)
        expect(target.firstElementChild?.classList.contains('reading-background-image')).toBe(true)
    })

    it('on Home, is the pattern as before, and leaves a theme\'s image to Home', () => {
        show(HomePage, {})
        expect(target.querySelectorAll('.home-page-body > .reading-background .reading-background-tile')).toHaveLength(4)
        const home = mounted.pop()
        if (home !== undefined) unmount(home)

        ThemeProvider.setOther('backgroundImageMain', 'https://example.com/rain.png')
        show(HomePage, {})
        one('.home-page-body')
        expect(target.querySelector('.reading-background, .reading-background-image')).toBeNull()
    })
})

describe('the reading page\'s column', () => {
    it('is the wide column, with the rail\'s room on the left when the page has a menu', () => {
        show(DefaultPage, {menu, children: snippet('<p></p>')})
        const page = one('.default-page')
        expect(page.style.getPropertyValue('--page-rail')).toBe('var(--menu-size)')
        expect(page.classList.contains('default-page-floating-bar')).toBe(false)
        const main = one('main.default-content')
        expect(main.classList.contains('default-content-column')).toBe(true)
        expect(main.classList.contains('default-content-narrow')).toBe(false)
        expect(target.querySelector('nav.test-menu')).not.toBeNull()
    })

    it('has no rail\'s room on a page with no menu', () => {
        show(DefaultPage, {excludeMenu: true, children: snippet('<p></p>')})
        expect(one('.default-page').style.getPropertyValue('--page-rail')).toBe('0rem')
    })

    it('`narrow` is the narrower column of a form read top to bottom', () => {
        show(DefaultPage, {menu, narrow: true, children: snippet('<p></p>')})
        const main = one('main.default-content')
        expect(main.classList.contains('default-content-column')).toBe(true)
        expect(main.classList.contains('default-content-narrow')).toBe(true)
    })

    it('a page laid out edge to edge has no column, narrow or not', () => {
        show(DefaultPage, {menu, cropped: false, narrow: true, children: snippet('<p></p>')})
        const main = one('main.default-content')
        expect(main.classList.contains('default-content-column')).toBe(false)
        expect(main.classList.contains('default-content-narrow')).toBe(false)
    })

    it('`floatingBarRoom` keeps room at the end of the page for a bar held over its bottom', () => {
        show(DefaultPage, {menu, floatingBarRoom: true, children: snippet('<p></p>')})
        expect(one('.default-page').classList.contains('default-page-floating-bar')).toBe(true)
    })
})

describe('the glass card', () => {
    it('is see-through: the glass utility in the place of the theme\'s fill, rounded as a panel', () => {
        show(Card, {glass: true, background: 'primary', class: 'own', children: snippet('<p>Inside</p>')})
        const card = one('.own')
        expect(card.classList.contains('glass')).toBe(true)
        expect(card.style.background).toBe('')
        expect(card.style.color).toBe('')
        expect(card.style.borderRadius).toBe('var(--radius-panel)')
        expect(card.textContent).toBe('Inside')
    })

    it('keeps a radius it is given', () => {
        show(Card, {glass: true, radius: '0.5rem', class: 'own', children: snippet('<p></p>')})
        expect(one('.own').style.borderRadius).toBe('0.5rem')
    })

    it('without glass, is the theme\'s fill and its text colour, as before', () => {
        show(Card, {background: 'primary', class: 'own', children: snippet('<p></p>')})
        const card = one('.own')
        expect(card.classList.contains('glass')).toBe(false)
        expect(card.style.background).toBe('var(--primary)')
        expect(card.style.color).toBe('var(--primary-text)')
        expect(card.style.borderRadius).toBe('0.6rem')
    })
})
