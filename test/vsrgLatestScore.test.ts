import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import VsrgLatestScore from '../src/lib/components/pages/VsrgPlayer/VsrgLatestScore.svelte'
import {vsrgPlayerStore} from '../src/lib/stores/VsrgPlayerStore.svelte'

/**
 * The judgment readout over the play column: the word a judgment earned, popping, its Early/Late
 * line, and the combo in the column's corner. It reads the score through the store, whose one
 * change counter tells it of every judgment (VsrgPlayerStore.score).
 *
 * WHAT JSDOM CAN SHOW: what is rendered and when, which animation is asked for and with what
 * keyframes (jsdom has no Web Animations, so a stand-in records them), the colour written, and that
 * nothing reads the layout. WHAT IT CANNOT: that the browser runs the pop on the compositor, that
 * the tilt held by `fill: 'forwards'` after the last keyframe at offset 1 is the resting one, and
 * what a judgment repaints. Those were checked in Chromium (a transform-only pop painted the word on
 * the main thread twice in 250 ms where the transform-and-colour one painted it 12 times; the
 * resting tilt came out as the computed transform once the pop ended; a seek to 0 and a play
 * restarted it both while running and once finished).
 */

type RecordedKeyframe = {offset: number; transform: string}

class FakeKeyframeEffect {
    static made: FakeKeyframeEffect[] = []
    readonly sets: RecordedKeyframe[][] = []

    constructor(
        readonly target: Element,
        keyframes: RecordedKeyframe[],
        readonly options: KeyframeEffectOptions,
    ) {
        FakeKeyframeEffect.made.push(this)
        this.sets.push(keyframes.map(keyframe => ({...keyframe})))
    }

    setKeyframes(keyframes: RecordedKeyframe[]) {
        //a copy, as the browser processes them: the component reuses its array
        this.sets.push(keyframes.map(keyframe => ({...keyframe})))
    }
}

class FakeAnimation {
    static made: FakeAnimation[] = []
    plays = 0
    cancels = 0
    seeks: (number | null)[] = []

    constructor(readonly effect: FakeKeyframeEffect, readonly timeline: unknown) {
        FakeAnimation.made.push(this)
    }

    set currentTime(time: number | null) {
        this.seeks.push(time)
    }

    play() {
        this.plays++
    }

    cancel() {
        this.cancels++
    }
}

let target: HTMLDivElement
let component: ReturnType<typeof mount> | null = null

function word(): HTMLElement {
    const element = target.querySelector<HTMLElement>('.vsrg-floating-score')
    if (!element) throw new Error('the judgment readout was not rendered')
    return element
}

function combo(): string {
    const element = target.querySelector<HTMLElement>('.vsrg-floating-combo')
    if (!element) throw new Error('the combo readout was not rendered')
    return (element.textContent ?? '').trim()
}

function shown(): string {
    return (word().textContent ?? '').replace(/\s+/g, ' ').trim()
}

function timingLine(): HTMLElement | null {
    return target.querySelector<HTMLElement>('.vsrg-floating-timing')
}

function pops(): number {
    return FakeAnimation.made[0]?.plays ?? 0
}

/** The keyframes of the latest pop. */
function lastPop(): RecordedKeyframe[] {
    const sets = FakeKeyframeEffect.made[0]?.sets ?? []
    const last = sets.at(-1)
    if (!last) throw new Error('no pop was asked for')
    return last
}

beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']})
    FakeKeyframeEffect.made = []
    FakeAnimation.made = []
    vi.stubGlobal('KeyframeEffect', FakeKeyframeEffect)
    vi.stubGlobal('Animation', FakeAnimation)
    vsrgPlayerStore.resetScore()
    target = document.createElement('div')
    document.body.append(target)
    component = mount(VsrgLatestScore, {target})
    flushSync()
})

afterEach(() => {
    if (component) unmount(component)
    component = null
    target.remove()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vsrgPlayerStore.resetScore()
})

describe('VsrgLatestScore shows each judgment', () => {
    it('shows nothing before the first judgment, and pops nothing', () => {
        expect(shown()).toBe('')
        expect(combo()).toBe('')
        expect(pops()).toBe(0)
    })

    it('shows the word, its Early/Late line and the combo', () => {
        vsrgPlayerStore.incrementScore('perfect', 30)
        flushSync()
        const late = timingLine()
        expect(shown()).not.toBe('')
        expect(late?.classList.contains('vsrg-floating-timing-late')).toBe(true)
        expect(combo()).toBe('1x')

        vsrgPlayerStore.incrementScore('great', -30)
        flushSync()
        expect(timingLine()?.classList.contains('vsrg-floating-timing-early')).toBe(true)
        expect(combo()).toBe('2x')

        //an Amazing, a hold's tick and a miss carry no Early/Late line
        vsrgPlayerStore.incrementScore('amazing', 3)
        flushSync()
        expect(timingLine()).toBeNull()
        expect(shown()).not.toBe('')
        vsrgPlayerStore.incrementScore('miss')
        flushSync()
        expect(timingLine()).toBeNull()
        //a miss ends the combo, and the corner shows none
        expect(combo()).toBe('')
    })

    it('shows a different word for each judgment', () => {
        const words = new Set<string>()
        for (const type of ['amazing', 'perfect', 'great', 'good', 'bad', 'miss'] as const) {
            vsrgPlayerStore.incrementScore(type)
            flushSync()
            words.add(shown())
        }
        expect(words.size).toBe(6)
    })

    it('colours the word at once with its judgment\'s colour, writing it only when it changes', () => {
        const setProperty = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty')
        vsrgPlayerStore.incrementScore('miss')
        flushSync()
        expect(setProperty).toHaveBeenCalledTimes(1)
        expect(setProperty.mock.calls[0][0]).toBe('color')
        expect(setProperty.mock.calls[0][1]).toMatch(/^color-mix\(in srgb, #f24b5b, var\(--vsrg-playfield-text\)/)
        vsrgPlayerStore.incrementScore('miss')
        flushSync()
        expect(setProperty).toHaveBeenCalledTimes(1)
        vsrgPlayerStore.incrementScore('great')
        flushSync()
        expect(setProperty).toHaveBeenCalledTimes(2)
        //the trailing space VSRG_SCORE_COLOR_MAP keeps in `great` is trimmed, as it always was
        expect(setProperty.mock.calls[1][1]).toMatch(/^color-mix\(in srgb, #358a55, /)
    })
})

describe('VsrgLatestScore pops with the transform only', () => {
    it('makes one animation at mount, filling forwards, for 150 ms eased out', () => {
        expect(FakeKeyframeEffect.made).toHaveLength(1)
        expect(FakeAnimation.made).toHaveLength(1)
        const effect = FakeKeyframeEffect.made[0]
        expect(effect.target).toBe(word())
        expect(effect.options).toEqual({duration: 150, easing: 'ease-out', fill: 'forwards'})
        expect(FakeAnimation.made[0].effect).toBe(effect)
        expect(FakeAnimation.made[0].timeline).toBe(document.timeline)
    })

    it('plays that same animation again for every judgment, from its start', () => {
        for (let i = 0; i < 5; i++) {
            vsrgPlayerStore.incrementScore('perfect')
            flushSync()
        }
        expect(FakeKeyframeEffect.made).toHaveLength(1)
        expect(FakeAnimation.made).toHaveLength(1)
        expect(pops()).toBe(5)
        expect(FakeAnimation.made[0].seeks).toEqual([0, 0, 0, 0, 0])
    })

    it('asks for no colour, nor anything but the transform, in any keyframe', () => {
        vsrgPlayerStore.incrementScore('great', 20)
        flushSync()
        vsrgPlayerStore.incrementScore('miss')
        flushSync()
        for (const keyframes of FakeKeyframeEffect.made[0].sets) {
            for (const keyframe of keyframes) expect(Object.keys(keyframe).sort()).toEqual(['offset', 'transform'])
        }
    })

    it('pops from the previous rest, out to its tilt scaled 1.3, back upright, and rests at its tilt', () => {
        //Math.floor(Math.random() * 25 - 12.5): 0 is -13 degrees, 0.999 is 12, the two ends
        const random = vi.spyOn(Math, 'random').mockReturnValue(0)
        vsrgPlayerStore.incrementScore('perfect')
        flushSync()
        expect(lastPop()).toEqual([
            {offset: 0, transform: 'rotate(0) scale(1)'},
            {offset: 0.5, transform: 'rotate(-13deg) scale(1.3)'},
            {offset: 1, transform: 'rotate(0) scale(1)'},
            {offset: 1, transform: 'rotate(-13deg)'},
        ])
        random.mockReturnValue(0.999)
        vsrgPlayerStore.incrementScore('perfect')
        flushSync()
        expect(lastPop()).toEqual([
            {offset: 0, transform: 'rotate(-13deg)'},
            {offset: 0.5, transform: 'rotate(12deg) scale(1.3)'},
            {offset: 1, transform: 'rotate(0) scale(1)'},
            {offset: 1, transform: 'rotate(12deg)'},
        ])
        random.mockReturnValue(0.5)
        vsrgPlayerStore.incrementScore('perfect')
        flushSync()
        expect(lastPop()[1].transform).toBe('rotate(0deg) scale(1.3)')
        expect(lastPop()[0].transform).toBe('rotate(12deg)')
    })

    it('pops for each of two identical judgments in a row', () => {
        vsrgPlayerStore.incrementScore('miss')
        flushSync()
        vsrgPlayerStore.incrementScore('miss')
        flushSync()
        expect(pops()).toBe(2)
    })

    it('pops once for several judgments in one flush, showing the last of them', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('great', 50)
        vsrgPlayerStore.incrementScore('bad', -80)
        flushSync()
        expect(pops()).toBe(1)
        expect(combo()).toBe('3x')
        expect(timingLine()?.classList.contains('vsrg-floating-timing-early')).toBe(true)
    })

    it('reads nothing of the layout, and writes no transform of its own', () => {
        const proto = HTMLElement.prototype
        const reads = [
            vi.spyOn(proto, 'offsetWidth', 'get'),
            vi.spyOn(proto, 'offsetHeight', 'get'),
            vi.spyOn(proto, 'offsetTop', 'get'),
            vi.spyOn(proto, 'offsetLeft', 'get'),
            vi.spyOn(Element.prototype, 'clientWidth', 'get'),
            vi.spyOn(Element.prototype, 'clientHeight', 'get'),
            vi.spyOn(Element.prototype, 'scrollWidth', 'get'),
            vi.spyOn(Element.prototype, 'getBoundingClientRect'),
            vi.spyOn(Element.prototype, 'getClientRects'),
            vi.spyOn(window, 'getComputedStyle'),
        ]
        for (const type of ['perfect', 'miss', 'great', 'miss', 'amazing'] as const) {
            vsrgPlayerStore.incrementScore(type, 10)
            flushSync()
        }
        vi.advanceTimersByTime(1000)
        flushSync()
        expect(reads.map(read => read.mock.calls.length)).toEqual(reads.map(() => 0))
        expect(word().style.transform).toBe('')
        expect(word().getAttribute('style') ?? '').not.toMatch(/transform/)
    })

    it('serializes and copies nothing of the score as it shows a judgment', () => {
        const spies = [vi.spyOn(JSON, 'stringify'), vi.spyOn(Object, 'assign')]
        for (const type of ['perfect', 'miss', 'great', 'miss'] as const) {
            vsrgPlayerStore.incrementScore(type, 10)
            flushSync()
        }
        expect(spies.map(spy => spy.mock.calls.length)).toEqual([0, 0])
        expect(pops()).toBe(4)
    })

    it('stops its animation and its timer as it goes', () => {
        vsrgPlayerStore.incrementScore('perfect')
        flushSync()
        const animation = FakeAnimation.made[0]
        if (component) unmount(component)
        component = null
        expect(animation.cancels).toBe(1)
        expect(vi.getTimerCount()).toBe(0)
    })
})

describe('VsrgLatestScore blanks', () => {
    it('blanks the word and its line 800 ms after the last judgment, keeping the combo', () => {
        vsrgPlayerStore.incrementScore('perfect', 30)
        flushSync()
        vi.advanceTimersByTime(500)
        //a second judgment moves the deadline to 800 ms after it
        vsrgPlayerStore.incrementScore('good', 30)
        flushSync()
        vi.advanceTimersByTime(799)
        flushSync()
        expect(shown()).not.toBe('')
        vi.advanceTimersByTime(1)
        flushSync()
        expect(shown()).toBe('')
        expect(timingLine()).toBeNull()
        expect(combo()).toBe('2x')
        //and one timer did it: none is left
        expect(vi.getTimerCount()).toBe(0)
    })

    it('blanks the combo as the results panel opens', () => {
        vsrgPlayerStore.incrementScore('perfect')
        vsrgPlayerStore.incrementScore('perfect')
        flushSync()
        expect(combo()).toBe('2x')
        vsrgPlayerStore.showScore()
        flushSync()
        expect(combo()).toBe('')
    })

    it('QUIRK (kept): the panel opening shows the last judgment again, popping, for 800 ms', () => {
        vsrgPlayerStore.incrementScore('great', -40)
        flushSync()
        const word = shown()
        vi.advanceTimersByTime(800)
        flushSync()
        expect(shown()).toBe('')
        const before = pops()

        vsrgPlayerStore.showScore()
        flushSync()
        expect(shown()).toBe(word)
        expect(pops()).toBe(before + 1)
        vi.advanceTimersByTime(800)
        flushSync()
        expect(shown()).toBe('')

        //a second showScore changes nothing, and shows nothing again
        vsrgPlayerStore.showScore()
        flushSync()
        expect(shown()).toBe('')
        expect(pops()).toBe(before + 1)
    })

    it('blanks the word and the combo on a reset (a Retry), popping nothing', () => {
        vsrgPlayerStore.incrementScore('perfect', 30)
        vsrgPlayerStore.incrementScore('perfect', 30)
        flushSync()
        vsrgPlayerStore.showScore()
        flushSync()
        const before = pops()

        vsrgPlayerStore.resetScore()
        flushSync()
        expect(shown()).toBe('')
        expect(combo()).toBe('')
        expect(pops()).toBe(before)

        //and the new run shows from its first judgment
        vsrgPlayerStore.incrementScore('amazing')
        flushSync()
        expect(shown()).not.toBe('')
        expect(combo()).toBe('1x')
    })
})
