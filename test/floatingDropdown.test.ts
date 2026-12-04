import {createRawSnippet, flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import FloatingDropdown from '../src/lib/components/utility/FloatingDropdown.svelte'
import FaEllipsisH from '../src/lib/components/icons/FaEllipsisH.svelte'

type Mounted = ReturnType<typeof mount>

// One mounted dropdown plus the handles a test needs to drive and inspect it.
type Row = {
    target: HTMLDivElement
    component: Mounted
    onClose: ReturnType<typeof vi.fn>
}

describe('FloatingDropdown single-open rule', () => {
    let rows: Row[]

    function mountRow(options?: {ignoreClickOutside?: boolean}): Row {
        const target = document.createElement('div')
        document.body.append(target)
        const onClose = vi.fn()
        const component = mount(FloatingDropdown, {
            target,
            props: {
                Icon: FaEllipsisH,
                onClose,
                ignoreClickOutside: options?.ignoreClickOutside ?? false,
                children: createRawSnippet(() => ({render: () => '<span>row menu</span>'})),
            },
        })
        flushSync()
        const row = {target, component, onClose}
        rows.push(row)
        return row
    }

    function toggleOf(row: Row): HTMLElement {
        const button = row.target.querySelector<HTMLElement>('button.song-button')
        if (!button) throw new Error('dropdown toggle button was not rendered')
        return button
    }

    function isOpen(row: Row): boolean {
        return row.target.querySelector('.floating-dropdown-active') !== null
    }

    function click(element: HTMLElement) {
        element.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
    }

    // Drops the row from `rows` too, so the afterEach sweep can't unmount it twice.
    function destroy(row: Row) {
        rows = rows.filter(other => other !== row)
        unmount(row.component)
        row.target.remove()
        flushSync()
    }

    beforeEach(() => {
        rows = []
    })

    afterEach(() => {
        for (const row of rows) {
            unmount(row.component)
            row.target.remove()
        }
        rows = []
    })

    it('closes the previously open dropdown, firing its onClose, when another opens', () => {
        const a = mountRow()
        const b = mountRow()

        click(toggleOf(a))
        expect(isOpen(a)).toBe(true)

        click(toggleOf(b))

        expect(isOpen(a)).toBe(false)
        expect(a.onClose).toHaveBeenCalledTimes(1)
        expect(isOpen(b)).toBe(true)
        expect(b.onClose).not.toHaveBeenCalled()
    })

    it('supersedes a dropdown that is ignoring click-outside, e.g. mid-rename', () => {
        // The rename flow sets `ignoreClickOutside`; another dropdown opening is not
        // a click-outside, so the single-open rule closes it anyway - and `onClose`
        // must still run, or the row stays stuck in rename mode with its menu closed.
        const a = mountRow({ignoreClickOutside: true})
        const b = mountRow()

        click(toggleOf(a))
        click(toggleOf(b))

        expect(isOpen(a)).toBe(false)
        expect(a.onClose).toHaveBeenCalledTimes(1)
    })

    it('deregisters on toggle-close, so reopening does not close an unrelated dropdown', () => {
        const a = mountRow()
        const b = mountRow()

        click(toggleOf(a))
        click(toggleOf(a))
        expect(isOpen(a)).toBe(false)
        expect(a.onClose).toHaveBeenCalledTimes(1)

        click(toggleOf(b))

        expect(isOpen(b)).toBe(true)
        // Already closed: superseding must not fire a second onClose on a closed row.
        expect(a.onClose).toHaveBeenCalledTimes(1)
    })

    it('releases the token when an open dropdown is destroyed', () => {
        const a = mountRow()
        const b = mountRow()

        click(toggleOf(a))
        destroy(a)

        click(toggleOf(b))

        expect(isOpen(b)).toBe(true)
        // A stale token would have called close() on the destroyed instance.
        expect(a.onClose).not.toHaveBeenCalled()
    })
})

describe('FloatingDropdown bounded by the screen', () => {
    // jsdom lays nothing out: each test says where the menu's button ends (menuTop, where the menu
    // starts below it) and how tall its rows are. What the bound looks like, and that every row can
    // be reached by scrolling inside it, only a real browser shows: the pictures at 800x360 do, for a
    // row at the top, in the middle and at the bottom of a Songs panel.
    let menuTop = 0
    let menuHeight = 0
    let target: HTMLDivElement
    let component: ReturnType<typeof mount> | null = null
    const innerHeight = window.innerHeight
    let sizeChanged: (() => void) | null = null

    beforeEach(() => {
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: 360})
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            return this.classList.contains('floating-dropdown') ? DOMRect.fromRect({x: 0, y: menuTop, width: 40, height: 0}) : DOMRect.fromRect()
        })
        // The menu's size as it changes (its rows load after it opens), as a browser tells it.
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback: () => void) { sizeChanged = callback }
            observe() {}
            disconnect() { sizeChanged = null }
        })
        Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
            configurable: true,
            get(this: HTMLElement) {
                return this.closest('.floating-dropdown-active') === null ? 0 : menuHeight
            },
        })
        target = document.createElement('div')
        document.body.append(target)
        component = mount(FloatingDropdown, {
            target,
            props: {Icon: FaEllipsisH, children: createRawSnippet(() => ({render: () => '<span>rows</span>'}))},
        })
        flushSync()
    })

    afterEach(() => {
        if (component !== null) unmount(component)
        component = null
        target.remove()
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: innerHeight})
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    })

    const toggle = () => {
        target.querySelector<HTMLElement>('button.song-button')?.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
    }
    const menu = () => {
        const found = target.querySelector<HTMLElement>('.floating-dropdown-children')
        if (found === null) throw new Error('no menu')
        return found
    }
    const opensUp = () => menu().style.transform.includes('translateY')

    it('changes nothing for a menu that fits below its button, or above it', () => {
        menuTop = 40
        menuHeight = 200
        toggle()
        expect(menu().style.maxHeight).toBe('')
        expect(menu().classList.contains('floating-dropdown-bounded')).toBe(false)
        expect(opensUp()).toBe(false)
        toggle()

        menuTop = 300
        toggle()
        expect(menu().style.maxHeight).toBe('')
        expect(opensUp()).toBe(true)
    })

    it('a menu taller than the room on either side opens on the side with more room, as tall as it, scrolling inside', () => {
        menuTop = 100
        menuHeight = 500
        toggle()
        // Below: the screen's 360 less the 100 above the menu and 8 of margin.
        expect(menu().style.maxHeight).toBe('252px')
        expect(menu().classList.contains('floating-dropdown-bounded')).toBe(true)
        expect(opensUp()).toBe(false)
        toggle()
        expect(menu().style.maxHeight).toBe('')

        menuTop = 280
        toggle()
        // Above: the 280 above it, less the 2rem the menu keeps from its button and 8 of margin.
        expect(menu().style.maxHeight).toBe('240px')
        expect(opensUp()).toBe(true)
        toggle()

        // Once it fits again, nothing of the bound is left.
        menuHeight = 120
        menuTop = 40
        toggle()
        expect(menu().style.maxHeight).toBe('')
        expect(menu().classList.contains('floating-dropdown-bounded')).toBe(false)
    })

    it('follows the window: a screen made shorter or turned while it is open bounds it, and one made taller lets it go', () => {
        menuTop = 100
        menuHeight = 200
        toggle()
        expect(menu().style.maxHeight).toBe('')
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: 250})
        window.dispatchEvent(new Event('resize'))
        flushSync()
        // Below: the 250 less the 100 above the menu and 8 of margin; more room than above.
        expect(menu().style.maxHeight).toBe('142px')
        expect(opensUp()).toBe(false)
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: 800})
        window.dispatchEvent(new Event('resize'))
        flushSync()
        expect(menu().style.maxHeight).toBe('')
    })

    it('measures again as its rows change after it opened: rows that load late are bounded too', () => {
        menuTop = 100
        menuHeight = 120
        toggle()
        expect(menu().style.maxHeight).toBe('')
        menuHeight = 500
        sizeChanged?.()
        flushSync()
        expect(menu().style.maxHeight).toBe('252px')
        expect(menu().classList.contains('floating-dropdown-bounded')).toBe(true)
    })

    // The line that sets the rows of accounts and the Song Library apart is drawn by these styles
    // from the class those rows carry (music-menu-row); which rows carry it, and in which order they
    // come, is tested with the rows themselves (songPlaces.test.ts and songPlacesSwitchOff.test.ts),
    // and the line in the pictures.
})

describe('FloatingDropdown kept inside the screen (keepInside)', () => {
    // jsdom lays nothing out: each test says where the menu's button starts (buttonLeft) and how wide
    // the menu is. Unmoved, the menu ends `offset` (3rem, 48px here) past its button's start.
    let buttonLeft = 0
    const menuWidth = 240
    let target: HTMLDivElement
    let component: ReturnType<typeof mount> | null = null
    const innerWidth = window.innerWidth

    function open(keepInside: boolean) {
        target = document.createElement('div')
        document.body.append(target)
        component = mount(FloatingDropdown, {
            target,
            props: {Icon: FaEllipsisH, keepInside, children: createRawSnippet(() => ({render: () => '<span>rows</span>'}))},
        })
        flushSync()
        target.querySelector<HTMLElement>('button.song-button')?.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
    }

    const transform = () => target.querySelector<HTMLElement>('.floating-dropdown-children')?.style.transform ?? ''

    beforeEach(() => {
        Object.defineProperty(window, 'innerWidth', {configurable: true, value: 390})
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            return this.classList.contains('floating-dropdown') ? DOMRect.fromRect({x: buttonLeft, y: 40, width: 44, height: 0}) : DOMRect.fromRect()
        })
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
            configurable: true,
            get(this: HTMLElement) {
                return this.classList.contains('floating-dropdown-children') ? menuWidth : 0
            },
        })
    })

    afterEach(() => {
        if (component !== null) unmount(component)
        component = null
        target.remove()
        Object.defineProperty(window, 'innerWidth', {configurable: true, value: innerWidth})
        Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth')
        vi.restoreAllMocks()
    })

    it('without it, opens leftward from its button whatever room there is, as it always did', () => {
        buttonLeft = 20
        open(false)
        expect(transform()).toBe('translateX(calc(-100% + 3rem))')
    })

    it('moves a menu that would run off the left edge right, to 8px from it', () => {
        buttonLeft = 20
        open(true)
        // Unmoved it would span -172 to 68.
        expect(transform()).toBe('translateX(calc(-100% + 3rem + 180px))')
    })

    it('moves a menu that would run off the right edge left, and leaves one that fits where it opens', () => {
        buttonLeft = 360
        open(true)
        // Unmoved it would end at 408, past the 382 it may reach.
        expect(transform()).toBe('translateX(calc(-100% + 3rem - 26px))')
        if (component !== null) unmount(component)
        component = null
        target.remove()

        buttonLeft = 300
        open(true)
        expect(transform()).toBe('translateX(calc(-100% + 3rem))')
    })
})
