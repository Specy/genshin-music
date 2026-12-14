import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import VsrgPlayerKeyboard from '../src/lib/components/pages/VsrgPlayer/VsrgPlayerKeyboard.svelte'
import type {VsrgKeyboardLayout} from '../src/lib/components/pages/VsrgPlayer/VsrgPlayerKeyboard.svelte'
import {vsrgPlayerStore} from '../src/lib/stores/VsrgPlayerStore.svelte'
import {observeSignal} from './signals.svelte'

/**
 * The VSRG Player's keys: what shows a key down. A press writes its key in place and publishes
 * nothing reactive (VsrgPlayerStore.keyboard), so the pressed look is written by the component from
 * the store's keyboard listener, at once, on every element of that key that shows it: the circle of
 * a wing key, the target and the lane's glow of a lane key, the strip and the glow of a line key.
 */

let target: HTMLDivElement
let component: ReturnType<typeof mount> | null = null

function mountKeyboard(keyboardLayout: VsrgKeyboardLayout) {
    component = mount(VsrgPlayerKeyboard, {
        target,
        props: {hitObjectSize: 60, keyboardLayout, offset: 15, verticalOffset: 0, horizontalOffset: 0},
    })
    flushSync()
}

/** For each key, in order, the classes that say it is down on each element that shows it. */
function pressedLooks(): string[][] {
    const keys = [...target.querySelectorAll<HTMLElement>('.vsrg-player-key-hitbox-circle, .vsrg-player-key-hitbox-line')]
    return keys.map(key => [...key.querySelectorAll<HTMLElement>('*')]
        .flatMap(element => [...element.classList].filter(name => name === 'vsrg-key-pressed' || name === 'vsrg-lane-glow-on')))
}

beforeEach(() => {
    vsrgPlayerStore.setLayout(['A', 'S', 'J', 'K'])
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    if (component) unmount(component)
    component = null
    target.remove()
})

describe('VsrgPlayerKeyboard shows a key down', () => {
    it('on every element of a lane key at once, and on no other key, until it is let go', () => {
        mountKeyboard('circles')
        expect(pressedLooks()).toEqual([[], [], [], []])
        vsrgPlayerStore.pressKey(1)
        //no flush: written by the press itself
        expect(pressedLooks()).toEqual([[], ['vsrg-lane-glow-on', 'vsrg-key-pressed'], [], []])
        vsrgPlayerStore.pressKey(3)
        vsrgPlayerStore.releaseKey(1)
        expect(pressedLooks()).toEqual([[], [], [], ['vsrg-lane-glow-on', 'vsrg-key-pressed']])
        vsrgPlayerStore.releaseKey(3)
        expect(pressedLooks()).toEqual([[], [], [], []])
    })

    it('on the wing keys and the line keys of the line layout alike', () => {
        mountKeyboard('line')
        vsrgPlayerStore.pressKey(0)
        const looks = pressedLooks()
        //a wing key's circle, and the line key's glow and strip, for the one key that is down
        expect(looks.filter(look => look.length > 0)).toEqual([
            ['vsrg-key-pressed'],
            ['vsrg-lane-glow-on', 'vsrg-key-pressed'],
        ])
        vsrgPlayerStore.releaseKey(0)
        expect(pressedLooks().every(look => look.length === 0)).toBe(true)
    })

    it('schedules no Svelte work for a press: an effect reading the keys is not run by one', async () => {
        mountKeyboard('circles')
        const observer = observeSignal(() => vsrgPlayerStore.keyboard[0]?.isPressed)
        await new Promise(resolve => setTimeout(resolve, 0))
        const before = observer.runs()
        vsrgPlayerStore.pressKey(0)
        vsrgPlayerStore.releaseKey(0)
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(observer.runs()).toBe(before)
        observer.dispose()
    })

    it('shows every key of a new layout up, a key held through the change included', () => {
        mountKeyboard('circles')
        vsrgPlayerStore.pressKey(2)
        expect(pressedLooks()[2]).toEqual(['vsrg-lane-glow-on', 'vsrg-key-pressed'])
        //the same keys again, as a page entered again sets them: new keys, all up
        vsrgPlayerStore.setLayout(['A', 'S', 'J', 'K'])
        flushSync()
        expect(pressedLooks()).toEqual([[], [], [], []])
        //and the new keys show their presses
        vsrgPlayerStore.pressKey(2)
        expect(pressedLooks()[2]).toEqual(['vsrg-lane-glow-on', 'vsrg-key-pressed'])
        vsrgPlayerStore.releaseKey(2)
        //a different key count
        vsrgPlayerStore.setLayout(['A', 'S', 'D', 'H', 'J', 'K'])
        flushSync()
        expect(pressedLooks()).toEqual([[], [], [], [], [], []])
        vsrgPlayerStore.pressKey(5)
        expect(pressedLooks()[5]).toEqual(['vsrg-lane-glow-on', 'vsrg-key-pressed'])
        vsrgPlayerStore.releaseKey(5)
    })

    it('stops listening for presses once unmounted', () => {
        mountKeyboard('circles')
        const circles = [...target.querySelectorAll<HTMLElement>('.vsrg-player-key-target')]
        if (component) unmount(component)
        component = null
        vsrgPlayerStore.pressKey(0)
        expect(circles[0].classList.contains('vsrg-key-pressed')).toBe(false)
        vsrgPlayerStore.releaseKey(0)
    })
})
