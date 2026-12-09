// Which note a VSRG Player press is for (src/lib/components/pages/VsrgPlayer/pressTarget.ts): the
// choice that decides between a hit and the thud of a press that hit nothing.
import {describe, expect, it} from 'vite-plus/test'
import {HitObjectStatus, pressTarget, releaseTarget, type JudgedNote} from '../src/lib/components/pages/VsrgPlayer/pressTarget'

const ACCURACY = 150

function note(lane: number, timestamp: number, status = HitObjectStatus.Idle): JudgedNote {
    return {hitObject: {index: lane, timestamp}, status}
}

describe('a press', () => {
    it('hits the first note of its lane waiting to be hit, when it is in reach', () => {
        const notes = [note(1, 1000), note(0, 1000), note(0, 1400)]
        expect(pressTarget(notes, 0, 1040, ACCURACY)).toEqual({kind: 'hit', note: notes[1]})
    })

    it('in a fast stream, passes over a note already hit to the next one', () => {
        // the note at 1000 was hit and is still drawn; the press at 1110 is for the one at 1100
        const notes = [note(0, 1000, HitObjectStatus.Hit), note(0, 1100)]
        expect(pressTarget(notes, 0, 1110, ACCURACY)).toEqual({kind: 'hit', note: notes[1]})
    })

    it('hits nothing on an empty lane, or with the next note out of reach', () => {
        expect(pressTarget([note(1, 1000)], 0, 1000, ACCURACY)).toEqual({kind: 'empty'})
        expect(pressTarget([note(0, 1400)], 0, 1000, ACCURACY)).toEqual({kind: 'empty'})
        expect(pressTarget([note(0, 1000, HitObjectStatus.Missed)], 0, 1000, ACCURACY)).toEqual({kind: 'empty'})
    })

    it('takes up a hold still held as the run was paused, hitting nothing new', () => {
        const notes = [note(0, 800, HitObjectStatus.Pressed), note(0, 1000)]
        expect(pressTarget(notes, 0, 1000, ACCURACY)).toEqual({kind: 'taken'})
    })
})

describe('a release', () => {
    it('lets go of the hold being held in its lane, and of nothing else', () => {
        const notes = [note(0, 800, HitObjectStatus.Hit), note(0, 900, HitObjectStatus.Pressed), note(1, 900, HitObjectStatus.Pressed)]
        expect(releaseTarget(notes, 0)).toBe(notes[1])
        expect(releaseTarget([note(0, 900)], 0)).toBeUndefined()
    })
})
