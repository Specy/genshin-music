import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {FrameLoop} from '../src/lib/core/FrameLoop'

/**
 * A display, as the loop sees one: requestAnimationFrame and cancelAnimationFrame stubbed, and
 * frames delivered by hand at whatever spacing a test names. The fake timers' own rAF steps in
 * fixed 16 ms frames, which cannot stand in for a 120 Hz display or for a 240 Hz one.
 *
 * A callback requested while a frame runs waits for the next frame, as in a browser. Every
 * function handed to requestAnimationFrame is kept, so a test can say it was the same one.
 */
function fakeDisplay() {
    const pending = new Map<number, FrameRequestCallback>()
    const handed: FrameRequestCallback[] = []
    let nextId = 1
    // not 0: a loop must not depend on the timeline starting at zero
    let now = 5000
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        const id = nextId++
        pending.set(id, callback)
        handed.push(callback)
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
        get now() {
            return now
        },
        get pending() {
            return pending.size
        },
        handed,
    }
}

const HZ_60 = 1000 / 60
const HZ_120 = 1000 / 120
const HZ_240 = 1000 / 240

afterEach(() => {
    vi.unstubAllGlobals()
})

// First in the file: a loop an earlier test left running would answer the visibility changes too.
describe('a hidden page', () => {
    function setVisibility(state: 'hidden' | 'visible') {
        Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => state})
        document.dispatchEvent(new Event('visibilitychange'))
    }

    /** The loop's own step timers: counted by delay, so that no other timer is mistaken for one. */
    function stepTimers(setTimeoutSpy: {mock: {calls: unknown[][], results: {value: unknown}[]}}) {
        return setTimeoutSpy.mock.results
            .filter((_, i) => setTimeoutSpy.mock.calls[i][1] === 8)
            .map(result => result.value)
    }

    const loops: FrameLoop[] = []
    function loopOf(callback: (frameTimeMs: number) => void, options?: {stepWhileHidden?: boolean}) {
        const loop = new FrameLoop(callback, options)
        loops.push(loop)
        return loop
    }

    afterEach(() => {
        for (const loop of loops.splice(0)) loop.destroy()
        setVisibility('visible')
        vi.useRealTimers()
    })

    it('moves a running loop onto a timer when the page is hidden, and back onto a frame when shown', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        const display = fakeDisplay()
        let calls = 0
        const loop = loopOf(() => {
            calls++
        })
        loop.start()
        display.frames(12, HZ_60)
        expect(calls).toBe(12)

        const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
        const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
        setVisibility('hidden')
        //a frame requested while shown would not be delivered until the page is shown again
        expect(display.pending).toBe(0)
        const timers = stepTimers(setTimeoutSpy)
        expect(timers).toHaveLength(1)

        setVisibility('visible')
        expect(clearTimeoutSpy).toHaveBeenCalledWith(timers[0])
        expect(display.pending).toBe(1)
        display.frames(12, HZ_60)
        expect(calls).toBe(24)
        loop.stop()
        expect(display.pending).toBe(0)
    })

    it('keeps calling back on the timer while hidden, where no frame is ever delivered, with performance.now()', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']})
        const display = fakeDisplay()
        const times: number[] = []
        const loop = loopOf((frameTimeMs) => {
            times.push(frameTimeMs)
        })
        setVisibility('hidden')
        loop.start()
        vi.advanceTimersByTime(1000)
        expect(display.pending).toBe(0)
        //8 ms steps and no cap: the old timer chain's 125 a second, which the browser stretches
        expect(times.length).toBe(125)
        expect(times.at(-1)).toBe(performance.now())
        loop.stop()
    })

    it('stopping while hidden clears the timer, and a change of visibility then requests nothing', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']})
        const display = fakeDisplay()
        let calls = 0
        const loop = loopOf(() => {
            calls++
        })
        setVisibility('hidden')
        loop.start()
        vi.advanceTimersByTime(200)
        const beforeStop = calls
        expect(beforeStop).toBeGreaterThan(0)
        loop.stop()
        vi.advanceTimersByTime(1000)
        setVisibility('visible')
        expect(display.pending).toBe(0)
        vi.advanceTimersByTime(1000)
        display.frames(10, HZ_60)
        expect(calls).toBe(beforeStop)
    })

    it('keeps a single frame asked for while hidden until the page is shown, rather than losing it', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']})
        const display = fakeDisplay()
        let calls = 0
        const loop = loopOf(() => {
            calls++
        })
        setVisibility('hidden')
        loop.requestFrame()
        //waits on a frame, which a hidden page does not deliver, rather than drawing unseen on a timer
        vi.advanceTimersByTime(1000)
        expect(calls).toBe(0)
        expect(display.pending).toBe(1)

        setVisibility('visible')
        expect(display.pending).toBe(1)
        display.frames(5, HZ_60)
        expect(calls).toBe(1)
        expect(display.pending).toBe(0)
    })

    it('moves a single frame still asked for off the timer when a hidden run stops', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']})
        const display = fakeDisplay()
        let calls = 0
        const loop = loopOf(() => {
            calls++
        })
        setVisibility('hidden')
        loop.start()
        vi.advanceTimersByTime(100)
        const running = calls
        loop.requestFrame()
        loop.stop()
        vi.advanceTimersByTime(1000)
        expect(calls).toBe(running)
        expect(display.pending).toBe(1)
        setVisibility('visible')
        display.frames(5, HZ_60)
        expect(calls).toBe(running + 1)
    })

    //THE COMPOSER'S LOOP (stepWhileHidden: false): its frames only draw, so a hidden page gets none
    it('with stepWhileHidden off, a loop started while hidden waits on its frame, and runs from the first one once shown', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']})
        const display = fakeDisplay()
        const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
        const times: number[] = []
        const loop = loopOf((frameTimeMs) => {
            times.push(frameTimeMs)
        }, {stepWhileHidden: false})
        setVisibility('hidden')
        loop.start()
        vi.advanceTimersByTime(1000)
        //no step at all while hidden: no timer, no call, one frame asked for and waiting
        expect(stepTimers(setTimeoutSpy)).toHaveLength(0)
        expect(times).toEqual([])
        expect(display.pending).toBe(1)
        expect(loop.isRunning).toBe(true)

        setVisibility('visible')
        //the frame already asked for is the one the shown page delivers: nothing is re-requested
        expect(display.pending).toBe(1)
        display.frames(3, HZ_60)
        //...with the frame's own time, and on every frame from then on
        expect(times).toHaveLength(3)
        expect(times.at(-1)).toBe(display.now)
        loop.stop()
        expect(display.pending).toBe(0)
    })

    it('with stepWhileHidden off, a running loop hidden mid-run keeps its one frame and starts no timer', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']})
        const display = fakeDisplay()
        let calls = 0
        const loop = loopOf(() => {
            calls++
        }, {stepWhileHidden: false})
        loop.start()
        display.frames(10, HZ_60)
        expect(calls).toBe(10)

        const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
        setVisibility('hidden')
        vi.advanceTimersByTime(5000)
        expect(stepTimers(setTimeoutSpy)).toHaveLength(0)
        expect(calls).toBe(10)
        expect(display.pending).toBe(1)
        //a single frame asked for while hidden is the same frame, still waiting
        loop.requestFrame()
        expect(display.pending).toBe(1)

        setVisibility('visible')
        display.frames(2, HZ_60)
        expect(calls).toBe(12)
        loop.stop()
        expect(display.pending).toBe(0)
        expect(stepTimers(setTimeoutSpy)).toHaveLength(0)
    })

    it('with stepWhileHidden off, never watches the page at all, since it has nothing to move when it is hidden', () => {
        const display = fakeDisplay()
        const addListener = vi.spyOn(document, 'addEventListener')
        const loop = loopOf(() => {}, {stepWhileHidden: false})
        loop.start()
        display.frames(3, HZ_60)
        loop.stop()
        loop.requestFrame()
        display.frames(1, HZ_60)
        const watched = addListener.mock.calls.filter(([type]) => type === 'visibilitychange')
        expect(watched).toHaveLength(0)
    })

    it('stops watching the page once destroyed', () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        const display = fakeDisplay()
        const loop = loopOf(() => {})
        loop.start()
        display.frames(2, HZ_60)
        const removeListener = vi.spyOn(document, 'removeEventListener')
        loop.destroy()
        expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
        const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
        setVisibility('hidden')
        expect(stepTimers(setTimeoutSpy)).toHaveLength(0)
        expect(display.pending).toBe(0)
    })
})

describe('no cap: every frame fires, at the display\'s own rate', () => {
    for (const [hz, interval] of [[60, HZ_60], [120, HZ_120], [240, HZ_240]] as const) {
        it(`calls back on every frame of a ${hz} Hz display, with that frame's own time`, () => {
            const display = fakeDisplay()
            const times: number[] = []
            const loop = new FrameLoop((frameTimeMs) => {
                times.push(frameTimeMs)
            })
            loop.start()
            const expected: number[] = []
            let now = display.now
            for (let i = 0; i < hz; i++) {
                now += interval
                expected.push(now)
            }
            display.frames(hz, interval)
            loop.destroy()
            //a second of frames, every one of them
            expect(times).toEqual(expected)
        })
    }

    it('keeps calling back on every frame when the frames jitter', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
        })
        loop.start()
        for (let i = 0; i < 60; i++) {
            display.frames(1, HZ_60 - 0.4)
            display.frames(1, HZ_60 + 0.4)
        }
        loop.destroy()
        expect(calls).toBe(120)
    })

    it('hands requestAnimationFrame the same function every time, making no closure per frame', () => {
        const display = fakeDisplay()
        const loop = new FrameLoop(() => {})
        loop.start()
        display.frames(30, HZ_120)
        loop.stop()
        loop.requestFrame()
        loop.requestFrame()
        display.frames(1, HZ_120)
        loop.start()
        display.frames(30, HZ_120)
        loop.destroy()
        expect(display.handed.length).toBeGreaterThan(60)
        expect(new Set(display.handed).size).toBe(1)
    })
})

describe('start() / stop() lifecycle', () => {
    it('stop() before any start() is a harmless no-op', () => {
        fakeDisplay()
        const loop = new FrameLoop(() => {})
        expect(() => loop.stop()).not.toThrow()
    })

    it('fires nothing synchronously from start(), and from the first frame on fires on every one', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
        })
        loop.start()
        expect(calls).toBe(0)
        expect(loop.isRunning).toBe(true)
        display.frames(1, HZ_60)
        expect(calls).toBe(1)
        display.frames(9, HZ_60)
        expect(calls).toBe(10)
        loop.stop()
    })

    it('a second start() while running is the same loop, not a second one beside it', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
        })
        loop.start()
        display.frames(3, HZ_60)
        loop.start()
        expect(calls).toBe(3)
        expect(display.pending).toBe(1)
        display.frames(3, HZ_60)
        expect(calls).toBe(6)
        loop.stop()
    })

    it('stop() cancels the pending frame: no more calls, however many frames follow', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
        })
        loop.start()
        display.frames(12, HZ_60)
        loop.stop()
        expect(loop.isRunning).toBe(false)
        expect(display.pending).toBe(0)
        display.frames(60, HZ_60)
        expect(calls).toBe(12)
    })

    it('a callback that stops the loop is the last one', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
            loop.stop()
        })
        loop.start()
        display.frames(60, HZ_60)
        expect(calls).toBe(1)
        expect(display.pending).toBe(0)
    })

    it('starts again after a stop, from the next frame', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
        })
        loop.start()
        display.frames(3, HZ_60)
        loop.stop()
        display.frames(300, HZ_60)
        loop.start()
        expect(calls).toBe(3)
        display.frames(2, HZ_60)
        expect(calls).toBe(5)
        loop.stop()
    })
})

describe('one frame, once (requestFrame)', () => {
    it('makes every request before the frame one call, and then asks for nothing more', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
        })
        loop.requestFrame()
        loop.requestFrame()
        loop.requestFrame()
        expect(calls).toBe(0)
        expect(display.pending).toBe(1)
        display.frames(1, HZ_60)
        expect(calls).toBe(1)
        expect(display.pending).toBe(0)
        display.frames(10, HZ_60)
        expect(calls).toBe(1)
    })

    it('adds no call to a running loop, whose frame comes anyway', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
        })
        loop.start()
        loop.requestFrame()
        expect(display.pending).toBe(1)
        display.frames(1, HZ_60)
        loop.requestFrame()
        loop.requestFrame()
        display.frames(1, HZ_60)
        expect(calls).toBe(2)
        loop.stop()
        //every request was answered by a frame of the run, so stopping leaves none behind
        expect(display.pending).toBe(0)
    })

    it('keeps a frame asked for when the loop stops before that frame runs', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
        })
        loop.start()
        display.frames(2, HZ_60)
        loop.requestFrame()
        loop.stop()
        expect(display.pending).toBe(1)
        display.frames(5, HZ_60)
        expect(calls).toBe(3)
        expect(display.pending).toBe(0)
    })

    it('a frame asked for from inside a call is the next frame', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
            if (calls < 3) loop.requestFrame()
        })
        loop.requestFrame()
        display.frames(10, HZ_60)
        expect(calls).toBe(3)
        expect(display.pending).toBe(0)
    })

    it('destroy() cancels a frame asked for, and nothing asks for one afterwards', () => {
        const display = fakeDisplay()
        let calls = 0
        const loop = new FrameLoop(() => {
            calls++
        })
        loop.start()
        loop.requestFrame()
        loop.destroy()
        expect(display.pending).toBe(0)
        loop.requestFrame()
        loop.start()
        expect(display.pending).toBe(0)
        display.frames(10, HZ_60)
        expect(calls).toBe(0)
    })
})
