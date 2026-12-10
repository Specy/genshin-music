import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {ThrottledEventLoop} from '../src/lib/core/ThrottledEventLoop'

/**
 * A display, as the loop sees one: requestAnimationFrame and cancelAnimationFrame stubbed, and
 * frames delivered by hand at whatever spacing a test names. The fake timers' own rAF steps in
 * fixed 16 ms frames, which cannot stand in for a 120 Hz display or for a 60 Hz one.
 *
 * A callback requested while a frame runs waits for the next frame, as in a browser.
 */
function fakeDisplay() {
    const pending = new Map<number, FrameRequestCallback>()
    let nextId = 1
    // not 0: a loop must not depend on the timeline starting at zero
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
        /** Delivers `count` frames, `intervalMs` apart. */
        frames(count: number, intervalMs: number) {
            for (let i = 0; i < count; i++) {
                now += intervalMs
                const due = [...pending.values()]
                pending.clear()
                for (const callback of due) callback(now)
            }
        },
        /** Delivers frames `intervalMs` apart for `ms` of display time. */
        run(ms: number, intervalMs: number) {
            this.frames(Math.round(ms / intervalMs), intervalMs)
        },
        get pending() {
            return pending.size
        },
    }
}

const HZ_60 = 1000 / 60
const HZ_120 = 1000 / 120

afterEach(() => {
    vi.unstubAllGlobals()
})

// First in the file: a loop an earlier test left running would answer the visibility changes too.
describe('a hidden page', () => {
    function setVisibility(state: 'hidden' | 'visible') {
        Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => state})
        document.dispatchEvent(new Event('visibilitychange'))
    }

    afterEach(() => {
        setVisibility('visible')
        vi.useRealTimers()
    })

    it('moves its pending step onto a timer when the page is hidden, and back onto a frame when shown', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start()
        display.run(200, HZ_60)
        expect(calls).toBeGreaterThan(0)

        //counted by delay: the dispatch below schedules a timer of Svelte's own as well
        const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
        const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
        setVisibility('hidden')
        //a frame requested while shown would not be delivered until the page is shown again
        expect(display.pending).toBe(0)
        const stepTimers = setTimeoutSpy.mock.results
            .filter((_, i) => setTimeoutSpy.mock.calls[i][1] === 8)
            .map((result) => result.value)
        expect(stepTimers).toHaveLength(1)

        setVisibility('visible')
        expect(clearTimeoutSpy).toHaveBeenCalledWith(stepTimers[0])
        expect(display.pending).toBe(1)
        const beforeShownAgain = calls
        display.run(200, HZ_60)
        expect(calls).toBeGreaterThan(beforeShownAgain)
        loop.stop()
        expect(display.pending).toBe(0)
    })

    it('keeps firing on the timer while hidden, where no frame is ever delivered', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']})
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        setVisibility('hidden')
        loop.start()
        vi.advanceTimersByTime(1000)
        expect(display.pending).toBe(0)
        //8 ms steps gated at 60 fps: about 60 fires in a second, as the old timer chain gave
        expect(calls).toBeGreaterThanOrEqual(55)
        expect(calls).toBeLessThanOrEqual(62)
        loop.stop()
    })

    it('stopping while hidden clears the timer and stops listening', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']})
        fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        setVisibility('hidden')
        loop.start()
        vi.advanceTimersByTime(200)
        const beforeStop = calls
        expect(beforeStop).toBeGreaterThan(0)
        loop.stop()
        vi.advanceTimersByTime(1000)
        setVisibility('visible')
        vi.advanceTimersByTime(1000)
        expect(calls).toBe(beforeStop)
    })
})

describe('changeMaxFps (interval math)', () => {
    it('updates the public fps getter', () => {
        const loop = new ThrottledEventLoop(() => {}, 30)
        expect(loop.fps).toBe(30)
        loop.changeMaxFps(60)
        expect(loop.fps).toBe(60)
    })

    it('takes effect immediately on a RUNNING loop: raising fps increases the firing rate over an equal time window', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 10) // maxFpsInterval = 1000/10 = 100ms - slow
        loop.start()
        display.run(500, HZ_60)
        const callsAtSlowRate = calls

        loop.changeMaxFps(200) // maxFpsInterval = 1000/200 = 5ms - faster than the display
        calls = 0
        display.run(500, HZ_60)
        const callsAtFastRate = calls

        loop.stop()
        expect(callsAtSlowRate).toBeGreaterThan(0)
        expect(callsAtFastRate).toBeGreaterThan(callsAtSlowRate)
    })
})

describe('the maxFps cap, on frame timestamps', () => {
    it('fires on every frame when the display runs at maxFps', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start()
        display.frames(1, HZ_60) // the first frame only anchors the clock
        display.frames(120, HZ_60)
        loop.stop()
        expect(calls).toBe(120)
    })

    it('keeps firing on every frame when the frames jitter around the interval', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start()
        display.frames(1, HZ_60)
        // a hair early, then a hair late: a strict `>= interval` would drop every early frame
        for (let i = 0; i < 60; i++) {
            display.frames(1, HZ_60 - 0.4)
            display.frames(1, HZ_60 + 0.4)
        }
        loop.stop()
        expect(calls).toBe(120)
    })

    it('holds maxFps 60 to about 60 fires a second on a 120 Hz display', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start()
        display.frames(1, HZ_120)
        display.run(1000, HZ_120)
        loop.stop()
        // carrying the remainder of a frame that came in inside the tolerance fires on nearly
        // every one of these frames
        expect(calls).toBeGreaterThanOrEqual(59)
        expect(calls).toBeLessThanOrEqual(61)
    })

    it('averages out at maxFps on a display whose frames do not divide the interval', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start()
        display.frames(1, 1000 / 144)
        display.run(1000, 1000 / 144)
        loop.stop()
        expect(calls).toBeGreaterThanOrEqual(58)
        expect(calls).toBeLessThanOrEqual(61)
    })

    it('hands the callback the time since the first frame and since its previous fire', () => {
        const display = fakeDisplay()
        const calls: [number, number][] = []
        const loop = new ThrottledEventLoop((elapsed, sinceLast) => {
            calls.push([elapsed, sinceLast])
        }, 30)
        loop.start()
        display.frames(5, 20)
        loop.stop()
        // anchored on the first frame; 30 fps is a 33.3 ms interval, so every other 20 ms frame
        expect(calls).toEqual([
            [40, 40],
            [80, 40],
        ])
    })
})

describe('start() / stop() lifecycle', () => {
    it('stop() before any start() is a harmless no-op', () => {
        fakeDisplay()
        const loop = new ThrottledEventLoop(() => {}, 30)
        expect(() => loop.stop()).not.toThrow()
    })

    it('start() begins invoking the callback on the throttled interval', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start()
        expect(calls).toBe(0) // nothing fires synchronously, and the first frame only anchors
        display.frames(1, HZ_60)
        expect(calls).toBe(0)
        display.run(200, HZ_60)
        expect(calls).toBeGreaterThan(0)
        loop.stop()
    })

    it('stop() halts further scheduling: no more callback calls after stop(), however many frames follow', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start()
        display.run(200, HZ_60)
        expect(calls).toBeGreaterThan(0)

        loop.stop()
        expect(display.pending).toBe(0)
        const countAtStop = calls
        display.run(1000, HZ_60)
        expect(calls).toBe(countAtStop)
    })

    it('a callback that stops the loop is the last one', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
            loop.stop()
        }, 60)
        loop.start()
        display.run(1000, HZ_60)
        expect(calls).toBe(1)
        expect(display.pending).toBe(0)
    })

    it('start() resets timing state, so a fresh call never fires synchronously even mid-run', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start()
        display.run(200, HZ_60)
        expect(calls).toBeGreaterThan(0)

        calls = 0
        loop.start() // start() calls stop() first, then anchors afresh on its next frame
        expect(calls).toBe(0)
        expect(display.pending).toBe(1) // one loop, not the old one beside a new one
        display.frames(1, HZ_60)
        expect(calls).toBe(0)
        loop.stop()
    })

    it('a restart after a long stop measures sinceLast from its own first frame', () => {
        const display = fakeDisplay()
        const sinceLast: number[] = []
        const loop = new ThrottledEventLoop((_elapsed, since) => {
            sinceLast.push(since)
        }, 60)
        loop.start()
        display.frames(3, 20)
        loop.stop()
        display.frames(500, 20) // ten seconds stopped
        sinceLast.length = 0
        loop.start()
        display.frames(2, 20)
        loop.stop()
        expect(sinceLast).toEqual([20])
    })
})

describe('tick() duration cutoff', () => {
    it('stops scheduling once elapsed reaches the given duration, even if frames keep coming', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start(100) // only run while elapsed < 100ms of display time

        display.run(300, HZ_60)
        expect(calls).toBeGreaterThan(0)
        expect(display.pending).toBe(0)
        const countAfterDurationElapsed = calls

        // if tick() were still scheduling itself, more calls would appear here
        display.run(1000, HZ_60)
        expect(calls).toBe(countAfterDurationElapsed)
    })

    it('an unset duration defaults to effectively unlimited (Number.MAX_SAFE_INTEGER) and keeps ticking', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new ThrottledEventLoop(() => {
            calls++
        }, 60)
        loop.start() // no duration argument
        display.run(1000, HZ_60)
        const countAt1000 = calls
        expect(countAt1000).toBeGreaterThan(0)

        display.run(1000, HZ_60)
        expect(calls).toBeGreaterThan(countAt1000) // still scheduling, unlike the duration-cutoff test above
        loop.stop()
    })
})
