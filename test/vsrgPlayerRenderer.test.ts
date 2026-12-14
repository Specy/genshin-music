import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {flushSync} from 'svelte'

/**
 * The VSRG player renderer renders on demand, at most once a frame, runs its frame loop only while
 * a run plays, and paints its hit objects from sprite pools.
 *
 * What each claim rides on:
 *  - `Application.render` is called by the renderer's frame and nothing else. The fake has no
 *    ticker, and the renderer passes `autoStart: false` so that a real one would not render either,
 *    which is what makes counting the explicit calls mean anything.
 *  - the frame loop is FrameLoop on requestAnimationFrame, stubbed here by a fake display whose
 *    frames are delivered by hand. A frame still pending is either a run playing or a single draw
 *    somebody asked for; once that draw has run, a stopped loop leaves nothing pending.
 *  - a Sprite constructed after the first pass over a run is a pool that grew, and one destroyed
 *    is a pool thrown away.
 */

const counters = vi.hoisted(() => ({
    sprites: {constructed: 0, destroyed: 0},
    /**
     * What a paint handed pixi to do: `changes` counts writes of a NEW value to a container's place,
     * size, texture or visibility (pixi's setters return at once on an unchanged value, so a write
     * of the same value is no work), `structure` counts children added, removed or reordered and
     * visibility flipped, which is what makes pixi rebuild a render group's instructions.
     */
    work: {changes: 0, structure: 0},
    reset() {
        this.sprites = {constructed: 0, destroyed: 0}
        this.work = {changes: 0, structure: 0}
    },
}))

const pixi = vi.hoisted(() => {
    class FakeTexture {
        destroy() {}
    }

    class FakeContainer {
        children: FakeContainer[] = []
        parent: FakeContainer | null = null
        destroyed = false
        angle = 0
        eventMode = 'passive'
        /** How many new values this container was handed (see counters.work). */
        changes = 0
        private values = {x: 0, y: 0, width: 0, height: 0}
        private shown = true

        private write(key: 'x' | 'y' | 'width' | 'height', value: number) {
            if (this.values[key] === value) return
            this.values[key] = value
            this.changes++
            counters.work.changes++
        }

        get x() { return this.values.x }
        set x(value: number) { this.write('x', value) }
        get y() { return this.values.y }
        set y(value: number) { this.write('y', value) }
        get width() { return this.values.width }
        set width(value: number) { this.write('width', value) }
        get height() { return this.values.height }
        set height(value: number) { this.write('height', value) }

        get visible(): boolean {
            return this.shown
        }

        set visible(value: boolean) {
            if (value === this.shown) return
            this.shown = value
            this.changes++
            counters.work.changes++
            counters.work.structure++
        }
        //assigned, not called: the renderer writes `sprite.anchor = 0.5` and
        //`sprite.anchor = PIXI_CENTER_X_END_Y`, so this has to be a plain writable field
        anchor: unknown = 0
        //pixi's `isRenderGroup`, and how many groups were made for this container: turning it on
        //makes one, as pixi's enableRenderGroup does
        renderGroupsMade = 0
        private renderGroup = false

        get isRenderGroup(): boolean {
            return this.renderGroup
        }

        set isRenderGroup(value: boolean) {
            if (value && !this.renderGroup) this.renderGroupsMade++
            this.renderGroup = value
        }

        addChild<T extends FakeContainer>(...children: T[]): T {
            for (const child of children) this.addChildAt(child, this.children.length)
            return children[0]
        }

        addChildAt<T extends FakeContainer>(child: T, index: number): T {
            if (child.parent) child.parent.removeChild(child)
            this.children.splice(index, 0, child)
            child.parent = this
            counters.work.structure++
            return child
        }

        swapChildren(child: FakeContainer, child2: FakeContainer) {
            const index = this.children.indexOf(child)
            const index2 = this.children.indexOf(child2)
            this.children[index] = child2
            this.children[index2] = child
            counters.work.structure++
        }

        removeChild<T extends FakeContainer>(child: T): T {
            const index = this.children.indexOf(child)
            if (index !== -1) {
                this.children.splice(index, 1)
                child.parent = null
                counters.work.structure++
            }
            return child
        }

        removeChildren(): FakeContainer[] {
            const children = this.children
            this.children = []
            for (const child of children) child.parent = null
            if (children.length > 0) counters.work.structure++
            return children
        }

        destroy(options?: boolean | {children?: boolean}) {
            this.destroyed = true
            if (typeof options === 'object' && options.children) {
                const children = this.children
                this.children = []
                for (const child of children) child.destroy(options)
            }
        }
    }

    class FakeGraphics extends FakeContainer {
        clear() { return this }
        rect() { return this }
        roundRect() { return this }
        circle() { return this }
        moveTo() { return this }
        lineTo() { return this }
        fill() { return this }
        stroke() { return this }
    }

    class FakeSprite extends FakeContainer {
        private current: FakeTexture | undefined

        constructor(texture?: FakeTexture) {
            super()
            this.current = texture
            counters.sprites.constructed++
        }

        get texture(): FakeTexture | undefined {
            return this.current
        }

        set texture(value: FakeTexture | undefined) {
            if (value === this.current) return
            this.current = value
            this.changes++
            counters.work.changes++
        }

        override destroy(options?: boolean | {children?: boolean}) {
            super.destroy(options)
            counters.sprites.destroyed++
        }
    }

    class FakeRectangle {
        constructor(_x: number, _y: number, _width: number, _height: number) {}
    }

    interface InitOptions {
        preference?: string | string[]
        autoStart?: boolean
        background?: unknown
        backgroundAlpha?: number
        powerPreference?: string
        eventFeatures?: Record<string, boolean>
        eventMode?: string
    }

    const applications: FakeApplication[] = []

    class FakeApplication {
        readonly canvas = document.createElement('canvas')
        readonly stage = new FakeContainer()
        readonly renderer = {
            background: {color: 0 as unknown},
            resize: vi.fn(),
            generateTexture: vi.fn(() => new FakeTexture()),
        }
        initOptions: InitOptions | undefined
        readonly render = vi.fn()

        constructor() {
            applications.push(this)
        }

        async init(options?: InitOptions) {
            this.initOptions = options
        }

        destroy() {}
    }

    return {
        Application: FakeApplication,
        Container: FakeContainer,
        Graphics: FakeGraphics,
        Rectangle: FakeRectangle,
        Sprite: FakeSprite,
        Texture: FakeTexture,
        applications,
    }
})

vi.mock('pixi.js', () => pixi)

import {INSTRUMENTS, VsrgSong} from './imports'
import {ThemeProvider} from '$core/theme/ThemeProvider.svelte'
import {vsrgPlayfield} from '$cmp/pages/VsrgPlayer/vsrgPlayfield'
import {WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS} from '$cmp/pixiContextRecovery'
import {PARKED_X} from '$cmp/pixiSpriteSlots'
import {HitObjectStatus} from '$cmp/pages/VsrgPlayer/pressTarget'
import {vsrgPlayerStore} from '$stores/VsrgPlayerStore.svelte'
import {
    VsrgPlayerRenderer,
    type VsrgPlayerRendererState,
} from '$cmp/pages/VsrgPlayer/VsrgPlayerRenderer'

type FakeNode = InstanceType<typeof pixi.Container>
type FakeSpriteNode = InstanceType<typeof pixi.Sprite>
type FakeApp = (typeof pixi.applications)[number]

const HZ_60 = 1000 / 60

/**
 * A display, as the frame loop sees one: requestAnimationFrame and cancelAnimationFrame stubbed,
 * and frames delivered by hand. A callback requested while a frame runs waits for the next frame,
 * as in a browser.
 */
function fakeDisplay() {
    const pending = new Map<number, FrameRequestCallback>()
    let nextId = 1
    let now = 5000
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        const id = nextId++
        pending.set(id, callback)
        return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
        pending.delete(id)
    })
    return {
        frames(count: number) {
            for (let i = 0; i < count; i++) {
                now += HZ_60
                const due = [...pending.values()]
                pending.clear()
                for (const callback of due) callback(now)
            }
        },
        get now() {
            return now
        },
        get pending() {
            return pending.size
        },
    }
}

// The canvas measures 400x800 and the notes fall it in 1000 ms, so on a 4-key song a lane is
// 100 px wide, a note 60 px, and a millisecond of song 0.8 px. Computed the way the renderer
// computes them, so the expected positions below are the same doubles and compare exactly.
const WIDTH = 400
const HEIGHT = 800
const SCROLL_SPEED = 1000
const KEY_WIDTH = WIDTH / 4
const NOTE_SIZE = KEY_WIDTH * 0.6
const HALF_NOTE = NOTE_SIZE / 2
const SCALE = HEIGHT / SCROLL_SPEED

/** The five layers under the scrolling container, in their z-order. */
interface Layers {
    lines: FakeNode
    trails: FakeNode
    endCaps: FakeNode
    startCaps: FakeNode
    taps: FakeNode
}

/**
 * The scrolling container is the stage child that holds five layers; the field beside it holds
 * one Graphics. The layers are read by POSITION on purpose: their order is the z-order, which is
 * part of what is under test.
 */
function findLayers(stage: FakeNode): Layers {
    const scrolling = stage.children.filter(child => child.children.length === 5)
    if (scrolling.length !== 1) throw new Error('the stage no longer holds one container of five layers')
    const [lines, trails, endCaps, startCaps, taps] = scrolling[0].children
    return {lines, trails, endCaps, startCaps, taps}
}

/** The sprites under `node`, depth first: the order pixi draws them in. */
function spritesUnder(node: FakeNode): FakeSpriteNode[] {
    const sprites: FakeSpriteNode[] = []
    for (const child of node.children) {
        if (child instanceof pixi.Sprite) sprites.push(child)
        else sprites.push(...spritesUnder(child))
    }
    return sprites
}

/** What a layer draws, in the order it draws it: its sprites neither hidden nor parked. */
function drawn(layer: FakeNode): FakeSpriteNode[] {
    return spritesUnder(layer).filter(sprite => sprite.visible && sprite.x !== PARKED_X)
}

/** Where a chord line was painted; the expectations are computed as the renderer computes them. */
function placed(sprite: FakeSpriteNode) {
    return {x: sprite.x, y: sprite.y, width: sprite.width}
}

function at(sprite: FakeSpriteNode) {
    return {x: sprite.x, y: sprite.y}
}

/** The same layer objects, in the same order - identity, not a deep comparison. */
function expectSameNodes(actual: FakeNode[], expected: FakeNode[]) {
    expect(actual.length).toBe(expected.length)
    actual.forEach((node, i) => expect(node).toBe(expected[i]))
}

function byPlace(a: {x: number, y: number}, b: {x: number, y: number}) {
    return a.y - b.y || a.x - b.x
}

interface Harness {
    app: FakeApp
    layers: Layers
    /** Where the run's clock answers the run is, in ms (VsrgRunAudio.positionMs). */
    position: {ms: number}
    /** The time each read of the run's clock was asked at: a frame's own, or undefined for "now". */
    reads: (number | undefined)[]
    /** Every run timestamp the renderer ticked at. */
    ticks: number[]
    /** Every note a press hit, as the renderer handed it to be sounded. */
    hits: {lane: number, timestamp: number, instrumentIndex: number}[]
    /** How many presses hit nothing. */
    emptyPresses: {count: number}
    renderer: VsrgPlayerRenderer
    setPlaying(isPlaying: boolean): void
    /** Picks `song` to play, as the page does, and lets the store's subscriber deliver it. */
    play(song: VsrgSong): void
    destroy(): void
}

async function mount(options: {isPlaying?: boolean} = {}): Promise<Harness> {
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientWidth', {value: WIDTH})
    Object.defineProperty(container, 'clientHeight', {value: HEIGHT})
    document.body.appendChild(container)
    const position = {ms: 0}
    const reads: (number | undefined)[] = []
    const ticks: number[] = []
    const hits: Harness['hits'] = []
    const emptyPresses = {count: 0}
    let state: VsrgPlayerRendererState = {
        isPlaying: options.isPlaying ?? false,
        scrollSpeed: SCROLL_SPEED,
        keyboardLayout: 'line',
        inputOffset: 0,
    }
    const renderer = new VsrgPlayerRenderer(container, state, {
        runPositionMs: (frameTimeMs) => {
            reads.push(frameTimeMs)
            return position.ms
        },
        onSizeChange: () => {},
        onTick: (timestamp) => ticks.push(timestamp),
        playHitObject: (hitObject, instrumentIndex) => {
            hits.push({lane: hitObject.index, timestamp: hitObject.timestamp, instrumentIndex})
        },
        onEmptyPress: () => {
            emptyPresses.count++
        },
        onComboBreak: () => {},
        onTimestampChange: () => {},
    })
    await renderer.init()
    const app = pixi.applications[pixi.applications.length - 1]
    return {
        app,
        layers: findLayers(app.stage),
        position,
        reads,
        ticks,
        hits,
        emptyPresses,
        renderer,
        setPlaying(isPlaying) {
            state = {...state, isPlaying}
            renderer.update(state)
        },
        play(song) {
            vsrgPlayerStore.setLayout(['A', 'S', 'D', 'F'])
            vsrgPlayerStore.playSong(song)
            flushSync()
        },
        destroy() {
            renderer.destroy()
            container.remove()
        },
    }
}

/** One track; `build` places its hit objects. */
function makeSong(build: (song: VsrgSong) => void): VsrgSong {
    const song = new VsrgSong('player renderer')
    song.addTrack(INSTRUMENTS[0])
    build(song)
    return song
}

function hold(song: VsrgSong, timestamp: number, lane: number, durationMs: number) {
    const hitObject = song.createHeldHitObject(0, timestamp, lane)
    song.setHeldHitObjectTail(0, hitObject, durationMs)
}

/**
 * Two chords and a lone tap:
 *  - at 1000 ms, a hold in lane 0 (100 ms) and a tap in lane 3;
 *  - at 1200 ms, taps in lanes 1 and 2;
 *  - at 1300 ms, a tap in lane 0.
 */
function chordSong(): VsrgSong {
    return makeSong(song => {
        hold(song, 1000, 0, 100)
        song.createHitObjectInTrack(0, 1000, 3)
        song.createHitObjectInTrack(0, 1200, 1)
        song.createHitObjectInTrack(0, 1200, 2)
        song.createHitObjectInTrack(0, 1300, 0)
    })
}

/** A chord line as the renderer places one: from the lowest lane of a chord to its highest. */
function line(timestamp: number, minLane: number, maxLane: number) {
    return {
        x: minLane * KEY_WIDTH + KEY_WIDTH / 2,
        y: -(timestamp * SCALE) - HALF_NOTE,
        width: (maxLane - minLane) * KEY_WIDTH,
    }
}

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vsrgPlayerStore.stopSong()
    flushSync()
    pixi.applications.length = 0
    counters.reset()
    document.body.replaceChildren()
})

describe('VsrgPlayerRenderer renders on demand', () => {
    it('asks pixi for no ticker, and renders nothing while nothing is asking', async () => {
        //fake timers fake requestAnimationFrame as well, so this also catches a loop on either clock
        vi.useFakeTimers()
        const harness = await mount()
        try {
            expect(harness.app.initOptions?.autoStart).toBe(false)
            //the first paint, asked for at mount, is one render in the first frame
            await vi.advanceTimersByTimeAsync(20)
            const idle = harness.app.render.mock.calls.length
            expect(idle).toBe(1)
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.app.render.mock.calls.length).toBe(idle)

            //a song picked but not yet playing draws its first frame once, and then nothing
            harness.play(chordSong())
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.app.render.mock.calls.length).toBe(idle + 1)
        } finally {
            harness.destroy()
        }
    })

    /**
     * THE CONTRACT: at most one render a frame, and exactly one in a frame something asked for. A
     * draw only marks the scene and asks for a frame, so several draws before a frame are one
     * render; a frame nothing asked for renders nothing; a frame of a run renders once, whatever
     * else asked in it; and a draw asked for while the run is stopped renders in the next frame,
     * after which nothing is pending.
     */
    it('renders at most once a frame, and exactly once in a frame something asked for', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const renders = () => harness.app.render.mock.calls.length
            //mounting asks for its first paint more than once (the sizes, then the draw): one render
            expect(renders()).toBe(0)
            display.frames(1)
            expect(renders()).toBe(1)
            expect(display.pending).toBe(0)

            //several draws before a frame: three resizes, each rebuilding the cache, render once
            let before = renders()
            window.dispatchEvent(new Event('resize'))
            window.dispatchEvent(new Event('resize'))
            window.dispatchEvent(new Event('resize'))
            expect(renders()).toBe(before)
            expect(display.pending).toBe(1)
            display.frames(1)
            expect(renders()).toBe(before + 1)

            //frames nothing asked for render nothing
            display.frames(10)
            expect(renders()).toBe(before + 1)

            //a frame of a run renders once, a resize landing in the same frame included
            harness.play(chordSong())
            harness.setPlaying(true)
            display.frames(1)
            before = renders()
            for (let i = 0; i < 30; i++) {
                harness.position.ms += 20
                if (i % 3 === 0) window.dispatchEvent(new Event('resize'))
                display.frames(1)
            }
            expect(harness.ticks.length).toBe(31)
            expect(renders()).toBe(before + 30)

            //a draw asked for while stopped renders in the next frame, and then nothing is asked
            harness.setPlaying(false)
            expect(display.pending).toBe(0)
            before = renders()
            vsrgPlayerStore.stopSong()
            flushSync()
            expect(renders()).toBe(before)
            expect(display.pending).toBe(1)
            display.frames(1)
            expect(renders()).toBe(before + 1)
            expect(display.pending).toBe(0)
            display.frames(10)
            expect(renders()).toBe(before + 1)
        } finally {
            harness.destroy()
        }
    })

    it('renders nothing once destroyed with a draw still asked for', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        const renders = harness.app.render.mock.calls.length
        expect(display.pending).toBe(1)
        harness.destroy()
        expect(display.pending).toBe(0)
        display.frames(5)
        expect(harness.app.render.mock.calls.length).toBe(renders)
    })
})

describe('VsrgPlayerRenderer reads the run\'s clock at the frame\'s own time', () => {
    it('hands each frame\'s timestamp to the clock, and reads a press at "now"', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(chordSong())
            harness.setPlaying(true)
            harness.reads.length = 0
            display.frames(1)
            const first = display.now
            display.frames(1)
            expect(harness.reads).toEqual([first, display.now])

            harness.reads.length = 0
            vsrgPlayerStore.pressKey(0)
            expect(harness.reads).toEqual([undefined])
        } finally {
            harness.destroy()
        }
    })
})

describe('VsrgPlayerRenderer runs its frame loop only while a run plays', () => {
    it('requests no frame until the run plays, and none once it pauses', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(chordSong())
            //the pick asks for one frame to draw the song in, and that frame asks for nothing more
            expect(display.pending).toBe(1)
            display.frames(1)
            expect(harness.ticks.length).toBe(0)
            expect(display.pending).toBe(0)

            harness.setPlaying(true)
            expect(display.pending).toBe(1)
            harness.position.ms = 500
            display.frames(10)
            expect(harness.ticks.length).toBeGreaterThan(0)
            //each frame draws where the run's clock says, not where the frames would have got to
            expect(new Set(harness.ticks)).toEqual(new Set([500]))

            harness.setPlaying(false)
            expect(display.pending).toBe(0)
            const paused = {ticks: harness.ticks.length, renders: harness.app.render.mock.calls.length}
            display.frames(60)
            expect(harness.ticks.length).toBe(paused.ticks)
            expect(harness.app.render.mock.calls.length).toBe(paused.renders)

            harness.setPlaying(true)
            display.frames(10)
            expect(harness.ticks.length).toBeGreaterThan(paused.ticks)
        } finally {
            harness.destroy()
        }
    })

    it('starts at mount when the run is already playing, and stops at destroy', async () => {
        const display = fakeDisplay()
        const harness = await mount({isPlaying: true})
        expect(display.pending).toBe(1)
        harness.destroy()
        expect(display.pending).toBe(0)
    })
})

describe('VsrgPlayerRenderer paints from pools', () => {
    /**
     * Every 250 ms a chord: taps in two lanes and, every other time, a 100 ms hold in a third - so
     * all five kinds of sprite are on screen at once. A pool keeps a note on one sprite from a ring
     * of twice its room (OrdinalSlots), so once every kind has had more notes come into view than
     * that, by 12 s here, its pool holds every sprite it ever will, and the pass after must build
     * nothing.
     */
    function busySong(): VsrgSong {
        return makeSong(song => {
            for (let step = 0, t = 1000; t <= 20000; step++, t += 250) {
                song.createHitObjectInTrack(0, t, step % 4)
                song.createHitObjectInTrack(0, t, (step + 2) % 4)
                if (step % 2 === 0) hold(song, t, (step + 1) % 4, 100)
            }
        })
    }

    function playThrough(harness: Harness, display: ReturnType<typeof fakeDisplay>, toMs: number) {
        while (harness.position.ms < toMs) {
            harness.position.ms += 20
            display.frames(1)
        }
    }

    it('reuses the same sprites frame after frame, constructing and destroying none', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(busySong())
            harness.position.ms = -2500
            harness.setPlaying(true)
            display.frames(1)
            counters.reset()
            playThrough(harness, display, 12000)
            //not vacuous: the first pass IS where the pools grow
            expect(counters.sprites.constructed).toBeGreaterThan(0)
            //and every pool has gone round its ring
            const renderer = harness.renderer
            const {taps, holds, chorded} = renderer['entered']
            expect(taps).toBeGreaterThan(2 * renderer['tapSlots'].size)
            expect(holds).toBeGreaterThan(2 * renderer['trailSlots'].size)
            expect(chorded).toBeGreaterThan(2 * renderer['lineSlots'].size)

            const layers = Object.values(harness.layers)
            const halves = layers.map(layer => [...layer.children])
            const pooled = layers.map(layer => new Set(spritesUnder(layer)))
            counters.reset()
            const renders = harness.app.render.mock.calls.length
            playThrough(harness, display, 16000)
            expect(harness.app.render.mock.calls.length).toBeGreaterThan(renders)
            expect(counters.sprites).toEqual({constructed: 0, destroyed: 0})
            //the very same sprites in every layer, in the same two containers, whichever is on top
            layers.forEach((layer, i) => {
                expect(new Set(layer.children)).toEqual(new Set(halves[i]))
                expect(new Set(spritesUnder(layer))).toEqual(pooled[i])
            })
            //and every kind is on screen, so every pool was exercised
            for (const layer of layers) expect(drawn(layer).length).toBeGreaterThan(0)
        } finally {
            harness.destroy()
        }
    })

    it('stacks lines, trails, end caps, start caps and taps, each painted where its object is', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(chordSong())
            harness.setPlaying(true)
            display.frames(1)
            //every object is in reach of the column at 600 ms, and none has been judged yet
            harness.position.ms = 600
            display.frames(1)

            const {lines, trails, endCaps, startCaps, taps} = harness.layers
            const holdY = -(1000 * SCALE)
            expect(drawn(lines).length).toBe(4)
            expect(drawn(trails).map(trail => ({...placed(trail), height: trail.height}))).toEqual([
                {x: KEY_WIDTH / 2, y: holdY - HALF_NOTE, width: NOTE_SIZE, height: 100 * SCALE},
            ])
            expect(drawn(endCaps).map(at)).toEqual([{x: KEY_WIDTH / 2, y: holdY - 100 * SCALE}])
            expect(drawn(startCaps).map(cap => ({x: cap.x, y: cap.y, angle: cap.angle}))).toEqual([
                {x: KEY_WIDTH / 2, y: holdY - HALF_NOTE, angle: 45},
            ])
            expect(drawn(taps).map(at).sort(byPlace)).toEqual(
                [
                    {x: 3 * KEY_WIDTH + KEY_WIDTH / 2, y: -(1000 * SCALE)},
                    {x: KEY_WIDTH + KEY_WIDTH / 2, y: -(1200 * SCALE)},
                    {x: 2 * KEY_WIDTH + KEY_WIDTH / 2, y: -(1200 * SCALE)},
                    {x: KEY_WIDTH / 2, y: -(1300 * SCALE)},
                ].sort(byPlace)
            )
        } finally {
            harness.destroy()
        }
    })

    /**
     * The chord lines, against what the renderer drew before its chords were gathered in one pass:
     * each object not yet hit or missed (or a hold, which is drawn either way) spans from its own
     * lane across every OTHER object at its timestamp that is neither hit nor missed, and draws a
     * line when that span is wider than its own lane. The expected lines below are that rule worked
     * by hand.
     */
    it('draws the chord lines the per-object scan drew, before and after part of a chord is hit', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const song = chordSong()
            const accuracy = song.getAccuracyBounds()[4]
            //the moment below needs the lane-3 tap still waiting 110 ms after its time
            expect(accuracy).toBeGreaterThan(110)
            harness.play(song)
            harness.setPlaying(true)
            display.frames(1)
            harness.position.ms = 600
            display.frames(1)
            //both chords whole: each of their objects spans its whole chord
            expect(drawn(harness.layers.lines).map(placed).sort(byPlace)).toEqual(
                [line(1000, 0, 3), line(1000, 0, 3), line(1200, 1, 2), line(1200, 1, 2)].sort(byPlace)
            )

            //the hold in lane 0 is pressed on time and let go at its end: it is hit, and still drawn
            harness.position.ms = 1000
            display.frames(1)
            vsrgPlayerStore.pressKey(0)
            harness.position.ms = 1100
            display.frames(1)
            vsrgPlayerStore.releaseKey(0)
            harness.position.ms = 1110
            display.frames(1)
            //the hit hold still spans from its own lane to the tap still waiting in lane 3, while
            //that tap, alone among the objects not hit at 1000 ms, draws no line of its own
            expect(drawn(harness.layers.lines).map(placed).sort(byPlace)).toEqual(
                [line(1000, 0, 3), line(1200, 1, 2), line(1200, 1, 2)].sort(byPlace)
            )
        } finally {
            harness.destroy()
        }
    })

    it('drops the pools with the texture cache, keeping the layers, and repaints from the new one', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(chordSong())
            harness.setPlaying(true)
            display.frames(1)
            harness.position.ms = 600
            display.frames(1)
            const oldTextures = new Set(harness.app.renderer.generateTexture.mock.results.map(result => result.value))
            const layers = Object.values(harness.layers)
            const painted = layers.flatMap(drawn)
            expect(painted.length).toBeGreaterThan(0)

            //a resize rebuilds the cache
            window.dispatchEvent(new Event('resize'))
            for (const sprite of painted) expect(sprite.destroyed).toBe(true)
            expectSameNodes(Object.values(findLayers(harness.app.stage)), layers)
            for (const layer of layers) expect(layer.destroyed).toBe(false)
            //until the frame repaints them the layers hold nothing, so no sprite can point at a
            //texture of the old cache, whose destroy is only delayed
            for (const layer of layers) expect(spritesUnder(layer)).toEqual([])

            display.frames(1)
            const repainted = layers.flatMap(drawn)
            expect(repainted.length).toBe(painted.length)
            for (const sprite of repainted) expect(oldTextures.has(sprite.texture)).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('drops the pools when a lost renderer is replaced, keeping the layers on the new stage', async () => {
        vi.useFakeTimers()
        const harness = await mount()
        try {
            harness.play(chordSong())
            harness.position.ms = 600
            harness.setPlaying(true)
            //fake timers deliver animation frames 16 ms apart
            await vi.advanceTimersByTimeAsync(100)
            const original = harness.app
            const layers = Object.values(harness.layers)
            const painted = layers.flatMap(drawn)
            expect(painted.length).toBeGreaterThan(0)

            original.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
            await vi.advanceTimersByTimeAsync(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS)
            const replacement = pixi.applications[pixi.applications.length - 1]
            expect(replacement).not.toBe(original)

            for (const sprite of painted) expect(sprite.destroyed).toBe(true)
            expectSameNodes(Object.values(findLayers(replacement.stage)), layers)
            for (const layer of layers) expect(layer.destroyed).toBe(false)
            //the replacement renders in the next frame, a frame of the run playing on
            await vi.advanceTimersByTimeAsync(20)
            const rendered = replacement.render.mock.calls.length
            expect(rendered).toBeGreaterThan(0)

            await vi.advanceTimersByTimeAsync(100)
            expect(replacement.render.mock.calls.length).toBeGreaterThan(rendered)
            expect(layers.flatMap(drawn).length).toBe(painted.length)
        } finally {
            harness.destroy()
        }
    })
})

/**
 * The scrolling container is what a frame of a run moves, so it is its own render group: pixi then
 * moves it with one matrix on the GPU rather than recomputing and re-uploading every sprite under
 * it (src/lib/components/pixiRenderGroups.ts). The field beside it never moves and stays in the
 * stage's group. A replacement renderer gets a group made afresh, with nothing the lost renderer
 * built in it.
 */
describe('VsrgPlayerRenderer scrolls a render group', () => {
    function scrolling(stage: FakeNode): FakeNode {
        const found = stage.children.filter(child => child.children.length === 5)
        if (found.length !== 1) throw new Error('the stage no longer holds one container of five layers')
        return found[0]
    }

    it('makes the scrolling container, and only it, a render group', async () => {
        const harness = await mount()
        try {
            const container = scrolling(harness.app.stage)
            expect(container.isRenderGroup).toBe(true)
            expect(container.renderGroupsMade).toBe(1)
            for (const child of harness.app.stage.children) {
                if (child !== container) expect(child.isRenderGroup).toBe(false)
            }
            for (const layer of container.children) expect(layer.isRenderGroup).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('moves the render group to a replacement renderer\'s stage with a group made afresh', async () => {
        vi.useFakeTimers()
        const harness = await mount()
        try {
            harness.play(chordSong())
            harness.position.ms = 600
            harness.setPlaying(true)
            await vi.advanceTimersByTimeAsync(100)
            const container = scrolling(harness.app.stage)

            harness.app.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
            await vi.advanceTimersByTimeAsync(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS)
            const replacement = pixi.applications[pixi.applications.length - 1]
            expect(replacement).not.toBe(harness.app)

            expect(harness.app.stage.children).not.toContain(container)
            expect(scrolling(replacement.stage)).toBe(container)
            expect(container.isRenderGroup).toBe(true)
            expect(container.renderGroupsMade).toBe(2)
            //and it still scrolls: the run playing on moves it on the new stage
            const before = container.y
            harness.position.ms = 700
            await vi.advanceTimersByTimeAsync(50)
            expect(container.y).not.toBe(before)
        } finally {
            harness.destroy()
        }
    })
})

/**
 * A run draws at the display's rate, so a frame in which nothing comes into play or leaves it
 * must make no garbage: no list of the notes in play built, copied or filtered, no map of chords,
 * no closure. What this rides on: the steady frames below call no allocating array method and
 * construct no Map, and the run's notes stay the very same array of the very same objects, its
 * window unmoved. A heap measurement would not do instead: a heap compared after a collection
 * shows what is kept, not the garbage made, and the fakes here (a `vi.fn` records every render)
 * make some of their own.
 */
describe('VsrgPlayerRenderer makes nothing in a steady frame', () => {
    it('builds, copies and filters no list and makes no map, frame after frame', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(chordSong())
            harness.setPlaying(true)
            display.frames(1)
            //every object comes into view at once, and none is judged before 1000 - accuracy
            harness.position.ms = 0
            display.frames(1)
            const renderer = harness.renderer
            const notes = renderer['notes']
            const objects = [...notes]
            const window = {head: renderer['head'], tail: renderer['tail']}
            expect(window).toEqual({head: 0, tail: 5})
            const renders = harness.app.render.mock.calls.length

            let mapsMade = 0
            const OriginalMap = Map
            class CountingMap<K, V> extends Map<K, V> {
                constructor(entries?: Iterable<readonly [K, V]> | null) {
                    super(entries)
                    mapsMade++
                }
            }
            vi.stubGlobal('Map', CountingMap)
            const spies = [
                vi.spyOn(Array.prototype, 'map'),
                vi.spyOn(Array.prototype, 'flat'),
                vi.spyOn(Array.prototype, 'flatMap'),
                vi.spyOn(Array.prototype, 'concat'),
                vi.spyOn(Array.prototype, 'filter'),
                vi.spyOn(Array.prototype, 'slice'),
                vi.spyOn(Array.prototype, 'some'),
                vi.spyOn(Array.prototype, 'find'),
                vi.spyOn(Array.prototype, 'findIndex'),
                vi.spyOn(Array.prototype, 'forEach'),
                vi.spyOn(Array.prototype, 'reduce'),
                vi.spyOn(VsrgSong.prototype, 'tickPlayback'),
            ]
            for (let frame = 0; frame < 40; frame++) {
                harness.position.ms += 20
                display.frames(1)
            }
            //read before the spies are restored, which clears what they recorded
            const calls: number[] = []
            for (let i = 0; i < spies.length; i++) calls.push(spies[i].mock.calls.length)
            for (let i = 0; i < spies.length; i++) spies[i].mockRestore()
            vi.stubGlobal('Map', OriginalMap)

            //not vacuous: every one of those frames was drawn, with the notes on screen
            expect(harness.app.render.mock.calls.length).toBe(renders + 40)
            expect(drawn(harness.layers.taps).length).toBe(4)
            expect(calls).toEqual(spies.map(() => 0))
            expect(mapsMade).toBe(0)
            expect(renderer['notes']).toBe(notes)
            expect(notes.length).toBe(objects.length)
            for (let i = 0; i < objects.length; i++) expect(notes[i]).toBe(objects[i])
            expect({head: renderer['head'], tail: renderer['tail']}).toEqual(window)
        } finally {
            harness.destroy()
        }
    })
})

describe('VSRG hold bonuses', () => {
    it('scores the same press and release at every refresh rate, even with no frame between them', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const song = makeSong(song => hold(song, 1000, 0, 1250))
            for (const hz of [60, 90, 120, 144, 0]) {
                harness.play(song)
                harness.setPlaying(true)
                harness.position.ms = 980
                display.frames(1)
                harness.position.ms = 1000
                vsrgPlayerStore.pressKey(0)
                for (let frame = 1; hz && frame * 1000 / hz < 1250; frame++) {
                    harness.position.ms = 1000 + frame * 1000 / hz
                    display.frames(1)
                }
                harness.position.ms = 2250
                vsrgPlayerStore.releaseKey(0)
                harness.position.ms = 2750
                display.frames(1)
                expect(vsrgPlayerStore.score, `${hz} Hz`).toMatchObject({
                    amazing: 1, perfect: 5, score: 4300, combo: 6, miss: 0,
                })
            }
        } finally {
            harness.destroy()
        }
    })

    it('catches up before a second press and never pays for a released hold again', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(makeSong(song => {
                hold(song, 1000, 0, 1250)
                song.createHitObjectInTrack(0, 1650, 1)
            }))
            harness.setPlaying(true)
            harness.position.ms = 1000
            display.frames(1)
            vsrgPlayerStore.pressKey(0)
            harness.position.ms = 1650
            vsrgPlayerStore.pressKey(1)
            vsrgPlayerStore.releaseKey(1)
            // Three perfect bonuses precede the second Amazing, which earns the 5x multiplier.
            expect(vsrgPlayerStore.score).toMatchObject({perfect: 3, amazing: 2, score: 3600})
            display.frames(2)
            expect(vsrgPlayerStore.score.perfect).toBe(3)
            harness.position.ms = 1950
            vsrgPlayerStore.releaseKey(0)
            harness.position.ms = 3000
            display.frames(1)
            expect(vsrgPlayerStore.score).toMatchObject({perfect: 4, miss: 1, combo: 0})
        } finally {
            harness.destroy()
        }
    })

    it('applies a combo break between bonuses even when one frame covers both', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const song = makeSong(song => {
                hold(song, 1000, 0, 1250)
                // This tap breaks the combo at 1299, just before the second bonus.
                song.createHitObjectInTrack(0, 1299 - song.getAccuracyBounds()[4], 1)
            })
            for (const frames of [[1050, 1300, 1350, 1800, 2201], [1350], []]) {
                harness.play(song)
                harness.setPlaying(true)
                harness.position.ms = 1000
                display.frames(1)
                vsrgPlayerStore.pressKey(0)
                for (const ms of frames) {
                    harness.position.ms = ms
                    display.frames(1)
                }
                harness.position.ms = 2250
                vsrgPlayerStore.releaseKey(0)
                display.frames(1)
                expect(vsrgPlayerStore.score).toMatchObject({perfect: 5, score: 2700, miss: 1, combo: 4})
            }
        } finally {
            harness.destroy()
        }
    })

    it('does not backfill bonuses for time a hold was let go after a pause', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(makeSong(song => hold(song, 1000, 0, 1250)))
            harness.setPlaying(true)
            harness.position.ms = 1000
            display.frames(1)
            vsrgPlayerStore.pressKey(0)
            harness.position.ms = 1100
            display.frames(1)
            // The run pauses between frames, 290 ms into the first bonus interval.
            harness.position.ms = 1290
            harness.setPlaying(false)
            vsrgPlayerStore.releaseKey(0)
            harness.setPlaying(true)
            harness.position.ms = 1900
            display.frames(1)
            vsrgPlayerStore.pressKey(0)
            expect(vsrgPlayerStore.score.perfect).toBe(1)
            harness.position.ms = 2250
            vsrgPlayerStore.releaseKey(0)
            // 290 ms before the pause plus 350 ms after picking the hold back up.
            expect(vsrgPlayerStore.score).toMatchObject({amazing: 1, perfect: 3, miss: 0})
        } finally {
            harness.destroy()
        }
    })
})

describe('VsrgPlayerRenderer plays a window of the run\'s notes', () => {
    /**
     * A long hold early in the window keeps it open while the notes after it leave play. Those must
     * count for nothing, as if they had been taken out of the list: one left unpressed while its
     * lane was held down (never called a miss), and a hold let go of during a pause (still Pressed)
     * would otherwise be drawn, shadow the next note of their lane, take a press, or take a release
     * and be scored a miss.
     */
    it('draws, judges and targets none of the notes that have gone behind a long hold', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const song = makeSong(song => {
                hold(song, 1000, 0, 3000)
                hold(song, 1100, 1, 100)
                song.createHitObjectInTrack(0, 1100, 2)
                song.createHitObjectInTrack(0, 1150, 3)
            })
            const accuracy = song.getAccuracyBounds()[4]
            //the moment every note after the long hold has gone, and the two that follow them
            const gone = 1200 + accuracy + 10
            const nextIn3 = gone + 50
            const nextIn1 = gone + 100
            expect(accuracy).toBeGreaterThan(100)
            song.createHitObjectInTrack(0, nextIn3, 3)
            song.createHitObjectInTrack(0, nextIn1, 1)
            harness.play(song)
            harness.setPlaying(true)
            display.frames(1)

            //lane 3 is held down from before its note is in reach, so that note is never missed
            harness.position.ms = 1150 - accuracy - 50
            display.frames(1)
            vsrgPlayerStore.pressKey(3)
            expect(harness.emptyPresses.count).toBe(1)
            //the short hold is pressed on time, and let go of while the run is paused
            harness.position.ms = 1100
            display.frames(1)
            vsrgPlayerStore.pressKey(1)
            harness.setPlaying(false)
            vsrgPlayerStore.releaseKey(1)
            harness.setPlaying(true)
            display.frames(1)

            harness.position.ms = gone
            display.frames(1)
            //the long hold and the lane-2 tap are missed; the notes that went without one are not
            expect(vsrgPlayerStore.score.miss).toBe(2)
            const {lines, trails, startCaps, endCaps, taps} = harness.layers
            //only the long hold is drawn as a hold, and only the two notes to come as taps
            expect(drawn(trails).map(at)).toEqual([{x: KEY_WIDTH / 2, y: -(1000 * SCALE) - HALF_NOTE}])
            expect(drawn(startCaps).length).toBe(1)
            expect(drawn(endCaps).length).toBe(1)
            expect(drawn(lines).length).toBe(0)
            expect(drawn(taps).map(at)).toEqual([
                {x: 3 * KEY_WIDTH + KEY_WIDTH / 2, y: -(nextIn3 * SCALE)},
                {x: KEY_WIDTH + KEY_WIDTH / 2, y: -(nextIn1 * SCALE)},
            ])

            //the note that went unpressed in lane 3 does not stand in front of the next one
            vsrgPlayerStore.releaseKey(3)
            vsrgPlayerStore.pressKey(3)
            //nor does the hold let go of in the pause take the press in lane 1, or its release
            vsrgPlayerStore.pressKey(1)
            vsrgPlayerStore.releaseKey(1)
            expect(harness.hits).toEqual([
                {lane: 1, timestamp: 1100, instrumentIndex: 0},
                {lane: 3, timestamp: nextIn3, instrumentIndex: 0},
                {lane: 1, timestamp: nextIn1, instrumentIndex: 0},
            ])
            expect(harness.emptyPresses.count).toBe(1)
            expect(vsrgPlayerStore.score.miss).toBe(2)
        } finally {
            harness.destroy()
        }
    })

    it('starts a retry of the same song from notes nobody has judged', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const song = chordSong()
            harness.play(song)
            harness.setPlaying(true)
            display.frames(1)
            harness.position.ms = 1000
            display.frames(1)
            vsrgPlayerStore.pressKey(0)
            harness.position.ms = 2000
            display.frames(1)
            expect(vsrgPlayerStore.score.miss).toBeGreaterThan(0)
            expect(drawn(harness.layers.taps).length).toBe(0)

            harness.setPlaying(false)
            harness.play(song)
            expect(vsrgPlayerStore.score.miss).toBe(0)
            harness.position.ms = 600
            harness.setPlaying(true)
            display.frames(2)
            //drawn whole, as on the first run
            expect(drawn(harness.layers.lines).length).toBe(4)
            expect(drawn(harness.layers.trails).length).toBe(1)
            expect(drawn(harness.layers.taps).length).toBe(4)
            harness.position.ms = 1000
            vsrgPlayerStore.pressKey(3)
            expect(harness.hits.at(-1)).toEqual({lane: 3, timestamp: 1000, instrumentIndex: 0})
        } finally {
            harness.destroy()
        }
    })

    it('puts the notes of every track at one timestamp in one chord, in order of time', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const song = new VsrgSong('two tracks')
            song.addTrack(INSTRUMENTS[0])
            song.addTrack(INSTRUMENTS[0])
            song.createHitObjectInTrack(0, 1000, 0)
            song.createHitObjectInTrack(0, 1200, 3)
            song.createHitObjectInTrack(1, 900, 1)
            song.createHitObjectInTrack(1, 1000, 2)
            harness.play(song)
            harness.setPlaying(true)
            display.frames(1)
            harness.position.ms = 0
            display.frames(1)

            //painted in order of time, whichever track a note is in: a later note is on top
            expect(drawn(harness.layers.taps).map(at)).toEqual([
                {x: KEY_WIDTH + KEY_WIDTH / 2, y: -(900 * SCALE)},
                {x: KEY_WIDTH / 2, y: -(1000 * SCALE)},
                {x: 2 * KEY_WIDTH + KEY_WIDTH / 2, y: -(1000 * SCALE)},
                {x: 3 * KEY_WIDTH + KEY_WIDTH / 2, y: -(1200 * SCALE)},
            ])
            expect(drawn(harness.layers.lines).map(placed)).toEqual([line(1000, 0, 2), line(1000, 0, 2)])

            //each note sounds with its own track's instrument
            harness.position.ms = 1000
            vsrgPlayerStore.pressKey(2)
            vsrgPlayerStore.pressKey(0)
            expect(harness.hits).toEqual([
                {lane: 2, timestamp: 1000, instrumentIndex: 1},
                {lane: 0, timestamp: 1000, instrumentIndex: 0},
            ])
            display.frames(1)
            expect(drawn(harness.layers.lines).length).toBe(0)
        } finally {
            harness.destroy()
        }
    })

    it('brings a note that is out of order in its track into view on time', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const song = makeSong(song => {
                song.createHitObjectInTrack(0, 1000, 0)
                song.createHitObjectInTrack(0, 2000, 1)
                //dragged to before the note above it, which the composer leaves unsorted
                song.moveHitObject(song.createHitObjectInTrack(0, 3000, 2), 1500, 2)
            })
            expect(song.tracks[0].hitObjects.map(hitObject => hitObject.timestamp)).toEqual([1000, 2000, 1500])
            harness.play(song)
            harness.setPlaying(true)
            display.frames(1)
            //the column reaches 1800 ms ahead: the note at 1500 is in view, the one at 2000 not yet
            harness.position.ms = 0
            display.frames(1)
            expect(drawn(harness.layers.taps).map(at)).toEqual([
                {x: KEY_WIDTH / 2, y: -(1000 * SCALE)},
                {x: 2 * KEY_WIDTH + KEY_WIDTH / 2, y: -(1500 * SCALE)},
            ])
            harness.position.ms = 1500
            vsrgPlayerStore.pressKey(2)
            expect(harness.hits).toEqual([{lane: 2, timestamp: 1500, instrumentIndex: 0}])
        } finally {
            harness.destroy()
        }
    })
})

/** A run is a game drawn at the display's rate for minutes, so it asks for the faster of two GPUs. */
/**
 * Each note keeps its sprites from the frame it comes into view to the frame it leaves play
 * (OrdinalSlots), so a frame's work follows the notes that come, go or change in it, not the notes
 * on screen; and the picture is the one painting every note in turn into pools by draw slot gave,
 * draw order included.
 */
describe('VsrgPlayerRenderer keeps each note on its own sprites', () => {
    /** What one layer shows, as the draw-slot pools painted it: in order, with the note it is. */
    interface Painted {
        note: number
        texture: unknown
        x: number
        y: number
        width: number
        height: number
    }

    /**
     * THE REFERENCE: the paint the renderer did before its notes kept their sprites, worked here
     * from the renderer's own state - every note in play in order of time, a hit or missed tap left
     * out, and each part in its layer, so that each layer lists what it draws in the order it draws
     * it. Only what the renderer writes for that part is compared (a tap's size is its texture's).
     */
    function reference(renderer: VsrgPlayerRenderer) {
        const notes = renderer['notes']
        const tail = renderer['tail']
        const sizes = renderer['sizes']
        const cache = renderer['cache']
        if (!cache) throw new Error('no cache to paint from')
        const scale = sizes.scaling
        const halfWidth = sizes.hitObjectSize / 2
        const layers: Record<keyof Layers, Painted[]> = {lines: [], trails: [], endCaps: [], startCaps: [], taps: []}
        const isDone = (status: HitObjectStatus) => status === HitObjectStatus.Hit || status === HitObjectStatus.Missed
        //the lanes, at each timestamp, of the notes in play that are neither hit nor missed
        const waiting = new Map<number, {min: number, max: number}>()
        for (let i = renderer['head']; i < tail; i++) {
            const note = notes[i]
            if (note.gone || isDone(note.status)) continue
            const lanes = waiting.get(note.hitObject.timestamp)
            const lane = note.hitObject.index
            if (lanes) {
                lanes.min = Math.min(lanes.min, lane)
                lanes.max = Math.max(lanes.max, lane)
            } else {
                waiting.set(note.hitObject.timestamp, {min: lane, max: lane})
            }
        }
        for (let i = renderer['head']; i < tail; i++) {
            const note = notes[i]
            if (note.gone) continue
            const hitObject = note.hitObject
            if (isDone(note.status) && !hitObject.isHeld) continue
            const x = hitObject.index * sizes.keyWidth + sizes.keyWidth / 2
            const y = -(hitObject.timestamp * scale)
            const lanes = waiting.get(hitObject.timestamp)
            const min = Math.min(hitObject.index, lanes?.min ?? hitObject.index)
            const max = Math.max(hitObject.index, lanes?.max ?? hitObject.index)
            if (min !== max) {
                layers.lines.push({
                    note: i, texture: cache.getLinesCache(note.color),
                    x: min * sizes.keyWidth + sizes.keyWidth / 2, y: y - halfWidth,
                    width: (max - min) * sizes.keyWidth, height: 0,
                })
            }
            if (hitObject.isHeld) {
                const cap = cache.getHeldHitObjectCache(note.color)
                layers.trails.push({
                    note: i, texture: cache.getHeldTrailCache(note.color), x, y: y - halfWidth,
                    width: cache.textures.sizes.trail, height: hitObject.holdDuration * scale,
                })
                layers.startCaps.push({note: i, texture: cap, x, y: y - halfWidth, width: 0, height: 0})
                layers.endCaps.push({note: i, texture: cap, x, y: y - hitObject.holdDuration * scale, width: 0, height: 0})
            } else {
                layers.taps.push({note: i, texture: cache.getHitObjectCache(note.color), x, y, width: 0, height: 0})
            }
        }
        return layers
    }

    const KINDS: (keyof Layers)[] = ['lines', 'trails', 'endCaps', 'startCaps', 'taps']

    /** What a layer shows, in the reference's terms, without the note (the sprite does not know it). */
    function shown(layer: FakeNode, kind: keyof Layers) {
        return drawn(layer).map(sprite => ({
            texture: sprite.texture,
            x: sprite.x,
            y: sprite.y,
            width: kind === 'lines' || kind === 'trails' ? sprite.width : 0,
            height: kind === 'trails' ? sprite.height : 0,
        }))
    }

    function withoutNote(painted: Painted[]) {
        return painted.map(({note: _note, ...rest}) => rest)
    }

    /**
     * A chart made to stress draw order, deterministic: three tracks in three colours; in lane 0 a
     * run of taps 30 ms apart (a note is 75 ms tall here, so each overlaps the next two); in lane 1
     * a hold of 8 s under everything else; in lane 2 a short hold every 120 ms, a tap on the end of
     * some; in lane 3 a hold starting inside another track's hold; and every 400 ms a chord across
     * tracks; then taps in lane 3 every 50 ms. Hundreds of notes, enough for the taps' pool to go
     * round its ring.
     */
    function denseSong(): VsrgSong {
        const song = new VsrgSong('dense')
        song.addTrack(INSTRUMENTS[0])
        song.addTrack(INSTRUMENTS[0])
        song.addTrack(INSTRUMENTS[0])
        const holdIn = (track: number, timestamp: number, lane: number, duration: number) => {
            const hitObject = song.createHeldHitObject(track, timestamp, lane)
            song.setHeldHitObjectTail(track, hitObject, duration)
        }
        for (let t = 1000; t < 3000; t += 30) song.createHitObjectInTrack(t % 60 === 0 ? 0 : 1, t, 0)
        holdIn(1, 1000, 1, 8000)
        for (let t = 1200, k = 0; t < 8000; t += 120, k++) {
            holdIn(2, t, 2, 100)
            if (k % 3 === 0) song.createHitObjectInTrack(0, t + 110, 2)
        }
        for (let t = 2000; t < 9000; t += 900) {
            holdIn(0, t, 3, 500)
            holdIn(1, t + 200, 3, 300)
        }
        for (let t = 3100; t < 9000; t += 400) {
            song.createHitObjectInTrack(0, t, 0)
            song.createHitObjectInTrack(2, t, 1)
        }
        for (let t = 3150; t < 9500; t += 50) song.createHitObjectInTrack(t % 100 === 0 ? 2 : 0, t, 3)
        return song
    }

    it('bounds the pools for sparse holds and chords and keeps their paint order', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(makeSong(song => {
                hold(song, 1000, 0, 180000)
                for (let t = 1000; t < 181000; t += 150) {
                    hold(song, t, 1, 80)
                    song.createHitObjectInTrack(0, t, 2)
                }
            }))
            harness.setPlaying(true)
            for (const t of [1000, 3000, 30000, 30150, 90000, 180000, 182000]) {
                harness.position.ms = t
                display.frames(1)
                const expected = reference(harness.renderer)
                for (const kind of KINDS) {
                    const layer = harness.layers[kind]
                    expect(shown(layer, kind), `${kind} at ${t}`).toEqual(withoutNote(expected[kind]))
                    // About 15 holds and twice as many chord members ever overlap here.
                    expect(spritesUnder(layer).length, kind).toBeLessThan(128)
                }
                if (t === 1000) counters.reset()
                expect(counters.sprites).toEqual({constructed: 0, destroyed: 0})
            }
        } finally {
            harness.destroy()
        }
    })

    it('paints what painting every note in turn painted, draw order included, at every frame of a long run', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const song = denseSong()
            harness.play(song)
            harness.setPlaying(true)
            harness.position.ms = -1000
            display.frames(1)
            const renderer = harness.renderer
            const layers = harness.layers
            //presses: every other short hold in lane 2 held through, the taps in lane 0 at 1000-1500
            //hit as they come, so that taps disappear and holds are hit, missed and let go
            const presses: {at: number, lane: number, down: boolean}[] = []
            for (let t = 1200, k = 0; t < 8000; t += 120, k++) {
                if (k % 2 === 0) continue
                presses.push({at: t, lane: 2, down: true}, {at: t + 100, lane: 2, down: false})
            }
            for (let t = 1000; t < 1500; t += 30) presses.push({at: t, lane: 0, down: true}, {at: t + 10, lane: 0, down: false})
            presses.push({at: 1000, lane: 1, down: true}, {at: 5000, lane: 1, down: false})
            presses.sort((a, b) => a.at - b.at)

            let previous: Map<number, FakeSpriteNode>[] | null = null
            const pools = [renderer['lineSlots'], renderer['trailSlots'], renderer['endCapSlots'], renderer['startCapSlots'], renderer['tapSlots']]
            let lastSizes = pools.map(pool => pool.size)
            let pressAt = 0
            let wrapped = 0
            let roomBefore = 0
            for (let t = -1000; t < 10000; t += 9) {
                while (pressAt < presses.length && presses[pressAt].at <= t) {
                    const press = presses[pressAt++]
                    harness.position.ms = press.at
                    if (press.down) vsrgPlayerStore.pressKey(press.lane)
                    else vsrgPlayerStore.releaseKey(press.lane)
                }
                let disrupted = false
                //a resize rebuilds the cache, which drops the pools
                if (t === 3995) {
                    window.dispatchEvent(new Event('resize'))
                    disrupted = true
                }
                //the approach made three times as long and the column resized for it: windows three
                //times as wide as each pool was given room for, so every pool grows
                if (t === 6002) {
                    roomBefore = renderer['tapSlots'].size
                    renderer.update({...renderer['state'], scrollSpeed: SCROLL_SPEED * 3})
                    window.dispatchEvent(new Event('resize'))
                    disrupted = true
                }
                harness.position.ms = t
                display.frames(1)

                const expected = reference(renderer)
                const sprites = KINDS.map(() => new Map<number, FakeSpriteNode>())
                KINDS.forEach((kind, k) => {
                    const actual = shown(layers[kind], kind)
                    const wanted = withoutNote(expected[kind])
                    //compared field by field first: an expect per frame and layer is slow
                    const same = actual.length === wanted.length && actual.every((one, i) =>
                        one.texture === wanted[i].texture && one.x === wanted[i].x && one.y === wanted[i].y &&
                        one.width === wanted[i].width && one.height === wanted[i].height)
                    if (!same) expect(actual, `${kind} at ${t} ms`).toEqual(wanted)
                    const sprite = drawn(layers[kind])
                    expected[kind].forEach((painted, i) => sprites[k].set(painted.note, sprite[i]))
                })
                const sizes = pools.map(pool => pool.size)
                if (sizes.some((size, k) => size !== lastSizes[k])) disrupted = true
                lastSizes = sizes
                //a note drawn in two frames in a row is drawn with the same sprite, unless the
                //pools were dropped or grew in between
                if (previous && !disrupted) {
                    for (let k = 0; k < KINDS.length; k++) {
                        for (const [note, sprite] of sprites[k]) {
                            const before = previous[k].get(note)
                            if (before && before !== sprite) expect(sprite, `${KINDS[k]} of note ${note} at ${t} ms`).toBe(before)
                        }
                    }
                }
                previous = sprites
                if (renderer['entered'].taps > 2 * renderer['tapSlots'].size) wrapped++
            }
            //not vacuous: the run went round the taps' ring, the pools grew, and taps were hit
            expect(wrapped).toBeGreaterThan(0)
            expect(renderer['tapSlots'].size).toBeGreaterThan(roomBefore)
            expect(vsrgPlayerStore.score.amazing + vsrgPlayerStore.score.perfect).toBeGreaterThan(5)
            expect(vsrgPlayerStore.score.miss).toBeGreaterThan(5)
        } finally {
            harness.destroy()
        }
    })

    /** Lane 0 a tap every 100 ms, from 1 s to 20 s. */
    function tapsSong(): VsrgSong {
        return makeSong(song => {
            for (let t = 1000; t <= 20000; t += 100) song.createHitObjectInTrack(0, t, 0)
        })
    }

    function changesOf(sprites: FakeSpriteNode[]): number[] {
        return sprites.map(sprite => sprite.changes)
    }

    it('writes no sprite and changes no structure in a frame where no note comes, goes or changes', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(chordSong())
            harness.setPlaying(true)
            harness.position.ms = 0
            display.frames(2)
            const sprites = Object.values(harness.layers).flatMap(spritesUnder)
            expect(Object.values(harness.layers).flatMap(drawn).length).toBe(11)
            const before = changesOf(sprites)
            counters.reset()
            //the column scrolls on every one of these, and every note is in view and none judged
            for (let i = 0; i < 20; i++) {
                harness.position.ms += 7
                display.frames(1)
            }
            expect(changesOf(sprites)).toEqual(before)
            expect(counters.work.structure).toBe(0)
            expect(counters.sprites).toEqual({constructed: 0, destroyed: 0})
        } finally {
            harness.destroy()
        }
    })

    it('touches only the sprite of a note that comes into view or leaves play', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(tapsSong())
            harness.setPlaying(true)
            harness.position.ms = 0
            display.frames(1)
            //run on until the taps' pool has gone round its ring, so a coming note reuses a sprite
            const renderer = harness.renderer
            while (renderer['entered'].taps < 3 * renderer['tapSlots'].size) {
                if (harness.position.ms > 15000) throw new Error('the taps never went round their ring')
                harness.position.ms += 10
                display.frames(1)
            }
            //step a millisecond at a time, and look at each frame in which the taps on screen change
            let comings = 0
            let goings = 0
            for (let step = 0; step < 400; step++) {
                const sprites = spritesUnder(harness.layers.taps)
                const before = changesOf(sprites)
                const drawnBefore = new Set(drawn(harness.layers.taps))
                counters.reset()
                harness.position.ms += 1
                display.frames(1)
                const drawnAfter = new Set(drawn(harness.layers.taps))
                const came = [...drawnAfter].filter(sprite => !drawnBefore.has(sprite))
                const went = [...drawnBefore].filter(sprite => !drawnAfter.has(sprite))
                comings += came.length
                goings += went.length
                const touched = sprites.filter((sprite, i) => sprite.changes !== before[i])
                expect(new Set(touched)).toEqual(new Set([...came, ...went]))
                //a reused sprite moves; a parked one moves; nothing else is added, removed or flipped
                expect(counters.sprites).toEqual({constructed: 0, destroyed: 0})
            }
            expect(comings).toBeGreaterThan(2)
            expect(goings).toBeGreaterThan(2)
        } finally {
            harness.destroy()
        }
    })

    it('parks a tap once it is hit, and a chord\'s line once the chord is down to one lane, moving nothing else', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(chordSong())
            harness.setPlaying(true)
            harness.position.ms = 1000
            display.frames(2)
            const {lines, taps, trails} = harness.layers
            const tapAt3 = drawn(taps).find(sprite => sprite.x === 3 * KEY_WIDTH + KEY_WIDTH / 2)
            expect(tapAt3).toBeDefined()
            const others = Object.values(harness.layers).flatMap(drawn)
            const before = changesOf(others)
            //lane 3's tap is hit: it is parked, the hold's line shrinks to its own lane and is parked
            //too, and the hold's own sprites do not move
            vsrgPlayerStore.pressKey(3)
            display.frames(1)
            expect(tapAt3?.x).toBe(PARKED_X)
            expect(drawn(lines).map(placed).sort(byPlace)).toEqual([line(1200, 1, 2), line(1200, 1, 2)].sort(byPlace))
            const moved = others.filter((sprite, i) => sprite.changes !== before[i])
            expect(moved.length).toBe(3)
            expect(moved).toContain(tapAt3)
            for (const sprite of drawn(trails)) expect(moved).not.toContain(sprite)
            vsrgPlayerStore.releaseKey(3)
        } finally {
            harness.destroy()
        }
    })

    it('leaves nothing drawn once the song is stopped, and only the new cache\'s textures after a rebuild', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            harness.play(chordSong())
            harness.setPlaying(true)
            harness.position.ms = 600
            display.frames(2)
            const layers = Object.values(harness.layers)
            expect(layers.flatMap(drawn).length).toBe(11)
            const generated = harness.app.renderer.generateTexture.mock.results.length
            window.dispatchEvent(new Event('resize'))
            display.frames(1)
            const fresh = new Set(harness.app.renderer.generateTexture.mock.results.slice(generated).map(result => result.value))
            //every sprite drawn or parked has one of the new cache's textures, or none yet (a place
            //of a ring no note has used, which pixi draws with its never-destroyed empty texture)
            const drawnNow = new Set(layers.flatMap(drawn))
            expect(drawnNow.size).toBe(11)
            for (const sprite of layers.flatMap(spritesUnder)) {
                if (drawnNow.has(sprite) || sprite.texture !== undefined) expect(fresh.has(sprite.texture)).toBe(true)
            }

            harness.setPlaying(false)
            vsrgPlayerStore.stopSong()
            flushSync()
            display.frames(1)
            expect(layers.flatMap(drawn)).toEqual([])
        } finally {
            harness.destroy()
        }
    })
})

/**
 * Nothing on the canvas is interactive (a run is played on the keyboard and the DOM keys above it),
 * so pixi's event system is told to handle nothing: no hit test of the scene on a pointer move. Its
 * default event mode is global to pixi, so it is left alone.
 */
describe('VsrgPlayerRenderer takes no pointer events', () => {
    it('turns every pixi event feature off, and leaves the default event mode alone', async () => {
        const harness = await mount()
        try {
            expect(harness.app.initOptions?.eventFeatures).toEqual({move: false, globalMove: false, click: false, wheel: false})
            expect(harness.app.initOptions?.eventMode).toBeUndefined()
        } finally {
            harness.destroy()
        }
    })
})

describe('VsrgPlayerRenderer asks for the faster GPU', () => {
    it('passes the high-performance hint to pixi', async () => {
        const harness = await mount()
        try {
            expect(harness.app.initOptions?.powerPreference).toBe('high-performance')
        } finally {
            harness.destroy()
        }
    })
})

/**
 * The canvas is OPAQUE, cleared to the play column's colour, which is also the colour of the
 * wrapper under it: the same picture as a transparent canvas over that wrapper, and one the
 * browser composites without blending. pixi picks a WebGL context without alpha when the background
 * is opaque at init, so the colour has to be there at init and follow the theme after it; both
 * come from vsrgPlayfield, the one function ThemeVars' `--vsrg-playfield` comes from too.
 */
describe('VsrgPlayerRenderer clears an opaque canvas to the play column\'s colour', () => {
    it('starts opaque in the theme\'s play column colour', async () => {
        const harness = await mount()
        try {
            const options = harness.app.initOptions
            expect(options?.backgroundAlpha).toBe(1)
            expect(options?.background).toBe(vsrgPlayfield(ThemeProvider).toString())
            expect(harness.app.renderer.background.color).toBe(vsrgPlayfield(ThemeProvider).toString())
        } finally {
            harness.destroy()
        }
    })

    it('follows a change of theme', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        const original = ThemeProvider.getValue('background')
        try {
            display.frames(1)
            const before = harness.app.renderer.background.color
            ThemeProvider.set('background', '#205080')
            flushSync()
            //the theme reaches the renderer through subscribeTheme's 50 ms debounce
            await new Promise(resolve => setTimeout(resolve, 80))
            display.frames(1)
            const after = vsrgPlayfield(ThemeProvider).toString()
            expect(after).not.toBe(before)
            expect(harness.app.renderer.background.color).toBe(after)
        } finally {
            harness.destroy()
            ThemeProvider.set('background', original)
            flushSync()
        }
    })
})
