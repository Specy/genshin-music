import {beforeEach, describe, expect, it} from 'vite-plus/test'
import {vsrgBestsStore, vsrgChartFingerprint, vsrgChartId} from '../src/lib/stores/VsrgBestsStore.svelte'
import {VsrgSong} from '../src/lib/core/Songs/VsrgSong.svelte'
import {MADE_CHART_SEED} from '../src/lib/components/pages/VsrgPlayer/madeChart'
import {formatChartLength, formatChartLevel, storedSongSum} from '../src/lib/components/pages/VsrgPlayer/chartFacts.svelte'

/** A finished run's tally: everything Amazing unless said otherwise. */
function run(over: Partial<Record<'amazing' | 'perfect' | 'great' | 'good' | 'bad' | 'miss' | 'score' | 'maxCombo', number>> = {}) {
    return {amazing: 10, perfect: 0, great: 0, good: 0, bad: 0, miss: 0, score: 1000, maxCombo: 10, ...over}
}

let chart = 0
/** A chart nobody has played: each test its own, since the store is the app's one. */
function freshId() {
    chart += 1
    return vsrgChartId({kind: 'saved', songId: `test-chart-${chart}`})
}

beforeEach(() => localStorage.clear())

describe('the VSRG Player personal bests', () => {
    it('keeps the first run without calling it news, and a better one as a new best', () => {
        const id = freshId()
        expect(vsrgBestsStore.record(id, 'fp', run({amazing: 5, great: 5})).newBest).toBe(false)
        expect(vsrgBestsStore.get(id, 'fp')?.grade).toBeDefined()
        expect(vsrgBestsStore.record(id, 'fp', run()).newBest).toBe(true)
        expect(vsrgBestsStore.get(id, 'fp')?.accuracy).toBe(1)
    })

    it('a worse run leaves the best, but a full combo in it still counts', () => {
        const id = freshId()
        vsrgBestsStore.record(id, 'fp', run({amazing: 9, miss: 1}))
        const before = vsrgBestsStore.get(id, 'fp')!
        expect(before.fullCombo).toBe(false)
        expect(vsrgBestsStore.record(id, 'fp', run({amazing: 2, good: 8})).newBest).toBe(false)
        const after = vsrgBestsStore.get(id, 'fp')!
        expect(after.accuracy).toBe(before.accuracy)
        expect(after.fullCombo).toBe(true)
        expect(after.allPerfect).toBe(false)
    })

    it('hides a best earned on another version of the chart', () => {
        const id = freshId()
        vsrgBestsStore.record(id, 'one', run())
        expect(vsrgBestsStore.get(id, 'one')).not.toBeNull()
        expect(vsrgBestsStore.get(id, 'two')).toBeNull()
    })

    it('stores them on the device', () => {
        const id = freshId()
        vsrgBestsStore.record(id, 'fp', run())
        const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.endsWith('_VsrgBests'))!)!)
        expect(stored[id].fingerprint).toBe('fp')
    })

    it('names a made chart by its song, level and lanes, apart from the saved chart of that id', () => {
        const made = vsrgChartId({kind: 'made', songId: 's', level: 'hard', keys: 6})
        expect(made).not.toBe(vsrgChartId({kind: 'made', songId: 's', level: 'hard', keys: 4}))
        expect(made).not.toBe(vsrgChartId({kind: 'saved', songId: 's'}))
        //one seed, always: a made chart is the same chart every time, or a best of it means nothing
        expect(MADE_CHART_SEED).toBe(1)
    })

    it('fingerprints a chart by its lanes, notes and end, and a stored song by its contents', () => {
        const song = new VsrgSong('a')
        expect(vsrgChartFingerprint(song)).toBe(vsrgChartFingerprint(song.clone()))
        expect(storedSongSum({notes: [1]})).not.toBe(storedSongSum({notes: [2]}))
        expect(storedSongSum({notes: [1]})).toBe(storedSongSum({notes: [1]}))
    })
})

describe('the chart facts the song rows print', () => {
    it('prints a length as minutes and two-digit seconds, and a level with at most one decimal', () => {
        expect(formatChartLength(65_000)).toBe('1:05')
        expect(formatChartLength(0)).toBe('0:00')
        expect(formatChartLevel(4)).toBe('4')
        expect(formatChartLevel(4.46)).toBe('4.5')
    })
})
