import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// A Published Song's sheet following its listen (src/lib/components/music/library/SongSheet.svelte):
// while the song the panel shows is the one listened to, the frame being heard carries the mark and
// the panel is asked to scroll its row to the middle; paused, the mark stays where the listen
// stands; another song's listen, or none, no mark. The listening store runs with its audio stood in
// for, as in test/listenComponents.test.ts: the audio clock is a number the test moves. jsdom does no
// layout, so a frame's height and the panel's box are given here, and the panel's scroll is recorded.

const stand = vi.hoisted(() => ({t: 0}))
// SHEET_PLAYHEAD (sheetFollowConfig.ts) is the code's own constant; here a test may turn it on.
const sheetConfig = vi.hoisted(() => ({playhead: false}))
vi.mock('../src/lib/components/pages/SheetVisualizer/sheetFollowConfig', () => ({
    get SHEET_PLAYHEAD() {
        return sheetConfig.playhead
    },
}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/library/song'), state: {}, status: 200}}))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('../src/lib/stores/ListenStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/ListenStore.svelte')>()
    const listenStore = new real.ListenStore({
        audio: () => ({
            now: () => stand.t,
            start: async () => {},
            load: async () => true,
            lengthS: () => 0,
            sound: () => {},
            silence: () => {},
            retract: () => {},
            release: () => {},
            onTeardown: () => () => {},
        }),
        timer: {setTimeout: () => 0, clearTimeout: () => {}},
        every: () => () => {},
        after: () => () => {},
    })
    return {...real, listenStore}
})

import SongSheet from '../src/lib/components/music/library/SongSheet.svelte'
import {listenStore, type ListenRequest} from '../src/lib/stores/ListenStore.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {INSTRUMENTS, RecordedNote, RecordedSong} from './imports'

/** The key the page's Listen gives the song shown (listenKeyOf). */
const KEY = 'library:song000000000001:1'
/** A frame's height, and the panel's box: its height and how far its content runs. */
const FRAME = 60
const BOX = 150
const CONTENT = 1000

/**
 * Thirty notes a tenth of a second apart: thirty frames, the frame heard at `s` seconds the one at
 * `floor(s * 10)`; seven a row, the Sheet Visualizer's own setting, so five rows.
 */
const EVEN_TIMES = Array.from({length: 30}, (_, index) => index * 100)
/** When the song's notes are, in ms: EVEN_TIMES unless a test gives its own. */
let noteTimes = EVEN_TIMES
function songOf() {
    const song = new RecordedSong('Sheet test', [], [INSTRUMENTS[0]])
    song.pitch = 'C'
    song.notes = noteTimes.map((time, index) => new RecordedNote(60 + (index % 8), time, 0, 0))
    return song
}
const requestOf = (key: string): ListenRequest => ({key, name: 'Song ' + key, author: 'Ana', song: async () => songOf().serialize()})

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
/** Where the panel was asked to scroll, in order. */
let scrolls: {top: number, behavior: string}[] = []
let reduceMotion = false

const frames = () => [...target.querySelectorAll('.song-sheet-frames > .frame-outer-background')]
/** The indexes of the frames that carry the mark. */
const marked = () => frames().flatMap((frame, index) => (frame.hasAttribute('data-heard') ? [index] : []))
const sheet = () => target.querySelector('.song-sheet')
/** The frame the listen is at now, by the song's own times. */
const heardNow = () => Math.floor(listenStore.positionNow() * 10 + 1e-9)
/** The rows' gap, as the panel reads it. */
function gapOf() {
    const grid = target.querySelector('.song-sheet-frames')
    return grid === null ? 0 : Number.parseFloat(getComputedStyle(grid).rowGap) || 0
}
/**
 * The scroll that puts `row` in the middle of the panel, as the Player centres its current frame,
 * the rows beginning `start` down the box, under its title.
 */
function centred(row: number, start = 0) {
    return Math.max(0, Math.min(start + row * (FRAME + gapOf()) + FRAME / 2 - BOX / 2, CONTENT - BOX))
}
/** Lets a few animation frames go by, which is when a playing listen is read off the clock. */
const frameGoesBy = () => new Promise(resolve => setTimeout(resolve, 60))

/** Draws the panel; `start` is where its rows begin in the box, under its title (0: jsdom's own). */
function showSheet(start?: number) {
    mounted = mount(SongSheet, {target, props: {song: songOf(), listenKey: KEY}})
    flushSync()
    const view = target.querySelector<HTMLElement>('.song-sheet-view')
    if (view === null) throw new Error('no sheet drawn')
    const grid = view.querySelector<HTMLElement>('.song-sheet-frames')
    if (start !== undefined && grid !== null) Object.defineProperty(grid, 'offsetTop', {get: () => start, configurable: true})
    let top = 0
    Object.defineProperty(view, 'clientHeight', {get: () => BOX, configurable: true})
    Object.defineProperty(view, 'scrollHeight', {get: () => CONTENT, configurable: true})
    Object.defineProperty(view, 'scrollTop', {get: () => top, set: (value: number) => { top = value }, configurable: true})
    view.scrollTo = ((options: ScrollToOptions) => {
        scrolls.push({top: options.top ?? 0, behavior: options.behavior ?? 'auto'})
        top = options.top ?? 0
    }) as typeof view.scrollTo
}

/** Lets the listen's loading go on to where it waits next. */
const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
    flushSync()
}

beforeEach(() => {
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        const matches = reduceMotion && query.includes('prefers-reduced-motion')
        return Object.assign(list, {matches, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        return DOMRect.fromRect({x: 0, y: 0, width: 80, height: this.classList.contains('frame-outer-background') ? FRAME : 0})
    })
    music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
    localStorage.clear()
    stand.t = 0
    sheetConfig.playhead = false
    noteTimes = EVEN_TIMES
    scrolls = []
    reduceMotion = false
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    listenStore.stop()
    music.service = null
    vi.restoreAllMocks()
})

describe('the Sheet panel following the listen', () => {
    it('marks the frame being heard while this song plays, read off the audio clock, and asks the panel to centre its row', async () => {
        showSheet()
        expect(frames()).toHaveLength(21)
        expect(marked()).toEqual([])
        expect(sheet()?.classList.contains('song-sheet-followed')).toBe(false)

        await listenStore.listen(requestOf(KEY))
        await settle()
        expect(listenStore.current?.phase).toBe('playing')
        // Before the first note, the first frame; the whole sheet is behind the fade, to scroll through.
        expect(marked()).toEqual([0])
        expect(sheet()?.classList.contains('song-sheet-followed')).toBe(true)
        expect(sheet()?.classList.contains('song-sheet-cut')).toBe(true)
        expect(frames()).toHaveLength(30)
        // The first row is already where it is centred: nothing to scroll.
        expect(scrolls).toEqual([])

        listenStore.seek(1.25)
        flushSync()
        await vi.waitFor(() => expect(marked()).toEqual([12]))
        await vi.waitFor(() => expect(scrolls.at(-1)).toEqual({top: centred(1), behavior: 'instant'}))

        // Playing on: the mark moves with the clock, not only when the mini player's time does.
        const before = listenStore.positionNow()
        stand.t += 1
        await frameGoesBy()
        expect(listenStore.positionNow()).toBeGreaterThan(before + 0.8)
        await vi.waitFor(() => expect(marked()).toEqual([heardNow()]))
        expect(heardNow()).toBeGreaterThanOrEqual(21)
        await vi.waitFor(() => expect(scrolls.at(-1)).toEqual({top: centred(3), behavior: 'instant'}))
    })

    it('marks a rest\'s empty frame too as its time comes, and draws no playhead', async () => {
        // Three notes, a second and a half of silence (drawn as bare rest frames, each with its
        // share of the silence's time), then three more.
        noteTimes = [0, 100, 200, 1700, 1800, 1900]
        showSheet()
        await listenStore.listen(requestOf(KEY))
        await settle()
        expect(target.querySelector('.sheet-playhead')).toBeNull()
        const rests = frames().flatMap((frame, index) => (frame.querySelector('.visualizer-ball') === null ? [] : [index]))
        expect(rests.length).toBeGreaterThan(1)
        // The silence, 0.2s to 1.7s, is shared evenly by the last note's frame and the three rests'
        // (0.375s each): the mark steps through each rest's frame in its share.
        expect(rests).toEqual([3, 4, 5])
        for (const [s, frame] of [[0.5, 2], [0.7, 3], [1.1, 4], [1.5, 5]]) {
            listenStore.seek(s)
            flushSync()
            await vi.waitFor(() => expect(marked()).toEqual([frame]))
        }
        listenStore.seek(1.75)
        flushSync()
        await vi.waitFor(() => expect(marked()).toEqual([rests[rests.length - 1] + 1]))
    })

    it('with the playhead (SHEET_PLAYHEAD), marks only a frame with notes: through a rest the mark stays on the last one heard', async () => {
        sheetConfig.playhead = true
        noteTimes = [0, 100, 200, 1700, 1800, 1900]
        showSheet()
        expect(target.querySelector('.song-sheet-frames > .sheet-playhead')).not.toBeNull()
        await listenStore.listen(requestOf(KEY))
        await settle()
        const rests = frames().flatMap((frame, index) => (frame.querySelector('.visualizer-ball') === null ? [] : [index]))
        expect(rests.length).toBeGreaterThan(1)
        const before = rests[0] - 1
        const after = rests[rests.length - 1] + 1
        for (const s of [0.5, 1, 1.5]) {
            listenStore.seek(s)
            flushSync()
            await vi.waitFor(() => expect(marked()).toEqual([before]))
        }
        listenStore.seek(1.75)
        flushSync()
        await vi.waitFor(() => expect(marked()).toEqual([after]))
    })

    it('paused, keeps the mark where the listen stands, which a seek moves and the clock does not', async () => {
        showSheet()
        await listenStore.listen(requestOf(KEY))
        await settle()
        listenStore.seek(2.05)
        flushSync()
        await vi.waitFor(() => expect(marked()).toEqual([20]))
        listenStore.pause()
        flushSync()
        expect(listenStore.current?.phase).toBe('paused')
        const at = heardNow()
        await vi.waitFor(() => expect(marked()).toEqual([at]))
        stand.t += 5
        await frameGoesBy()
        flushSync()
        expect(marked()).toEqual([at])
        expect(sheet()?.classList.contains('song-sheet-followed')).toBe(true)

        // A seek while paused moves the mark, and the panel back to the row it is in.
        listenStore.seek(0.45)
        flushSync()
        expect(listenStore.current?.phase).toBe('paused')
        await vi.waitFor(() => expect(marked()).toEqual([4]))
        await vi.waitFor(() => expect(scrolls.at(-1)).toEqual({top: centred(0), behavior: 'instant'}))
    })

    it('another song\'s listen, or none, leaves no mark and the sheet at its start', async () => {
        showSheet()
        await listenStore.listen(requestOf(KEY))
        await settle()
        listenStore.seek(2.05)
        flushSync()
        await vi.waitFor(() => expect(marked()).toEqual([20]))
        await vi.waitFor(() => expect(scrolls.at(-1)?.top).toBeGreaterThan(0))

        // Another song: this sheet is not followed, and is back at its first rows.
        await listenStore.listen(requestOf('library:song000000000002:1'))
        await settle()
        expect(listenStore.current?.phase).toBe('playing')
        expect(marked()).toEqual([])
        expect(sheet()?.classList.contains('song-sheet-followed')).toBe(false)
        expect(frames()).toHaveLength(21)
        await vi.waitFor(() => expect(scrolls.at(-1)?.top).toBe(0))

        // This song again, then stopped: no mark.
        await listenStore.listen(requestOf(KEY))
        await settle()
        expect(marked()).toEqual([0])
        listenStore.stop()
        flushSync()
        expect(listenStore.current).toBeNull()
        expect(marked()).toEqual([])
        // Closed while this sheet followed it: no mark, and the sheet stays laid out where it stood.
        expect(sheet()?.classList.contains('song-sheet-followed')).toBe(true)
    })

    it('scrolls at once, not smoothly, for a person who asks for less motion', async () => {
        reduceMotion = true
        showSheet()
        await listenStore.listen(requestOf(KEY))
        await settle()
        listenStore.seek(1.25)
        flushSync()
        await vi.waitFor(() => expect(marked()).toEqual([12]))
        await vi.waitFor(() => expect(scrolls.at(-1)).toEqual({top: centred(1), behavior: 'instant'}))
    })

    it('centres the heard row counting where the rows begin in the box, under its title, and folds the box to the title and three rows', async () => {
        const START = 40
        showSheet(START)
        await listenStore.listen(requestOf(KEY))
        await settle()
        const view = target.querySelector<HTMLElement>('.song-sheet-view')
        // Followed in the first rows, the box keeps its title and the first rows' height.
        await vi.waitFor(() => expect(view?.style.height).toBe(`${START + 3 * FRAME + 2 * gapOf()}px`))
        listenStore.seek(2.05)
        flushSync()
        await vi.waitFor(() => expect(marked()).toEqual([20]))
        await vi.waitFor(() => expect(scrolls.at(-1)).toEqual({top: centred(2, START), behavior: 'instant'}))
        expect(centred(2, START)).not.toBe(centred(2))
    })
})

describe('the Sheet panel\'s box and its pill', () => {
    it('puts the "Sheet" heading first in the box that scrolls, still naming the section', () => {
        showSheet()
        const view = target.querySelector('.song-sheet-view')
        const heading = view?.firstElementChild ?? null
        expect(heading?.classList.contains('song-sheet-heading')).toBe(true)
        expect(heading?.querySelector('h2')?.id).toBe('song-sheet-title')
        // The frames come after it, in the same box.
        expect(heading?.nextElementSibling?.classList.contains('song-sheet-frames')).toBe(true)
        expect(sheet()?.tagName).toBe('SECTION')
        expect(document.getElementById(sheet()?.getAttribute('aria-labelledby') ?? '')?.textContent?.trim()).toBe('Sheet')
        expect(target.querySelectorAll('#song-sheet-title')).toHaveLength(1)
    })

    it('serves both states with one pill over the fade, its words and aria-expanded saying which', () => {
        showSheet()
        const pill = () => [...target.querySelectorAll<HTMLButtonElement>('.song-sheet-toggle')]
        const shown = pill()[0]
        expect(pill()).toHaveLength(1)
        expect(shown.closest('.song-sheet-more')).not.toBeNull()
        expect(shown.textContent?.trim()).toBe('Show full sheet')
        expect(shown.getAttribute('aria-expanded')).toBe('false')
        expect(sheet()?.classList.contains('song-sheet-cut')).toBe(true)
        expect(target.querySelector('.song-sheet-fade')).not.toBeNull()
        expect(frames()).toHaveLength(21)

        shown.click()
        flushSync()
        // The same pill, at the same place, over the same fade.
        expect(pill()).toEqual([shown])
        expect(shown.textContent?.trim()).toBe('Show less')
        expect(shown.getAttribute('aria-expanded')).toBe('true')
        expect(sheet()?.classList.contains('song-sheet-whole')).toBe(true)
        expect(sheet()?.classList.contains('song-sheet-cut')).toBe(false)
        expect(target.querySelector('.song-sheet-fade')).not.toBeNull()
        expect(frames()).toHaveLength(30)

        shown.click()
        flushSync()
        expect(pill()).toEqual([shown])
        expect(shown.textContent?.trim()).toBe('Show full sheet')
        expect(shown.getAttribute('aria-expanded')).toBe('false')
        expect(frames()).toHaveLength(21)
    })
})
