// The frame loop of the three pixi canvases (VsrgComposerRenderer, VsrgPlayerRenderer and the
// Composer's ComposerRenderer): it runs while something on the canvas moves - a VSRG run playing, the
// Composer's scroll in motion - and otherwise hands out single frames to whatever changed the scene.
//
// NO CAP (ADR-0028). While started it calls back on every animation frame, at the display's own
// rate, whatever that is: 60, 120, 144 or 240 Hz. A browser never delivers more frames than its
// display shows, and lowers the rate itself where it must (iOS Safari, low-power modes). The cap
// these canvases had (a "Max FPS" setting, 48 by default) dated from when the loop also fired the
// audio and a fast loop made it stutter; the audio is committed ahead on the audio clock now
// (ADR-0026), and on a 60 Hz display a cap of 48 only drew 4 frames of every 5, unevenly.
//
// It runs on requestAnimationFrame and hands the callback the frame's own timestamp (on the
// performance.now() timeline), which the renderers read the run's clock at: every callback in one
// frame sees the same moment, however long the work before it in that frame took. It used to poll
// with a `setTimeout(tick, 8)` chain: about 125 wake-ups a second whatever the display, none of
// them aligned to vsync (docs/research/performance-profile.md, finding 1).
//
// rAF does not run in a hidden tab, so while the page is hidden a RUNNING loop steps on a timer
// instead, as the old chain did (and as throttled by the browser as it was), handing the callback
// performance.now(). The VSRG Composer keeps playing in a background tab, and its frames are what
// notice a run reaching the end of the chart: with no steps at all while hidden, the song would
// play on past the chart until the tab was shown again. Both VSRG canvases read where a run is off
// the audio clock, so a slow step is late, never wrong. A pending step moves between the two
// clocks whenever visibility changes, since a frame requested while the page was shown is not
// delivered until it is shown again.
//
// THAT TIMER IS AN OPTION (`stepWhileHidden`, on by default), and the Composer turns it off. Its
// frames only draw: its playback advances on the audio transport's own worker-timer ticks, which
// keep coming in a background tab, so a step nobody can see would only render unseen. With the
// option off a running loop simply waits on its animation frame while the page is hidden, and the
// first frame after the page is shown carries on from wherever the song has got to by then.
//
// ONE FRAME, ONCE (requestFrame): a canvas renders only in a frame, so that a playback tick, a
// pointer move and a prop change landing in the same frame render it once rather than three times
// (in some browsers pointer moves arrive faster than frames). Requests made before the frame runs
// are one frame. This adds no latency to an edit: a canvas's pixels reach the screen only when the
// browser next paints, and a frame requested from an event handler runs in that same rendering
// step, just before the paint, so an edit shows in the frame it was made in as it did when every
// change rendered at once. A frame requested while the page is hidden and the loop is not running
// waits for the page to be shown, as a frame does: nothing is lost, and nothing draws unseen.
//
// NOTHING IS MADE PER FRAME: the frame and the timer are requested with two functions kept for the
// life of the loop, not a closure per step.

/** The timer step while the page is hidden: the old chain's, which the browser stretches anyway. */
const HIDDEN_STEP_MS = 8

/** Called once per frame, with the frame's time in ms on the performance.now() timeline. */
export type FrameCallback = (frameTimeMs: number) => void

export interface FrameLoopOptions {
    /**
     * Whether a RUNNING loop keeps stepping on a timer while the page is hidden (true, the default:
     * the VSRG canvases), or waits on its animation frame until the page is shown again (false: the
     * Composer, whose frames only draw). A single frame asked for while hidden waits either way.
     */
    stepWhileHidden?: boolean
}

function pageIsHidden(): boolean {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

export class FrameLoop {
    private readonly callback: FrameCallback
    private readonly stepsWhileHidden: boolean
    /** Started, and not stopped since: the callback runs on every frame. */
    private running = false
    /** One frame was asked for (requestFrame) and has not run yet. */
    private requested = false
    /** The animation frame requested next, if the next step waits on one. */
    private frameRequest: number | null = null
    /** The hidden page's timer for the next step, if the next step waits on one. */
    private hiddenTimer: ReturnType<typeof setTimeout> | null = null
    private watchingVisibility = false
    private destroyed = false

    constructor(callback: FrameCallback, options: FrameLoopOptions = {}) {
        this.callback = callback
        this.stepsWhileHidden = options.stepWhileHidden ?? true
    }

    get isRunning(): boolean {
        return this.running
    }

    // Nothing fires synchronously: the first call comes with the next frame.
    start(): void {
        if (this.destroyed || this.running) return
        this.running = true
        // also moves a single frame already requested onto the timer, when the page is hidden
        this.schedule()
    }

    // A single frame asked for stays asked for: it is a draw that something is waiting to see.
    // stop() ends the run of frames, not the request.
    stop(): void {
        if (!this.running) return
        this.running = false
        if (this.requested) this.schedule()
        else this.cancelPending()
    }

    /**
     * Asks for one call on the next frame. While the loop runs that frame comes anyway; otherwise
     * one is requested, and every request made before it runs is the same frame.
     */
    requestFrame(): void {
        if (this.destroyed) return
        this.requested = true
        if (this.frameRequest === null && this.hiddenTimer === null) this.schedule()
    }

    /** Stops for good: nothing pending runs, nothing more is asked for, the page is unwatched. */
    destroy(): void {
        this.destroyed = true
        this.running = false
        this.requested = false
        this.cancelPending()
        if (this.watchingVisibility) {
            document.removeEventListener('visibilitychange', this.onVisibilityChange)
            this.watchingVisibility = false
        }
    }

    private schedule(): void {
        this.cancelPending()
        // Watched from the first step to destroy() rather than added and removed per step: a single
        // frame requested on every pointer move would otherwise add a listener each time. Only a
        // loop that steps on the timer has anything to move when visibility changes, so one that
        // does not never watches.
        if (this.stepsWhileHidden && !this.watchingVisibility && typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', this.onVisibilityChange)
            this.watchingVisibility = true
        }
        // Only a running loop steps on the timer, and only if it was asked to: a single frame asked
        // for while the page is hidden, and every frame of a loop that does not step while hidden,
        // waits on rAF, which delivers it once the page is shown.
        if (this.running && this.stepsWhileHidden && pageIsHidden()) {
            this.hiddenTimer = setTimeout(this.onTimer, HIDDEN_STEP_MS)
        } else {
            this.frameRequest = requestAnimationFrame(this.onFrame)
        }
    }

    private cancelPending(): void {
        if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest)
        if (this.hiddenTimer !== null) clearTimeout(this.hiddenTimer)
        this.frameRequest = null
        this.hiddenTimer = null
    }

    private readonly onFrame = (frameTimeMs: number) => {
        this.frameRequest = null
        this.step(frameTimeMs)
    }

    private readonly onTimer = () => {
        this.hiddenTimer = null
        this.step(performance.now())
    }

    private step(timeMs: number): void {
        const fires = this.running || this.requested
        // cleared before the callback runs, so that a frame asked for from inside it is a new one
        this.requested = false
        // Requested before the callback runs, so that a callback which stops the loop cancels it
        // and is the last one.
        if (this.running) this.schedule()
        if (fires) this.callback(timeMs)
    }

    // A running loop's step moves onto whichever clock now runs. A single frame waiting on rAF
    // while the loop is stopped stays where it is: rAF delivers it once the page is shown.
    private readonly onVisibilityChange = () => {
        const pending = this.hiddenTimer !== null || (this.running && this.frameRequest !== null)
        if (pending) this.schedule()
    }
}
