// The VSRG Player's runs, counted (src/lib/components/pages/VsrgPlayer/vsrgRun.ts, ADR-0022): one
// event as a run starts and one as it ends, by its score or by being left - never both, never one
// per hit.
//
// What silently breaks without it:
// - a finished run counted again as quit when the score panel is closed or the run retried, which
//   would make every completed chart look abandoned.
// - the grade sent as `S+`, which is no Collector word, so the best runs would be refused.
import {describe, expect, it, vi} from 'vite-plus/test'
import {VsrgRunTracker, type VsrgRunScore} from '$cmp/pages/VsrgPlayer/vsrgRun'

function score(counts: Partial<VsrgRunScore>): VsrgRunScore {
    return {amazing: 0, perfect: 0, great: 0, good: 0, bad: 0, miss: 0, maxCombo: 0, ...counts}
}

const chart = {rating: 4.5, keys: 4, durationMs: 60_000}

describe('VsrgRunTracker', () => {
    it('sends the start with where it came from, the Rating and the lanes', () => {
        const send = vi.fn()
        new VsrgRunTracker(send).start(chart, 'menu')
        expect(send).toHaveBeenCalledWith('vsrg.play.started', {detail: 'menu', value: 4.5, value2: 4})
    })

    it('sends the finish with the grade word, the accuracy to a tenth and the highest combo', () => {
        const send = vi.fn()
        const runs = new VsrgRunTracker(send)
        runs.start(chart, 'menu')
        runs.finish(score({amazing: 100, maxCombo: 100}))
        expect(send).toHaveBeenLastCalledWith('vsrg.play.finished', {
            detail: 's-plus',
            value: 100,
            value2: 100,
            value3: 4.5,
        })
    })

    it('does not count a finished run as quit, nor finish it twice', () => {
        const send = vi.fn()
        const runs = new VsrgRunTracker(send)
        runs.start(chart, 'menu')
        runs.finish(score({amazing: 2, great: 1, maxCombo: 3}))
        runs.finish(score({amazing: 2, great: 1, maxCombo: 3}))
        runs.quit('stop', 70_000, score({}))
        expect(send.mock.calls.map(([name]) => name)).toEqual(['vsrg.play.started', 'vsrg.play.finished'])
        //(2 + 0.65) / 3
        expect(send.mock.calls[1][1]).toEqual(expect.objectContaining({detail: 'b', value: 88.3}))
    })

    it('sends a quit with how much of the chart was played, once', () => {
        const send = vi.fn()
        const runs = new VsrgRunTracker(send)
        runs.start(chart, 'menu')
        runs.quit('retry', 15_000, score({amazing: 1, miss: 1}))
        runs.quit('replaced', 20_000, score({}))
        expect(send).toHaveBeenCalledTimes(2)
        expect(send).toHaveBeenLastCalledWith('vsrg.play.quit', {detail: 'retry', value: 25, value2: 50, value3: 4.5})
    })

    it('clamps the part played to the chart, a countdown counting as none', () => {
        const send = vi.fn()
        const runs = new VsrgRunTracker(send)
        runs.start(chart, 'retry')
        runs.quit('page', -2_000, score({}))
        expect(send).toHaveBeenLastCalledWith('vsrg.play.quit', expect.objectContaining({value: 0, value2: 0}))
        runs.start({...chart, durationMs: 0}, 'retry')
        runs.quit('stop', 5_000, score({}))
        expect(send).toHaveBeenLastCalledWith('vsrg.play.quit', expect.objectContaining({value: 0}))
    })

    it('sends nothing for a quit or finish with no run going', () => {
        const send = vi.fn()
        const runs = new VsrgRunTracker(send)
        runs.quit('page', 0, score({}))
        runs.finish(score({}))
        expect(send).not.toHaveBeenCalled()
    })
})
