import {createRawSnippet, flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The page opening (src/lib/components/shell/pageOpening.ts): a page's top-level blocks rise and
// fade in one after the other when it opens, and at no other time. DefaultPage plays it on an
// arrival from another page of the App (a cold load only fades its column), MusicOnly when a whole
// page arrives behind the music switch, and Home not at all: Home keeps its own entry transition
// (`animate-entry`, a CSS animation of the content), played on an arrival from another page of
// the App and not on a cold load.
//
// jsdom has no Web Animations and lays nothing out. So `animate` is stubbed to record what it is
// asked to play, `getAnimations` answers from that record, and every element's box is a 600x40
// strip at the top of the window unless a test gives it another one (`boxes`): enough to say
// which elements are drawn, never how a browser would draw them.

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))
// The rail is fixed over every page and is never one of its blocks; it is not what is tested here.
vi.mock('../src/lib/components/shell/SimpleMenu.svelte', () => ({default: () => {}}))

import {openPage} from '../src/lib/components/shell/pageOpening'
import DefaultPage from '../src/lib/components/shell/DefaultPage.svelte'
import HomePage from '../src/lib/components/shell/HomePage.svelte'
import MusicOnly from '../src/lib/components/music/MusicOnly.svelte'
import {browserHistoryStore} from '$stores/BrowserHistoryStore'
import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'

type Played = {element: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions}

let played: Played[] = []
/** Boxes a test draws an element with; every other element is the default strip. */
let boxes = new WeakMap<Element, {top: number, width: number, height: number}>()
let root: HTMLDivElement
let target: HTMLDivElement
let mounted: ReturnType<typeof mount>[] = []
let cleanups: (() => void)[] = []
let reducedMotion = false
const original = {
    animate: Element.prototype.animate,
    getAnimations: Element.prototype.getAnimations,
    getBoundingClientRect: Element.prototype.getBoundingClientRect,
    matchMedia: window.matchMedia,
    arrivedInApp: browserHistoryStore.hasSettledFirstNavigation,
}

function stubWebAnimations() {
    Element.prototype.animate = function (this: Element, keyframes, options) {
        played.push({element: this, keyframes: keyframes as Keyframe[], options: options as KeyframeAnimationOptions})
        return {} as Animation
    }
    Element.prototype.getAnimations = function (this: Element) {
        return played.filter(play => play.element === this).map(() => ({}) as Animation)
    }
}

function block(tag = 'section', box?: {top?: number, width?: number, height?: number}) {
    const element = document.createElement(tag)
    if (box) boxes.set(element, {top: 0, width: 600, height: 40, ...box})
    return element
}

function open(element: HTMLElement) {
    const close = openPage(element)
    cleanups.push(close)
    return close
}

/** What the opening played, in the order it played it. */
const playedOn = () => played.map(play => play.element)
/** The MutationObserver's records are delivered in a microtask after the change. */
const mutationsDelivered = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const snippet = (html: string) => createRawSnippet(() => ({render: () => html}))

beforeEach(() => {
    played = []
    boxes = new WeakMap()
    reducedMotion = false
    Element.prototype.getBoundingClientRect = function (this: Element) {
        const {top, width, height} = boxes.get(this) ?? {top: 0, width: 600, height: 40}
        return {x: 0, y: top, top, left: 0, width, height, right: width, bottom: top + height, toJSON: () => ({})} as DOMRect
    }
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        const matches = reducedMotion && query.includes('prefers-reduced-motion: reduce')
        return Object.assign(list, {matches, media: query, onchange: null, addListener: () => {}, removeListener: () => {}}) as unknown as MediaQueryList
    }
    root = document.createElement('div')
    target = document.createElement('div')
    document.body.append(root, target)
})

afterEach(() => {
    vi.useRealTimers()
    for (const close of cleanups) close()
    cleanups = []
    for (const part of mounted) unmount(part)
    mounted = []
    root.remove()
    target.remove()
    Element.prototype.animate = original.animate
    Element.prototype.getAnimations = original.getAnimations
    Element.prototype.getBoundingClientRect = original.getBoundingClientRect
    window.matchMedia = original.matchMedia
    browserHistoryStore.hasSettledFirstNavigation = original.arrivedInApp
    music.service = null
})

describe('the page opening, with no Web Animations', () => {
    it('does nothing and throws nothing, opening or closing, and with blocks arriving after', async () => {
        expect(Element.prototype.animate).toBeUndefined()
        root.append(block(), block())
        const close = open(root)
        root.append(block())
        await mutationsDelivered()
        expect(() => close()).not.toThrow()
        expect(root.getAttribute('style')).toBeNull()
        expect([...root.children].every(child => child.getAttribute('style') === null)).toBe(true)
    })
})

describe('the page opening', () => {
    beforeEach(stubWebAnimations)

    it('plays each of the page\'s top-level blocks once, in order, each a moment after the one before', () => {
        const blocks = [block('header'), block(), block(), block('footer')]
        root.append(...blocks)
        open(root)
        expect(playedOn()).toEqual(blocks)
        const delays = played.map(play => Number(play.options.delay))
        expect(delays[0]).toBe(0)
        for (let i = 1; i < delays.length; i++) expect(delays[i]).toBeGreaterThan(delays[i - 1])
    })

    it('opens a long page in under half a second: the delay stops growing, it never shrinks', () => {
        root.append(...Array.from({length: 12}, () => block()))
        open(root)
        expect(played).toHaveLength(12)
        const delays = played.map(play => Number(play.options.delay))
        for (let i = 1; i < delays.length; i++) expect(delays[i]).toBeGreaterThanOrEqual(delays[i - 1])
        for (const play of played) expect(Number(play.options.delay) + Number(play.options.duration)).toBeLessThanOrEqual(500)
    })

    it('rises and fades in, and leaves no transform behind once played', () => {
        root.append(block(), block())
        open(root)
        for (const {keyframes, options} of played) {
            expect(keyframes[0]).toMatchObject({opacity: 0})
            expect(keyframes[0].transform).toMatch(/translateY\(/)
            const last = keyframes[keyframes.length - 1]
            expect(last.opacity).toBe(1)
            expect([undefined, 'none']).toContain(last.transform)
            // Held at its first frame while it waits for its turn, and nothing kept after it.
            expect(options.fill).toBe('backwards')
        }
    })

    it('skips the off-screen heading, fixed and hidden elements and blocks below the window', () => {
        const heading = block('h1', {width: 1, height: 1})
        heading.style.position = 'absolute'
        const fixed = block('nav')
        fixed.style.position = 'fixed'
        const hidden = block()
        hidden.style.display = 'none'
        const below = block('section', {top: window.innerHeight + 10})
        const shown = [block(), block()]
        root.append(heading, shown[0], fixed, hidden, shown[1], below)
        open(root)
        expect(playedOn()).toEqual(shown)
    })

    it('looks through a `display: contents` wrapper and into a page\'s lone root, to the blocks they hold', () => {
        const pageRoot = block('div')
        const wrapper = block('div')
        wrapper.style.display = 'contents'
        const inner = [block(), block(), block()]
        pageRoot.append(...inner)
        wrapper.append(pageRoot)
        root.append(wrapper)
        open(root)
        expect(playedOn()).toEqual(inner)
    })

    it('leaves alone a block that already has an animation of its own', () => {
        const own = block()
        const others = [block(), block()]
        root.append(others[0], own, others[1])
        own.animate([{opacity: 0}, {opacity: 1}], {duration: 200})
        const before = played.length
        open(root)
        expect(playedOn().slice(before)).toEqual(others)
    })

    it('opens a block that arrives while the page is still settling, and only that block', async () => {
        const first = block()
        root.append(first)
        open(root)
        const late = block()
        root.append(late)
        await mutationsDelivered()
        expect(playedOn()).toEqual([first, late])
        // A line drawn inside a block that has opened is part of that block, not a new one.
        first.append(block('p'))
        await mutationsDelivered()
        expect(playedOn()).toEqual([first, late])
    })

    it('does not open again what replaces a placeholder that has opened: it takes the opening up where it is', async () => {
        const placeholder = block('div')
        const shapes = [block('header'), block()]
        placeholder.append(...shapes)
        root.append(placeholder)
        open(root)
        expect(playedOn()).toEqual(shapes)

        // The content arrives at once: it carries on from where the placeholder's opening was.
        const page = block('div')
        const parts = [block('header'), block(), block()]
        page.append(...parts)
        placeholder.replaceWith(page)
        await mutationsDelivered()
        expect(playedOn().slice(2)).toEqual(parts)
        const delays = played.slice(2).map(play => Number(play.options.delay))
        for (const [index, delay] of delays.entries()) expect(delay).toBeLessThanOrEqual(index * 45)
        const now = performance.now()

        // Once the opening is over, what replaces the content is simply there.
        const spy = vi.spyOn(performance, 'now').mockReturnValue(now + 1000)
        const again = [block(), block()]
        page.replaceWith(...again)
        await mutationsDelivered()
        spy.mockRestore()
        expect(again.some(part => played.some(play => play.element === part))).toBe(false)
    })

    it.each([
        ['a key is pressed', () => window.dispatchEvent(new KeyboardEvent('keydown', {key: 'a'}))],
        ['the pointer is pressed', () => window.dispatchEvent(new Event('pointerdown'))],
    ])('plays nothing again once %s', async (_, press) => {
        root.append(block())
        open(root)
        // svelte/events adds a pointer listener a microtask late; a person's press is a later task.
        await mutationsDelivered()
        press()
        root.append(block(), block())
        await mutationsDelivered()
        expect(played).toHaveLength(1)
    })

    it('plays nothing again once its settling window is over', async () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        root.append(block())
        open(root)
        vi.advanceTimersByTime(1500)
        vi.useRealTimers()
        root.append(block())
        await mutationsDelivered()
        expect(played).toHaveLength(1)
    })

    it('plays nothing once it is closed', async () => {
        root.append(block())
        open(root)()
        root.append(block())
        await mutationsDelivered()
        expect(played).toHaveLength(1)
    })

    it('with reduced motion, only fades: nothing moves and nothing waits', () => {
        reducedMotion = true
        root.append(block(), block(), block())
        open(root)
        expect(played).toHaveLength(3)
        for (const {keyframes, options} of played) {
            expect(keyframes.every(frame => frame.transform === undefined)).toBe(true)
            expect(keyframes[0].opacity).toBe(0)
            expect(keyframes[keyframes.length - 1].opacity).toBe(1)
            expect(Number(options.delay ?? 0)).toBe(0)
            expect(options.fill).toBe('backwards')
        }
    })
})

describe('where the page opening is played', () => {
    beforeEach(stubWebAnimations)

    function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
        mounted.push(mount(component, {target, props}))
        flushSync()
    }

    it('a reading page reached from another page of the App opens', () => {
        browserHistoryStore.hasSettledFirstNavigation = true
        show(DefaultPage, {children: snippet('<div><h2>Changelog</h2><p>One</p><p>Two</p></div>')})
        const main = target.querySelector('main.default-content')!
        expect(main.classList.contains('default-content-cold')).toBe(false)
        expect(playedOn()).toEqual([...main.querySelectorAll('h2, p')])
    })

    it('a reading page on a cold load only fades its column, with no Web Animation', () => {
        browserHistoryStore.hasSettledFirstNavigation = false
        show(DefaultPage, {children: snippet('<div><h2>Changelog</h2><p>One</p></div>')})
        expect(target.querySelector('main.default-content')?.classList.contains('default-content-cold')).toBe(true)
        expect(played).toEqual([])
    })

    it('a whole page that arrives behind the music switch opens as it arrives, cold load or not', async () => {
        browserHistoryStore.hasSettledFirstNavigation = false
        music.service = musicAppStandIn({clock: {now: () => Date.now(), after: () => () => {}}, game: 'genshin'}).service
        const load = () => Promise.resolve({default: ((anchor: Comment) => {
            const page = document.createElement('div')
            page.className = 'standing-page'
            page.innerHTML = '<header>Library</header><section>Rows</section>'
            anchor.before(page)
        }) as unknown as Component})
        show(MusicOnly, {load, whole: true})
        await vi.waitFor(() => expect(target.querySelector('.music-only-page .standing-page')).not.toBeNull())
        expect(playedOn()).toEqual([...target.querySelectorAll('.standing-page > *')])
    })

    it.each([
        ['on a cold load, with no entry transition', false],
        ['reached from another page of the App, with its own entry transition', true],
    ])('Home does not play the opening, %s', async (_, arrivedInApp) => {
        browserHistoryStore.hasSettledFirstNavigation = arrivedInApp
        show(HomePage, {})
        await mutationsDelivered()
        expect(target.querySelector('.home-page')?.classList.contains('animate-entry')).toBe(false)
        expect(target.querySelector('.home-page-content')?.classList.contains('animate-entry')).toBe(arrivedInApp)
        const firstScreen = target.querySelector<HTMLElement>('.home-first-screen')!
        expect(firstScreen.querySelector('.home-content')).not.toBeNull()
        expect(played).toEqual([])
        // Its blocks are drawn: the opening, were it attached, would have played on them.
        open(firstScreen)
        expect(played.length).toBeGreaterThan(0)
    })

    it('opens the content inside a reading veil without animating the veil or its ancestors', () => {
        browserHistoryStore.hasSettledFirstNavigation = true
        show(DefaultPage, {
            children: snippet('<div><header>Title</header><article><div class="reading-veil"><p>Text</p></div></article></div>'),
        })

        expect(played.map(({element}) => element.tagName)).toEqual(['HEADER', 'P'])
    })

    it('opens the same page in a browser whose selectors have no `:has()`', () => {
        // Chrome before 105, Safari before 15.4, Firefox before 121. Thrown here, the error page threw it
        // again as it opened, and the tab stopped answering.
        const asked = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
            if (selector.includes(':has(')) throw new DOMException(`'${selector}' is not a valid selector.`, 'SyntaxError')
            return this.closest(selector) === this
        })
        try {
            browserHistoryStore.hasSettledFirstNavigation = true
            show(DefaultPage, {
                children: snippet('<div><header>Title</header><article><div class="reading-veil"><p>Text</p></div></article></div>'),
            })
            expect(played.map(({element}) => element.tagName)).toEqual(['HEADER', 'P'])
        } finally {
            asked.mockRestore()
        }
    })
})
