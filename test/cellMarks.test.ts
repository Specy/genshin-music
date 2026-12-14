// WHAT ONE CELL SHOWS (ADR-0031): the current track's block, and the Note icon of every other
// visible track in its drawn Track Colour, packed in one number. The encoding is pinned bit by bit
// because the canvas's cache keys on it; then the three functions that build it per column are
// asked the questions colours added: which colour a mark has, and which track gives it where two
// tracks with the same icon share a cell (the one higher in the layer list, whatever order the
// column holds its notes in). Which marks show, colours aside, stays pinned in noteIds.test.ts and
// proViewNotes.test.ts.
//
// Written game-agnostically, like noteIds.test.ts: rows and buttons come from the live tables.
import {describe, expect, it} from 'vite-plus/test'
import {INSTRUMENTS, InstrumentData} from './imports'
import type {ColumnNote} from './imports'
import type {InstrumentNoteIcon} from '../src/lib/core/Songs/SongClasses'
import {
    NO_MARKS,
    addNoteMarks,
    hasBlock,
    markColor,
    startCellMarks,
    toLayerStatus,
    withBlock,
    withMark,
} from '../src/lib/core/Songs/cellMarks'
import {
    buttonToNumber,
    computeButtonCellMarks,
    computeButtonCellMarksByGridRow,
    computeGridRowCellMarks,
    gridRowForNumber,
} from '../src/lib/core/Songs/noteIds'
import {computeNumberCellMarks} from '../src/lib/components/pages/Composer/proViewNotes'

const DEFAULT_INSTRUMENT = INSTRUMENTS[0]

describe('the encoding', () => {
    it('keeps exactly the documented layout', () => {
        expect(NO_MARKS).toBe(0)
        expect(withBlock(NO_MARKS)).toBe(1)
        expect(withMark(NO_MARKS, 1, 1)).toBe(1 << 1)
        expect(withMark(NO_MARKS, 2, 1)).toBe(1 << 5)
        expect(withMark(NO_MARKS, 3, 1)).toBe(1 << 9)
        expect(withMark(NO_MARKS, 1, 6)).toBe(6 << 1)
        expect(withMark(NO_MARKS, 2, 6)).toBe(6 << 5)
        expect(withMark(NO_MARKS, 3, 6)).toBe(6 << 9)
    })

    it('reads back what was written, each mark on its own', () => {
        const marks = withMark(withMark(withMark(withBlock(NO_MARKS), 1, 2), 2, 5), 3, 6)
        expect(hasBlock(marks)).toBe(true)
        expect(markColor(marks, 1)).toBe(2)
        expect(markColor(marks, 2)).toBe(5)
        expect(markColor(marks, 3)).toBe(6)
        expect(hasBlock(withMark(NO_MARKS, 1, 3))).toBe(false)
        expect(markColor(NO_MARKS, 2)).toBe(0)
    })

    it('replaces a mark\'s colour, and takes the mark away with colour 0', () => {
        const marks = withMark(withMark(NO_MARKS, 2, 6), 2, 1)
        expect(markColor(marks, 2)).toBe(1)
        expect(withMark(marks, 2, 0)).toBe(NO_MARKS)
        //neighbours are left alone
        const all = withMark(withMark(withMark(NO_MARKS, 1, 6), 2, 6), 3, 6)
        const changed = withMark(all, 2, 3)
        expect(markColor(changed, 1)).toBe(6)
        expect(markColor(changed, 3)).toBe(6)
    })

    it('gives back the old four LayerStatus bits, the colours dropped', () => {
        expect(toLayerStatus(NO_MARKS)).toBe(0)
        expect(toLayerStatus(withBlock(NO_MARKS))).toBe(1)
        for (const color of [1, 4, 6]) {
            expect(toLayerStatus(withMark(NO_MARKS, 1, color))).toBe(2)
            expect(toLayerStatus(withMark(NO_MARKS, 2, color))).toBe(4)
            expect(toLayerStatus(withMark(NO_MARKS, 3, color))).toBe(8)
        }
        const everything = withMark(withMark(withMark(withBlock(NO_MARKS), 1, 3), 2, 4), 3, 5)
        expect(toLayerStatus(everything)).toBe(15)
    })
})

const track = (icon: InstrumentNoteIcon, color = 1, visible = true) =>
    new InstrumentData({name: DEFAULT_INSTRUMENT, icon, color, visible})
/** A note on button `button` of the default instrument, stored at Basepoint C. */
const onButton = (trackIndex: number, button: number): ColumnNote =>
    ({trackIndex, id: buttonToNumber(DEFAULT_INSTRUMENT, 'C', button)!, span: 1})
const rowOf = (button: number) => gridRowForNumber(DEFAULT_INSTRUMENT, 'C', buttonToNumber(DEFAULT_INSTRUMENT, 'C', button)!).row

/** The three ways a column is asked, keyed each its own way, for the cell of button `button`. */
const surfaces = [
    {
        name: 'the canvas (grid rows)',
        marks: (notes: ColumnNote[], current: number, roster: InstrumentData[], button: number) =>
            computeGridRowCellMarks(notes, current, roster, 'C').get(rowOf(button)),
    },
    {
        name: 'the Pro View keyboard (sounding buttons)',
        marks: (notes: ColumnNote[], current: number, roster: InstrumentData[], button: number) =>
            computeButtonCellMarks(notes, current, roster, DEFAULT_INSTRUMENT, 'C').get(button),
    },
    {
        name: 'the compressed keyboard (buttons by grid row)',
        marks: (notes: ColumnNote[], current: number, roster: InstrumentData[], button: number) =>
            computeButtonCellMarksByGridRow(notes, current, roster, DEFAULT_INSTRUMENT, 'C', 'C').get(button),
    },
    {
        name: 'the Pro View canvas (Note Numbers)',
        marks: (notes: ColumnNote[], current: number, roster: InstrumentData[], button: number) =>
            computeNumberCellMarks(notes, current, roster).get(buttonToNumber(DEFAULT_INSTRUMENT, 'C', button)!),
    },
]

describe.each(surfaces)('the marks of $name', ({marks}) => {
    it('carries each other track\'s drawn colour on its own icon', () => {
        const roster = [track('circle'), track('border', 3), track('circle', 5), track('line', 6)]
        const notes = [onButton(1, 2), onButton(2, 2), onButton(3, 2)]
        const cell = marks(notes, 0, roster, 2)!
        expect(hasBlock(cell)).toBe(false)
        expect(markColor(cell, 1)).toBe(3)
        expect(markColor(cell, 2)).toBe(5)
        expect(markColor(cell, 3)).toBe(6)
    })

    it('is the block for the current track, which shows no colour of its own', () => {
        const roster = [track('circle', 4), track('line', 2)]
        const cell = marks([onButton(0, 1), onButton(1, 1)], 0, roster, 1)!
        expect(hasBlock(cell)).toBe(true)
        expect(markColor(cell, 2)).toBe(0)
        expect(markColor(cell, 3)).toBe(2)
    })

    it('draws a stored number past the palette wrapped', () => {
        const roster = [track('circle'), track('border', 9)]
        expect(markColor(marks([onButton(1, 0)], 0, roster, 0)!, 1)).toBe(3)
    })

    it('leaves out a hidden track, but never hides the current one', () => {
        const roster = [track('circle'), track('line', 4, false)]
        expect(marks([onButton(1, 3)], 0, roster, 3)).toBe(NO_MARKS)
        expect(marks([onButton(1, 3)], 1, roster, 3)).toBe(withBlock(NO_MARKS))
    })

    it('colours a shared icon by the track higher in the layer list, in either note order', () => {
        const roster = [track('circle'), track('line', 2), track('border', 6), track('line', 5)]
        const notes = [onButton(1, 4), onButton(2, 4), onButton(3, 4)]
        for (const order of [notes, [...notes].reverse(), [notes[2], notes[0], notes[1]]]) {
            const cell = marks(order, 0, roster, 4)!
            expect(markColor(cell, 3), 'the line').toBe(2)
            expect(markColor(cell, 1), 'the border').toBe(6)
        }
    })

    it('decides the shared icon among visible tracks only', () => {
        const roster = [track('circle'), track('line', 2, false), track('line', 5)]
        for (const order of [[onButton(1, 4), onButton(2, 4)], [onButton(2, 4), onButton(1, 4)]]) {
            expect(markColor(marks(order, 0, roster, 4)!, 3)).toBe(5)
        }
    })

    it('forgets the owners of the last column', () => {
        const roster = [track('circle'), track('line', 2), track('line', 5)]
        expect(markColor(marks([onButton(1, 4)], 0, roster, 4)!, 3)).toBe(2)
        //track 1 owned this cell's line a column ago; here only track 2 has a note on it
        expect(markColor(marks([onButton(2, 4)], 0, roster, 4)!, 3)).toBe(5)
    })
})

describe('addNoteMarks', () => {
    it('tells cells apart by key, negative keys included', () => {
        const roster = [track('circle'), track('line', 2), track('line', 5)]
        startCellMarks()
        let low = addNoteMarks(NO_MARKS, -3, 2, 0, roster)
        let high = addNoteMarks(NO_MARKS, 3, 1, 0, roster)
        //track 1 on key 3 must not claim key -3, nor key 2, whose slots sit beside it
        low = addNoteMarks(low, -3, 2, 0, roster)
        let next = addNoteMarks(NO_MARKS, 2, 2, 0, roster)
        high = addNoteMarks(high, 3, 2, 0, roster)
        next = addNoteMarks(next, 2, 2, 0, roster)
        expect(markColor(low, 3)).toBe(5)
        expect(markColor(high, 3)).toBe(2)
        expect(markColor(next, 3)).toBe(5)
    })

    it('gives a track with no roster entry nothing to draw', () => {
        startCellMarks()
        expect(addNoteMarks(NO_MARKS, 0, 4, 0, [track('circle')])).toBe(NO_MARKS)
    })

    it('grows past its first table for a key far along', () => {
        const roster = [track('circle'), track('line', 2), track('line', 5)]
        startCellMarks()
        let marks = addNoteMarks(NO_MARKS, 5000, 2, 0, roster)
        marks = addNoteMarks(marks, 5000, 1, 0, roster)
        marks = addNoteMarks(marks, 5000, 2, 0, roster)
        expect(markColor(marks, 3)).toBe(2)
    })
})
