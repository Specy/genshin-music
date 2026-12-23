// WHAT ONE CELL SHOWS: the current track's block and the Note icons of the other visible tracks, each
// mark with the Track Colour it is drawn in (ADR-0031). It replaces the four bits of a LayerStatus,
// which could say which marks a cell has but not which colour each one is.
//
// The colour held here is the DRAWN one (drawnTrackColor, 1 to TRACK_COLOR_COUNT), never the stored
// one: two tracks that store 1 and 7 look the same in this version, so they must make the same marks
// and so the same cache key.
import type {LayerStatus} from './Layer'
import type {InstrumentData} from './SongClasses'
import {drawnTrackColor} from './trackColor'

/** What one cell of the composer canvas, or one button of its keyboard, shows. A plain number, so it is a Map value and a cache key. */
export type CellMarks = number
// bit 0      : the current track's block
// bits 1-4   : the border's DRAWN Track Colour, 0 = no border
// bits 5-8   : the circle's, 0 = no circle
// bits 9-12  : the line's, 0 = no line
//
// Thirteen bits keep every value a small integer, which a JS engine stores without boxing it: a Map
// of these is filled while columns are painted, and a boxed value per entry would be garbage.

export const NO_MARKS: CellMarks = 0

const BLOCK = 1
/** Four bits hold a drawn colour: 1 to 6 today, and room for the palette to grow to 15. */
const COLOR_BITS = 0b1111

/** Where a mark's colour sits: InstrumentData.toNoteIcon()'s 1, 2, 3 at bits 1, 5, 9. */
function shiftOf(icon: 1 | 2 | 3): number {
    return icon * 4 - 3
}

export function hasBlock(marks: CellMarks): boolean {
    return (marks & BLOCK) !== 0
}

/** The drawn Track Colour of one mark, by InstrumentData.toNoteIcon()'s number; 0 when the cell does not have that mark. */
export function markColor(marks: CellMarks, icon: 1 | 2 | 3): number {
    return (marks >>> shiftOf(icon)) & COLOR_BITS
}

export function withBlock(marks: CellMarks): CellMarks {
    return marks | BLOCK
}

/** The marks with one mark set to `color`, replacing the colour it had. A color of 0 takes the mark away. */
export function withMark(marks: CellMarks, icon: 1 | 2 | 3, color: number): CellMarks {
    const shift = shiftOf(icon)
    return (marks & ~(COLOR_BITS << shift)) | ((color & COLOR_BITS) << shift)
}

// The validated cast to the union: every status built below is a 4-bit combination by construction,
// and the table is what turns "a number" into a LayerStatus without an `as` that would also accept 17.
const LAYER_STATUSES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const

/** The old four bits, the colours dropped: bit 0 the block, bit N set when the mark of icon N is there. */
export function toLayerStatus(marks: CellMarks): LayerStatus {
    let status = marks & BLOCK
    if (markColor(marks, 1) !== 0) status |= 1 << 1
    if (markColor(marks, 2) !== 0) status |= 1 << 2
    if (markColor(marks, 3) !== 0) status |= 1 << 3
    return LAYER_STATUSES[status]
}

// ---------------------------------------------------------------------------
// Building the marks of a column, one note at a time.
//
// WHERE TWO TRACKS WITH THE SAME NOTE ICON SHARE A CELL, THE ONE HIGHER IN THE LAYER LIST (the lower
// track index) GIVES THE MARK ITS COLOUR (ADR-0031), whatever order the column holds its notes in.
// A colour alone cannot say which track gave it, so each (cell, icon) remembers the track that owns
// its mark so far, and a note from a lower track takes the mark over.
//
// That memory is module-level and reused by every pass, because the passes run for every column
// painted and ADR-0029 pins that painting makes no avoidable garbage: no Map or Set per call, nothing
// per note. A slot is valid only while it carries the current pass's number, so a new pass forgets
// every owner by counting up one, without clearing anything. The arrays grow when a cell past their
// end first turns up, which happens in the first few passes and then never again.
// ---------------------------------------------------------------------------

//three slots per cell, one per icon. 1024 covers every Note Number a song file may hold (slot 833 for
//the highest), so the Pro View's keys fit from the start and the grid's rows and buttons easily do
let ownerTrack = new Int32Array(1024)
let ownerPass = new Int32Array(1024)
//never 0, which is what a slot no pass has written holds
let pass = 1
/** Past this a key is not a cell of any surface (a damaged note): it is not remembered, see below. */
const MAX_SLOTS = 1 << 16

/** Starts the marks of one column: every owner remembered by the last one is forgotten. */
export function startCellMarks(): void {
    pass++
    if (pass === 0x7fffffff) {
        //counted to the end of an Int32: a stale slot could otherwise carry the number again
        ownerPass.fill(0)
        pass = 1
    }
}

function grow(slot: number) {
    let length = ownerTrack.length
    while (length <= slot) length *= 2
    const track = new Int32Array(length)
    const passes = new Int32Array(length)
    track.set(ownerTrack)
    passes.set(ownerPass)
    ownerTrack = track
    ownerPass = passes
}

/**
 * The marks of a cell once one more note on it is counted: `key` names the cell (a row, a button or
 * a Note Number, whichever the caller keys by), and only matters for telling cells apart.
 *
 * The current track's note is the block. Another track's note is its Note icon in its drawn Track
 * Colour if the track is visible, and nothing if it is hidden or the roster has no entry for it. Call
 * startCellMarks once before the first note of a column.
 */
export function addNoteMarks(
    marks: CellMarks,
    key: number,
    trackIndex: number,
    currentTrack: number,
    instruments: readonly InstrumentData[]
): CellMarks {
    if (trackIndex === currentTrack) return marks | BLOCK
    const instrument = instruments[trackIndex]
    if (!instrument?.visible) return marks
    const icon = instrument.toNoteIcon()
    //an icon the class does not know (a damaged file: deserialize does not check it) is number 0,
    //and the LayerStatus this replaces set bit 0 for it, the block. Kept, so nothing draws differently
    if (icon === 0) return marks | BLOCK
    //keys may be negative (a Note Number a Basepoint change took below 0), so they are folded onto
    //0, 1, 2... before they index the arrays: 0 -> 0, -1 -> 1, 1 -> 2, -2 -> 3
    const index = key >= 0 ? key * 2 : -key * 2 - 1
    const slot = index * 3 + icon - 1
    if (!(slot >= 0 && slot < MAX_SLOTS)) {
        //not a number, or absurdly far: no memory is grown for it, and the first note keeps the mark
        return markColor(marks, icon) === 0 ? withMark(marks, icon, drawnTrackColor(instrument.color)) : marks
    }
    if (slot >= ownerTrack.length) grow(slot)
    if (ownerPass[slot] === pass && ownerTrack[slot] <= trackIndex) return marks
    ownerPass[slot] = pass
    ownerTrack[slot] = trackIndex
    return withMark(marks, icon, drawnTrackColor(instrument.color))
}
