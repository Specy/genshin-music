import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {flushSync} from 'svelte'

/**
 * The VSRG player renderer renders on demand, runs its frame loop only while a run plays, and
 * paints its hit objects from sprite pools.
 *
 * What each claim rides on:
 *  - `Application.render` is called by draw() and nothing else. The fake has no ticker, and the
 *    renderer passes `autoStart: false` so that a real one would not render either, which is what
 *    makes counting the explicit calls mean anything.
 *  - the frame loop is ThrottledEventLoop on requestAnimationFrame, stubbed here by a fake display
 *    whose frames are delivered by hand; a requested frame that is still pending is a loop that is
 *    still running.
 *  - a Sprite constructed after the first pass over a run is a pool that grew, and one destroyed
 *    is a pool thrown away.
 */

const counters = vi.hoisted(() => ({
    sprites: {constructed: 0, destroyed: 0},
    reset() {
        this.sprites = {constructed: 0, destroyed: 0}
    },
}))

const pixi = vi.hoisted(() => {
    class FakeTexture {
        destroy() {}
    }

    class FakeContainer {
        children: FakeContainer[] = []
        visible = true
        destroyed = false
        x = 0
        y = 0
        width = 0
        height = 0
        angle = 0
        //assigned, not called: the renderer writes `sprite.anchor = 0.5` and
        //`sprite.anchor = PIXI_CENTER_X_END_Y`, so this has to be a plain writable field
        anchor: unknown = 0

        addChild<T extends FakeContainer>(...children: T[]): T {
            this.children.push(...children)
            return children[0]
        }

        removeChild<T extends FakeContainer>(child: T): T {
            const index = this.children.indexOf(child)
            if (index !== -1) this.children.splice(index, 1)
            return child
        }

        removeChildren(): FakeContainer[] {
            const children = this.children
            this.children = []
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
        texture: FakeTexture | undefined

        constructor(texture?: FakeTexture) {
            super()
            this.texture = texture
            counters.sprites.constructed++
        }

        override destroy(options?: boolean | {children?: boolean}) {
            super.destroy(options)
            counters.sprites.destroyed++
        }
    }

    class FakeRectangle {
        constructor(_x: number, _y: number, _width: number, _height: number) {}
    }

    const applications: FakeApplication[] = []

    class FakeApplication {
        readonly canvas = document.createElement('canvas')
        readonly stage = new FakeContainer()
        readonly renderer = {
            resize: vi.fn(),
            generateTexture: vi.fn(() => new FakeTexture()),
        }
        initOptions: {preference?: string | string[], autoStart?: boolean} | undefined
        readonly render = vi.fn()

        constructor() {
            applications.push(this)
        }

        async init(options?: {preference?: string | string[], autoStart?: boolean}) {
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
import {WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS} from '$cmp/pixiContextRecovery'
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

function visible(layer: FakeNode): FakeSpriteNode[] {
    return layer.children.filter((child): child is FakeSpriteNode => child.visible && child instanceof pixi.Sprite)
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
    /** Every run timestamp the renderer ticked at. */
    ticks: number[]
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
    const ticks: number[] = []
    let state: VsrgPlayerRendererState = {
        isPlaying: options.isPlaying ?? false,
        scrollSpeed: SCROLL_SPEED,
        keyboardLayout: 'line',
        maxFps: 60,
        inputOffset: 0,
    }
    const renderer = new VsrgPlayerRenderer(container, state, {
        runPositionMs: () => position.ms,
        onSizeChange: () => {},
        onTick: (timestamp) => ticks.push(timestamp),
        playHitObject: () => {},
        onEmptyPress: () => {},
        onComboBreak: () => {},
        onTimestampChange: () => {},
    })
    await renderer.init()
    const app = pixi.applications[pixi.applications.length - 1]
    return {
        app,
        layers: findLayers(app.stage),
        position,
        ticks,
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
            const idle = harness.app.render.mock.calls.length
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.app.render.mock.calls.length).toBe(idle)

            //a song picked but not yet playing draws its first frame once, and then nothing
            harness.play(chordSong())
            const picked = harness.app.render.mock.calls.length
            expect(picked).toBe(idle + 1)
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.app.render.mock.calls.length).toBe(picked)
        } finally {
            harness.destroy()
        }
    })

    it('renders exactly once per draw: per resize, per song stopped, and per frame of a run', async () => {
        const display = fakeDisplay()
        const harness = await mount()
        try {
            const renders = () => harness.app.render.mock.calls.length
            let before = renders()
            window.dispatchEvent(new Event('resize'))
            expect(renders()).toBe(before + 1)

            harness.play(chordSong())
            harness.setPlaying(true)
            before = renders()
            display.frames(1) //anchors the loop's clock, and fires nothing
            for (let i = 0; i < 30; i++) {
                harness.position.ms += 20
                display.frames(1)
            }
            expect(harness.ticks.length).toBe(30)
            expect(renders()).toBe(before + 30)

            harness.setPlaying(false)
            before = renders()
            vsrgPlayerStore.stopSong()
            flushSync()
            expect(renders()).toBe(before + 1)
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
     * all five kinds of sprite are on screen at once. The pattern repeats every 500 ms and the run's
     * clock moves 20 ms a frame, so every frame of the second pass lands on a moment the first pass
     * already drew: the pools are as deep as they will get, and the second pass must build nothing.
     */
    function busySong(): VsrgSong {
        return makeSong(song => {
            for (let step = 0, t = 1000; t <= 9000; step++, t += 250) {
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
            playThrough(harness, display, 4000)
            //not vacuous: the first pass IS where the pools grow
            expect(counters.sprites.constructed).toBeGreaterThan(0)

            const layers = Object.values(harness.layers)
            const pooled = layers.map(layer => [...layer.children])
            counters.reset()
            const renders = harness.app.render.mock.calls.length
            playThrough(harness, display, 7000)
            expect(harness.app.render.mock.calls.length).toBeGreaterThan(renders)
            expect(counters.sprites).toEqual({constructed: 0, destroyed: 0})
            //the very same sprites, in the same order, in every layer
            layers.forEach((layer, i) => expectSameNodes(layer.children, pooled[i]))
            //and every kind is on screen, so every pool was exercised
            for (const layer of layers) expect(visible(layer).length).toBeGreaterThan(0)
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
            expect(visible(lines).length).toBe(4)
            expect(visible(trails).map(trail => ({...placed(trail), height: trail.height}))).toEqual([
                {x: KEY_WIDTH / 2, y: holdY - HALF_NOTE, width: NOTE_SIZE, height: 100 * SCALE},
            ])
            expect(visible(endCaps).map(at)).toEqual([{x: KEY_WIDTH / 2, y: holdY - 100 * SCALE}])
            expect(visible(startCaps).map(cap => ({x: cap.x, y: cap.y, angle: cap.angle}))).toEqual([
                {x: KEY_WIDTH / 2, y: holdY - HALF_NOTE, angle: 45},
            ])
            expect(visible(taps).map(at).sort(byPlace)).toEqual(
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
            expect(visible(harness.layers.lines).map(placed).sort(byPlace)).toEqual(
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
            expect(visible(harness.layers.lines).map(placed).sort(byPlace)).toEqual(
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
            const painted = layers.flatMap(visible)
            expect(painted.length).toBeGreaterThan(0)

            //a resize rebuilds the cache
            window.dispatchEvent(new Event('resize'))
            for (const sprite of painted) expect(sprite.destroyed).toBe(true)
            expectSameNodes(Object.values(findLayers(harness.app.stage)), layers)
            for (const layer of layers) expect(layer.destroyed).toBe(false)

            const repainted = layers.flatMap(visible)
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
            const painted = layers.flatMap(visible)
            expect(painted.length).toBeGreaterThan(0)

            original.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
            await vi.advanceTimersByTimeAsync(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS)
            const replacement = pixi.applications[pixi.applications.length - 1]
            expect(replacement).not.toBe(original)

            for (const sprite of painted) expect(sprite.destroyed).toBe(true)
            expectSameNodes(Object.values(findLayers(replacement.stage)), layers)
            for (const layer of layers) expect(layer.destroyed).toBe(false)
            const rendered = replacement.render.mock.calls.length
            expect(rendered).toBeGreaterThan(0)

            await vi.advanceTimersByTimeAsync(100)
            expect(replacement.render.mock.calls.length).toBeGreaterThan(rendered)
            expect(layers.flatMap(visible).length).toBe(painted.length)
        } finally {
            harness.destroy()
        }
    })
})
