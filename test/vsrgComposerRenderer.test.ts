import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

/**
 * The vsrg composer renderer's diff, and the capture it diffs (2026-08-06 reactive-model plan,
 * phase 2 step 3b - the phase's own highest-risk change, which shipped with no gate of its own).
 *
 * THE INVARIANT, stated once so the cases below are readable as instances of it:
 *
 *   VsrgComposerRenderer.update() decides what to recalculate by comparing the state it was handed
 *   LAST TIME against the one it was handed THIS time. That only means anything if each state is a
 *   MOMENT - values taken out of the song when the canvas was told something changed. A field
 *   reached through a shared live song is the same value on both sides of the comparison, so the
 *   branch it gates is permanently false: not wrong-looking, not slow, just silently never taken.
 *
 * That is not hypothetical. Before phase 2 the state carried the VsrgSong itself and the diff read
 * `previous.vsrg.bpm !== next.vsrg.bpm` / `previous.vsrg.tracks[i].color`; it worked only because
 * refreshVsrg() replaced the song with a clone after every edit. Deleting the clone (the point of
 * the phase) would have frozen `sizes` on a bpm or key change and the texture cache on a track
 * recolour - nothing would have thrown, the canvas would just have kept painting the previous
 * geometry with the previous textures. Reintroducing that shape while writing this file failed every
 * row below that diffs a song field, plus one of the snapshot tests; leaving the shape in and only
 * removing this file failed nothing.
 *
 * So there are two halves here, and they fail on different mistakes:
 *  - the RECALCULATION TABLE drives the real renderer with ONE stable VsrgSong instance and asserts
 *    which recalculation each kind of change reaches. It fails if a diffed field goes back to being
 *    read through the song.
 *  - the SNAPSHOT tests are about the capture rather than the diff: a field ADDED to
 *    VsrgSongRenderState later must not be a view onto the song either. They do not enumerate the
 *    fields, but they are not unlimited either - the two things they do NOT see are stated at that
 *    describe block.
 *
 * Observation is indirect because the recalculations are private, and each channel is observed by
 * something only that recalculation does:
 *  - `renderer.resize` is called by calculateSizes and nothing else;
 *  - `renderer.generateTexture` by the cache build and nothing else;
 *  - `Application.render` by the renderer's frame and nothing else, which is what `autoStart:
 *    false` made observable at all: the canvas no longer renders on pixi's own ticker, so a render
 *    IS a draw. A draw is asked for and rendered in the next frame, at most once a frame, so each
 *    push below delivers one frame after its update() (see fakeDisplay);
 *  - clearing the KEYS container by drawKeys, which is the one scene still rebuilt wholesale.
 * calculateSizes() ends in generateCache(), which ends in draw(), so the branches nest: "sizes"
 * implies "cache" implies "draw", and update() draws unconditionally today, which is why every row
 * below expects exactly one render. A row expecting anything else would mean a real gate had been
 * added to that branch - a deliberate table edit, not something that can happen quietly.
 *
 * The table had a fourth decision, a frame-rate cap update() passed on to the frame loop; the cap
 * and its setting are gone (ADR-0028), and its column with them.
 *
 * THE `draws` COLUMN USED TO BE THREE NUMBERS - one per scene container, read off `removeChildren()`
 * - and the pooling pass (2026-08-30) retired two of them, which is the table edit that header
 * paragraph anticipated. The tracks and timeline scenes are now painted from slot pools that
 * construct nothing and clear nothing on a steady-state frame, so "did that scene's draw run" has
 * no structural signature left and, more to the point, stopped being the interesting question: a
 * pooled draw is cheap and idempotent, and what matters is what ends up on screen. What replaces
 * them:
 *  - `renders`, which says the draw path ran at all, on every row;
 *  - `keys`, which is now a real gate rather than an unconditional 1 - the keys are painted from
 *    their own signature (orientation, key count, canvas geometry, playbar offset, theme, font),
 *    so a row where they rebuild is a row where one of those moved, and every other row must be 0
 *    or the per-frame text rasterization this pass removed has come back;
 *  - THE POOL BLOCK at the bottom of this file, which is where "the scene was repainted without
 *    being rebuilt" is actually pinned: it drives the renderer over a moving window twice and
 *    asserts the second pass constructs and destroys nothing.
 */

/**
 * How the POOL is observed: a display object built after the harness has mounted means a pool grew,
 * one destroyed means a pool was thrown away. The renderer builds its persistent scene containers
 * and its per-pool layers in field initialisers and in init(), so everything constructed from the
 * first draw onwards is either pool growth or the keys scene being rebuilt - and the keys are the
 * only Graphics and, once the end-of-song buttons are off screen, the only Text.
 *
 * Sprites, Texts and Graphics each un-count the Container their own constructor ran, so the four
 * numbers partition rather than overlap.
 */
const counters = vi.hoisted(() => ({
    constructed: {containers: 0, sprites: 0, texts: 0, graphics: 0},
    destroyed: {containers: 0, sprites: 0, texts: 0, graphics: 0},
    /** How many times a container's `visible` was flipped: each one rebuilds a render group. */
    visibilityFlips: 0,
    /** Children added, removed or reordered: each one rebuilds a render group too. */
    structure: 0,
    reset() {
        this.constructed = {containers: 0, sprites: 0, texts: 0, graphics: 0}
        this.destroyed = {containers: 0, sprites: 0, texts: 0, graphics: 0}
        this.visibilityFlips = 0
        this.structure = 0
    },
}))

const NOTHING_BUILT = {containers: 0, sprites: 0, texts: 0, graphics: 0}

const pixi = vi.hoisted(() => {
    class FakeTexture {
        destroy() {}
    }

    class FakeContainer {
        children: FakeContainer[] = []
        //pixi's own default, and the distinction the hit-testing assertion below rests on: 'passive'
        //is still hit-tested and resolves to the nearest interactive ancestor, while 'none' is
        //pruned and lets the click reach whatever is behind it
        eventMode = 'passive'
        hitArea: unknown
        parent: FakeContainer | null = null
        private shownFlag = true
        /**
         * How many NEW values this container's place, size or texture was handed: pixi's setters
         * return at once on an unchanged value, so a write of the same value is no work for pixi.
         */
        changes = 0
        private values: {x: number, y: number, width: number, height: number, texture: unknown} =
            {x: 0, y: 0, width: 0, height: 0, texture: undefined}
        angle = 0
        //assigned, not called: the vsrg renderer writes `sprite.anchor = 0.5` and
        //`trail.anchor = {x: 0, y: 0.5}`, so this has to be a plain writable field
        anchor: unknown = 0
        //how the DRAW branch is observed, PER CONTAINER - see this file's header. A draw clears the
        //scene it is about to rebuild, and nothing outside the draw path clears one, so a delta on
        //this counter means "the draw that owns this container ran".
        clears = 0
        //every event this container was subscribed to; the harness reads it off the stage's own
        //children to tell the three scene containers apart without depending on their order
        readonly listeners: string[] = []
        //pixi's `isRenderGroup`, and how many groups were made for this container: turning it on
        //makes one, as pixi's enableRenderGroup does
        renderGroupsMade = 0
        private renderGroup = false

        constructor() {
            counters.constructed.containers++
        }

        private write(key: 'x' | 'y' | 'width' | 'height' | 'texture', value: unknown) {
            if (this.values[key] === value) return
            Reflect.set(this.values, key, value)
            this.changes++
        }

        get x(): number { return this.values.x }
        set x(value: number) { this.write('x', value) }
        get y(): number { return this.values.y }
        set y(value: number) { this.write('y', value) }
        get width(): number { return this.values.width }
        set width(value: number) { this.write('width', value) }
        get height(): number { return this.values.height }
        set height(value: number) { this.write('height', value) }
        get texture(): unknown { return this.values.texture }
        set texture(value: unknown) { this.write('texture', value) }

        get visible(): boolean {
            return this.shownFlag
        }

        set visible(value: boolean) {
            if (value !== this.shownFlag) counters.visibilityFlips++
            this.shownFlag = value
        }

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
            counters.structure++
            return child
        }

        swapChildren(child: FakeContainer, child2: FakeContainer) {
            const index = this.children.indexOf(child)
            const index2 = this.children.indexOf(child2)
            this.children[index] = child2
            this.children[index2] = child
            counters.structure++
        }

        removeChild<T extends FakeContainer>(child: T): T {
            const index = this.children.indexOf(child)
            if (index !== -1) {
                this.children.splice(index, 1)
                child.parent = null
                counters.structure++
            }
            return child
        }

        removeChildren(): FakeContainer[] {
            this.clears++
            const children = this.children
            this.children = []
            for (const child of children) child.parent = null
            if (children.length > 0) counters.structure++
            return children
        }

        on(event: string) {
            this.listeners.push(event)
            return this
        }

        //`children: true` recurses the way pixi's does, so a pool destroying one view container
        //un-counts every sprite inside it and the two halves of the counter stay comparable
        destroy(options?: {children?: boolean}) {
            counters.destroyed.containers++
            if (options?.children) {
                const children = this.children
                this.children = []
                for (const child of children) child.destroy(options)
            }
        }
    }

    class FakeGraphics extends FakeContainer {
        constructor() {
            super()
            counters.constructed.containers--
            counters.constructed.graphics++
        }

        override destroy(options?: {children?: boolean}) {
            super.destroy(options)
            counters.destroyed.containers--
            counters.destroyed.graphics++
        }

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
        //optional: the pooled sprites are constructed empty and given their texture by the paint
        constructor(_texture?: FakeTexture) {
            super()
            counters.constructed.containers--
            counters.constructed.sprites++
        }

        override destroy(options?: {children?: boolean}) {
            super.destroy(options)
            counters.destroyed.containers--
            counters.destroyed.sprites++
        }
    }

    class FakeText extends FakeContainer {
        constructor(_options: unknown) {
            super()
            counters.constructed.containers--
            counters.constructed.texts++
        }

        override destroy(options?: {children?: boolean}) {
            super.destroy(options)
            counters.destroyed.containers--
            counters.destroyed.texts++
        }
    }

    class FakeTextStyle {
        constructor(_options: unknown) {}
    }

    class FakeRectangle {
        constructor(_x: number, _y: number, _width: number, _height: number) {}
    }

    const applications: FakeApplication[] = []

    class FakeApplication {
        readonly canvas = document.createElement('canvas')
        readonly stage = new FakeContainer()
        readonly renderer = {
            background: {color: 0},
            resize: vi.fn(),
            generateTexture: vi.fn(() => new FakeTexture()),
        }
        initOptions: {preference?: string | string[], autoStart?: boolean} | undefined
        //the "did the draw path run" channel. Real pixi would also have this on a ticker; the
        //renderer passes `autoStart: false` precisely so that it does not, which is why counting
        //explicit calls here means anything
        readonly render = vi.fn()

        constructor() {
            applications.push(this)
        }

        //no ticker: this fake renders nothing, and the counters above are the only observation
        async init(options?: {preference?: string | string[], autoStart?: boolean}) {
            this.initOptions = options
        }

        destroy() {}
    }

    /**
     * The three persistent scene containers, told apart by what init() DOES to each rather than by
     * the order it adds them to the stage: the timeline is the one it subscribes to pointer events,
     * the scrollable tracks are interactive with no listeners of their own, and the keys are what is
     * left. The addChild order is a z-order requirement (see the renderer's container declarations),
     * so a reorder is a legitimate change that must not silently relabel the columns below - hence
     * the throw rather than an index.
     */
    function findScenes(stage: FakeContainer) {
        const timeline = stage.children.filter(child => child.listeners.length > 0)
        const tracks = stage.children.filter(
            child => child.listeners.length === 0 && child.eventMode === 'static'
        )
        const keys = stage.children.filter(
            child => child.listeners.length === 0 && child.eventMode !== 'static'
        )
        if (stage.children.length !== 3 || timeline.length !== 1 || tracks.length !== 1 || keys.length !== 1) {
            throw new Error('the stage no longer holds one keys, one tracks and one timeline container')
        }
        return {keys: keys[0], tracks: tracks[0], timeline: timeline[0]}
    }

    return {
        Application: FakeApplication,
        Container: FakeContainer,
        Graphics: FakeGraphics,
        Rectangle: FakeRectangle,
        Sprite: FakeSprite,
        Text: FakeText,
        TextStyle: FakeTextStyle,
        Texture: FakeTexture,
        applications,
        findScenes,
    }
})

vi.mock('pixi.js', () => pixi)

//jsdom has no font loading; the renderer's own .catch() swallows this, which is what happens in a
//browser that fails to load the app font too
vi.mock('fontfaceobserver', () => ({
    default: class {
        load() {
            return Promise.reject(new Error('no font loading in jsdom'))
        }
    },
}))

import {readFileSync} from 'node:fs'
import {INSTRUMENTS, RecordedNote, VsrgSong} from './imports'
import type {VsrgHitObject} from '$core/Songs/VsrgSong.svelte'
import {i18n} from '$i18n/i18n'
import {ThemeProvider} from '$core/theme/ThemeProvider.svelte'
import {canvasPaint, rgbHex} from '$cmp/pages/VsrgComposer/canvasOpacity'
import {assertNoLiveAliasing} from './noAliasing'
import {captureVsrgSongState} from '$cmp/pages/VsrgComposer/vsrgSongRenderState'
import {WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS} from '$cmp/pixiContextRecovery'
import {PARKED_X} from '$cmp/pixiSpriteSlots'
import {vsrgComposerStore} from '$stores/VsrgComposerStore.svelte'
import {
    VsrgComposerRenderer,
    type VsrgComposerRendererState,
} from '$cmp/pages/VsrgComposer/VsrgComposerRenderer'

/** Two tracks with different colours, a hit object, and room past every timestamp. */
function makeSong(): VsrgSong {
    const song = new VsrgSong('renderer diff')
    song.bpm = 120
    song.duration = 10000
    song.addTrack(INSTRUMENTS[0])
    song.addTrack(INSTRUMENTS[0])
    song.createHitObjectInTrack(0, 1000, 0)
    return song
}

/** The non-song half of the renderer's state: this page's own props, mutated by a case. */
function makeProps() {
    const renderableNotes: RecordedNote[] = []
    return {
        isHorizontal: true,
        isPlaying: false,
        snapPoint: 1,
        scrollSnap: false,
        snapPoints: [0, 1000, 2000],
        selectedHitObject: null,
        audioSong: null,
        scaling: 60,
        renderableNotes,
        hasBackgroundImage: true,
    }
}

type Props = ReturnType<typeof makeProps>

/** What one update() reached. See this file's header for what each channel rides on. */
interface Recalculated {
    sizes: number
    cache: number
    /** drawKeys() rebuilds, which is a GATE now and not an unconditional 1. */
    keys: number
    /** draw() calls, i.e. explicit renders - the "did anything happen at all" channel. */
    renders: number
}

interface Harness {
    song: VsrgSong
    props: Props
    app: FakeApp
    /** Every timestamp the renderer reported, in order - the playback clock's own output. */
    timestamps: number[]
    /** Every seek the renderer reported, in order: the person's moves, never a playback tick. */
    seeks: number[]
    /** Where the run's clock answers playback is, in ms (VsrgRunAudio.positionMs). */
    position: {ms: number}
    /** The time each read of the run's clock was asked at: a frame's own. */
    reads: (number | undefined)[]
    display: ReturnType<typeof fakeDisplay>
    renderer: VsrgComposerRenderer
    /** Every zoom the renderer told the page of (onScalingChange), in order. */
    scalings: number[]
    /**
     * Push the current song + props at the renderer, deliver the frame that draws it, and report
     * what it recalculated.
     */
    push(): Recalculated
    /** Seek through the store's command channel, and deliver the frame that draws it. */
    seek(timestamp: number): void
    destroy(): void
}

/**
 * A display, as the frame loop sees one: requestAnimationFrame and cancelAnimationFrame stubbed,
 * and frames delivered by hand, 60 Hz apart. A callback requested while a frame runs waits for the
 * next frame, as in a browser.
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
                now += 1000 / 60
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

type FakeApp = (typeof pixi.applications)[number]
type FakeNode = InstanceType<typeof pixi.Container>

/** Everything below `node`, itself excluded - the scenes nest their per-pool layers a level deep. */
function descendants(node: FakeNode): FakeNode[] {
    return node.children.flatMap(child => [child, ...descendants(child)])
}

/** The pooled hit objects in a scene: the only thing in one that carries a `pointerdown`. */
function hitObjectViews(scene: FakeNode): FakeNode[] {
    return descendants(scene).filter(child => child.listeners.includes('pointerdown'))
}

/** Whether a pooled object is drawn: neither hidden nor parked off the canvas (PARKED_X). */
function shown(node: FakeNode): boolean {
    return node.visible && node.x !== PARKED_X
}

/**
 * `size` gives the canvas's box a real size: jsdom measures every element at 0x0, which leaves the
 * windows the draws cull to degenerate.
 */
async function mount(
    options: {size?: {width: number, height: number}, glides?: boolean} = {}
): Promise<Harness> {
    //STILL BY DEFAULT: with the OS asking for less motion a seek lands at once, as every seek did
    //before the canvas learned to glide, so that `seek()` draws at the time it names in the one
    //frame it delivers. The tests of the glide itself ask for it (`glides`), and bring their clock.
    if (!options.glides) {
        vi.stubGlobal('matchMedia', (query: string) => ({matches: query.includes('prefers-reduced-motion')}))
    }
    const song = makeSong()
    const props = makeProps()
    const timestamps: number[] = []
    const seeks: number[] = []
    const position = {ms: 0}
    const reads: (number | undefined)[] = []
    const scalings: number[] = []
    const display = fakeDisplay()
    const state = (): VsrgComposerRendererState => ({...captureVsrgSongState(song), ...props})
    const container = document.createElement('div')
    const size = options.size
    if (size) container.getBoundingClientRect = () => new DOMRect(0, 0, size.width, size.height)
    document.body.appendChild(container)
    const renderer = new VsrgComposerRenderer(container, state(), {
        onKeyDown: () => {},
        onKeyUp: () => {},
        onAddTime: () => {},
        onRemoveTime: () => {},
        onTimestampChange: (timestamp) => timestamps.push(timestamp),
        onSeek: (timestamp) => seeks.push(timestamp),
        runPositionMs: (frameTimeMs) => {
            reads.push(frameTimeMs)
            return position.ms
        },
        onSnapPointSelect: () => {},
        dragHitObject: () => {},
        releaseHitObject: () => {},
        selectHitObject: () => {},
        onScalingChange: (scaling) => scalings.push(scaling),
    })
    await renderer.init()
    const app = pixi.applications[pixi.applications.length - 1]
    const scenes = pixi.findScenes(app.stage)
    return {
        song,
        props,
        app,
        timestamps,
        seeks,
        position,
        reads,
        display,
        renderer,
        scalings,
        push() {
            const resizes = app.renderer.resize.mock.calls.length
            const textures = app.renderer.generateTexture.mock.calls.length
            const renders = app.render.mock.calls.length
            const keyClears = scenes.keys.clears
            renderer.update(state())
            display.frames(1)
            return {
                sizes: app.renderer.resize.mock.calls.length - resizes,
                //the cache build calls generateTexture many times per pass; only "did it rebuild"
                //is being asserted, so collapse the count to 0 or 1
                cache: app.renderer.generateTexture.mock.calls.length > textures ? 1 : 0,
                //NOT collapsed, unlike the cache above: a scene rebuilt twice in one update is as
                //much of a finding as one skipped
                keys: scenes.keys.clears - keyClears,
                renders: app.render.mock.calls.length - renders,
            }
        },
        seek(timestamp) {
            vsrgComposerStore.emitEvent('timestampChange', timestamp)
            display.frames(1)
        },
        destroy() {
            renderer.destroy()
            container.remove()
        },
    }
}

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    pixi.applications.length = 0
    counters.reset()
    document.body.replaceChildren()
})

interface RecalculationCase {
    what: string
    /** ONE stable song instance and one props object - the same two the harness already pushed. */
    change: (song: VsrgSong, props: Props) => void
    /** calculateSizes(), which also rebuilds the cache and draws. */
    sizes: boolean
    /** generateCache(), which also draws. */
    cache: boolean
    /**
     * drawKeys(). TRUE on exactly the three rows that move one of the keys' own inputs - the key
     * count, the orientation and the palette (the background image going mixes it) - and false
     * everywhere else, the cache-rebuilding rows included: the keys borrow nothing from the texture
     * cache, and a row that starts rebuilding them for a scaling or track colour change has put a
     * per-frame text rasterization back on the playback path.
     */
    keys: boolean
}

const RECALCULATIONS: RecalculationCase[] = [
    {
        //THE SNAP INTERVAL IS BAKED INTO NOTHING: `sizes.snapPointWidth` is 60000 / bpm / snapPoint *
        //scaling, and since the zoom a snap line is baked alone, with the interval only the width
        //of the snap sprites' one shared hit area (applyZoomSizes). So the tempo, the subdivision
        //and the zoom rebuild no texture and resize nothing: a pinch sends a zoom step per frame.
        what: 'the bpm changes',
        change: song => song.set({bpm: 200}),
        sizes: false,
        cache: false,
        keys: false,
    },
    {
        what: 'the snap point changes',
        change: (_song, props) => {
            props.snapPoint = 2
        },
        sizes: false,
        cache: false,
        keys: false,
    },
    {
        //keyHeight/keyWidth are height/keys - a key-count change that does not recalculate draws
        //4 lanes' worth of geometry for a 6-key song
        what: 'the key count changes',
        change: song => song.changeKeys(6),
        sizes: true,
        cache: true,
        keys: true,
    },
    {
        //not a song field at all, but it shares the diff: the textures are baked per orientation
        what: 'the orientation changes',
        change: (_song, props) => {
            props.isHorizontal = false
        },
        sizes: false,
        cache: true,
        keys: true,
    },
    {
        //THE case the `trackColors` field exists for: VsrgTrackSettings mutates the VsrgTrack in
        //place and hands the same object back, so nothing that compares track objects - or reads a
        //colour through them - can see this at all
        what: 'a track is recoloured in place',
        change: song => song.setTrack(0, song.tracks[0].set({color: '#123456'})),
        sizes: false,
        cache: true,
        keys: false,
    },
    {
        //a second `trackColors` case, and the one that decides whether hit objects get their own
        //texture or VsrgCanvasCache's '#FF0000' fallback
        what: 'a track is added',
        change: song => void song.addTrack(INSTRUMENTS[0]),
        sizes: false,
        cache: true,
        keys: false,
    },
    {
        //the hit objects ARE baked at a zoom, and follow a zoom step as numbers (a sprite's scale);
        //they are baked again once the zoom has rested (scheduleRebake), which is its own test
        what: 'the scaling changes',
        change: (_song, props) => {
            props.scaling = 120
        },
        sizes: false,
        cache: false,
        keys: false,
    },
    {
        //the row that makes the others mean something: update() always draws, so without this one
        //"it recalculated" would be indistinguishable from "it was called"
        what: 'a hit object is added (structure only)',
        change: song => void song.createHitObjectInTrack(1, 2000, 1),
        sizes: false,
        cache: false,
        keys: false,
    },
    {
        //the OTHER half of needsCache's trackColors test. The recolour and track-add rows above
        //both pin the element-wise compare; nothing pinned the length compare, so dropping it
        //passed the whole suite. Deleting the last track shrinks the array without changing any
        //surviving element - the one edit only the length clause can see
        what: 'the last track is deleted',
        change: song => song.deleteTrack(song.tracks.length - 1),
        sizes: false,
        cache: true,
        keys: false,
    },
    {
        //the canvas's colours are mixed with the page's when there is no image under it, and the
        //textures and the keys are drawn in them
        what: 'the background image goes',
        change: (_song, props) => {
            props.hasBackgroundImage = false
        },
        sizes: false,
        cache: true,
        keys: true,
    },
    {
        what: 'nothing changed',
        change: () => {},
        sizes: false,
        cache: false,
        keys: false,
    },
]

describe('VsrgComposerRenderer recalculates from a diff of two moments, on one stable song', () => {
    for (const testCase of RECALCULATIONS) {
        const expected = `sizes=${testCase.sizes} cache=${testCase.cache} keys=${testCase.keys}`
        it(`${testCase.what}: ${expected}`, async () => {
            const harness = await mount()
            try {
                //the baseline push: whatever init() did is behind us, and `previous` now holds the
                //pre-change moment. The song instance never changes from here on - that is the
                //condition the whole file is about
                harness.push()
                testCase.change(harness.song, harness.props)
                const recalculated = harness.push()
                expect(recalculated).toEqual({
                    sizes: testCase.sizes ? 1 : 0,
                    cache: testCase.cache ? 1 : 0,
                    keys: testCase.keys ? 1 : 0,
                    //update() ends in an unconditional draw on every row - see this file's header
                    renders: 1,
                })
            } finally {
                harness.destroy()
            }
        })
    }
})

describe('VsrgComposerRenderer context recovery', () => {
    it('suppresses GPU work while lost and rebuilds every generated texture after restoration', async () => {
        const harness = await mount()
        try {
            const app = pixi.applications[pixi.applications.length - 1]
            const texturesBeforeLoss = app.renderer.generateTexture.mock.calls.length
            const resizesBeforeLoss = app.renderer.resize.mock.calls.length
            const lost = new Event('webglcontextlost', {cancelable: true})
            app.canvas.dispatchEvent(lost)

            expect(lost.defaultPrevented).toBe(true)
            expect(harness.push()).toEqual({
                sizes: 0,
                cache: 0,
                keys: 0,
                renders: 0,
            })

            app.canvas.dispatchEvent(new Event('webglcontextrestored'))
            expect(app.renderer.resize.mock.calls.length).toBeGreaterThan(resizesBeforeLoss)
            expect(app.renderer.generateTexture.mock.calls.length).toBeGreaterThan(texturesBeforeLoss)
        } finally {
            harness.destroy()
        }
    })

    it('restarts WebGL once before making Canvas the terminal fallback', async () => {
        vi.useFakeTimers()
        const harness = await mount()
        try {
            const original = pixi.applications[pixi.applications.length - 1]
            original.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
            await vi.advanceTimersByTimeAsync(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS)

            const restarted = pixi.applications[pixi.applications.length - 1]
            expect(restarted).not.toBe(original)
            expect(restarted.initOptions?.preference).toBe('webgl')

            restarted.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
            await vi.advanceTimersByTimeAsync(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS)

            const fallback = pixi.applications[pixi.applications.length - 1]
            expect(fallback).not.toBe(restarted)
            expect(fallback.initOptions?.preference).toBe('canvas')
        } finally {
            harness.destroy()
        }
    })
})

/**
 * What a frame of playback, a drag or a wheel move moves - the scrollable tracks and the timeline's
 * notes layer - is its own render group, so pixi moves each with one matrix on the GPU rather than
 * recomputing and re-uploading every pooled sprite under it (src/lib/components/pixiRenderGroups.ts).
 * Nothing else is one. A replacement renderer gets groups made afresh, with nothing the lost
 * renderer built in them.
 */
describe('VsrgComposerRenderer scrolls render groups', () => {
    /** Every container below the stage, with whether it is a render group. */
    function groups(stage: FakeNode): FakeNode[] {
        return descendants(stage).filter(node => node.isRenderGroup)
    }

    /**
     * The time ruler's scrolling layer: the ruler is the keys scene's last child (drawKeys puts it
     * back on top), and holds its band, then what scrolls on it, then the play bar's stretch.
     */
    function rulerScroll(keys: FakeNode): FakeNode {
        return keys.children[keys.children.length - 1].children[1]
    }

    it('makes the scrollable tracks, the ruler\'s labels and the timeline\'s notes layer render groups, and nothing else', async () => {
        const harness = await mount()
        try {
            //drawn over a window, so the pools have grown and their sprites are among what is checked
            for (const timestamp of [0, 500, 1000, 1500]) harness.seek(timestamp)
            const scenes = pixi.findScenes(harness.app.stage)
            //the timeline's layers in their z-order: square, notes, breakpoints, markers
            const notesLayer = scenes.timeline.children[1]
            expect(scenes.tracks.isRenderGroup).toBe(true)
            expect(notesLayer.isRenderGroup).toBe(true)
            //the ruler's labels scroll in a group of their own, so that a label's text coming into
            //the window repacks the ruler and not every snap line and hit object
            const ruler = rulerScroll(scenes.keys)
            expect(ruler.isRenderGroup).toBe(true)
            expect(groups(harness.app.stage)).toEqual([scenes.tracks, ruler, notesLayer])
            expect(scenes.tracks.renderGroupsMade).toBe(1)
            expect(ruler.renderGroupsMade).toBe(1)
            expect(notesLayer.renderGroupsMade).toBe(1)
        } finally {
            harness.destroy()
        }
    })

    it('moves the groups to a replacement renderer\'s stage with groups made afresh', async () => {
        vi.useFakeTimers()
        const harness = await mount()
        try {
            const scenes = pixi.findScenes(harness.app.stage)
            const notesLayer = scenes.timeline.children[1]
            harness.app.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
            await vi.advanceTimersByTimeAsync(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS)
            const replacement = pixi.applications[pixi.applications.length - 1]
            expect(replacement).not.toBe(harness.app)

            const moved = pixi.findScenes(replacement.stage)
            expect(moved.tracks).toBe(scenes.tracks)
            expect(moved.timeline.children[1]).toBe(notesLayer)
            const ruler = rulerScroll(moved.keys)
            expect(groups(replacement.stage)).toEqual([scenes.tracks, ruler, notesLayer])
            expect(scenes.tracks.renderGroupsMade).toBe(2)
            expect(ruler.renderGroupsMade).toBe(2)
            expect(notesLayer.renderGroupsMade).toBe(2)
            //and they still scroll there
            harness.seek(0)
            const before = {tracks: scenes.tracks.x, notes: notesLayer.x}
            harness.seek(2000)
            expect(replacement.render).toHaveBeenCalled()
            expect(scenes.tracks.x).not.toBe(before.tracks)
            expect(notesLayer.x).not.toBe(before.notes)
        } finally {
            harness.destroy()
        }
    })
})

/**
 * THE POOL, and the two things it is worth having: nothing is built per frame, and nothing renders
 * when nothing happened.
 *
 * Both are stated over a MOVING window rather than a repeated identical draw, because a slot pool
 * that only ever holds the same occupants proves nothing - the interesting frame is the one where
 * the visible set has changed and the pool has to repaint slots instead of rebuilding them. The
 * timestamp is moved through vsrgComposerStore, the seek COMMAND channel, which is the same
 * moveTo -> draw path a playback tick takes, and each move is given the frame that draws it.
 *
 * Each run drives the SAME sequence twice: the first pass is where the pools grow to their high
 * water mark, and the second is the claim. Comparing two passes over one sequence, rather than
 * asserting an absolute count, is what keeps this independent of the jsdom canvas geometry (which
 * measures 0x0, so how many objects land inside the window is not something to hard-code).
 */
describe('VsrgComposerRenderer paints from pools and renders on demand', () => {
    const WINDOW: number[] = [0, 250, 500, 750, 1000, 1500, 2000, 2500]

    it('reuses its pooled display objects across a moving window instead of rebuilding them', async () => {
        const harness = await mount()
        try {
            counters.reset()
            for (const timestamp of WINDOW) harness.seek(timestamp)
            //not vacuous: the first pass over the window IS where the pools are built
            expect(counters.constructed.sprites).toBeGreaterThan(0)

            counters.reset()
            for (const timestamp of WINDOW) harness.seek(timestamp)
            expect(counters.constructed).toEqual(NOTHING_BUILT)
            expect(counters.destroyed).toEqual(NOTHING_BUILT)
        } finally {
            harness.destroy()
        }
    })

    /**
     * Hiding a pooled object, and showing it again, rebuilds its render group's instructions, so
     * whatever a draw stops drawing is parked off the canvas instead (PARKED_X): over a window moving
     * through notes, the snap grid, the start of the song and its end, with a hit object selected
     * and one turned from a tap into a hold, no `visible` is flipped.
     */
    it('parks what it stops drawing instead of hiding it', async () => {
        const harness = await mount(SIZED)
        try {
            for (let i = 0; i < 40; i++) harness.song.createHitObjectInTrack(i % 2, 200 + i * 230, i % 4)
            harness.props.selectedHitObject = harness.song.tracks[0].hitObjects[3]
            harness.push()
            harness.display.frames(1)
            counters.reset()
            for (let timestamp = 0; timestamp <= 10000; timestamp += 37) {
                if (timestamp === 2072) {
                    const hitObject = harness.song.tracks[1].hitObjects[5]
                    harness.song.extendHeldHitObject(hitObject, 400)
                }
                harness.seek(timestamp)
            }
            for (let timestamp = 10000; timestamp >= 0; timestamp -= 411) harness.seek(timestamp)
            expect(counters.visibilityFlips).toBe(0)
        } finally {
            harness.destroy()
        }
    })

    /**
     * The pooled hit object is ONE interactive container over six sprites, so every pixel it draws
     * has to resolve to that container. A sprite set to 'none' is pruned from hit testing instead of
     * absorbed, and since the container itself has no hitArea the click then falls past the whole
     * view to the snap-point layer beneath - whose sprites tile the canvas - so a click on the
     * selection ring's visible edge (drawn wider than the note, and so overhanging into the previous
     * column) edited the song at a timestamp the user never pointed at. What a view does not draw
     * is parked, and 'none' is right for that: pruned from hit testing exactly where a hidden part
     * was, and nowhere a click can land.
     */
    it('keeps every part of a hit object hit-testable, so no click falls through to the grid', async () => {
        const harness = await mount()
        try {
            const tracks = pixi.findScenes(harness.app.stage).tracks
            //SWEPT rather than seeked once: jsdom measures the canvas at 0x0, so the window a draw
            //culls to is a degenerate band whose bounds are the playbar offset rather than any
            //screen width, and which timestamp brings makeSong's single object into it is geometry
            //this test has no business pinning
            let painted = 0
            for (let timestamp = 1000; timestamp <= 1400; timestamp += 25) {
                harness.seek(timestamp)
                painted += hitObjectViews(tracks).filter(shown).length
                for (const view of hitObjectViews(tracks)) {
                    expect(view.children.length).toBeGreaterThan(0)
                    expect(view.eventMode).toBe(shown(view) ? 'static' : 'none')
                    if (!shown(view)) continue
                    for (const part of descendants(view)) expect(part.eventMode).toBe(shown(part) ? 'passive' : 'none')
                    expect(descendants(view).filter(shown).length).toBeGreaterThan(0)
                }
            }
            expect(painted).toBeGreaterThan(0)
        } finally {
            harness.destroy()
        }
    })

    it('renders nothing while nothing is asking, on either clock', async () => {
        //fake timers fake requestAnimationFrame as well: with the display's stub taken away, this
        //also catches pixi's own ticker or a loop left running on a timer
        vi.useFakeTimers()
        const harness = await mount()
        try {
            expect(harness.app.initOptions?.autoStart).toBe(false)
            harness.display.frames(1)
            vi.unstubAllGlobals()
            const before = harness.app.render.mock.calls.length
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.app.render.mock.calls.length).toBe(before)
        } finally {
            harness.destroy()
        }
    })

    /**
     * THE CONTRACT: at most one render a frame, and exactly one in a frame something asked for. A
     * draw only marks the scene and asks for a frame, so a seek, a wheel move and a prop change
     * before one frame are one render; a frame nothing asked for renders nothing; a frame of
     * playback renders once, whatever else moved the timeline in it; and the draw asked for as
     * playback pauses renders in the next frame, after which nothing is pending.
     */
    it('renders at most once a frame, and exactly once in a frame something asked for', async () => {
        const harness = await mount()
        try {
            const {display, renderer} = harness
            const renders = () => harness.app.render.mock.calls.length
            //mounting asks for its first paint more than once (the sizes, then the draw): one render
            expect(renders()).toBe(0)
            display.frames(1)
            expect(renders()).toBe(1)
            expect(display.pending).toBe(0)

            let before = renders()
            vsrgComposerStore.emitEvent('timestampChange', 1000)
            renderer.handleWheel(new WheelEvent('wheel', {deltaY: 120}))
            renderer.update({...captureVsrgSongState(harness.song), ...harness.props})
            expect(renders()).toBe(before)
            expect(display.pending).toBe(1)
            display.frames(1)
            expect(renders()).toBe(before + 1)

            //paused, so frames nothing asked for render nothing
            display.frames(10)
            expect(renders()).toBe(before + 1)

            //a frame of playback renders once, a wheel move landing in the same frame included
            harness.props.isPlaying = true
            harness.push()
            before = renders()
            for (let i = 0; i < 30; i++) {
                if (i % 3 === 0) renderer.handleWheel(new WheelEvent('wheel', {deltaY: 10}))
                display.frames(1)
            }
            expect(renders()).toBe(before + 30)

            //pausing draws once, in the next frame, and then nothing is asked
            harness.props.isPlaying = false
            renderer.update({...captureVsrgSongState(harness.song), ...harness.props})
            expect(display.pending).toBe(1)
            before = renders()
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
        const harness = await mount()
        const renders = harness.app.render.mock.calls.length
        expect(harness.display.pending).toBe(1)
        harness.destroy()
        expect(harness.display.pending).toBe(0)
        harness.display.frames(5)
        expect(harness.app.render.mock.calls.length).toBe(renders)
    })

    it('reports a move of the timeline as a seek, so that playback going follows it', async () => {
        const harness = await mount()
        try {
            vsrgComposerStore.emitEvent('timestampChange', 750)
            expect(harness.timestamps[harness.timestamps.length - 1]).toBe(750)
            expect(harness.seeks).toEqual([750])
        } finally {
            harness.destroy()
        }
    })

    it('runs the playback clock only while playing, drawing where the run clock says', async () => {
        const harness = await mount()
        try {
            harness.props.isPlaying = true
            harness.push()
            const playing = harness.app.render.mock.calls.length
            harness.timestamps.length = 0
            harness.reads.length = 0
            harness.position.ms = 1234
            const frameTimes: number[] = []
            for (let i = 0; i < 30; i++) {
                harness.display.frames(1)
                frameTimes.push(harness.display.now)
            }
            //no cap: every frame of the display is a tick, and a render
            expect(harness.app.render.mock.calls.length).toBe(playing + 30)
            //each tick draws at the run's clock (ADR-0026), never at its own added-up frames, and a
            //tick is not a seek: a run going must not start over at every frame
            expect(harness.timestamps).toEqual(frameTimes.map(() => 1234))
            expect(harness.seeks).toEqual([])
            //...and reads that clock at the frame's own time, not whenever its callback ran
            expect(harness.reads).toEqual(frameTimes)

            harness.props.isPlaying = false
            harness.push()
            const paused = harness.app.render.mock.calls.length
            harness.display.frames(30)
            expect(harness.app.render.mock.calls.length).toBe(paused)
            expect(harness.display.pending).toBe(0)
        } finally {
            harness.destroy()
        }
    })
})

/**
 * Without a background image under it the canvas is opaque, and draws every colour mixed 90 to 10
 * with the page's colour under it, the picture `opacity: 0.9` gave over that flat colour
 * (src/lib/components/pages/VsrgComposer/canvasOpacity.ts); over an image it draws them as they
 * are and the stylesheet makes it see-through. Which of the two is the page's AppBackground's
 * answer, the same one its `has-background-image` class gives the stylesheet
 * (test/pageBackground.test.ts pins that the two agree).
 */
describe('VsrgComposerRenderer mixes its colours only where there is no background image', () => {
    it('clears to the theme\'s colour over an image, and to it mixed with the page\'s without one', async () => {
        const harness = await mount()
        try {
            harness.push()
            const plain = ThemeProvider.get('primary').darken(0.15).hex().toLowerCase()
            expect(String(harness.app.renderer.background.color).toLowerCase()).toBe(plain)

            harness.props.hasBackgroundImage = false
            harness.push()
            const behind = ThemeProvider.get('background').alpha(1).rgb().round().rgbNumber()
            const mixed = rgbHex(canvasPaint(false, behind)(Number.parseInt(plain.slice(1), 16)))
            expect(mixed).not.toBe(plain)
            expect(harness.app.renderer.background.color).toBe(mixed)

            harness.props.hasBackgroundImage = true
            harness.push()
            expect(String(harness.app.renderer.background.color).toLowerCase()).toBe(plain)
        } finally {
            harness.destroy()
        }
    })
})

/** A canvas the draws' windows are real in: 800 px of song across, at the default scaling. */
const SIZED = {size: {width: 800, height: 440}}

/**
 * What a scene draws, in the order pixi draws it: every sprite and text under it that is neither
 * hidden nor parked, nor under a container that is, with what decides its pixels.
 */
function picture(node: FakeNode): unknown[] {
    const drawn: unknown[] = []
    for (const child of node.children) {
        if (!shown(child)) continue
        if (child instanceof pixi.Sprite) {
            drawn.push({x: child.x, y: child.y, width: child.width, height: child.height, texture: child.texture, anchor: child.anchor, angle: child.angle})
        } else if (child instanceof pixi.Text) {
            drawn.push({x: child.x, y: child.y, text: Reflect.get(child, 'text')})
        }
        drawn.push(...picture(child))
    }
    return drawn
}

/**
 * The hit objects are kept on one view each by their place in their track's array, a pool per track
 * in track order (OrdinalSlots): playback writes the views of the objects that come and go, and
 * whatever else happens while it plays - an edit, a seek backwards, a drag out of order, a track
 * added, a selection - the picture is exactly the one a fresh paint gives.
 */
describe('VsrgComposerRenderer keeps each hit object on its own view', () => {
    for (const isHorizontal of [true, false]) {
        it(`paints what a fresh paint does through edits during playback, ${isHorizontal ? 'horizontal' : 'vertical'}`, async () => {
            const harness = await mount(SIZED)
            try {
                const song = harness.song
                for (let i = 0, t = 0; t < 9500; i++, t += 150) {
                    const hitObject = song.createHitObjectInTrack(0, t, i % 4)
                    if (i % 5 === 0) song.setHeldHitObjectTail(0, hitObject, 300)
                }
                for (let i = 0, t = 40; t < 9500; i++, t += 230) song.createHitObjectInTrack(1, t, (i + 1) % 4)
                harness.props.isHorizontal = isHorizontal
                harness.props.snapPoints = Array.from({length: 80}, (_, i) => i * 125)
                harness.props.isPlaying = true
                harness.position.ms = 0
                harness.push()
                harness.display.frames(2)
                const renderer = harness.renderer
                const scenes = pixi.findScenes(harness.app.stage)
                const hitObjects = scenes.tracks.children[2]

                /** Each hit object drawn, with the view it is drawn with. */
                const viewsNow = () => {
                    const views = new Map<VsrgHitObject, unknown>()
                    for (const slots of renderer['trackHitObjectSlots']) {
                        for (const view of slots['items']) {
                            if (view !== undefined && view.hitObject !== null) views.set(view.hitObject, view)
                        }
                    }
                    return views
                }
                /**
                 * THE ORDER the hit objects were painted in before they kept their views, worked
                 * from the renderer's state: track by track, and within a track in array order,
                 * every object in the window as drawTrack culls it.
                 */
                const paintOrder = () => {
                    const cache = renderer['cache']
                    if (!cache) throw new Error('no cache')
                    const sizes = renderer['sizes']
                    const scale = sizes.scaling
                    const offset = renderer['playBarOffset']
                    const timestamp = renderer['timestamp']
                    const lowerBound = timestamp - offset / scale - cache.textures.sizes.hitObject
                    const upperBound = timestamp + (isHorizontal ? sizes.width : sizes.height) / scale - offset + cache.textures.sizes.hitObject
                    return song.tracks.flatMap(track => track.hitObjects.filter(object =>
                        !(lowerBound > object.timestamp + object.holdDuration || object.timestamp > upperBound)))
                }
                /** The hit objects in the order their views are drawn in. */
                const drawOrder = () => {
                    const byContainer = new Map<unknown, VsrgHitObject | null>()
                    for (const slots of renderer['trackHitObjectSlots']) {
                        for (const view of slots['items']) if (view !== undefined) byContainer.set(view.container, view.hitObject)
                    }
                    return hitObjectViews(scenes.tracks).filter(shown).map(container => byContainer.get(container))
                }
                /** The picture now, then the picture a fresh paint of the same moment gives. */
                const expectFreshPaint = (what: string) => {
                    const incremental = picture(scenes.tracks)
                    renderer['dropPools']()
                    renderer['draw']()
                    harness.display.frames(1)
                    expect(picture(scenes.tracks), what).toEqual(incremental)
                }

                const events: Record<number, [string, () => void]> = {
                    40: ['an object added in the window', () => {
                        song.createHitObjectInTrack(0, harness.position.ms + 300, 2)
                        harness.push()
                    }],
                    80: ['a seek backwards', () => {
                        harness.position.ms -= 1700
                    }],
                    120: ['an object dragged out of order into the window', () => {
                        song.moveHitObject(song.tracks[0].hitObjects[1], harness.position.ms + 250, 1)
                        harness.push()
                    }],
                    160: ['a tap turned into a hold while playing', () => {
                        const tap = [...viewsNow().keys()].find(object => !object.isHeld && song.tracks[1].hitObjects.includes(object))
                        if (tap === undefined) throw new Error('no tap of track 1 drawn')
                        song.extendHeldHitObject(tap, 500)
                    }],
                    200: ['a track added', () => {
                        song.addTrack(INSTRUMENTS[0])
                        for (let t = harness.position.ms; t < harness.position.ms + 2000; t += 170) song.createHitObjectInTrack(2, t, 3)
                        harness.push()
                    }],
                    240: ['a hold selected', () => {
                        harness.props.selectedHitObject = song.tracks[0].hitObjects.find(object => object.isHeld && object.timestamp > harness.position.ms) ?? null
                        harness.push()
                    }],
                    280: ['the object dragged back in order and another deleted', () => {
                        const track = song.tracks[0]
                        song.moveHitObject(track.hitObjects[1], 150, 1)
                        song.removeHitObjectInTrack(0, track.hitObjects[track.hitObjects.length - 3])
                        harness.push()
                    }],
                }
                let kept = 0
                for (let frame = 0; frame < 320; frame++) {
                    const event = events[frame]
                    const before = viewsNow()
                    const sprites = descendants(hitObjects)
                    const changes = sprites.map(sprite => sprite.changes)
                    const shownBefore = new Set(hitObjectViews(scenes.tracks).filter(shown))
                    event?.[1]()
                    harness.position.ms += 11
                    harness.display.frames(1)
                    //by identity: each object as its track and place in it
                    const names = new Map(song.tracks.flatMap((track, t) => track.hitObjects.map((object, i) => [object, `${t}:${i}`] as const)))
                    expect(drawOrder().map(object => object && names.get(object))).toEqual(paintOrder().map(object => names.get(object)))
                    if (event) {
                        expectFreshPaint(`${event[0]} (${isHorizontal ? 'horizontal' : 'vertical'})`)
                        continue
                    }
                    //a hit object drawn in two frames in a row is drawn with the same view
                    for (const [hitObject, view] of viewsNow()) {
                        if (!before.has(hitObject)) continue
                        expect(view).toBe(before.get(hitObject))
                        kept++
                    }
                    //and only the views of what came or went were written
                    const shownAfter = new Set(hitObjectViews(scenes.tracks).filter(shown))
                    const moved = [...shownAfter].filter(view => !shownBefore.has(view))
                        .concat([...shownBefore].filter(view => !shownAfter.has(view)))
                    const allowed = new Set(moved.flatMap(view => [view, ...descendants(view)]))
                    sprites.forEach((sprite, i) => {
                        if (sprite.changes !== changes[i]) expect(allowed.has(sprite)).toBe(true)
                    })
                    if (frame % 37 === 0) expectFreshPaint(`frame ${frame}`)
                }
                expect(kept).toBeGreaterThan(500)
            } finally {
                harness.destroy()
            }
        })
    }
})

/** The sprites under `node`, depth first: the order pixi draws them in. */
function spritesUnder(node: FakeNode): FakeNode[] {
    return node.children.flatMap(child => child instanceof pixi.Sprite ? [child] : spritesUnder(child))
}

/**
 * The snap points and the timeline's notes are kept on one sprite each while they are in the window
 * (OrdinalSlots): playback moving the window writes the sprites of those that come and go and no
 * other, and a frame in which none comes or goes writes nothing and changes no structure.
 */
describe('VsrgComposerRenderer keeps each snap point and timeline note on its own sprite', () => {
    it('writes only the sprites of what comes into the window or leaves it, frame after frame', async () => {
        for (const isHorizontal of [true, false]) {
            const harness = await mount(SIZED)
            try {
                harness.props.isHorizontal = isHorizontal
                //no hit object: what this counts is the grid's and the timeline's
                harness.song.removeHitObjectInTrack(0, harness.song.tracks[0].hitObjects[0])
                harness.props.snapPoints = Array.from({length: 80}, (_, i) => i * 125)
                harness.props.snapPoint = 4
                for (let time = 0; time < 10000; time += 90) harness.props.renderableNotes.push(new RecordedNote(60, time))
                harness.props.isPlaying = true
                harness.position.ms = 0
                harness.push()
                harness.display.frames(2)
                const scenes = pixi.findScenes(harness.app.stage)
                const layers = [scenes.tracks.children[0], scenes.timeline.children[1]]
                let comings = 0
                let steady = 0
                for (let frame = 0; frame < 600; frame++) {
                    const sprites = layers.flatMap(spritesUnder)
                    const before = sprites.map(sprite => sprite.changes)
                    const shownBefore = new Set(sprites.filter(shown))
                    const structure = counters.structure
                    harness.position.ms += 7
                    harness.display.frames(1)
                    const shownAfter = new Set(layers.flatMap(spritesUnder).filter(shown))
                    //drawn in index order, which is time order: as they were painted
                    for (const layer of layers) {
                        const along = spritesUnder(layer).filter(shown).map(sprite =>
                            layer === layers[0] && !isHorizontal ? -sprite.y : sprite.x)
                        expect(along).toEqual([...along].sort((a, b) => a - b))
                    }
                    const moved = new Set([
                        ...[...shownAfter].filter(sprite => !shownBefore.has(sprite)),
                        ...[...shownBefore].filter(sprite => !shownAfter.has(sprite)),
                    ])
                    const touched = sprites.filter((sprite, i) => sprite.changes !== before[i])
                    //a sprite made this frame is new to the pool: it is one of what came
                    for (const sprite of touched) expect(moved.has(sprite)).toBe(true)
                    comings += moved.size
                    if (moved.size === 0) {
                        steady++
                        expect(touched).toEqual([])
                        expect(counters.structure).toBe(structure)
                    }
                }
                //not vacuous: things came and went, and most frames were steady
                expect(comings).toBeGreaterThan(20)
                expect(steady).toBeGreaterThan(300)
            } finally {
                harness.destroy()
            }
        }
    })
})

/**
 * The end-of-song buttons' labels, add then remove: the Text of each view in the buttons' layer,
 * which stands in the KEYS scene, over the lanes' lines and under the play bar: its second child,
 * after the lanes' own drawing.
 */
function timeLabels(keys: FakeNode): FakeNode[] {
    return keys.children[1].children.map(view => {
        const label = view.children.find(child => child instanceof pixi.Text)
        if (label === undefined) throw new Error('an end-of-song button has no label')
        return label
    })
}

/**
 * A playing composer draws at the display's rate, so a frame in which nothing comes into the window
 * or leaves it must make no garbage and look nothing up, as a frame of the VSRG Player must (see
 * test/vsrgPlayerRenderer.test.ts for what such a test can and cannot see). Over steady frames of
 * playback with hit objects on screen and the end-of-song buttons showing, none of the allocating
 * array methods is called, no Map is made, and no string is looked up: the buttons' labels are
 * looked up when the language moves, not per frame. An object literal cannot be observed from here;
 * the one the paint of every visible hit object took is gone with its parameter object
 * (HitObjectView.paint is positional).
 */
describe('VsrgComposerRenderer makes nothing in a steady frame', () => {
    it('builds, copies and filters no list, makes no map and looks up no string, frame after frame', async () => {
        const harness = await mount(SIZED)
        try {
            //notes near the end, so that the window holds them and the end-of-song buttons at once
            for (let i = 0; i < 6; i++) harness.song.createHitObjectInTrack(i % 2, 9000 + i * 60, i % 4)
            harness.props.isPlaying = true
            harness.position.ms = 9000
            harness.push()
            harness.display.frames(2)
            const scenes = pixi.findScenes(harness.app.stage)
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
                vi.spyOn(i18n, 't'),
            ]
            for (let frame = 0; frame < 40; frame++) {
                harness.position.ms += 2
                harness.display.frames(1)
            }
            //read before the spies are restored, which clears what they recorded
            const calls: number[] = []
            for (let i = 0; i < spies.length; i++) calls.push(spies[i].mock.calls.length)
            for (let i = 0; i < spies.length; i++) spies[i].mockRestore()
            vi.stubGlobal('Map', OriginalMap)

            //not vacuous: every one of those frames was drawn, with hit objects and both buttons on
            //screen, each button labelled
            expect(harness.app.render.mock.calls.length).toBe(renders + 40)
            expect(hitObjectViews(scenes.tracks).filter(shown).length).toBeGreaterThan(0)
            const labels = timeLabels(scenes.keys)
            expect(labels.length).toBe(2)
            for (const label of labels) expect(Reflect.get(label, 'text')).not.toBe('')
            expect(calls).toEqual(spies.map(() => 0))
            expect(mapsMade).toBe(0)
        } finally {
            harness.destroy()
        }
    })

    it('looks the end-of-song labels up again when the language moves, and only then', async () => {
        const harness = await mount(SIZED)
        try {
            harness.seek(9500)
            const [add, remove] = timeLabels(pixi.findScenes(harness.app.stage).keys)
            const english = {
                add: i18n.t('vsrg_composer:click_to_add_time'),
                remove: i18n.t('vsrg_composer:click_to_remove_time'),
            }
            expect(Reflect.get(add, 'text')).toBe(english.add)
            expect(Reflect.get(remove, 'text')).toBe(english.remove)

            const lookups = vi.spyOn(i18n, 't')
            harness.seek(9600)
            expect(lookups).not.toHaveBeenCalled()

            const {vsrg_composer: italian} = JSON.parse(readFileSync('static/locales/it.json', 'utf8'))
            i18n.addResourceBundle('it', 'vsrg_composer', italian, true, true)
            await i18n.changeLanguage('it')
            harness.seek(9700)
            expect(Reflect.get(add, 'text')).toBe(italian.click_to_add_time)
            expect(Reflect.get(remove, 'text')).toBe(italian.click_to_remove_time)
            expect(italian.click_to_add_time).not.toBe(english.add)
            expect(lookups).toHaveBeenCalledTimes(2)

            harness.seek(9800)
            expect(lookups).toHaveBeenCalledTimes(2)
            lookups.mockRestore()
        } finally {
            harness.destroy()
            await i18n.changeLanguage('en')
        }
    })
})

/**
 * THE CANVAS MOVES BY ITSELF, AND ZOOMS WITHOUT BAKING
 * (docs/superpowers/plans/2026-12-14-vsrg-composer-scrolling-zoom-ruler-undo.md, Parts 1 and 2).
 * A seek glides and a fast release coasts, both read off the frame's clock and both ending the
 * frames they asked for; a zoom step writes numbers, and the hit objects are baked again once it
 * has rested. The arithmetic itself is test/vsrgCanvasMotion.test.ts; this is the renderer running
 * it. These mount with `glides`, and stand performance.now() on the display's clock, which is the
 * timeline a browser's events and frames share.
 */
describe('VsrgComposerRenderer glides, coasts and zooms', () => {
    const SIZE = {width: 800, height: 400}

    /** A pointer event as the wrapper's handlers read one. */
    function pointer(x: number, y: number, t: number, pointerId = 1): PointerEvent {
        return {pointerId, clientX: x, clientY: y, timeStamp: t, button: 0} as unknown as PointerEvent
    }

    async function mountGliding() {
        const harness = await mount({size: SIZE, glides: true})
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => harness.display.now)
        harness.display.frames(1)
        harness.seeks.length = 0
        return {
            harness,
            stop() {
                clock.mockRestore()
                harness.destroy()
            },
        }
    }

    it('glides to a seek over its frames, lands on it exactly, and then asks for no more frames', async () => {
        const {harness, stop} = await mountGliding()
        try {
            vsrgComposerStore.emitEvent('timestampChange', 1000)
            //nothing has moved yet: the glide is read on the frames
            expect(harness.seeks).toEqual([])
            harness.display.frames(1)
            expect(harness.seeks.length).toBe(1)
            expect(harness.seeks[0]).toBeGreaterThan(0)
            expect(harness.seeks[0]).toBeLessThan(1000)
            harness.display.frames(30)
            expect(harness.seeks[harness.seeks.length - 1]).toBe(1000)
            //never back, never past
            for (let i = 1; i < harness.seeks.length; i++) {
                expect(harness.seeks[i]).toBeGreaterThanOrEqual(harness.seeks[i - 1])
            }
            //arrived: a paused editor wakes for nothing
            expect(harness.display.pending).toBe(0)
            const renders = harness.app.render.mock.calls.length
            harness.display.frames(10)
            expect(harness.app.render.mock.calls.length).toBe(renders)
        } finally {
            stop()
        }
    })

    it('jumps to a seek while the chart plays, where playback owns the clock', async () => {
        const {harness, stop} = await mountGliding()
        try {
            harness.props.isPlaying = true
            harness.push()
            harness.seeks.length = 0
            vsrgComposerStore.emitEvent('timestampChange', 1000)
            expect(harness.seeks).toEqual([1000])
        } finally {
            stop()
        }
    })

    it('pans with a drag past the slop, by the pointer\'s own distance through the zoom', async () => {
        const {harness, stop} = await mountGliding()
        try {
            const {renderer, display} = harness
            const t = display.now
            renderer.handlePointerDown(pointer(500, 200, t))
            //a wobble inside the slop is still a press
            renderer.handlePointerMove(pointer(498, 201, t + 10))
            expect(harness.seeks).toEqual([])
            //60 px towards earlier times' side at 0.6 px per ms brings 100 ms later to the play bar
            renderer.handlePointerMove(pointer(440, 200, t + 400))
            expect(harness.seeks[harness.seeks.length - 1]).toBeCloseTo(100, 6)
            //let go after standing still: no throw, the canvas stays
            renderer.handlePointerUp(pointer(440, 200, t + 900))
            const settled = harness.seeks.length
            display.frames(10)
            expect(harness.seeks.length).toBe(settled)
            expect(display.pending).toBe(0)
        } finally {
            stop()
        }
    })

    it('coasts on from a fast release, slowing to its landing, and stops the frames there', async () => {
        const {harness, stop} = await mountGliding()
        try {
            const {renderer, display} = harness
            const t = display.now
            renderer.handlePointerDown(pointer(600, 200, t))
            //2 px per ms towards earlier times' side, for 50 ms
            for (let i = 1; i <= 5; i++) renderer.handlePointerMove(pointer(600 - 20 * i, 200, t + 10 * i))
            const released = harness.seeks[harness.seeks.length - 1]
            expect(released).toBeCloseTo(100 / 0.6, 6)
            renderer.handlePointerUp(pointer(500, 200, t + 50))
            display.frames(1)
            const first = harness.seeks[harness.seeks.length - 1]
            expect(first).toBeGreaterThan(released)
            display.frames(240)
            const landed = harness.seeks[harness.seeks.length - 1]
            //the release's speed over the decay, through the zoom (canvasFlick's numbers)
            expect(landed).toBeCloseTo(released + 2 / 0.0035 / 0.6, 3)
            expect(display.pending).toBe(0)
        } finally {
            stop()
        }
    })

    it('does not coast from a release while the chart plays', async () => {
        const {harness, stop} = await mountGliding()
        try {
            const {renderer, display} = harness
            harness.props.isPlaying = true
            harness.push()
            const t = display.now
            renderer.handlePointerDown(pointer(600, 200, t))
            for (let i = 1; i <= 5; i++) renderer.handlePointerMove(pointer(600 - 20 * i, 200, t + 10 * i))
            renderer.handlePointerUp(pointer(500, 200, t + 50))
            harness.seeks.length = 0
            display.frames(30)
            //playback's own ticks are not seeks, and nothing else moved the canvas
            expect(harness.seeks).toEqual([])
        } finally {
            stop()
        }
    })

    it('zooms about the pointer with ctrl + wheel, bakes nothing for the step, and bakes once when it rests', async () => {
        vi.useFakeTimers()
        const {harness, stop} = await mountGliding()
        try {
            const {renderer, display, app} = harness
            const textures = () => app.renderer.generateTexture.mock.calls.length
            const baked = textures()
            const resized = app.renderer.resize.mock.calls.length
            //three steps of one gesture, 300 px after the play bar (PLAY_BAR_OFFSET 200)
            for (let i = 0; i < 3; i++) {
                renderer.handleWheel(new WheelEvent('wheel', {deltaY: -60, ctrlKey: true, clientX: 500, clientY: 200}))
                display.frames(1)
            }
            expect(textures()).toBe(baked)
            expect(app.renderer.resize.mock.calls.length).toBe(resized)
            //told to the page, for its slider, rounded and growing
            expect(harness.scalings.length).toBeGreaterThan(0)
            expect(harness.scalings[harness.scalings.length - 1]).toBe(Math.round(60 * Math.exp(180 * 0.0025)))
            //the time that was under the pointer still is: 300 px at 0.6 px per ms after time 0
            const scale = (60 * Math.exp(180 * 0.0025)) / 100
            const at = harness.seeks[harness.seeks.length - 1]
            expect(at + 300 / scale).toBeCloseTo(300 / 0.6, 6)
            //at rest, the hit objects are baked at the zoom it came to, once
            vi.advanceTimersByTime(1000)
            display.frames(1)
            expect(textures()).toBeGreaterThan(baked)
            const rebaked = textures()
            vi.advanceTimersByTime(1000)
            display.frames(1)
            expect(textures()).toBe(rebaked)
        } finally {
            stop()
        }
    })

    it('follows the slider\'s zoom about the play bar, without moving the time there', async () => {
        const {harness, stop} = await mountGliding()
        try {
            harness.props.scaling = 100
            const recalculated = harness.push()
            expect(recalculated.cache).toBe(0)
            expect(recalculated.sizes).toBe(0)
            expect(harness.seeks).toEqual([])
            //its own zoom coming back as the prop is not a second zoom
            expect(harness.scalings).toEqual([])
        } finally {
            stop()
        }
    })
})

/**
 * The other half: the capture, independent of what the renderer happens to diff today.
 *
 * `captureVsrgSongState` is where a future field would be added, so these are written against the
 * SHAPE of its result rather than against the names in it. Two limits, precisely, because "field-
 * list-independent" reads wider than what this actually does:
 *  - it sees OBJECT identity. A value - a primitive, or a freshly built array - cannot be a view
 *    onto the song, so there is nothing here to check on one; equally, nothing here says a captured
 *    value is the RIGHT value, or was read at the right moment. That is the recalculation table's
 *    half.
 *  - it sees `captureVsrgSongState`'s own return value. A field the canvas reads off the song and
 *    puts on VsrgComposerRendererState directly, going around the capture, is invisible from here -
 *    the rule against that lives in VsrgComposerCanvas.svelte's $effect docstring, next to the code
 *    that would break it.
 */
describe('a captured song state is a moment, not a view onto the song', () => {
    it('holds no live model object except the references that document why', () => {
        const song = makeSong()
        const {tracks, breakpoints, ...captured} = captureVsrgSongState(song)
        //exemption 1: `tracks` IS the song's array, deliberately - the renderer wants the current
        //graph, and `structure` is what it would diff
        expect(tracks).toBe(song.tracks)
        //exemption 2: `breakpoints` is `$state.raw` and its installer assigns, so holding the
        //reference is holding a snapshot. The test below is what makes that true rather than said
        expect(breakpoints).toBe(song.breakpoints)
        //everything else must be a value or a fresh array. There is nothing here to catch TODAY -
        //that is the point: this fails the day a field is added that reads through the song
        assertNoLiveAliasing('captureVsrgSongState', song, captured)
        //...and it is not vacuous. This is the exact shape it exists to reject - the state carrying
        //the VsrgSong itself, which is what the diff read through before phase 2
        expect(() => assertNoLiveAliasing('probe', song, {...captured, vsrg: song})).toThrow()
    })

    it('the exempted `breakpoints` reference: setting one REPLACES the array, it is not edited', () => {
        const song = makeSong()
        const captured = captureVsrgSongState(song)
        song.setBreakpoint(2000, true)
        expect(captured.breakpoints).toEqual([])
        expect(song.breakpoints).toEqual([2000])
    })

    it('the exempted `tracks` reference is covered by `structure`, which does move', () => {
        const song = makeSong()
        const before = captureVsrgSongState(song)
        song.createHitObjectInTrack(0, 3000, 2)
        const after = captureVsrgSongState(song)
        //the identity comparison a diff would reach for first, and why it is not the one to use
        expect(after.tracks).toBe(before.tracks)
        expect(after.structure).not.toBe(before.structure)
    })
})
