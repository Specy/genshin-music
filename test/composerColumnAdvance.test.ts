/**
 * WHAT A COLUMN ADVANCE COSTS THE COMPOSER, besides the held marks (test/composerHeldButtons.test.ts).
 * Every playback tick and every column a drag, a wheel or a coast crosses writes `song.selected`,
 * and everything that reads it re-runs. Each fix below keeps the old answer exactly - compared here
 * against a copy of the old code - and bounds what one advance costs:
 *  - the time readout reads two running sums instead of walking the song (songLengthPrefix).
 */
import {readFileSync} from 'node:fs'
import {describe, expect, it} from 'vite-plus/test'
import {NoteColumn, TEMPO_CHANGERS} from './imports'
import {calculateSongLength, songLengthAt, songLengthPrefix} from '$core/utils/Utilities'

const COMPOSER = readFileSync('src/lib/components/pages/Composer/Composer.svelte', 'utf8')

/** mulberry32: a small seeded generator, so a failure names a case that can be rebuilt. */
function random(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/** calculateSongLength as it was written before it was split in two, line for line. */
function oldSongLength(columns: NoteColumn[], bpm: number, end: number) {
    const msPerBeat = 60000 / bpm
    let totalLength = 0
    let currentLength = 0
    let increment = 0
    for (let i = 0; i < columns.length; i++) {
        increment = msPerBeat * TEMPO_CHANGERS[columns[i].tempoChanger].changer
        if (i < end) currentLength += increment
        totalLength += increment
    }
    return {total: totalLength, current: currentLength}
}

describe('the time readout', () => {
    it('reads the very numbers the whole-song walk added up, at every column', () => {
        const ids = TEMPO_CHANGERS.map(changer => changer.id)
        let compared = 0
        for (let seed = 1; seed <= 12; seed++) {
            const next = random(seed)
            const columns = Array.from({length: seed === 1 ? 0 : 50 + Math.floor(next() * 400)}, () => {
                const column = new NoteColumn()
                column.tempoChanger = ids[Math.floor(next() * ids.length)]
                return column
            })
            for (const bpm of [220, 110, 90, 137, 333.3, 41]) {
                const sums = songLengthPrefix(columns, bpm)
                const ends = [-3, -0.5, Number.NaN, 2.5, columns.length + 1, Infinity]
                for (let end = 0; end <= columns.length; end++) ends.push(end)
                for (const end of ends) {
                    const expected = oldSongLength(columns, bpm, end)
                    const label = `seed ${seed}, bpm ${bpm}, end ${end}`
                    //Object.is, not toBeCloseTo: the same additions in the same order, so the same bits
                    expect(Object.is(songLengthAt(sums, end).current, expected.current), label).toBe(true)
                    expect(Object.is(songLengthAt(sums, end).total, expected.total), label).toBe(true)
                    expect(calculateSongLength(columns, bpm, end)).toEqual(expected)
                    compared++
                }
            }
        }
        expect(compared).toBeGreaterThan(10000)
    })

    it('rebuilds the sums from the song and the tempo only, and reads the column out of them', () => {
        //the selection reaches the readout through the second derived alone, so an advance costs
        //one array read and the walk happens only when the song's content or the tempo moves
        expect(COMPOSER).toContain(
            'const songLengthSums = $derived(songLengthPrefix(song.columns, settings.bpm.value));'
        )
        expect(COMPOSER).toContain('const songLength = $derived(songLengthAt(songLengthSums, song.selected));')
        expect(COMPOSER).not.toContain('calculateSongLength(')
    })
})
