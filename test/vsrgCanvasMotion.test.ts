import {describe, expect, it} from 'vitest'
import {
    COAST_ARRIVAL_PX,
    COAST_DECAY_PER_MS,
    FLICK_MAX_SPEED_PX_PER_MS,
    FLICK_MIN_SPEED_PX_PER_MS,
    FLICK_WINDOW_MS,
} from '$cmp/canvasFlick'
import {
    coastDurationMs,
    coastFromRelease,
    easeMotion,
    motionPositionAt,
    nearestSnapPoint,
    SCROLL_EASE_MS,
    stepSnapPoint,
    wheelPx,
    type ScrollSample,
} from '$cmp/pages/VsrgComposer/vsrgScroll'
import {clampScaling, MAX_SCALING, MIN_SCALING, zoomAnchoredTimestamp} from '$cmp/pages/VsrgComposer/vsrgZoom'
import {
    rulerBandSize,
    rulerLabelStep,
    rulerLabelsShowTenths,
    rulerLabelText,
    rulerMinLabelSpacing,
} from '$cmp/pages/VsrgComposer/vsrgRuler'

/**
 * The VSRG Composer canvas's arithmetic, apart from pixi and the DOM: how a release coasts, how the
 * wheel and a zoom move the time at the play bar, and what the time ruler prints
 * (docs/superpowers/plans/2026-12-14-vsrg-composer-scrolling-zoom-ruler-undo.md, Parts 1 to 3).
 * The renderer that reads these is covered by test/vsrgComposerRenderer.test.ts.
 */

/** A drag at a steady `speed` px/ms towards later times' side, sampled every 10 ms up to `atMs`. */
function drag(speed: number, atMs = 1000, forMs = 80): ScrollSample[] {
    const samples: ScrollSample[] = []
    for (let t = atMs - forMs; t <= atMs; t += 10) samples.push({px: speed * t, t})
    return samples
}

describe('a release of the VSRG Composer canvas', () => {
    const scale = 0.5 //px per ms
    const song = 60000

    it('does not coast under the flick speed, and coasts at it', () => {
        const slow = drag(FLICK_MIN_SPEED_PX_PER_MS - 0.02)
        expect(coastFromRelease({position: 5000, samples: slow, atMs: 1000}, scale, song)).toBeNull()
        const fast = drag(FLICK_MIN_SPEED_PX_PER_MS + 0.02)
        expect(coastFromRelease({position: 5000, samples: fast, atMs: 1000}, scale, song)).not.toBeNull()
    })

    it('moves the song against the pointer, by the speed over the decay, through the zoom', () => {
        const coast = coastFromRelease({position: 5000, samples: drag(1), atMs: 1000}, scale, song)
        //dragging towards later times' side brings earlier times to the play bar
        expect(coast?.to).toBeCloseTo(5000 - 1 / COAST_DECAY_PER_MS / scale, 6)
        expect(coast?.from).toBe(5000)
        expect(coast?.startMs).toBe(1000)
        const back = coastFromRelease({position: 5000, samples: drag(-1), atMs: 1000}, scale, song)
        expect(back?.to).toBeCloseTo(5000 + 1 / COAST_DECAY_PER_MS / scale, 6)
    })

    it('caps what one release can claim', () => {
        const coast = coastFromRelease({position: 30000, samples: drag(-40), atMs: 1000}, scale, song)
        expect(coast?.to).toBeCloseTo(30000 + FLICK_MAX_SPEED_PX_PER_MS / COAST_DECAY_PER_MS / scale, 6)
    })

    it('lands inside the song at both ends', () => {
        expect(coastFromRelease({position: 300, samples: drag(3), atMs: 1000}, scale, song)?.to).toBe(0)
        expect(coastFromRelease({position: song - 300, samples: drag(-3), atMs: 1000}, scale, song)?.to).toBe(song)
        //already at the end it would be thrown past: nowhere to go
        expect(coastFromRelease({position: 0, samples: drag(3), atMs: 1000}, scale, song)).toBeNull()
    })

    it('reads the speed at the release: a pointer that stopped first throws nothing', () => {
        const stilled = drag(2, 1000 - FLICK_WINDOW_MS - 50)
        expect(coastFromRelease({position: 5000, samples: stilled, atMs: 1000}, scale, song)).toBeNull()
        expect(coastFromRelease({position: 5000, samples: [{px: 0, t: 1000}], atMs: 1000}, scale, song)).toBeNull()
    })

    it('lands on a snap point with Scroll snap on, and gives the release to the settle when that is the nearest one', () => {
        const grid = [0, 500, 1000, 1500, 2000, 2500, 3000]
        const snap = (ms: number) => nearestSnapPoint(grid, ms)
        const coast = coastFromRelease({position: 1010, samples: drag(-2), atMs: 1000}, scale, 3000, snap)
        expect(grid).toContain(coast?.to)
        expect(coast?.to).toBeGreaterThan(1010)
        //a throw too weak to leave the snap point the release would settle on anyway
        const weak = coastFromRelease({position: 1010, samples: drag(-0.41), atMs: 1000}, 5, 3000, snap)
        expect(weak).toBeNull()
    })

    it('arrives exactly, when its remainder has decayed to the arrival distance', () => {
        const coast = coastFromRelease({position: 5000, samples: drag(-1), atMs: 1000}, scale, song)!
        const distancePx = Math.abs(coast.to - coast.from) * scale
        expect(coast.durationMs).toBeCloseTo(Math.log(distancePx / COAST_ARRIVAL_PX) / COAST_DECAY_PER_MS, 6)
        expect(coast.durationMs).toBeCloseTo(coastDurationMs(distancePx), 6)
        expect(motionPositionAt(coast, coast.startMs)).toBe(coast.from)
        const midway = motionPositionAt(coast, coast.startMs + 100)!
        expect(midway).toBeGreaterThan(coast.from)
        expect(midway).toBeLessThan(coast.to)
        //a hair past its duration, so that the sum's rounding cannot leave it a hair short
        expect(motionPositionAt(coast, coast.startMs + coast.durationMs + 0.001)).toBe(coast.to)
        expect(motionPositionAt(coast, coast.startMs + coast.durationMs + 5000)).toBe(coast.to)
        //a frame that began before the release stamped the motion does not run it backwards
        expect(motionPositionAt(coast, coast.startMs - 8)).toBe(coast.from)
    })
})

describe('an ease of the VSRG Composer canvas', () => {
    it('goes from where the canvas is to the target in SCROLL_EASE_MS, without overshooting', () => {
        const ease = easeMotion(1000, 2000, 500)
        expect(motionPositionAt(ease, 500)).toBe(1000)
        let previous = 1000
        for (let t = 510; t < 500 + SCROLL_EASE_MS; t += 10) {
            const at = motionPositionAt(ease, t)!
            expect(at).toBeGreaterThan(previous)
            expect(at).toBeLessThan(2000)
            previous = at
        }
        expect(motionPositionAt(ease, 500 + SCROLL_EASE_MS)).toBe(2000)
    })

    it('moves by itself only while it is a coast or an ease', () => {
        expect(motionPositionAt({kind: 'resting'}, 0)).toBeNull()
        expect(motionPositionAt({kind: 'dragging', pointerId: 1}, 0)).toBeNull()
    })
})

describe('the snap points the VSRG Composer canvas settles and steps on', () => {
    const grid = [0, 250, 500, 750, 1000]

    it('settles on the nearest, the first and the last included', () => {
        expect(nearestSnapPoint(grid, -40)).toBe(0)
        expect(nearestSnapPoint(grid, 100)).toBe(0)
        expect(nearestSnapPoint(grid, 130)).toBe(250)
        expect(nearestSnapPoint(grid, 990)).toBe(1000)
        expect(nearestSnapPoint(grid, 4000)).toBe(1000)
        expect(nearestSnapPoint([], 320)).toBe(320)
    })

    it('steps one snap point at a time, onto the neighbour from between two', () => {
        expect(stepSnapPoint(grid, 250, 1)).toBe(500)
        expect(stepSnapPoint(grid, 250, -1)).toBe(0)
        expect(stepSnapPoint(grid, 300, 1)).toBe(500)
        expect(stepSnapPoint(grid, 300, -1)).toBe(250)
        expect(stepSnapPoint(grid, 1000, 1)).toBeNull()
        expect(stepSnapPoint(grid, 0, -1)).toBeNull()
    })
})

describe('the wheel over the VSRG Composer canvas', () => {
    it('travels in screen px, whatever unit the device reports', () => {
        expect(wheelPx({deltaX: 0, deltaY: 120, deltaMode: 0}, 800, true)).toBe(120)
        expect(wheelPx({deltaX: 0, deltaY: 3, deltaMode: 1}, 800, true)).toBe(48)
        expect(wheelPx({deltaX: 0, deltaY: -1, deltaMode: 2}, 800, true)).toBe(-800)
    })

    it('takes a sideways swipe on the horizontal layout only', () => {
        expect(wheelPx({deltaX: 40, deltaY: 2, deltaMode: 0}, 800, true)).toBe(40)
        expect(wheelPx({deltaX: 40, deltaY: 2, deltaMode: 0}, 800, false)).toBe(2)
    })

    it('moves the same distance on screen at every zoom', () => {
        const px = wheelPx({deltaX: 0, deltaY: 100, deltaMode: 0}, 800, true)
        for (const scale of [0.1, 0.6, 1.2]) {
            const movedMs = px / scale
            expect(movedMs * scale).toBeCloseTo(100, 9)
        }
    })
})

describe('a zoom of the VSRG Composer canvas', () => {
    it('keeps the zoom inside the slider\'s range', () => {
        expect(clampScaling(3)).toBe(MIN_SCALING)
        expect(clampScaling(500)).toBe(MAX_SCALING)
        expect(clampScaling(60)).toBe(60)
        expect(clampScaling(Number.NaN)).toBe(MIN_SCALING)
    })

    it('keeps the time under the pointer under it', () => {
        //300 px past the play bar at 0.5 px/ms is 600 ms after the play bar's 4000
        const next = zoomAnchoredTimestamp(4000, 300, 0.5, 300, 1, 60000)
        expect(next + 300 / 1).toBeCloseTo(4000 + 300 / 0.5, 9)
    })

    it('does not move the play bar\'s time when the anchor is the play bar', () => {
        expect(zoomAnchoredTimestamp(4000, 0, 0.5, 0, 1.2, 60000)).toBe(4000)
    })

    it('pans with a pinch whose midpoint moved', () => {
        //same zoom, the fingers' midpoint 100 px further on: the canvas follows it back
        expect(zoomAnchoredTimestamp(4000, 300, 0.5, 400, 0.5, 60000)).toBeCloseTo(3800, 9)
    })

    it('stays inside the song', () => {
        //zooming out about a point after the play bar would put the play bar before the song
        expect(zoomAnchoredTimestamp(100, 400, 1, 400, 0.1, 60000)).toBe(0)
        //...and about a point before it, past the song's end
        expect(zoomAnchoredTimestamp(59900, -400, 1, -400, 0.1, 60000)).toBe(60000)
    })
})

describe('the VSRG Composer\'s time ruler', () => {
    it('is a band on the horizontal layout and a wider gutter on the vertical one', () => {
        expect(rulerBandSize(true)).toBe(20)
        expect(rulerBandSize(false)).toBe(48)
    })

    it('labels every snap line while they are far enough apart', () => {
        const spacing = rulerMinLabelSpacing(true)
        expect(rulerLabelStep(spacing, 4, spacing)).toBe(1)
        expect(rulerLabelStep(spacing + 30, 4, spacing)).toBe(1)
    })

    it('labels whole beats when snap lines crowd, then every 2nd, 4th, 8th beat', () => {
        const spacing = rulerMinLabelSpacing(true)
        //4 snap lines to the beat: one beat is 4 * interval px
        expect(rulerLabelStep(spacing / 2, 4, spacing)).toBe(4)
        expect(rulerLabelStep(spacing / 4, 4, spacing)).toBe(4)
        expect(rulerLabelStep(spacing / 5, 4, spacing)).toBe(8)
        expect(rulerLabelStep(spacing / 9, 4, spacing)).toBe(16)
        expect(rulerLabelStep(spacing / 17, 4, spacing)).toBe(32)
        //never a step that is not whole beats, at any tempo's grid
        for (const snapPoint of [1, 2, 3, 4, 6, 8, 16]) {
            for (const interval of [0.5, 3, 11, 20, 45]) {
                const step = rulerLabelStep(interval, snapPoint, spacing)
                if (step === 1) {
                    expect(interval).toBeGreaterThanOrEqual(spacing)
                } else {
                    expect(step % snapPoint).toBe(0)
                    expect(step * interval).toBeGreaterThanOrEqual(spacing)
                }
            }
        }
    })

    it('needs less room between labels down the vertical gutter, where they stack', () => {
        expect(rulerMinLabelSpacing(false)).toBeLessThan(rulerMinLabelSpacing(true))
    })

    it('prints whole seconds, and tenths when its labels are under a second apart', () => {
        expect(rulerLabelsShowTenths(500)).toBe(true)
        expect(rulerLabelsShowTenths(1000)).toBe(false)
        expect(rulerLabelsShowTenths(2000)).toBe(false)
        expect(rulerLabelText(0, false)).toBe('0:00')
        expect(rulerLabelText(4000, false)).toBe('0:04')
        expect(rulerLabelText(83000, false)).toBe('1:23')
        expect(rulerLabelText(4500, true)).toBe('0:04.5')
        expect(rulerLabelText(59960, true)).toBe('1:00.0')
        expect(rulerLabelText(600000, true)).toBe('10:00.0')
    })
})
