import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

// The Listen button and the mini player (src/lib/components/music/ListenButton.svelte and
// MiniPlayer.svelte) in each of their states, over the listening store with its audio stood in
// for: the instruments load when the test says, and the audio clock is a number it moves.

/** What a component sees of a navigation as it begins (SvelteKit's beforeNavigate). */
type Navigating = {
    from: {url: URL, route: {id: string | null}} | null,
    to: {url: URL, route: {id: string | null}} | null,
    complete: Promise<void>,
}

const stand = vi.hoisted(() => ({
    t: 0,
    holdLoads: false,
    loads: [] as ((loaded: boolean) => void)[],
    after: [] as {handler: () => void, ms: number}[],
    leaving: [] as ((navigation: Navigating) => void)[],
}))
vi.mock('$app/navigation', () => ({
    goto: vi.fn(),
    afterNavigate: vi.fn(),
    beforeNavigate: (callback: (typeof stand.leaving)[number]) => { stand.leaving.push(callback) },
}))
vi.mock('../src/lib/stores/ListenStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/ListenStore.svelte')>()
    const listenStore = new real.ListenStore({
        audio: () => ({
            now: () => stand.t,
            start: async () => {},
            load: () => new Promise<boolean>(resolve => {
                if (stand.holdLoads) stand.loads.push(resolve)
                else resolve(true)
            }),
            lengthS: () => 0,
            sound: () => {},
            silence: () => {},
            release: () => {},
            onTeardown: () => () => {},
        }),
        timer: {setTimeout: () => 0, clearTimeout: () => {}},
        every: () => () => {},
        after: (handler, ms) => {
            const entry = {handler, ms}
            stand.after.push(entry)
            return () => { stand.after = stand.after.filter(other => other !== entry) }
        },
    })
    return {...real, listenStore}
})

import ListenButton from '../src/lib/components/music/ListenButton.svelte'
import MiniPlayer from '../src/lib/components/music/MiniPlayer.svelte'
import {listenStore, type ListenRequest} from '../src/lib/stores/ListenStore.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {INSTRUMENTS, RecordedNote, RecordedSong} from './imports'

function songOf() {
    const song = new RecordedSong('Listen test', [], [INSTRUMENTS[0]])
    song.pitch = 'C'
    song.notes = [0, 500, 1000, 3000].map((time, index) => new RecordedNote(60 + index, time, 0, 0))
    return song.serialize()
}

const requestOf = (key: string, author: string | null = 'Ana'): ListenRequest =>
    ({key, name: 'Song ' + key, author, song: async () => songOf()})

let target: HTMLDivElement
let mounted: ReturnType<typeof mount>[] = []

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    const part = mount(component, {target, props})
    mounted.push(part)
    flushSync()
    return part
}

/** Lets the listen's loading go on to where it waits next. */
const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
    flushSync()
}
/** Runs what the store asked to run after at most `ms`. */
const runAfter = (ms = 0) => {
    const due = stand.after.filter(entry => entry.ms <= ms)
    stand.after = stand.after.filter(entry => entry.ms > ms)
    for (const entry of due) entry.handler()
    flushSync()
}
/** A navigation from `from` to `to`, by path, with the route id SvelteKit gives each. */
function navigation(from: string, to: string): Navigating {
    // The library's pages are under a matched address (src/params/library.ts), as their ids say.
    const routeOf = (path: string) => path.split('?')[0].replace(/^\/library(?=\/|$)/, '/[library=library]')
    const at = (path: string) => ({url: new URL('http://localhost' + path), route: {id: routeOf(path)}})
    return {from: at(from), to: at(to), complete: Promise.resolve()}
}
const leave = (from: string, to: string) => {
    const going = navigation(from, to)
    for (const leaving of stand.leaving) leaving(going)
}
/** A pointer event of the pointer `pointerId` at `clientX` (jsdom has no PointerEvent of its own). */
function pointer(type: string, clientX: number, pointerId = 1) {
    const event = new MouseEvent(type, {clientX, bubbles: true})
    Object.defineProperty(event, 'pointerId', {value: pointerId})
    return event
}
const labels = () => [...target.querySelectorAll('.listen-button')].map(button => button.getAttribute('aria-label'))

beforeEach(() => {
    music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
    stand.t = 0
    stand.holdLoads = false
    stand.loads = []
    stand.after = []
    stand.leaving = []
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    for (const part of mounted) unmount(part)
    mounted = []
    target.remove()
    listenStore.stop()
    music.service = null
})

describe('the Listen button', () => {
    it('offers to listen, spins while the song loads, then pauses: the same wherever the song is shown', async () => {
        stand.holdLoads = true
        show(ListenButton, {song: requestOf('a')})
        show(ListenButton, {song: requestOf('a')})
        show(ListenButton, {song: requestOf('b')})
        expect(labels()).toEqual(['Listen to "Song a"', 'Listen to "Song a"', 'Listen to "Song b"'])

        target.querySelector<HTMLButtonElement>('.listen-button')?.click()
        await settle()
        expect(labels()).toEqual(['Loading "Song a"…', 'Loading "Song a"…', 'Listen to "Song b"'])
        expect(target.querySelectorAll('.listen-spinner')).toHaveLength(2)

        stand.loads[0](true)
        await settle()
        expect(labels()).toEqual(['Pause "Song a"', 'Pause "Song a"', 'Listen to "Song b"'])
        expect(target.querySelectorAll('.listen-spinner')).toHaveLength(0)

        // The second button of the same song pauses it.
        target.querySelectorAll<HTMLButtonElement>('.listen-button')[1].click()
        flushSync()
        expect(listenStore.current?.phase).toBe('paused')
        expect(labels()).toEqual(['Listen to "Song a"', 'Listen to "Song a"', 'Listen to "Song b"'])
    })

    it('says its word on a page', async () => {
        show(ListenButton, {song: requestOf('a'), labelled: true})
        const button = () => target.querySelector<HTMLButtonElement>('.listen-button')
        expect(button()?.textContent?.trim()).toBe('Listen')
        button()?.click()
        await settle()
        expect(button()?.textContent?.trim()).toBe('Pause')
        expect(button()?.classList.contains('active')).toBe(true)
    })

    it('stops the listen when the person leaves the page, but not for a change of the address\'s query', async () => {
        show(ListenButton, {song: requestOf('a')})
        target.querySelector<HTMLButtonElement>('.listen-button')?.click()
        await settle()
        leave('/library', '/library?search=moon')
        expect(listenStore.current?.phase).toBe('playing')
        leave('/library', '/player')
        expect(listenStore.current).toBeNull()
    })

    it('stops the listen once no button shows it, as when a dialog closes', async () => {
        const button = show(ListenButton, {song: requestOf('a')})
        target.querySelector<HTMLButtonElement>('.listen-button')?.click()
        await settle()
        unmount(button)
        mounted = mounted.filter(part => part !== button)
        runAfter()
        expect(listenStore.current).toBeNull()
    })
})

describe('the mini player', () => {
    const player = () => target.querySelector('.mini-player')
    const play = () => target.querySelector<HTMLButtonElement>('.mini-player-play')
    const bar = () => target.querySelector<HTMLElement>('.mini-player-bar')

    it('shows nothing while nothing is listened to', () => {
        show(MiniPlayer, {})
        expect(player()).toBeNull()
        expect(target.querySelector('.mini-player-room')).toBeNull()
    })

    it('shows the song and who made it, loading, then playing, with the time', async () => {
        stand.holdLoads = true
        show(MiniPlayer, {})
        void listenStore.listen(requestOf('a'))
        await settle()
        expect(player()?.getAttribute('aria-label')).toBe('Now playing')
        expect(target.querySelector('.mini-player-name')?.textContent).toBe('Song a')
        expect(target.querySelector('.mini-player-author')?.textContent).toBe('Ana')
        expect(play()?.disabled).toBe(true)
        expect(target.querySelector('.mini-player-spinner')).not.toBeNull()
        expect(bar()?.getAttribute('aria-disabled')).toBe('true')
        expect(bar()?.tabIndex).toBe(-1)

        stand.loads[0](true)
        await settle()
        expect(play()?.disabled).toBe(false)
        expect(play()?.getAttribute('aria-label')).toBe('Pause')
        expect(bar()?.getAttribute('aria-disabled')).toBe('false')
        expect(bar()?.getAttribute('aria-label')).toBe('Position in the song')
        expect(bar()?.getAttribute('aria-valuetext')).toBe('0:00 of 0:03')
        expect(target.querySelector('.mini-player-time')?.textContent?.trim()).toBe('0:00 / 0:03')

        play()?.click()
        flushSync()
        expect(listenStore.current?.phase).toBe('paused')
        expect(play()?.getAttribute('aria-label')).toBe('Play')
        play()?.click()
        await settle()
        expect(listenStore.current?.phase).toBe('playing')
    })

    it('says the length the page gave the song, wherever its sound ends: the bar runs on, the time does not', async () => {
        show(MiniPlayer, {})
        // The notes' sound ends at 3 s; the page says the song is 2 s long, as a Published Song's facts do.
        await listenStore.listen({...requestOf('a'), lengthS: 2})
        flushSync()
        expect(listenStore.current?.durationS).toBe(3)
        expect(target.querySelector('.mini-player-time')?.textContent?.trim()).toBe('0:00 / 0:02')
        expect(bar()?.getAttribute('aria-valuetext')).toBe('0:00 of 0:02')
        listenStore.seek(2.8)
        flushSync()
        expect(target.querySelector('.mini-player-time')?.textContent?.trim()).toBe('0:02 / 0:02')
        expect(bar()?.getAttribute('aria-valuetext')).toBe('0:02 of 0:02')
        // The bar is of the sound: near its end, not past it.
        expect(target.querySelector<HTMLElement>('.mini-player-current')?.style.transform).toBe('scaleX(0.9333)')
    })

    it('shows no one when no one is named', async () => {
        show(MiniPlayer, {})
        await listenStore.listen(requestOf('a', null))
        flushSync()
        expect(target.querySelector('.mini-player-author')).toBeNull()
    })

    it('moves the song by its keys and by dragging its bar, showing the dragged time until let go', async () => {
        show(MiniPlayer, {})
        await listenStore.listen(requestOf('a'))
        flushSync()
        const slider = bar()
        if (slider === null) throw new Error('no bar')
        slider.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true}))
        flushSync()
        expect(listenStore.current?.positionS).toBe(0)

        slider.getBoundingClientRect = () => DOMRect.fromRect({x: 0, y: 0, width: 300, height: 20})
        slider.dispatchEvent(pointer('pointerdown', 100))
        flushSync()
        expect(slider.getAttribute('aria-valuetext')).toBe('0:01 of 0:03')
        // Not moved before it is let go.
        expect(listenStore.current?.positionS).toBe(0)
        slider.dispatchEvent(pointer('pointermove', 200))
        slider.dispatchEvent(pointer('pointerup', 200))
        flushSync()
        expect(listenStore.current?.positionS).toBe(2)
        expect(slider.getAttribute('aria-valuetext')).toBe('0:02 of 0:03')

        slider.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', bubbles: true}))
        flushSync()
        expect(listenStore.current).toMatchObject({phase: 'playing', positionS: 0})
        // The very end: the song is over, and waits at its start.
        slider.dispatchEvent(new KeyboardEvent('keydown', {key: 'End', bubbles: true}))
        flushSync()
        expect(listenStore.current).toMatchObject({phase: 'paused', positionS: 0})
    })

    it('a drag belongs to its pointer and its song: another pointer, or another song, does not move it', async () => {
        show(MiniPlayer, {})
        await listenStore.listen(requestOf('a'))
        listenStore.pause()
        flushSync()
        const slider = () => {
            const found = bar()
            if (found === null) throw new Error('no bar')
            found.getBoundingClientRect = () => DOMRect.fromRect({x: 0, y: 0, width: 300, height: 20})
            return found
        }
        slider().dispatchEvent(pointer('pointerdown', 100, 1))
        // A second finger neither drags nor lets go of the first one's drag.
        slider().dispatchEvent(pointer('pointerdown', 250, 2))
        slider().dispatchEvent(pointer('pointermove', 250, 2))
        slider().dispatchEvent(pointer('pointerup', 250, 2))
        flushSync()
        expect(slider().getAttribute('aria-valuetext')).toBe('0:01 of 0:03')
        expect(listenStore.current?.positionS).toBe(0)

        // Another song starts while the bar is held: the drag does not move it, nor shows.
        await listenStore.listen(requestOf('b'))
        listenStore.pause()
        flushSync()
        expect(slider().getAttribute('aria-valuetext')).toBe('0:00 of 0:03')
        slider().dispatchEvent(pointer('pointermove', 200, 1))
        slider().dispatchEvent(pointer('pointerup', 200, 1))
        flushSync()
        expect(listenStore.current).toMatchObject({key: 'b', positionS: 0})
    })

    it('a drag that loses its pointer shows the song where it is again, and moves nothing', async () => {
        show(MiniPlayer, {})
        await listenStore.listen(requestOf('a'))
        listenStore.pause()
        flushSync()
        const slider = bar()
        if (slider === null) throw new Error('no bar')
        slider.getBoundingClientRect = () => DOMRect.fromRect({x: 0, y: 0, width: 300, height: 20})
        slider.dispatchEvent(pointer('pointerdown', 200))
        flushSync()
        expect(slider.getAttribute('aria-valuetext')).toBe('0:02 of 0:03')
        slider.dispatchEvent(pointer('lostpointercapture', 200))
        flushSync()
        expect(slider.getAttribute('aria-valuetext')).toBe('0:00 of 0:03')
        slider.dispatchEvent(pointer('pointerup', 200))
        flushSync()
        expect(listenStore.current?.positionS).toBe(0)
    })

    it('closing it gives the focus back to the button the listen was started from, while it is there', async () => {
        show(ListenButton, {song: requestOf('a')})
        show(MiniPlayer, {})
        const button = target.querySelector<HTMLButtonElement>('.listen-button')
        button?.click()
        await settle()
        const close = () => target.querySelector<HTMLButtonElement>('.mini-player-close')
        close()?.focus()
        close()?.click()
        flushSync()
        expect(document.activeElement).toBe(button)
        // Started from a button that is gone: the focus is left where it falls.
        button?.click()
        await settle()
        button?.remove()
        close()?.click()
        flushSync()
        expect(listenStore.current).toBeNull()
    })

    it('stops the song with its cross', async () => {
        show(MiniPlayer, {})
        await listenStore.listen(requestOf('a'))
        flushSync()
        const close = target.querySelector<HTMLButtonElement>('.mini-player-close')
        expect(close?.getAttribute('aria-label')).toBe('Stop and close')
        close?.click()
        flushSync()
        expect(listenStore.current).toBeNull()
        expect(player()).toBeNull()
    })

    it('carries the listen when the person leaves the page, and stops it when the next page has none', async () => {
        const mini = show(MiniPlayer, {})
        await listenStore.listen(requestOf('a'))
        leave('/library', '/library/song')
        unmount(mini)
        mounted = []
        await settle()
        runAfter()
        expect(listenStore.current?.phase).toBe('playing')
        // No mini player came in the time a page has to show one.
        runAfter(1500)
        expect(listenStore.current).toBeNull()
    })
})
