import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// A Zen Keyboard note's press spin (ZenNote.svelte): a note with no frame turns once about its
// upright axis as it is pressed, parks shrunk while a sustaining instrument is held, and turns back
// as it is let go. Under the OS's reduce-motion setting it does none of that.
//
// The spin is the frameless path, which only Sky's notes take; `$game` is given no frame here so
// that this runs under both games. jsdom has neither `matchMedia` nor Web Animations: `matchMedia`
// answers the reduce-motion query as a test says, and `animate` records what it is asked to play.

vi.mock('$game', async (importOriginal) => {
    const {game} = await importOriginal<typeof import('$game')>()
    return {game: {...game, features: {...game.features, hasNoteFrame: false}}}
})

import ZenNote from '../src/lib/components/pages/ZenKeyboard/ZenNote.svelte'
import {ObservableNote} from '../src/lib/audio/Instrument.svelte'
import {REDUCED_MOTION_QUERY} from '../src/lib/utils/reducedMotion'
import {reactiveProps} from './signals.svelte'
import {INSTRUMENTS} from './imports'

type Played = {keyframes: Keyframe[], cancel: ReturnType<typeof vi.fn>}

let played: Played[] = []
let reducedMotion = false
let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
const original = {matchMedia: window.matchMedia, animate: Element.prototype.animate}

beforeEach(() => {
    played = []
    reducedMotion = false
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        const matches = reducedMotion && query === REDUCED_MOTION_QUERY
        return Object.assign(list, {matches, media: query, onchange: null, addListener: () => {}, removeListener: () => {}}) as unknown as MediaQueryList
    }
    Element.prototype.animate = function (this: Element, keyframes) {
        const play: Played = {keyframes: keyframes as Keyframe[], cancel: vi.fn()}
        played.push(play)
        //finished at once, so a release never waits on the attack's tail
        return {cancel: play.cancel, playState: 'finished', finished: Promise.resolve()} as unknown as Animation
    }
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    window.matchMedia = original.matchMedia
    Element.prototype.animate = original.animate
})

function zenNote(held = false) {
    const note = new ObservableNote(0, {keyboard: 'Q'}, '', 'C', 0)
    const props = reactiveProps({
        note,
        noteText: 'C',
        noteImage: note.noteImage,
        instrumentName: INSTRUMENTS[0],
        keyPadding: 0.3,
        onClick: () => {},
        held,
    })
    mounted = mount(ZenNote, {target, props})
    flushSync()
    return {
        props,
        press() {
            note.data.animationId += 1
            flushSync()
        },
    }
}

/** Whether a recorded animation turns the note about its upright axis. */
const spins = (play: Played) => play.keyframes.some(keyframe => String(keyframe.transform).includes('rotateY'))

describe('the Zen Keyboard note\'s press spin', () => {
    it('spins on a press with motion, and not as the note first shows', () => {
        const {press} = zenNote()
        expect(played).toEqual([])
        press()
        expect(played).toHaveLength(1)
        expect(played.every(spins)).toBe(true)
    })

    it('does not spin, on a press or on a release, without motion', async () => {
        reducedMotion = true
        const {press, props} = zenNote(true)
        press()
        props.held = false
        flushSync()
        await Promise.resolve()
        expect(played).toEqual([])
    })

    it('lets go of a note held while the setting changed, back at full size and with no turn back', async () => {
        //held and pressed together, as the page does for a sustaining instrument
        const {props, press} = zenNote(true)
        press()
        expect(played).toHaveLength(1)
        const parked = played[0]
        reducedMotion = true
        props.held = false
        flushSync()
        //the release first waits out the attack's `finished`
        await Promise.resolve()
        await Promise.resolve()
        expect(parked.cancel).toHaveBeenCalled()
        expect(played).toHaveLength(1)
    })

    it('turns back on a release with motion', async () => {
        const {props, press} = zenNote(true)
        press()
        props.held = false
        flushSync()
        await Promise.resolve()
        await Promise.resolve()
        expect(played).toHaveLength(2)
        expect(String(played[1].keyframes.at(-1)?.transform)).toContain('rotateY(-360deg)')
    })
})
