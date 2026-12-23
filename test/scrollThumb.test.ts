import {flushSync, mount, unmount} from 'svelte'
import {afterEach, describe, expect, it} from 'vite-plus/test'
import ScrollThumb from '../src/lib/components/utility/ScrollThumb.svelte'

// jsdom lays nothing out: the list says how tall it is, how tall what it holds is, and how far it
// is scrolled. A select's list (AppSelect) and a "…" menu's rows (FloatingDropdown) both draw it.
function list(view: number, total: number, scrolled = 0): HTMLElement {
    const element = document.createElement('div')
    Object.defineProperty(element, 'clientHeight', {value: view})
    Object.defineProperty(element, 'scrollHeight', {value: total})
    element.scrollTop = scrolled
    Object.defineProperty(element, 'scrollTop', {value: scrolled, writable: true})
    return element
}

describe('ScrollThumb: the App\'s thumb over a list that scrolls', () => {
    let component: ReturnType<typeof mount> | null = null
    const target = document.createElement('div')
    document.body.append(target)

    afterEach(() => {
        if (component !== null) unmount(component)
        component = null
    })

    const thumb = () => target.querySelector<HTMLElement>('.scroll-thumb')

    it('is there only while the list scrolls', () => {
        component = mount(ScrollThumb, {target, props: {scroller: list(200, 200)}})
        ;(component as {update: () => void}).update()
        flushSync()
        expect(thumb()).toBeNull()
    })

    it('is as tall as the part of the list seen, and as far down as the list is scrolled', () => {
        // 200 seen of 400, scrolled half way: a track of 192 (4px off each end), a thumb of 96,
        // 48 down it.
        component = mount(ScrollThumb, {target, props: {scroller: list(200, 400, 100)}})
        ;(component as {update: () => void}).update()
        flushSync()
        expect(thumb()?.style.height).toBe('96px')
        expect(thumb()?.style.transform).toBe('translateY(52px)')
    })

    it('is never shorter than 24px', () => {
        component = mount(ScrollThumb, {target, props: {scroller: list(100, 10000)}})
        ;(component as {update: () => void}).update()
        flushSync()
        expect(thumb()?.style.height).toBe('24px')
        expect(thumb()?.style.transform).toBe('translateY(4px)')
    })
})
