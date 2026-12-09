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
    // row at the top, in the middle and at the bottom of a Songs panel. The menu is measured again on
    // every frame while it is open (nextFrame).
    let menuTop = 0
    let menuHeight = 0
    let target: HTMLDivElement
    let component: ReturnType<typeof mount> | null = null
    const innerHeight = window.innerHeight
    let pending: FrameRequestCallback | null = null

    beforeEach(() => {
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: 360})
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            return this.classList.contains('floating-dropdown') ? DOMRect.fromRect({x: 0, y: menuTop, width: 40, height: 0}) : DOMRect.fromRect()
        })
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            pending = callback
            return 1
        })
        vi.stubGlobal('cancelAnimationFrame', () => {
            pending = null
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
        pending = null
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: innerHeight})
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    })

    const toggle = () => {
        target.querySelector<HTMLElement>('button.song-button')?.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
    }
    const nextFrame = () => {
        const callback = pending
        pending = null
        callback?.(0)
        flushSync()
    }
    const menu = () => {
        const found = target.querySelector<HTMLElement>('.floating-dropdown-children')
        if (found === null) throw new Error('no menu')
        return found
    }
    // The rows' list is inside the panel, which is the popover and is what is placed.
    const panel = () => {
        const found = target.querySelector<HTMLElement>('.floating-dropdown-panel')
        if (found === null) throw new Error('no panel')
        return found
    }
    const isOpen = () => target.querySelector('.floating-dropdown-active') !== null
    // Above its button, it is placed by its bottom edge.
    const opensUp = () => panel().style.bottom !== ''

    it('changes nothing for a menu that fits below its button, or above it', () => {
        menuTop = 40
        menuHeight = 200
        toggle()
        expect(menu().style.maxHeight).toBe('')
        expect(menu().classList.contains('floating-dropdown-bounded')).toBe(false)
        expect(opensUp()).toBe(false)
        expect(panel().style.top).toBe('48px')
        toggle()

        menuTop = 300
        toggle()
        expect(menu().style.maxHeight).toBe('')
        expect(opensUp()).toBe(true)
        // Its bottom edge 8 above its button's top (the arrow's gap): 68 from the screen's bottom.
        expect(panel().style.bottom).toBe('68px')
    })

    it('a menu taller than the room on either side opens on the side with more room, as tall as it, scrolling inside', () => {
        menuTop = 100
        menuHeight = 500
        toggle()
        // Below: the screen's 360 less the 100 above the menu, 8 of gap and 8 of margin.
        expect(menu().style.maxHeight).toBe('244px')
        expect(menu().classList.contains('floating-dropdown-bounded')).toBe(true)
        expect(opensUp()).toBe(false)
        toggle()
        expect(menu().style.maxHeight).toBe('')

        menuTop = 280
        toggle()
        // Above: the 280 above its button, less 8 of gap and 8 of margin.
        expect(menu().style.maxHeight).toBe('264px')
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
        nextFrame()
        // Below: the 250 less the 100 above the menu, 8 of gap and 8 of margin; more room than above.
        expect(menu().style.maxHeight).toBe('134px')
        expect(opensUp()).toBe(false)
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: 800})
        nextFrame()
        expect(menu().style.maxHeight).toBe('')
    })

    it('measures again as its rows change after it opened: rows that load late are bounded too', () => {
        menuTop = 100
        menuHeight = 120
        toggle()
        expect(menu().style.maxHeight).toBe('')
        menuHeight = 500
        nextFrame()
        expect(menu().style.maxHeight).toBe('244px')
        expect(menu().classList.contains('floating-dropdown-bounded')).toBe(true)
    })

    it('follows its button as the page scrolls, and closes once the button has left the screen', () => {
        menuTop = 100
        menuHeight = 120
        toggle()
        expect(panel().style.top).toBe('108px')
        menuTop = 60
        nextFrame()
        expect(panel().style.top).toBe('68px')
        menuTop = 400
        nextFrame()
        expect(isOpen()).toBe(false)
    })

    it('goes on under a sticky header its button scrolls under, opening down, and closes once all of it is under', () => {
        // A folder's header stuck at the top of the panel, 50 tall, across the button.
        const header = document.createElement('div')
        header.style.position = 'sticky'
        target.before(header)
        let headerBottom = 50
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            if (this === header) return DOMRect.fromRect({x: 0, y: 0, width: 400, height: headerBottom})
            if (this.classList.contains('floating-dropdown')) return DOMRect.fromRect({x: 0, y: menuTop, width: 40, height: 0})
            if (this.classList.contains('floating-dropdown-panel')) {
                return DOMRect.fromRect({x: 0, y: menuTop + 8, width: 200, height: menuHeight})
            }
            return DOMRect.fromRect()
        })
        menuTop = 100
        menuHeight = 120
        toggle()
        expect(opensUp()).toBe(false)
        // Its button under the header, and then off the screen: the rest of the menu is still seen.
        menuTop = 30
        nextFrame()
        expect(isOpen()).toBe(true)
        menuTop = -40
        nextFrame()
        expect(isOpen()).toBe(true)
        // All of it under the header (its bottom at 28).
        menuTop = -100
        nextFrame()
        expect(isOpen()).toBe(false)

        // Opening up, towards the header, it stays over it, and closes once its button is under it.
        headerBottom = 260
        menuTop = 300
        menuHeight = 200
        toggle()
        expect(opensUp()).toBe(true)
        expect(isOpen()).toBe(true)
        menuTop = 250
        nextFrame()
        expect(isOpen()).toBe(false)
        header.remove()
    })

    // The line that sets the rows of accounts and the Song Library apart is drawn by these styles
    // from the class those rows carry (music-menu-row); which rows carry it, and in which order they
    // come, is tested with the rows themselves (songPlaces.test.ts and songPlacesSwitchOff.test.ts),
    // and the line in the pictures.
})

describe('FloatingDropdown kept inside the screen and clear of the rail', () => {
    // jsdom lays nothing out: each test says where the menu's button starts (buttonLeft) and how wide
    // the menu is, and where the rail is, if there is one. Unmoved, the menu ends `offset` (3rem,
    // 48px here) past its button's start.
    let buttonLeft = 0
    const menuWidth = 240
    let rail: DOMRect | null = null
    let target: HTMLDivElement
    let shell: HTMLDivElement | null = null
    let component: ReturnType<typeof mount> | null = null
    const innerWidth = window.innerWidth
    const innerHeight = window.innerHeight

    function open() {
        if (rail !== null) {
            shell = document.createElement('div')
            shell.className = 'menu-wrapper'
            shell.innerHTML = '<div class="menu"></div>'
            document.body.append(shell)
        }
        target = document.createElement('div')
        document.body.append(target)
        component = mount(FloatingDropdown, {
            target,
            props: {Icon: FaEllipsisH, children: createRawSnippet(() => ({render: () => '<span>rows</span>'}))},
        })
        flushSync()
        target.querySelector<HTMLElement>('button.song-button')?.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
    }

    function close() {
        if (component !== null) unmount(component)
        component = null
        target.remove()
        shell?.remove()
        shell = null
    }

    // The panel, the popover the rows are in, is what is placed and measured across.
    const menu = () => target.querySelector<HTMLElement>('.floating-dropdown-panel')

    beforeEach(() => {
        rail = null
        Object.defineProperty(window, 'innerWidth', {configurable: true, value: 390})
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: 800})
        vi.stubGlobal('requestAnimationFrame', () => 1)
        vi.stubGlobal('cancelAnimationFrame', () => {})
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            if (this.classList.contains('floating-dropdown')) return DOMRect.fromRect({x: buttonLeft, y: 40, width: 44, height: 0})
            if (this.classList.contains('menu') && rail !== null) return rail
            return DOMRect.fromRect()
        })
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
            configurable: true,
            get(this: HTMLElement) {
                return this.classList.contains('floating-dropdown-panel') ? menuWidth : 0
            },
        })
    })

    afterEach(() => {
        close()
        Object.defineProperty(window, 'innerWidth', {configurable: true, value: innerWidth})
        Object.defineProperty(window, 'innerHeight', {configurable: true, value: innerHeight})
        Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth')
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    })

    it('opens leftward from its button where it fits', () => {
        buttonLeft = 300
        open()
        // Its right edge at 300 + 48.
        expect(menu()?.style.left).toBe('108px')
    })

    it('moves a menu that would run off the left edge right, to 8px from it', () => {
        buttonLeft = 20
        open()
        // Unmoved it would span -172 to 68.
        expect(menu()?.style.left).toBe('8px')
    })

    it('moves a menu that would run off the right edge left', () => {
        buttonLeft = 360
        open()
        // Unmoved it would end at 408, past the 382 it may reach.
        expect(menu()?.style.left).toBe('142px')
    })

    it('keeps clear of the rail at the left: 8px right of its edge', () => {
        rail = DOMRect.fromRect({x: 0, y: 0, width: 64, height: 800})
        buttonLeft = 120
        open()
        // Unmoved it would start at -72, under the rail.
        expect(menu()?.style.left).toBe('72px')
    })

    it('opens above its button where the rail along the bottom leaves no room below', () => {
        Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
            configurable: true,
            get(this: HTMLElement) {
                return this.classList.contains('floating-dropdown-children') ? 200 : 0
            },
        })
        vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
            if (this.classList.contains('floating-dropdown')) return DOMRect.fromRect({x: 300, y: 560, width: 44, height: 0})
            if (this.classList.contains('menu')) return DOMRect.fromRect({x: 0, y: 740, width: 390, height: 60})
            return DOMRect.fromRect()
        })
        rail = DOMRect.fromRect()
        open()
        // 800 tall less 560 is room for it, but the bar takes the last 60 of it. It spans its button, so the
        // neck joins them and it hangs straight from the button's top: no gap, 240 from the screen's bottom.
        expect(menu()?.style.bottom).toBe('240px')
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
    })
})
