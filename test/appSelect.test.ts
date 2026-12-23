import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import AppSelect, {type AppSelectItem} from '../src/lib/components/inputs/AppSelect.svelte'
import {
    coverWith,
    openOver,
    released,
    type AnchoredLayer,
} from '../src/lib/components/utility/anchoredLayers'
import {appSelects, optionValues, pick, shownValue} from './appSelect'

// THE APP'S SELECT (AppSelect), driven as a person drives it: a press, the keys. jsdom draws no
// boxes, so where the list opens is the browser's to show (the pictures); what is checked here is
// what a press or a key does, and what a screen reader is told.

let target: HTMLDivElement
let mounted: ReturnType<typeof mount>[] = []

function draw<T>(props: {
    value: T
    options: readonly AppSelectItem<T>[]
    onChange?: (value: T) => void
    label?: string
    layout?: 'list' | 'grid'
    placeholder?: string
    disabled?: boolean
}) {
    const onChange = vi.fn(props.onChange ?? (() => {}))
    mounted.push(mount(AppSelect<T>, {
        target,
        props: {label: 'Pick', surface: 'test.select', ...props, onChange},
    }))
    flushSync()
    const select = appSelects(target).at(-1)
    if (select === undefined) throw new Error('no select drawn')
    return {select, onChange}
}

function key(element: Element, name: string, init: KeyboardEventInit = {}) {
    element.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true, ...init}))
    flushSync()
}

function listOf(select: Element): HTMLElement {
    return document.getElementById(select.getAttribute('aria-controls')!)!
}

/** The words of the option the keys are on, as the select points at it. */
function activeOption(select: Element): string | null {
    const id = select.getAttribute('aria-activedescendant')
    return id === null ? null : document.getElementById(id)?.textContent?.trim() ?? null
}

const SPEEDS = [0.5, 1, 1.5, 2].map(value => ({value, label: `x${value}`}))

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    for (const component of mounted) unmount(component)
    mounted = []
    target.remove()
})

describe('AppSelect, closed', () => {
    it('is a combobox named by its label, showing the picked option, its list not drawn', () => {
        const {select} = draw({value: 1, options: SPEEDS, label: 'Speed'})
        expect(select.getAttribute('aria-label')).toBe('Speed')
        expect(select.getAttribute('aria-haspopup')).toBe('listbox')
        expect(select.getAttribute('aria-expanded')).toBe('false')
        expect(shownValue(select)).toBe('x1')
        expect(listOf(select).getAttribute('role')).toBe('listbox')
        expect(listOf(select).querySelectorAll('[role="option"]')).toHaveLength(0)
    })

    it('shows its placeholder while its value is none of the options', () => {
        const {select} = draw({value: '', options: [{value: 'a', label: 'A'}], placeholder: 'Move to folder'})
        expect(shownValue(select)).toBe('Move to folder')
    })

    it('does not open while disabled', () => {
        const {select} = draw({value: 1, options: SPEEDS, disabled: true})
        select.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
        expect(select.getAttribute('aria-expanded')).toBe('false')
    })
})

describe('AppSelect, picked with a pointer', () => {
    it('opens on the picked option, and a pick hands back the value as it was, a number a number', () => {
        const {select, onChange} = draw({value: 1, options: SPEEDS})
        select.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
        expect(select.getAttribute('aria-expanded')).toBe('true')
        const picked = listOf(select).querySelector('[aria-selected="true"]')
        expect(picked?.textContent?.trim()).toBe('x1')
        expect(activeOption(select)).toBe('x1')
        pick(select, '1.5')
        expect(onChange).toHaveBeenCalledWith(1.5)
        expect(select.getAttribute('aria-expanded')).toBe('false')
        expect(select.hasAttribute('aria-activedescendant')).toBe(false)
    })

    it('calls nothing for the option already picked, and closes', () => {
        const {select, onChange} = draw({value: 1, options: SPEEDS})
        pick(select, '1')
        expect(onChange).not.toHaveBeenCalled()
        expect(select.getAttribute('aria-expanded')).toBe('false')
    })

    it('closes on a press beside it, keeping the value', () => {
        const {select, onChange} = draw({value: 1, options: SPEEDS})
        select.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
        document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))
        flushSync()
        expect(select.getAttribute('aria-expanded')).toBe('false')
        expect(onChange).not.toHaveBeenCalled()
    })

    it('leaves one list open at a time', () => {
        const first = draw({value: 1, options: SPEEDS}).select
        const second = draw({value: 2, options: SPEEDS}).select
        first.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
        second.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
        expect(first.getAttribute('aria-expanded')).toBe('false')
        expect(second.getAttribute('aria-expanded')).toBe('true')
    })
})

describe('AppSelect, by keys', () => {
    it('opens with Down on the picked option, moves past a disabled one, picks with Enter', () => {
        const options = [
            {value: 'a', label: 'Alpha'},
            {value: 'b', label: 'Beta', disabled: true},
            {value: 'c', label: 'Gamma'},
        ]
        const {select, onChange} = draw({value: 'a', options})
        key(select, 'ArrowDown')
        expect(select.getAttribute('aria-expanded')).toBe('true')
        expect(activeOption(select)).toBe('Alpha')
        key(select, 'ArrowDown')
        expect(activeOption(select)).toBe('Gamma')
        key(select, 'Enter')
        expect(onChange).toHaveBeenCalledWith('c')
        expect(select.getAttribute('aria-expanded')).toBe('false')
    })

    it('goes to the first and last with Home and End, and finds an option by its first letters', () => {
        const options = ['Lyre', 'Zither', 'Old Zither', 'Ukulele'].map(name => ({value: name, label: name}))
        const {select} = draw({value: 'Lyre', options})
        key(select, 'End')
        expect(activeOption(select)).toBe('Ukulele')
        key(select, 'Home')
        expect(activeOption(select)).toBe('Lyre')
        // Letters typed close together spell one word; after a pause, a letter starts a new one.
        let clock = 10_000
        const now = vi.spyOn(performance, 'now').mockImplementation(() => clock)
        try {
            key(select, 'z')
            expect(activeOption(select)).toBe('Zither')
            clock += 1000
            key(select, 'o')
            key(select, 'l')
            expect(activeOption(select)).toBe('Old Zither')
            clock += 1000
            key(select, 'u')
            expect(activeOption(select)).toBe('Ukulele')
        } finally {
            now.mockRestore()
        }
    })

    it('takes the keys it acts on from the page, and leaves letters to it while closed', () => {
        // The Player and the Composer read keys on the window: a note must not play for a key the
        // select took, and a letter on a closed select still plays one.
        const {select} = draw({value: 1, options: SPEEDS})
        const page = vi.fn()
        window.addEventListener('keydown', page)
        try {
            key(select, 'q')
            expect(select.getAttribute('aria-expanded')).toBe('false')
            expect(page).toHaveBeenCalledTimes(1)
            key(select, 'ArrowDown')
            key(select, 'x')
            expect(page).toHaveBeenCalledTimes(1)
        } finally {
            window.removeEventListener('keydown', page)
        }
    })

    it('picks with Space on its keyup, and opens with it while closed', () => {
        const {select, onChange} = draw({value: 1, options: SPEEDS})
        key(select, ' ')
        select.dispatchEvent(new KeyboardEvent('keyup', {key: ' ', bubbles: true, cancelable: true}))
        flushSync()
        expect(select.getAttribute('aria-expanded')).toBe('true')
        key(select, 'ArrowDown')
        key(select, ' ')
        select.dispatchEvent(new KeyboardEvent('keyup', {key: ' ', bubbles: true, cancelable: true}))
        flushSync()
        expect(onChange).toHaveBeenCalledWith(1.5)
    })
})

describe('AppSelect, its list', () => {
    it('draws groups under their headings, for screen readers too, and the keys pass the headings', () => {
        const options: AppSelectItem<string>[] = [
            {group: 'App presets', options: [{value: 'default', label: 'Default'}]},
            {group: 'Your presets', options: [{value: 'mine', label: 'Mine'}]},
        ]
        const {select} = draw({value: 'default', options})
        key(select, 'ArrowDown')
        const groups = [...listOf(select).querySelectorAll('[role="group"]')]
        expect(groups.map(group => document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent))
            .toEqual(['App presets', 'Your presets'])
        expect(optionValues(select)).toEqual(['default', 'mine'])
        key(select, 'ArrowDown')
        expect(activeOption(select)).toBe('Mine')
    })

    it('in a grid, a wide option takes a row of its own, and Left and Right move one key', () => {
        const options = [
            {value: '', label: 'Use song pitch (C)', wide: true},
            ...['C', 'Db', 'D', 'Eb'].map(pitch => ({value: pitch, label: pitch})),
        ]
        const {select} = draw({value: 'C', options, layout: 'grid'})
        key(select, 'ArrowDown')
        expect(listOf(select).classList.contains('grid')).toBe(true)
        expect(listOf(select).querySelector('.wide')?.textContent?.trim()).toBe('Use song pitch (C)')
        key(select, 'ArrowRight')
        expect(activeOption(select)).toBe('Db')
        key(select, 'ArrowLeft')
        key(select, 'ArrowLeft')
        expect(activeOption(select)).toBe('Use song pitch (C)')
    })
})

describe('one menu or list open at a time (anchoredLayers)', () => {
    function fakeLayer(holds: (node: Node) => boolean = () => false): AnchoredLayer {
        return {close: vi.fn(), holds, element: () => undefined, setCovered: vi.fn()}
    }

    it('closes what was open, but for what holds the control the new one opens from', () => {
        const menuElement = document.createElement('div')
        const row = document.createElement('button')
        menuElement.append(row)
        const elsewhere = document.createElement('button')
        const menu = fakeLayer(node => menuElement.contains(node))
        const list = fakeLayer()
        const other = fakeLayer()
        openOver(menu, document.body)
        openOver(list, row)
        expect(menu.close).not.toHaveBeenCalled()
        openOver(other, elsewhere)
        expect(menu.close).toHaveBeenCalledTimes(1)
        expect(list.close).toHaveBeenCalledTimes(1)
        for (const layer of [menu, list, other]) released(layer)
    })

    it('hides what a dialog opens over until it closes, and keeps it open under a list opened in the dialog', () => {
        const overlay = document.createElement('div')
        const select = document.createElement('button')
        overlay.append(select)
        document.body.append(overlay)
        const menu = fakeLayer()
        const list = fakeLayer()
        openOver(menu, document.body)
        const uncover = coverWith({holds: node => overlay.contains(node), element: () => overlay})
        expect(menu.setCovered).toHaveBeenLastCalledWith(true)
        expect(overlay.hasAttribute('data-top-anchored-layer')).toBe(true)
        openOver(list, select)
        expect(menu.close).not.toHaveBeenCalled()
        expect(list.setCovered).not.toHaveBeenCalled()
        released(list)
        uncover()
        expect(menu.setCovered).toHaveBeenLastCalledWith(false)
        expect(menu.setCovered).toHaveBeenCalledTimes(2)
        expect(overlay.hasAttribute('data-top-anchored-layer')).toBe(false)
        released(menu)
        expect(document.documentElement.classList.contains('anchored-layer-open')).toBe(false)
        overlay.remove()
    })
})

describe('AppSelect under a sticky header', () => {
    // jsdom lays nothing out: the test says where the select is (selectTop, 26 tall), how tall its
    // list is, and where a header held at the top of what it scrolls in ends (headerBottom). The
    // list is measured again on every frame while it is open (nextFrame). What the cut looks like
    // only a real browser shows.
    let selectTop = 0
    let listHeight = 0
    let headerBottom = 50
    let header: HTMLDivElement
    let pending: FrameRequestCallback | null = null
    const innerHeight = window.innerHeight

    beforeEach(() => {
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: 360})
        header = document.createElement('div')
        header.style.position = 'sticky'
        target.before(header)
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            pending = callback
            return 1
        })
        vi.stubGlobal('cancelAnimationFrame', () => {
            pending = null
        })
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            if (this === header) return DOMRect.fromRect({x: 0, y: 0, width: 400, height: headerBottom})
            if (this.classList.contains('app-select-pop')) {
                return DOMRect.fromRect({x: 100, y: selectTop + 26, width: 120, height: listHeight})
            }
            if (this.getAttribute('role') === 'combobox') return DOMRect.fromRect({x: 100, y: selectTop, width: 120, height: 26})
            return DOMRect.fromRect()
        })
        Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
            configurable: true,
            get(this: HTMLElement) {
                return this.classList.contains('app-select-list') ? listHeight : 0
            },
        })
    })

    afterEach(() => {
        header.remove()
        pending = null
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: innerHeight})
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    })

    const nextFrame = () => {
        const callback = pending
        pending = null
        callback?.(0)
        flushSync()
    }
    const open = (select: Element) => {
        select.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
    }
    const isOpen = (select: Element) => select.getAttribute('aria-expanded') === 'true'

    it('opening down, goes on under it with its select, cut off where it ends, and closes once all of it is under', () => {
        const {select} = draw({value: 1, options: SPEEDS})
        selectTop = 100
        listHeight = 120
        open(select)
        expect(listOf(select).style.clipPath).toBe('')
        // The select under the header, and then off the screen: the rest of the list is still seen,
        // cut off at the header's edge (50), 64px down a list that starts at -14.
        selectTop = 30
        nextFrame()
        expect(isOpen(select)).toBe(true)
        selectTop = -40
        nextFrame()
        expect(isOpen(select)).toBe(true)
        expect(listOf(select).style.clipPath).toBe('inset(64px 0px 0px)')
        // All of it under the header (its bottom at 46).
        selectTop = -100
        nextFrame()
        expect(isOpen(select)).toBe(false)
    })

    it('opening up, towards it, stays over it, and closes once its select is under it', () => {
        const {select} = draw({value: 1, options: SPEEDS})
        headerBottom = 260
        selectTop = 300
        listHeight = 200
        open(select)
        expect(isOpen(select)).toBe(true)
        selectTop = 250
        nextFrame()
        expect(isOpen(select)).toBe(true)
        expect(listOf(select).style.clipPath).toBe('')
        // Its bottom (256) above the header's edge.
        selectTop = 230
        nextFrame()
        expect(isOpen(select)).toBe(false)
    })
})
