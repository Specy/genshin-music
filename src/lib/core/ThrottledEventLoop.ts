// A frame loop capped at `maxFps`: the playback clock of both VSRG canvases (VsrgComposerRenderer,
// VsrgPlayerRenderer), which start it while a run plays and stop it otherwise.
//
// It runs on requestAnimationFrame and is timed by the frame's own timestamp. It used to poll with
// a `setTimeout(tick, 8)` chain timed by Date.now(): about 125 wake-ups a second whatever the
// display, none of them aligned to vsync, so even a loop with nothing to do kept the main thread
// busy and a playing one could judder (docs/research/performance-profile.md, finding 1).
//
// rAF does not run in a hidden tab, so while the page is hidden the loop steps on a timer instead,
// as the old chain did (and as throttled by the browser as it was). The VSRG composer keeps playing
// in a background tab, and its frames are what notice a run reaching the end of the chart: with no
// steps at all while hidden, the song would play on past the chart until the tab was shown again.
// Both VSRG canvases read where a run is off the audio clock, so a slow step is late, never wrong.

import {on} from "svelte/events"

type ThrottledEventLoopCallback = (elapsed: number, sinceLast: number) => void

/**
 * How far short of a full `1000 / maxFps` interval a frame may land and still fire. Frame
 * timestamps jitter by a fraction of a millisecond, so at `maxFps` 60 on a 60 Hz display a strict
 * comparison would drop every frame that came in a hair early.
 */
const FRAME_TOLERANCE_MS = 1

/** The timer step while the page is hidden: the old chain's, which the browser stretches anyway. */
const HIDDEN_STEP_MS = 8

type Step = (now: number) => void

export class ThrottledEventLoop {
    callback: ThrottledEventLoopCallback
    /** The first frame's timestamp, on the performance.now() timeline. */
    startTime = 0
    /** How long the loop has run, from its first frame to its latest, in ms. */
    elapsed = 0
    private nextTick = 0
    private maxFps: number
    private maxFpsInterval = 0
    /** The animation frame requested next, if the next step waits on one. */
    private frameRequest: number | null = null
    /** The hidden page's timer for the next step, if the next step waits on one. */
    private hiddenTimer: ReturnType<typeof setTimeout> | null = null
    /** What runs at the next step, or null while the loop is stopped. */
    private pendingStep: Step | null = null
    private stopWatchingVisibility: (() => void) | null = null
    private duration = 0
    private previousTickTime = 0

    constructor(callback: ThrottledEventLoopCallback, maxFps: number) {
        this.callback = callback
        this.maxFps = maxFps
        this.maxFpsInterval = 1000 / maxFps
    }

    get fps() {
        return this.maxFps
    }

    changeMaxFps(maxFps: number) {
        this.maxFps = maxFps
        this.maxFpsInterval = 1000 / maxFps
    }

    setCallback(callback: ThrottledEventLoopCallback) {
        this.callback = callback
    }

    // Nothing fires synchronously and nothing fires on the first frame: that frame only anchors
    // the clock. Anchoring on a frame timestamp, rather than on performance.now() read here, makes
    // every delta the distance between two frame timestamps, never between a frame and a clock read
    // at some other moment. `sinceLast` on the first fire is measured from that first frame, however
    // long the loop was stopped.
    start(duration?: number) {
        this.stop()
        this.duration = duration ?? Number.MAX_SAFE_INTEGER
        if (typeof document !== "undefined")
            this.stopWatchingVisibility = on(document, "visibilitychange", this.reschedule)
        this.schedule(this.anchor)
    }

    stop() {
        this.cancelPending()
        this.pendingStep = null
        this.stopWatchingVisibility?.()
        this.stopWatchingVisibility = null
    }

    private schedule(step: Step) {
        this.cancelPending()
        this.pendingStep = step
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
            this.hiddenTimer = setTimeout(() => {
                this.hiddenTimer = null
                step(performance.now())
            }, HIDDEN_STEP_MS)
        } else {
            this.frameRequest = requestAnimationFrame((now) => {
                this.frameRequest = null
                step(now)
            })
        }
    }

    private cancelPending() {
        if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest)
        if (this.hiddenTimer !== null) clearTimeout(this.hiddenTimer)
        this.frameRequest = null
        this.hiddenTimer = null
    }

    // A frame requested before the page was hidden is not delivered until it is shown again, so a
    // change of visibility moves the pending step onto whichever clock now runs.
    private reschedule = () => {
        if (this.pendingStep !== null) this.schedule(this.pendingStep)
    }

    private anchor = (now: number) => {
        this.startTime = now
        this.nextTick = now
        this.previousTickTime = now
        this.elapsed = 0
        this.schedule(this.tick)
    }

    private tick = (now: number) => {
        this.elapsed = now - this.startTime
        // Scheduled before the callback runs, so that a callback which stops the loop cancels it.
        if (this.elapsed < this.duration) this.schedule(this.tick)
        else this.stop()
        const sinceNextTick = now - this.nextTick
        if (sinceNextTick < this.maxFpsInterval - FRAME_TOLERANCE_MS) return
        // A frame past the interval carries what it overshot by, so that on a display whose frames
        // do not divide the interval the fires still average out at maxFps. A frame that came in
        // inside the tolerance carries nothing: its remainder would be the whole of
        // `sinceNextTick`, `nextTick` would not move, and the next frame would fire too - at
        // maxFps 60 on a 120 Hz display, up to every frame instead of every other one.
        this.nextTick =
            sinceNextTick < this.maxFpsInterval
                ? now
                : now - (sinceNextTick % this.maxFpsInterval)
        const sinceLast = now - this.previousTickTime
        this.previousTickTime = now
        this.callback(this.elapsed, sinceLast)
    }
}
