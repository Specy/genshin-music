// Which note a VSRG Player press is for (src/lib/components/pages/VsrgPlayer/pressTarget.ts): the
// choice that decides between a hit and the thud of a press that hit nothing.
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {HitObjectStatus, pressTarget, releaseTarget, type JudgedNote} from '../src/lib/components/pages/VsrgPlayer/pressTarget'

const ACCURACY = 150

interface Note extends JudgedNote {
    gone: boolean
}

function note(lane: number, timestamp: number, status = HitObjectStatus.Idle, gone = false): Note {
    return {hitObject: {index: lane, timestamp}, status, gone}
}

/** A press among all of `notes`, as the window of a run with every note in play. */
function press(notes: Note[], lane: number, timestamp: number) {
    return pressTarget(notes, 0, notes.length, lane, timestamp, ACCURACY)
}

function release(notes: Note[], lane: number) {
    return releaseTarget(notes, 0, notes.length, lane)
}

describe('a press', () => {
    it('hits the first note of its lane waiting to be hit, when it is in reach', () => {
        const notes = [note(1, 1000), note(0, 1000), note(0, 1400)]
        expect(press(notes, 0, 1040)).toBe(notes[1])
    })

    it('in a fast stream, passes over a note already hit to the next one', () => {
        // the note at 1000 was hit and is still drawn; the press at 1110 is for the one at 1100
        const notes = [note(0, 1000, HitObjectStatus.Hit), note(0, 1100)]
        expect(press(notes, 0, 1110)).toBe(notes[1])
    })

    it('hits nothing on an empty lane, or with the next note out of reach', () => {
        expect(press([note(1, 1000)], 0, 1000)).toBe('empty')
        expect(press([note(0, 1400)], 0, 1000)).toBe('empty')
        expect(press([note(0, 1000, HitObjectStatus.Missed)], 0, 1000)).toBe('empty')
    })

    it('takes up a hold still held as the run was paused, hitting nothing new', () => {
        const notes = [note(0, 800, HitObjectStatus.Pressed), note(0, 1000)]
        expect(press(notes, 0, 1000)).toBe('taken')
    })
})

describe('a release', () => {
    it('lets go of the hold being held in its lane, and of nothing else', () => {
        const notes = [note(0, 800, HitObjectStatus.Hit), note(0, 900, HitObjectStatus.Pressed), note(1, 900, HitObjectStatus.Pressed)]
        expect(release(notes, 0)).toBe(notes[1])
        expect(release([note(0, 900)], 0)).toBeUndefined()
    })
})

/**
 * The notes in play are a window of the run's notes, less the ones in it that have gone: a long
 * hold early in the window keeps it open while later notes leave play behind it.
 */
describe('the notes in play', () => {
    it('are only those inside the window', () => {
        const notes = [note(0, 1000), note(0, 1100, HitObjectStatus.Hit), note(0, 1200), note(0, 1300)]
        //the note at 1000 is behind the window and the one at 1300 not yet in it: the one waiting
        //is at 1200, whether or not one of the others is right on time
        expect(pressTarget(notes, 1, 3, 0, 1000, ACCURACY)).toBe('empty')
        expect(pressTarget(notes, 1, 3, 0, 1300, ACCURACY)).toBe(notes[2])
        expect(pressTarget(notes, 1, 3, 0, 1460, ACCURACY)).toBe('empty')
        const held = [note(0, 1000, HitObjectStatus.Pressed), note(0, 1100), note(0, 1300, HitObjectStatus.Pressed)]
        expect(pressTarget(held, 1, 2, 0, 1100, ACCURACY)).toBe(held[1])
        expect(releaseTarget(held, 1, 2, 0)).toBeUndefined()
    })

    it('leave out a note that has gone: it neither takes a press nor shadows the next note', () => {
        //the note at 1000 went unpressed while its lane was held down, and was never called a miss
        const notes = [note(0, 1000, HitObjectStatus.Idle, true), note(0, 1100)]
        expect(press(notes, 0, 1110)).toBe(notes[1])
    })

    it('leave out a hold that has gone while still held: a press is not taken, nor a release its', () => {
        //a hold let go of while the run was paused stays Pressed, and goes with its end
        const notes = [note(0, 800, HitObjectStatus.Pressed, true), note(0, 1000)]
        expect(press(notes, 0, 1000)).toBe(notes[1])
        expect(release(notes, 0)).toBeUndefined()
    })
})

/**
 * A press is the moment a rhythm game's timing is felt: what it is for is found without making a
 * closure, an array or a result object, so it adds no garbage for a collection to pause on.
 */
describe('choosing a note allocates nothing', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('hands back the note itself or a constant, and uses no array method', () => {
        const notes = [note(1, 1000), note(0, 1000), note(0, 1400), note(2, 1400, HitObjectStatus.Pressed)]
        const spies = [
            vi.spyOn(Array.prototype, 'some'),
            vi.spyOn(Array.prototype, 'find'),
            vi.spyOn(Array.prototype, 'findIndex'),
            vi.spyOn(Array.prototype, 'filter'),
            vi.spyOn(Array.prototype, 'map'),
            vi.spyOn(Array.prototype, 'forEach'),
            vi.spyOn(Array.prototype, 'slice'),
            vi.spyOn(Array.prototype, 'concat'),
        ]
        const hits: unknown[] = []
        for (let i = 0; i < 100; i++) {
            hits.push(press(notes, 0, 1040), press(notes, 1, 2000), press(notes, 2, 1400), release(notes, 2))
        }
        //read before the spies are restored, which clears what they recorded
        const calls: number[] = []
        for (let i = 0; i < spies.length; i++) calls.push(spies[i].mock.calls.length)
        vi.restoreAllMocks()
        expect(calls).toEqual(spies.map(() => 0))
        for (let i = 0; i < hits.length; i += 4) {
            expect(hits[i]).toBe(notes[1])
            expect(hits[i + 1]).toBe('empty')
            expect(hits[i + 2]).toBe('taken')
            expect(hits[i + 3]).toBe(notes[3])
        }
    })
})
