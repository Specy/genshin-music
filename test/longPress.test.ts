import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {longPress} from '../src/lib/components/longPress'

// The long press on a song row of a Songs Panel that starts its Selection
// (src/lib/components/longPress.ts): half a second held, not after the pointer moved, not from a
// control of its own, and the click of its release swallowed.

let root: HTMLDivElement
let row: HTMLDivElement
let name: HTMLDivElement
let button: HTMLButtonElement
let detach: (() => void) | void
let fired: string[]
let enabled: boolean

function pointer(type: string, target: Element, init: Partial<PointerEventInit> = {}) {
    // jsdom has no PointerEvent constructor everywhere: a MouseEvent with the pointer fields.
    const {pointerId = 1, isPrimary = true, pointerType = 'touch', ...mouse} = init
    const event = new MouseEvent(type, {bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0, ...mouse})
    Object.defineProperties(event, {
        pointerId: {value: pointerId},
        isPrimary: {value: isPrimary},
        pointerType: {value: pointerType},
    })
    target.dispatchEvent(event)
    return event
}

beforeEach(() => {
    vi.useFakeTimers()
    fired = []
    enabled = true
    root = document.createElement('div')
    row = document.createElement('div')
    row.setAttribute('data-song-id', 'song-1')
    name = document.createElement('div')
    name.textContent = 'Starfall Overture'
    button = document.createElement('button')
    row.append(name, button)
    root.append(row)
    document.body.append(root)
    detach = longPress({enabled: () => enabled, onLongPress: id => fired.push(id)})(root)
})

afterEach(() => {
    if (typeof detach === 'function') detach()
    root.remove()
    vi.useRealTimers()
})

describe('longPress', () => {
    it('fires with the row\'s song after 500 ms held, not before', () => {
        pointer('pointerdown', name)
        vi.advanceTimersByTime(499)
        expect(fired).toEqual([])
        vi.advanceTimersByTime(1)
        expect(fired).toEqual(['song-1'])
    })

    it('does not fire once released early', () => {
        pointer('pointerdown', name)
        vi.advanceTimersByTime(300)
        pointer('pointerup', name)
        vi.advanceTimersByTime(500)
        expect(fired).toEqual([])
    })

    it('does not fire after the pointer moved more than 10 px, and does after a small move', () => {
        pointer('pointerdown', name)
        pointer('pointermove', name, {clientX: 18, clientY: 18})
        vi.advanceTimersByTime(600)
        expect(fired).toEqual([])

        pointer('pointerdown', name)
        pointer('pointermove', name, {clientX: 22, clientY: 10})
        vi.advanceTimersByTime(600)
        expect(fired).toEqual([])

        pointer('pointerdown', name)
        pointer('pointermove', name, {clientX: 15, clientY: 13})
        vi.advanceTimersByTime(600)
        expect(fired).toEqual(['song-1'])
    })

    it('does not fire on a scroll, a cancelled pointer, or the pointer leaving the row', () => {
        pointer('pointerdown', name)
        document.dispatchEvent(new Event('scroll'))
        vi.advanceTimersByTime(600)
        pointer('pointerdown', name)
        pointer('pointercancel', name)
        vi.advanceTimersByTime(600)
        pointer('pointerdown', name)
        row.dispatchEvent(new MouseEvent('pointerleave'))
        vi.advanceTimersByTime(600)
        expect(fired).toEqual([])
    })

    it('does not start from a control of its own, a secondary button, or outside a song row', () => {
        pointer('pointerdown', button)
        vi.advanceTimersByTime(600)
        pointer('pointerdown', name, {button: 2, pointerType: 'mouse'})
        vi.advanceTimersByTime(600)
        const outside = document.createElement('div')
        root.append(outside)
        pointer('pointerdown', outside)
        vi.advanceTimersByTime(600)
        expect(fired).toEqual([])
    })

    it('does not start while the panel says no (it is already selecting)', () => {
        enabled = false
        pointer('pointerdown', name)
        vi.advanceTimersByTime(600)
        expect(fired).toEqual([])
    })

    it('swallows the click of its release, and only that one', () => {
        const clicks = vi.fn()
        root.addEventListener('click', clicks)
        pointer('pointerdown', name, {pointerType: 'mouse'})
        vi.advanceTimersByTime(500)
        pointer('pointerup', name, {pointerType: 'mouse'})
        const swallowed = new MouseEvent('click', {bubbles: true, cancelable: true})
        name.dispatchEvent(swallowed)
        expect(clicks).not.toHaveBeenCalled()
        expect(swallowed.defaultPrevented).toBe(true)

        // The next press and its click are the person's own.
        pointer('pointerdown', name, {pointerType: 'mouse'})
        pointer('pointerup', name, {pointerType: 'mouse'})
        name.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}))
        expect(clicks).toHaveBeenCalledTimes(1)
    })

    it('stops waiting for the release\'s click a moment after the release', () => {
        const clicks = vi.fn()
        root.addEventListener('click', clicks)
        pointer('pointerdown', name)
        vi.advanceTimersByTime(500)
        pointer('pointerup', name)
        vi.advanceTimersByTime(1000)
        name.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}))
        expect(clicks).toHaveBeenCalledTimes(1)
    })

    it('prevents the context menu of a touch press, and leaves a mouse\'s right click alone', () => {
        pointer('pointerdown', name)
        vi.advanceTimersByTime(500)
        const touchMenu = new MouseEvent('contextmenu', {bubbles: true, cancelable: true})
        name.dispatchEvent(touchMenu)
        expect(touchMenu.defaultPrevented).toBe(true)
        pointer('pointerup', name)

        pointer('pointerdown', name, {button: 2, pointerType: 'mouse'})
        const mouseMenu = new MouseEvent('contextmenu', {bubbles: true, cancelable: true})
        name.dispatchEvent(mouseMenu)
        expect(mouseMenu.defaultPrevented).toBe(false)
    })

    it('stops listening once detached', () => {
        if (typeof detach === 'function') detach()
        detach = undefined
        pointer('pointerdown', name)
        vi.advanceTimersByTime(600)
        expect(fired).toEqual([])
    })
})
