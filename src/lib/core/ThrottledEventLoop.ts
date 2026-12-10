// A frame loop capped at `maxFps`: the playback clock of both VSRG canvases (VsrgComposerRenderer,
// VsrgPlayerRenderer), which start it while a run plays and stop it otherwise.
//
// It runs on requestAnimationFrame and is timed by the frame's own timestamp. It used to poll with
// a `setTimeout(tick, 8)` chain timed by Date.now(): about 125 wake-ups a second whatever the
// display, none of them aligned to vsync, so even a loop with nothing to do kept the main thread
// busy and a playing one could judder (docs/research/performance-profile.md, finding 1).
//
// rAF does not run in a hidden tab, and so neither does this loop: a caller that must keep time
// while hidden needs a clock of its own. The VSRG player pauses its run when the page is hidden,
// and both VSRG canvases read where a run is off the audio clock rather than counting frames.

type ThrottledEventLoopCallback = (elapsed: number, sinceLast: number) => void

/**
 * How far short of a full `1000 / maxFps` interval a frame may land and still fire. Frame
 * timestamps jitter by a fraction of a millisecond, so at `maxFps` 60 on a 60 Hz display a strict
 * comparison would drop every frame that came in a hair early.
 */
const FRAME_TOLERANCE_MS = 1

export class ThrottledEventLoop {
    callback: ThrottledEventLoopCallback
    /** The first frame's timestamp, on the performance.now() timeline. */
    startTime = 0
    /** How long the loop has run, from its first frame to its latest, in ms. */
    elapsed = 0
    private nextTick = 0
    private maxFps: number
    private maxFpsInterval = 0
    /** The id of the animation frame requested next, or null while the loop is stopped. */
    private frameRequest: number | null = null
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
        this.frameRequest = requestAnimationFrame(this.anchor)
    }

    stop() {
        if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest)
        this.frameRequest = null
    }

    private anchor = (now: number) => {
        this.startTime = now
        this.nextTick = now
        this.previousTickTime = now
        this.elapsed = 0
        this.frameRequest = requestAnimationFrame(this.tick)
    }

    private tick = (now: number) => {
        this.elapsed = now - this.startTime
        // Requested before the callback runs, so that a callback which stops the loop cancels it.
        this.frameRequest = this.elapsed < this.duration ? requestAnimationFrame(this.tick) : null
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
