import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import VsrgPlayerScore from '../src/lib/components/pages/VsrgPlayer/VsrgPlayerScore.svelte'
import {vsrgPlayerStore} from '../src/lib/stores/VsrgPlayerStore.svelte'

/**
 * The live score in the page's corner and the results panel. Both read the score through the store,
 * whose one change counter tells them of every change (VsrgPlayerStore.score); these pin that each
 * updates when it should: the number on every judgment, the panel once showScore opens it, and the
 * panel gone again on the reset a Retry ends at.
 */

let target: HTMLDivElement
let component: ReturnType<typeof mount> | null = null

function liveScore(): string {
    const element = target.querySelector<HTMLElement>('.vsrg-player-score')
    if (!element) throw new Error('the live score was not rendered')
    return (element.textContent ?? '').trim()
}

function panel(): HTMLElement | null {
    return target.querySelector<HTMLElement>('.vsrg-final-score')
}

/** The six tally rows of the panel, in the order the markup prints them, as numbers. */
function tallies(): number[] {
    return [...target.querySelectorAll<HTMLElement>('.floating-score-element')].map(row =>
        Number((row.lastElementChild?.textContent ?? '').trim()))
}

beforeEach(() => {
    vsrgPlayerStore.resetScore()
    target = document.createElement('div')
    document.body.append(target)
    component = mount(VsrgPlayerScore, {
        target,
        props: {
            onRetrySong: vi.fn(),
            onSongs: vi.fn(),
            newBest: false,
            timingNote: null,
            onAdjustTiming: vi.fn(),
        },
    })
    flushSync()
})

afterEach(() => {
    if (component) unmount(component)
    component = null
    target.remove()
    vsrgPlayerStore.resetScore()
})

describe('VsrgPlayerScore', () => {
    it('prints the live score on every judgment, and no panel while the run goes on', () => {
        expect(liveScore()).toBe('0')
        vsrgPlayerStore.incrementScore('amazing')
        flushSync()
        expect(liveScore()).toBe('300')
        vsrgPlayerStore.incrementScore('perfect', 10)
        flushSync()
        expect(liveScore()).toBe('700')
        vsrgPlayerStore.incrementScore('miss')
        flushSync()
        expect(liveScore()).toBe('700')
        //several in one flush settle as one number
        vsrgPlayerStore.incrementScore('great', 10)
        vsrgPlayerStore.incrementScore('great', 10)
        flushSync()
        expect(liveScore()).toBe('1000')
        expect(panel()).toBeNull()
    })

    it('opens the panel on showScore with the tallies, the peak combo and the score', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('perfect')
        vsrgPlayerStore.incrementScore('miss')
        vsrgPlayerStore.incrementScore('great')
        vsrgPlayerStore.incrementScore('good')
        vsrgPlayerStore.incrementScore('bad')
        flushSync()
        expect(panel()).toBeNull()

        vsrgPlayerStore.showScore()
        flushSync()
        const open = panel()
        expect(open).not.toBeNull()
        //amazing, perfect, great, good, bad, miss
        expect(tallies()).toEqual([2, 1, 1, 1, 1, 1])
        //the peak (3 before the miss), not the live combo the run ended on
        expect(open?.textContent).toMatch(/3x/)
        expect(open?.textContent).toContain(String(vsrgPlayerStore.score.score))
        //a grade letter is shown
        expect((target.querySelector('.vsrg-final-grade-letter')?.textContent ?? '').trim()).not.toBe('')
    })

    it('closes the panel and zeroes the live score on the reset a Retry ends at', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.showScore()
        flushSync()
        expect(panel()).not.toBeNull()

        vsrgPlayerStore.resetScore()
        flushSync()
        expect(panel()).toBeNull()
        expect(liveScore()).toBe('0')
    })
})
