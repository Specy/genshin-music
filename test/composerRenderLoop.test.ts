import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

/**
 * THE RENDER LOOP'S CONTRACT: who asks the composer's one pixi Application to render, and how often.
 *
 * test/composerRenderer.test.ts owns everything about WHAT is painted and carries its own, much
 * larger, set of pixi fakes; the two are deliberately separate and neither should grow toward the
 * other. What is here is the wiring that file's harness has to assume in order to measure anything:
 * that the Application does not drive itself, that its pixi Ticker is left inert - never started,
 * holding no listener - because the renderer's frames come from its own FrameLoop at the display's
 * rate (ADR-0028), that a replacement Application after a lost context is left the same way and
 * drawn by the same loop, and that an idle composer schedules nothing at all.
 *
 * There was a SECOND Application until the mini-timeline moved onto the notes canvas, and its own
 * ticker - never started, still carrying pixi's render listener - was half of what this file
 * measured. The claims survive one Application down; what replaces the second ticker as the CONTROL
 * for "pixi's listener really was removed" is the probe in the third test.
 */

const pixi = vi.hoisted(() => {
    interface FakeApplicationOptions {
        autoStart?: boolean
        preference?: string[]
    }

    class FakeTexture {
        destroy() {}
    }

    /**
     * pixi's Ticker, modelled only as far as this file's claims need: who is listening, at what
     * priority, whether it is running, and whether it ever asked the browser for a frame.
     *
     * `add` inserts before the first listener of a STRICTLY LOWER priority, which is pixi's own
     * rule (node_modules/pixi.js/lib/ticker/Ticker.mjs), and `start()` asks for a frame only while
     * there is a listener to call, as pixi's `_requestIfNeeded` does - which is why a ticker
     * emptied of listeners stays silent even if something starts it.
     */
    class FakeTicker {
        started = false
        framesRequested = 0
        destroyed = false
        readonly listeners: {fn: unknown, context: unknown, priority: number}[] = []
        private requestId: number | null = null

        add(fn: unknown, context: unknown, priority = 0) {
            let at = this.listeners.length
            for (let i = 0; i < this.listeners.length; i++) {
                if (this.listeners[i].priority < priority) {
                    at = i
                    break
                }
            }
            this.listeners.splice(at, 0, {fn, context, priority})
            return this
        }

        remove(fn: unknown, context: unknown) {
            for (let i = this.listeners.length - 1; i >= 0; i--) {
                const listener = this.listeners[i]
                if (listener.fn === fn && listener.context === context) this.listeners.splice(i, 1)
            }
            return this
        }

        start() {
            if (this.started) return
            this.started = true
            if (this.requestId !== null || this.listeners.length === 0) return
            this.framesRequested++
            this.requestId = setTimeout(() => {
                this.requestId = null
            }, 16) as unknown as number
        }

        stop() {
            if (!this.started) return
            this.started = false
            if (this.requestId === null) return
            clearTimeout(this.requestId)
            this.requestId = null
        }

        //Ticker.destroy() begins with this.stop()
        destroy() {
            this.stop()
            this.destroyed = true
            this.listeners.length = 0
        }
    }

    class FakeContainer {
        children: FakeContainer[] = []
        eventMode = 'none'
        interactiveChildren = true
        hitArea: unknown
        visible = true
        isRenderGroup = false
        x = 0
        y = 0
        zIndex = 0
        alpha = 1

        //variadic like pixi's own: the column pool adds its two half-containers in one call
        addChild<T extends FakeContainer>(child: T, ...more: FakeContainer[]): T {
            this.children.push(child, ...more)
            return child
        }

        //the column pool puts its newer generation's half on top this way
        swapChildren(child: FakeContainer, child2: FakeContainer): void {
            const index = this.children.indexOf(child)
            const index2 = this.children.indexOf(child2)
            this.children[index] = child2
            this.children[index2] = child
        }

        addChildAt<T extends FakeContainer>(child: T, index: number): T {
            this.children.splice(index, 0, child)
            return child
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

        on() {
            return this
        }

        enableRenderGroup() {
            this.isRenderGroup = true
        }

        destroy() {}
    }

    class FakeGraphics extends FakeContainer {
        clear() {
            return this
        }

        rect() {
            return this
        }

        roundRect() {
            return this
        }

        poly() {
            return this
        }

        roundShape() {
            return this
        }

        circle() {
            return this
        }

        moveTo() {
            return this
        }

        lineTo() {
            return this
        }

        fill() {
            return this
        }

        stroke() {
            return this
        }
    }

    class FakeSprite extends FakeContainer {
        readonly anchor = {set: vi.fn()}

        constructor(_texture: FakeTexture) {
            super()
        }
    }

    class FakeRectangle {
        constructor(_x: number, _y: number, _width: number, _height: number) {}
    }

    const applications: FakeApplication[] = []

    class FakeApplication {
        readonly render = vi.fn()
        readonly ticker = new FakeTicker()
        readonly canvas = document.createElement('canvas')
        readonly stage = new FakeContainer()
        readonly renderer = {
            background: {color: 0},
            resize: vi.fn(),
            generateTexture: vi.fn(() => new FakeTexture()),
        }
        initOptions: FakeApplicationOptions | undefined

        constructor() {
            applications.push(this)
        }

        /**
         * TickerPlugin.init, in the order it runs: the `ticker` setter registers `this.render` at
         * UPDATE_PRIORITY.LOW UNCONDITIONALLY, and only then does `autoStart` decide whether
         * `start()` is called. Both halves matter here - the first is what the renderer has to undo
         * to own its own rendering, and the second is what `autoStart: false` actually buys.
         */
        async init(options: FakeApplicationOptions) {
            this.initOptions = options
            this.ticker.add(this.render, this, -25)
            if (options.autoStart) this.ticker.start()
        }

        start() {
            this.ticker.start()
        }

        stop() {
            this.ticker.stop()
        }

        destroy() {
            this.ticker.destroy()
        }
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

import {ComposerSettings} from '$core/BaseSettings'
import {ComposedSong} from '$core/Songs/ComposedSong.svelte'
import {ComposerRenderer, type ComposerRendererState} from '$cmp/pages/Composer/ComposerRenderer'
import {COMPOSER_TIMELINE_MINIMAP_CONFIG} from '$cmp/pages/Composer/composerTimelineMinimap'
import {WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS} from '$cmp/pixiContextRecovery'
import {PARKED_X} from '$cmp/pixiSpriteSlots'

afterEach(() => {
    for (const application of pixi.applications) application.ticker.destroy()
    vi.useRealTimers()
    pixi.applications.length = 0
    document.body.replaceChildren()
})

describe('ComposerRenderer rendering', () => {
    /**
     * SMOOTH SCROLLING OFF, stated rather than defaulted. It is the mode where a playback tick
     * applies itself inside update(), which is what the render counts below measure; with it on the
     * tick would only schedule and the Ticker would own what reaches the screen.
     */
    function makeInitialState(song: ComposedSong): ComposerRendererState {
        return {
            columns: song.columns,
            structureVersion: song.structureVersion,
            isPlaying: false,
            isRecordingAudio: false,
            instruments: song.instruments,
            selected: 0,
            currentLayer: 0,
            beatMarks: Number(ComposerSettings.data.beatMarks.value),
            columnsPerCanvas: Number(ComposerSettings.data.columnsPerCanvas.value),
            breakpoints: song.breakpoints,
            selectedColumns: [],
            cutColumns: [],
            smoothScroll: false,
            bpm: Number(ComposerSettings.data.bpm.value),
        }
    }

    function mount(initialState: ComposerRendererState) {
        return new ComposerRenderer(document.createElement('div'), initialState, {
            selectColumn: () => {},
            toggleBreakpoint: () => {},
            onGeometryChange: () => {},
        })
    }

    it('repaints the static scene only when update invalidates it', async () => {
        vi.useFakeTimers()
        const song = new ComposedSong('Composer render loop')
        const initialState = makeInitialState(song)
        const renderer = mount(initialState)

        await renderer.init()
        renderer.update(initialState)

        //ONE Application: the notes region and the mini-timeline strip below it share a canvas, so
        //one render() rasterises both and there is no second one to count
        expect(pixi.applications).toHaveLength(1)
        const renderCounts = () =>
            pixi.applications.map(application => application.render.mock.calls.length)

        //init + update paint the scene, and ask for ONE frame to render it (ADR-0029): nothing
        //renders before that frame, and it renders exactly once
        expect(renderCounts()).toEqual([0])
        await vi.advanceTimersByTimeAsync(16)
        expect(renderCounts()).toEqual([1])

        //Time alone repaints nothing: no ticker, no self-driving loop. Measured strictly BEFORE
        //the timeline minimap's first idle slice can run, so this stays a claim about the frame
        //loop rather than about the minimap's scheduling thresholds.
        await vi.advanceTimersByTimeAsync(COMPOSER_TIMELINE_MINIMAP_CONFIG.fallbackDelayMs - 1)
        expect(renderCounts()).toEqual([1])
        expect(pixi.applications.map(application => application.initOptions?.autoStart)).toEqual([
            false,
        ])

        //The minimap then finishes on its own idle slices and installs with ONE deliberate render
        //— the atomic texture swap in installTimelineMinimap, the only repaint in this renderer
        //that update() does not drive. How many slices that takes is a tuning knob
        //(maxColumnsPerIdleSlice vs this song's columns × the background/tail/head passes); the
        //ONE render at the end of them is the contract. Kept under recalculateCacheAndSizes' 50ms
        //debounce, whose repaint belongs to a different claim and needs fakes this file
        //deliberately does not carry.
        const minimapSlices =
            Math.ceil(
                (song.columns.length * 3) /
                    COMPOSER_TIMELINE_MINIMAP_CONFIG.maxColumnsPerIdleSlice
            ) + 1
        const settleMs = COMPOSER_TIMELINE_MINIMAP_CONFIG.fallbackDelayMs * (minimapSlices + 1)
        expect(settleMs).toBeLessThan(50)
        await vi.advanceTimersByTimeAsync(settleMs)
        expect(renderCounts()).toEqual([2])

        //...and an invalidating update repaints exactly once more, in the next frame
        renderer.update({...initialState, selected: 1})
        await vi.advanceTimersByTimeAsync(16)
        expect(renderCounts()).toEqual([3])

        renderer.destroy()
    })

    it('stops GPU work while WebGL is lost and rebuilds generated textures after restoration', async () => {
        vi.useFakeTimers()
        const song = new ComposedSong('Composer context recovery')
        const initialState = makeInitialState(song)
        const renderer = mount(initialState)
        await renderer.init()
        await vi.advanceTimersByTimeAsync(50)
        //A CHANGE ASKED FOR A FRAME, AND THE CONTEXT IS LOST BEFORE IT RUNS: the guard is read when
        //the render happens, so that frame renders nothing either
        const [app] = pixi.applications
        renderer.update(initialState)
        renderer.update({...initialState, selected: 2})
        const rendersBeforeLoss = app.render.mock.calls.length
        const texturesBeforeLoss = app.renderer.generateTexture.mock.calls.length
        const lost = new Event('webglcontextlost', {cancelable: true})
        app.canvas.dispatchEvent(lost)

        expect(lost.defaultPrevented).toBe(true)
        renderer.update({...initialState, selected: 1})
        //a frame comes and goes, and renders nothing into the lost context
        await vi.advanceTimersByTimeAsync(16)
        expect(app.render).toHaveBeenCalledTimes(rendersBeforeLoss)
        expect(app.renderer.generateTexture).toHaveBeenCalledTimes(texturesBeforeLoss)

        app.canvas.dispatchEvent(new Event('webglcontextrestored'))
        //the rebuild's 50ms debounce, and the frame its repaint asks for
        await vi.advanceTimersByTimeAsync(50 + 16)
        expect(app.renderer.resize).toHaveBeenCalled()
        expect(app.renderer.generateTexture.mock.calls.length).toBeGreaterThan(texturesBeforeLoss)
        expect(app.render.mock.calls.length).toBeGreaterThan(rendersBeforeLoss)

        renderer.destroy()
    })

    /**
     * THE FRAME LOOP, as wiring rather than as behaviour over time.
     *
     * `autoStart: false` survives from before the loop existed, and what it means has changed: pixi
     * creates the Application's Ticker and registers `Application.render` on it either way, so the
     * flag only decides whether it was started. The renderer's frames come from its own FrameLoop
     * (ADR-0028), and the ticker is left inert: never started, and emptied of pixi's listener so
     * that even a start would ask for no frame. Each of those is a single line nothing else would
     * fail on.
     */
    it('leaves the Application and its ticker inert, and takes its frames from its own loop', async () => {
        vi.useFakeTimers()
        const song = new ComposedSong('Composer render loop')
        const renderer = mount(makeInitialState(song))
        await renderer.init()

        const [app] = pixi.applications
        //THE ticker does not run: a composer that has not been asked to move anything schedules no
        //frames at all, which is what makes the render counts above mean something
        expect(app.ticker.started).toBe(false)
        expect(app.ticker.framesRequested).toBe(0)

        //PIXI'S OWN RENDER LISTENER IS GONE, and nothing of the renderer's took its place: the
        //ticker holds no listener at all. pixi's listener would render on every frame of a ticker
        //anything started, and a ticker with no listener asks for no frame even when started.
        expect(app.ticker.listeners).toHaveLength(0)
        app.start()
        expect(app.ticker.framesRequested).toBe(0)
        app.stop()

        //THE CONTROL for the line above, which the second Application used to provide by keeping
        //pixi's listener: a freshly initialised Application DOES carry it, so the renderer's ticker
        //being empty of it is a REMOVAL and not a fake that never registered one. Constructed after
        //the destructure above so it cannot shift any index.
        const probe = new pixi.Application()
        await probe.init({autoStart: false})
        expect(probe.ticker.listeners.map(listener => listener.fn)).toEqual([probe.render])
        probe.destroy()

        //...and a MOTION - playback gliding - is drawn by the renderer's own frames, every one of
        //them, with the ticker still asking for none. No cap: the fake clock shows a frame every
        //16ms, and every frame of the glide renders the position it moved to. (After the cache's
        //50ms debounce, without which there is nothing to draw.)
        renderer.update(makeInitialState(song))
        await vi.advanceTimersByTimeAsync(50)
        const playing = {
            ...makeInitialState(song),
            smoothScroll: true,
            isPlaying: true,
            playbackColumnStartMs: performance.now(),
        }
        renderer.update(playing)
        const rendersBefore = app.render.mock.calls.length
        await vi.advanceTimersByTimeAsync(160)
        expect(app.render.mock.calls.length - rendersBefore).toBe(10)
        expect(app.ticker.started).toBe(false)
        expect(app.ticker.framesRequested).toBe(0)

        //...and the column container is its own render group, so moving it is a matrix update
        //rather than a walk over every descendant. One line in init(), and the largest single item
        //in the per-frame budget. It is still stage.children[0] with the timeline strip on the same
        //stage: the strip is added LAST, so pixi hit-tests it first.
        expect(app.stage.children[0].isRenderGroup).toBe(true)

        renderer.destroy()
        //nothing of this class's is left on a ticker that could still fire, and the loop asks for
        //no frame after the renderer is gone
        expect(app.ticker.started).toBe(false)
        expect(app.ticker.listeners).toHaveLength(0)
        const rendersAtDestroy = app.render.mock.calls.length
        await vi.advanceTimersByTimeAsync(160)
        expect(app.render.mock.calls.length).toBe(rendersAtDestroy)
    })

    /**
     * A LOST CONTEXT THAT IS NEVER RESTORED: the renderer swaps its Application for a new one and
     * keeps everything else - its state, its motion and its frame loop. The replacement's ticker is
     * left as inert as the first one's, and a motion running through the swap goes on being drawn,
     * by the same loop, onto the new Application only.
     */
    it('draws a replacement Application after a lost context from the same loop, and leaves its ticker inert', async () => {
        vi.useFakeTimers()
        const song = new ComposedSong('Composer context replacement')
        const initialState = makeInitialState(song)
        const renderer = mount(initialState)
        await renderer.init()
        await vi.advanceTimersByTimeAsync(50)
        const [first] = pixi.applications
        renderer.update(initialState)
        const playing = {
            ...initialState,
            smoothScroll: true,
            isPlaying: true,
            playbackColumnStartMs: performance.now(),
        }
        renderer.update(playing)
        await vi.advanceTimersByTimeAsync(32)
        expect(first.render).toHaveBeenCalled()
        //THE COLUMN POOL: the notes group holds its two half-containers, and they the ring of views
        const notesGroup = first.stage.children[0]
        const halves = [...notesGroup.children]
        expect(halves).toHaveLength(2)
        const viewsOf = (group: {children: {children: {x: number}[]}[]}) =>
            group.children.flatMap(half => half.children)
        const viewsBefore = viewsOf(notesGroup)
        expect(viewsBefore.length).toBeGreaterThan(0)

        first.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
        await vi.advanceTimersByTimeAsync(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS + 100)
        expect(pixi.applications).toHaveLength(2)
        const replacement = pixi.applications[1]
        const firstRenders = first.render.mock.calls.length
        //...is DROPPED with the lost context's textures and made again from the new cache: the same
        //group and halves on the new stage, a ring of the same size, and none of the old views
        expect(replacement.stage.children[0]).toBe(notesGroup)
        expect(notesGroup.children).toEqual(halves)
        const viewsAfter = viewsOf(notesGroup)
        expect(viewsAfter).toHaveLength(viewsBefore.length)
        for (const view of viewsAfter) expect(viewsBefore).not.toContain(view)
        //...and it draws again: some of its views are not parked (this file measures no canvas, so
        //where they stand is test/composerRenderer.test.ts's to state)
        expect(viewsAfter.some(view => view.x !== PARKED_X)).toBe(true)

        //the glide goes on through the swap: a later column's travel, on the same loop
        renderer.update({...playing, selected: 1, playbackColumnStartMs: performance.now()})
        const rendersBefore = replacement.render.mock.calls.length
        await vi.advanceTimersByTimeAsync(160)
        expect(replacement.render.mock.calls.length - rendersBefore).toBe(10)
        expect(first.render.mock.calls.length).toBe(firstRenders)
        for (const app of [first, replacement]) {
            expect(app.ticker.listeners).toHaveLength(0)
            expect(app.ticker.framesRequested).toBe(0)
        }
        expect(replacement.ticker.started).toBe(false)

        renderer.destroy()
    })
})
