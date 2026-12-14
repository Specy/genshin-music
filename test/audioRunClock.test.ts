// Guards for a run's place on the audio clock (src/lib/audio/AudioRunClock.ts, ADR-0026): the
// VSRG pages' clock. jsdom has no AudioContext, so the context is a plain object with the three
// readings the clock takes from it, and the run's source is two numbers the test moves.
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {AudioRunClock, contextRunAudioSource, heardTimeOf} from '../src/lib/audio/AudioRunClock'

function contextOf(reading: {
    currentTime: number
    stamp?: {contextTime: number, performanceTime: number}
    outputLatency?: number
    baseLatency?: number
}): AudioContext {
    return {
        currentTime: reading.currentTime,
        outputLatency: reading.outputLatency ?? 0,
        baseLatency: reading.baseLatency ?? 0,
        getOutputTimestamp: reading.stamp === undefined ? undefined : () => reading.stamp,
    } as unknown as AudioContext
}

describe('the time being heard', () => {
    it('is the output timestamp carried forward to now on the performance clock', () => {
        const context = contextOf({currentTime: 10.05, stamp: {contextTime: 10, performanceTime: 5000}})
        expect(heardTimeOf(context, 5020)).toBeCloseTo(10.02, 9)
    })

    it('is never ahead of what is scheduled, as when the clock stands still', () => {
        const context = contextOf({currentTime: 10.05, stamp: {contextTime: 10, performanceTime: 5000}})
        expect(heardTimeOf(context, 9000)).toBe(10.05)
    })

    it('is the reported latency behind, where the engine has no output timestamp or answers zeros', () => {
        expect(heardTimeOf(contextOf({currentTime: 4, outputLatency: 0.04}), 0)).toBeCloseTo(3.96, 9)
        expect(heardTimeOf(contextOf({currentTime: 4, baseLatency: 0.01, stamp: {contextTime: 0, performanceTime: 0}}), 0))
            .toBeCloseTo(3.99, 9)
    })

    it('never steps back while one context lasts, and starts over with a new one', () => {
        let context = contextOf({currentTime: 5, outputLatency: 0.02})
        const source = contextRunAudioSource(() => context)
        expect(source.heardNow()).toBeCloseTo(4.98, 9)
        // The latency estimate grows: the notes stand still rather than climbing back up.
        context = Object.assign(context, {outputLatency: 0.2})
        expect(source.heardNow()).toBeCloseTo(4.98, 9)
        // The context is replaced and its clock begins again.
        context = contextOf({currentTime: 0.5})
        expect(source.heardNow()).toBe(0.5)
    })
})

describe('the time being heard, read at a given moment', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    // The output timestamp says 10 s was heard at 5000 ms on the performance clock, and the
    // performance clock now reads 5030: a frame that began at 5010 reads the moment it began.
    function stampedSource() {
        vi.spyOn(performance, 'now').mockReturnValue(5030)
        const context = contextOf({currentTime: 10.1, stamp: {contextTime: 10, performanceTime: 5000}})
        return contextRunAudioSource(() => context)
    }

    it('reads a frame\'s own time earlier than now as earlier, and no time given as now', () => {
        expect(stampedSource().heardNow(5010)).toBeCloseTo(10.01, 9)
        expect(stampedSource().heardNow()).toBeCloseTo(10.03, 9)
    })

    it('never steps back: a frame read after a press made later in that frame draws at the press', () => {
        const source = stampedSource()
        expect(source.heardNow(5010)).toBeCloseTo(10.01, 9)
        // a press, read at now
        expect(source.heardNow()).toBeCloseTo(10.03, 9)
        // the next frame began at 5020, before the press was handled: it reads the press's moment
        expect(source.heardNow(5020)).toBeCloseTo(10.03, 9)
        // and a later frame reads its own time again
        expect(source.heardNow(5040)).toBeCloseTo(10.04, 9)
    })

    it('reaches the run\'s position through the clock, which passes the moment on', () => {
        const asked: (number | undefined)[] = []
        const time = {t: 0}
        const clock = new AudioRunClock({
            now: () => time.t,
            heardNow: (atMs?: number) => {
                asked.push(atMs)
                // heard 20 ms behind now, and the moment asked for counted from 5000 ms
                return time.t - 0.02 + (atMs === undefined ? 0 : (atMs - 5000) / 1000)
            },
        })
        clock.anchor(0, 0)
        time.t = 1.02
        expect(clock.positionMs()).toBeCloseTo(1000, 6)
        expect(clock.positionMs(4990)).toBeCloseTo(990, 6)
        expect(asked).toEqual([undefined, 4990])
    })
})

function clockOf(latencyS = 0.02) {
    const time = {t: 0}
    const clock = new AudioRunClock({now: () => time.t, heardNow: () => time.t - latencyS})
    return {time, clock}
}

describe('a run on the audio clock', () => {
    it('maps its milliseconds to the audio clock from its anchor, and is drawn where it is heard', () => {
        const {time, clock} = clockOf()
        clock.anchor(-1000, 0.1)
        expect(clock.audioTimeOf(0)).toBeCloseTo(1.1, 9)
        // Before the anchor is heard it stands at the anchor.
        time.t = 0.05
        expect(clock.positionMs()).toBe(-1000)
        time.t = 0.62
        expect(clock.positionMs()).toBeCloseTo(-500, 6)
        // Commits are aimed at what is scheduled, not what is heard.
        expect(clock.msAt(time.t)).toBeCloseTo(-480, 6)
    })

    it('stops where it is heard, and stands there', () => {
        const {time, clock} = clockOf()
        clock.anchor(0, 0)
        time.t = 1.02
        expect(clock.pause()).toBeCloseTo(1000, 6)
        time.t = 5
        expect(clock.isRunning).toBe(false)
        expect(clock.positionMs()).toBeCloseTo(1000, 6)
        clock.stopAt(250)
        expect(clock.positionMs()).toBe(250)
    })

    it('changes speed without a jump at the moment heard, and goes on at the new speed', () => {
        const {time, clock} = clockOf(0)
        clock.anchor(0, 0)
        time.t = 1
        clock.setSpeed(2)
        expect(clock.positionMs()).toBeCloseTo(1000, 6)
        time.t = 1.5
        expect(clock.positionMs()).toBeCloseTo(2000, 6)
        expect(clock.audioTimeOf(3000)).toBeCloseTo(2, 9)
    })

    it('changes speed from a moment ahead, the time before it read at the old speed', () => {
        const {time, clock} = clockOf(0)
        clock.anchor(0, 0)
        time.t = 1
        clock.setSpeed(2, 1.02)
        expect(clock.positionMs()).toBeCloseTo(1000, 6)
        // what is committed before the moment keeps its time, and what comes after it is at the new speed
        expect(clock.audioTimeOf(1010)).toBeCloseTo(1.01, 9)
        expect(clock.audioTimeOf(1220)).toBeCloseTo(1.12, 9)
        time.t = 1.52
        expect(clock.positionMs()).toBeCloseTo(2020, 6)
    })
})
