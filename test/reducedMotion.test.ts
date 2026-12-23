import {flushSync, mount, tick, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The OS's reduce-motion setting, read once where a motion starts (src/lib/utils/reducedMotion.ts),
// and the Sheet Card's open and close, which then play in no time. jsdom has neither `matchMedia`
// nor Web Animations: `matchMedia` is stubbed to answer the reduce-motion query as a test says, and
// `animate` to record what it is asked to play and never finish, so the card's 250ms fallback
// timers drive its phases as in test/playerSheetCard.test.ts.

import {REDUCED_MOTION_QUERY, prefersReducedMotion} from '../src/lib/utils/reducedMotion'
import PlayerSheetCard from '../src/lib/components/pages/Player/PlayerSheetCard.svelte'
import {playerControlsStore} from '../src/lib/stores/PlayerControlsStore.svelte'
import {Chunk, RecordedNote} from './imports'

let reducedMotion = false
let queries: string[] = []
const original = {matchMedia: window.matchMedia, animate: Element.prototype.animate}

beforeEach(() => {
    reducedMotion = false
    queries = []
    window.matchMedia = (query: string) => {
        queries.push(query)
        const list = new EventTarget()
        const matches = reducedMotion && query === REDUCED_MOTION_QUERY
        return Object.assign(list, {matches, media: query, onchange: null, addListener: () => {}, removeListener: () => {}}) as unknown as MediaQueryList
    }
})

afterEach(() => {
    window.matchMedia = original.matchMedia
    Element.prototype.animate = original.animate
    vi.useRealTimers()
})

describe('prefersReducedMotion', () => {
    it('answers no where there is no matchMedia, as the test DOM and a server have none', () => {
        window.matchMedia = undefined as unknown as typeof window.matchMedia
        expect(prefersReducedMotion()).toBe(false)
    })

    it('asks the OS setting\'s own query and answers what it says, at each call', () => {
        expect(prefersReducedMotion()).toBe(false)
        reducedMotion = true
        expect(prefersReducedMotion()).toBe(true)
        expect(queries).toEqual([REDUCED_MOTION_QUERY, REDUCED_MOTION_QUERY])
        expect(REDUCED_MOTION_QUERY).toBe('(prefers-reduced-motion: reduce)')
    })
})

describe('the Sheet Card without motion', () => {
    let target: HTMLDivElement
    let component: ReturnType<typeof mount> | null = null
    let played: {element: Element, duration: unknown}[] = []

    function frameChunk(index: number) {
        const note = new RecordedNote(0, 100)
        note.displayButton = 0
        return new Chunk([note], 0, index, index)
    }

    beforeEach(() => {
        vi.useFakeTimers()
        played = []
        Element.prototype.animate = function (this: Element, _keyframes, options) {
            const duration = typeof options === 'object' ? options.duration : options
            played.push({element: this, duration})
            return {cancel() {}, finished: new Promise(() => {})} as unknown as Animation
        }
        const chunks = [frameChunk(0), frameChunk(1), frameChunk(2)]
        playerControlsStore.clearPages()
        playerControlsStore.setPages([[chunks[0], chunks[1]], [chunks[2]]])
        playerControlsStore.setState({size: 3, position: 0, end: 3, current: 0})
        target = document.createElement('div')
        document.body.append(target)
        component = mount(PlayerSheetCard, {target, props: {columns: 5, onSeek: vi.fn(), onSectionChange: vi.fn()}})
        flushSync()
    })

    afterEach(() => {
        if (component) unmount(component)
        component = null
        target.remove()
        playerControlsStore.clearPages()
    })

    /** Opens the card, lets the reveal end on its fallback, and closes it again. */
    async function openAndClose() {
        target.querySelector<HTMLButtonElement>('.player-sheet-expand button')!.click()
        await tick()
        await tick()
        await tick()
        flushSync()
        const reveal = played.length
        vi.advanceTimersByTime(251)
        flushSync()
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape'}))
        flushSync()
        expect(target.querySelector('.player-sheet-card-closing')).not.toBeNull()
        return {reveal: played.slice(0, reveal), hide: played.slice(reveal)}
    }

    it('plays the reveal and the hide over their time with motion', async () => {
        const {reveal, hide} = await openAndClose()
        expect(reveal.length).toBeGreaterThan(0)
        expect(hide.length).toBeGreaterThan(0)
        for (const {duration} of [...reveal, ...hide]) expect(duration).toBe(150)
    })

    it('plays both in no time without it, each part of them', async () => {
        reducedMotion = true
        const {reveal, hide} = await openAndClose()
        expect(reveal.map(({element}) => element.classList.contains('player-sheet-surface'))).toContain(true)
        expect(hide.map(({element}) => element.classList.contains('player-sheet-surface'))).toContain(true)
        for (const {duration} of [...reveal, ...hide]) expect(duration).toBe(0)
        //the phases still run through to the end
        vi.advanceTimersByTime(251)
        flushSync()
        expect(target.querySelector('.player-sheet-card-closing')).toBeNull()
    })
})
