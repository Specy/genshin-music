/**
 * THE KEYBOARD'S HELD MARKS (Composer.svelte's `heldButtons`, heldButtons.ts), which are re-read on
 * every column advance: a playback tick, and every column a drag, a wheel or a coast crosses.
 *
 * The walk used to go from the selected column back to column 0 on every one of them, a cost that
 * grew with the position in the song; it now stops at the track's longest span. What is pinned:
 *  - the answer is EXACTLY the full walk's, kept below as `fullWalk` - a straight copy of the walk
 *    as it was - over random songs (spans that cross, repeated Note Numbers, several tracks,
 *    damaged spans), at every column, the first and last included and one past every span;
 *  - the walk reads no more columns than the longest span, wherever the selection is in a long song;
 *  - the bound follows every kind of edit, and is not recomputed by a column advance;
 *  - an unchanged answer is the same object, and "nothing held" is always the one constant.
 */
import {readFileSync} from 'node:fs'
import {afterEach, describe, expect, it} from 'vite-plus/test'
import {ComposedSong, INSTRUMENTS, INSTRUMENTS_DATA, NoteColumn} from './imports'
import {InstrumentData} from '$core/Songs/SongClasses'
import type {Pitch} from '$lib/games/types'
import {
    collectHeldButtons,
    HeldButtonsReader,
    longestSpansByTrack,
    NumberSetMemo,
    type HeldButtonsQuery,
} from '../src/lib/components/pages/Composer/heldButtons'
import {heldButtonsProbe} from './heldButtonsProbe.svelte'

type Keyboard = HeldButtonsQuery['keyboard']

/**
 * The walk as Composer.svelte wrote it before it was bounded, line for line but for the song
 * reads, which take the same columns as arguments.
 */
function fullWalk(
    columns: readonly NoteColumn[],
    selected: number,
    layer: number,
    keyboard: Keyboard,
    pitch: Pitch
): Set<number> {
    const held = new Set<number>()
    const seen = new Set<number>()
    for (let start = selected - 1; start >= 0; start--) {
        for (const spanNote of columns[start]?.notesOfTrack(layer) ?? []) {
            if (seen.has(spanNote.id)) continue
            seen.add(spanNote.id)
            if (start + spanNote.span > selected) {
                const button = keyboard.getButtonOfNumber(spanNote.id, pitch)
                if (button !== -1) held.add(button)
            }
        }
    }
    for (const spanNote of columns[selected]?.notesOfTrack(layer) ?? []) {
        if (spanNote.span > 1) {
            const button = keyboard.getButtonOfNumber(spanNote.id, pitch)
            if (button !== -1) held.add(button)
        }
    }
    return held
}

/** The bounded walk, into fresh sets. */
function boundedWalk(
    columns: readonly NoteColumn[],
    selected: number,
    track: number,
    keyboard: Keyboard,
    pitch: Pitch
): Set<number> {
    const held = new Set<number>()
    const longestSpan = longestSpansByTrack(columns).get(track) ?? 0
    collectHeldButtons({columns, selected, track, longestSpan, keyboard, pitch}, held, new Set())
    return held
}

/** A keyboard that voices most numbers, on buttons that several numbers share, and not every seventh. */
const FAKE_KEYBOARD: Keyboard = {
    getButtonOfNumber: (noteNumber, pitch) =>
        noteNumber % 7 === 3 ? -1 : (noteNumber + (pitch === 'C' ? 0 : 1)) % 11,
}

/** mulberry32: a small seeded generator, so a failure names a song that can be rebuilt. */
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

/**
 * Columns written directly, as a damaged or hand-edited file can leave them: spans that run into
 * the next note of their number, two notes of one number in one column, and with `damaged` spans
 * that are NaN, 0, negative or fractional, which no mutator writes but a deserialized song can hold.
 */
function randomColumns(seed: number, length: number, damaged: boolean): NoteColumn[] {
    const next = random(seed)
    const pick = (n: number) => Math.floor(next() * n)
    const columns: NoteColumn[] = []
    for (let c = 0; c < length; c++) {
        const column = new NoteColumn()
        const notes = next() < 0.35 ? 0 : 1 + pick(4)
        for (let k = 0; k < notes; k++) {
            const roll = next()
            let span = roll < 0.6 ? 1 : roll < 0.9 ? 2 + pick(6) : 10 + pick(40)
            if (damaged && next() < 0.08) span = [Number.NaN, 0, -2, 2.5, 7.25][pick(5)]
            column.addNote(pick(3), pick(10), span)
        }
        columns.push(column)
    }
    return columns
}

describe('the bounded walk', () => {
    it('gives the full walk\'s answer at every column of random songs, on every track', () => {
        let compared = 0
        for (let seed = 1; seed <= 40; seed++) {
            const damaged = seed % 2 === 0
            const columns = randomColumns(seed, 120, damaged)
            for (const pitch of ['C', 'D'] satisfies Pitch[]) {
                //track 3 has no note at all; the last selection is one past the song's end
                for (let track = 0; track <= 3; track++) {
                    for (let selected = 0; selected <= columns.length; selected++) {
                        const expected = fullWalk(columns, selected, track, FAKE_KEYBOARD, pitch)
                        const actual = boundedWalk(columns, selected, track, FAKE_KEYBOARD, pitch)
                        expect([...actual].sort(), `seed ${seed}, track ${track}, column ${selected}`)
                            .toEqual([...expected].sort())
                        compared++
                    }
                }
            }
        }
        expect(compared).toBe(40 * 2 * 4 * 121)
    })

    it('asks only the nearest earlier note of a number, as the full walk does', () => {
        //a damaged song: the far note of number 5 would reach column 10, but the nearer one at
        //column 8 is the one the walk asks, and it has ended - so 5 is not held. A walk that
        //skipped `seen` would hold it.
        const columns = Array.from({length: 12}, () => new NoteColumn())
        columns[2].addNote(0, 5, 20)
        columns[8].addNote(0, 5, 1)
        expect(fullWalk(columns, 10, 0, FAKE_KEYBOARD, 'C')).toEqual(new Set())
        expect(boundedWalk(columns, 10, 0, FAKE_KEYBOARD, 'C')).toEqual(new Set())
        //...and a column past every span holds nothing, a span start more than one column long
        //marks its own column, a span covering the selection marks it
        expect(boundedWalk(columns, 11, 0, FAKE_KEYBOARD, 'C')).toEqual(new Set())
        expect(boundedWalk(columns, 2, 0, FAKE_KEYBOARD, 'C')).toEqual(new Set([5]))
        expect(boundedWalk(columns, 7, 0, FAKE_KEYBOARD, 'C')).toEqual(new Set([5]))
    })

    it('counts only the track\'s own spans, and ignores NaN in the maximum', () => {
        const columns = Array.from({length: 4}, () => new NoteColumn())
        columns[0].addNote(0, 1, 3)
        columns[1].addNote(1, 1, 40)
        columns[2].addNote(0, 2, Number.NaN)
        columns[3].addNote(2, 9, -1)
        expect(longestSpansByTrack(columns)).toEqual(new Map([[0, 3], [1, 40]]))
    })

    it('reads no more columns than the longest span, wherever the selection is in a long song', () => {
        const length = 6000
        const columns = Array.from({length}, () => new NoteColumn())
        //a sparse long song: short notes everywhere, one 24-column note on track 0, and a 300-column
        //one on track 1 that must not widen track 0's walk
        for (let c = 0; c < length; c += 3) columns[c].addNote(0, c % 10, 1 + (c % 4))
        columns[2000].addNote(0, 4, 24)
        columns[4000].addNote(1, 4, 300)
        const longest = longestSpansByTrack(columns)
        expect(longest.get(0)).toBe(24)
        for (const selected of [0, 1, 23, 24, 2010, 2023, 2024, 2500, 4100, 5999]) {
            const read = new Set<number>()
            const counted = new Proxy(columns, {
                get(target, key, receiver) {
                    if (typeof key === 'string' && /^\d+$/.test(key)) read.add(Number(key))
                    return Reflect.get(target, key, receiver)
                },
            })
            const held = new Set<number>()
            collectHeldButtons(
                {columns: counted, selected, track: 0, longestSpan: 24, keyboard: FAKE_KEYBOARD, pitch: 'C'},
                held,
                new Set()
            )
            //the selected column and the 23 before it, at most
            expect(read.size, `column ${selected}`).toBeLessThanOrEqual(24)
            for (const index of read) expect(index).toBeGreaterThan(selected - 24)
            expect(held).toEqual(fullWalk(columns, selected, 0, FAKE_KEYBOARD, 'C'))
        }
    })
})

describe('the answer keeps its identity while it keeps its members', () => {
    const NONE: ReadonlySet<number> = new Set()

    it('hands back the previous Set for the same members and the constant for none', () => {
        const memo = new NumberSetMemo(NONE)
        memo.start()
        expect(memo.finish()).toBe(NONE)
        memo.start().add(3).add(4)
        const first = memo.finish()
        expect([...first]).toEqual([3, 4])
        //the same members in another order are the same answer
        memo.start().add(4).add(3)
        expect(memo.finish()).toBe(first)
        //one more, one fewer, one other: a new Set each, never the working set itself
        memo.start().add(3).add(4).add(5)
        const second = memo.finish()
        expect(second).not.toBe(first)
        expect([...second].sort()).toEqual([3, 4, 5])
        memo.start().add(3)
        const third = memo.finish()
        expect([...third]).toEqual([3])
        memo.start().add(6)
        expect([...memo.finish()]).toEqual([6])
        //a read's working set is emptied by the next one, and what was handed out is untouched
        expect([...third]).toEqual([3])
        memo.start()
        expect(memo.finish()).toBe(NONE)
        expect(memo.none()).toBe(NONE)
    })

    it('makes an unchanged held answer the same object across reads', () => {
        const reader = new HeldButtonsReader(NONE)
        const columns = Array.from({length: 40}, () => new NoteColumn())
        columns[5].addNote(0, 1, 20)
        const at = (selected: number) =>
            reader.read({columns, selected, track: 0, longestSpan: 20, keyboard: FAKE_KEYBOARD, pitch: 'C'})
        const held = at(5)
        expect([...held]).toEqual([1])
        for (let selected = 6; selected < 25; selected++) expect(at(selected)).toBe(held)
        for (let selected = 25; selected < 40; selected++) expect(at(selected)).toBe(NONE)
        expect(at(0)).toBe(NONE)
        expect(reader.none()).toBe(NONE)
    })
})

const INSTRUMENT = INSTRUMENTS[0]
const NOTES = INSTRUMENTS_DATA[INSTRUMENT as keyof typeof INSTRUMENTS_DATA].notes
/** Real Note Numbers of the instrument, so the moves and pastes below treat them as notes. */
const number = (k: number) => NOTES[k % NOTES.length].sounding

describe('the page\'s chain over a live song', () => {
    const EMPTY: ReadonlySet<number> = new Set()
    let probe: ReturnType<typeof heldButtonsProbe> | null = null

    afterEach(() => {
        probe?.dispose()
        probe = null
    })

    function makeSong(name = 'held'): ComposedSong {
        const song = new ComposedSong(name, [INSTRUMENT, INSTRUMENT, INSTRUMENT])
        song.attachHistory()
        return song
    }

    function open(song: ComposedSong) {
        probe = heldButtonsProbe(song, FAKE_KEYBOARD, 'C', EMPTY)
        return probe
    }

    /** The probe agrees with a fresh computation and with the full walk, at every column and track. */
    function expectExact(current: ReturnType<typeof heldButtonsProbe>, label: string) {
        const song = current.song
        expect(current.longest, label).toEqual(longestSpansByTrack(song.columns))
        const selectedBefore = song.selected
        for (let layer = 0; layer < 3; layer++) {
            current.layer = layer
            for (let selected = 0; selected < song.columns.length; selected++) {
                song.selected = selected
                const expected = fullWalk(song.columns, selected, layer, FAKE_KEYBOARD, 'C')
                expect([...current.held].sort(), `${label}: track ${layer}, column ${selected}`)
                    .toEqual([...expected].sort())
            }
        }
        current.layer = 0
        song.selected = selectedBefore
    }

    it('follows every kind of edit, and no column advance recomputes the bound', async () => {
        const song = makeSong()
        const current = open(song)
        expectExact(current, 'empty song')

        song.addNoteAt(10, 0, number(2))
        song.setNoteSpan(10, 0, number(2), 30)
        expect(current.longest.get(0)).toBe(30)
        expectExact(current, 'a span lengthened')

        song.setNoteSpan(10, 0, number(2), 5)
        expect(current.longest.get(0)).toBe(5)
        expectExact(current, 'a span shortened')

        song.addNoteAt(50, 1, number(4), 12)
        song.addNoteAt(52, 1, number(5), 3)
        expect(current.longest.get(1)).toBe(12)
        expectExact(current, 'notes added')

        song.removeNoteAt(50, 1, number(4))
        expect(current.longest.get(1)).toBe(3)
        expectExact(current, 'a note removed')

        song.moveNotesBy([10], 1, 0)
        expectExact(current, 'notes moved')

        //a copy of the column holding the 5-column note, pasted with a longer span over column 70
        const copied = song.copyColumns([10], 0)
        copied[0].notes.forEach(note => (note.span = 25))
        song.selected = 70
        await song.pasteColumns(copied, false)
        expect(current.longest.get(0)).toBe(25)
        expectExact(current, 'columns pasted')

        song.undo()
        expect(current.longest.get(0)).toBe(5)
        expectExact(current, 'the paste undone')
        song.redo()
        expect(current.longest.get(0)).toBe(25)
        expectExact(current, 'the paste redone')

        song.addColumns(4, 72)
        expect(current.longest.get(0)).toBe(29)
        expectExact(current, 'columns inserted inside a span')
        song.removeColumns(6, 74)
        expectExact(current, 'columns removed under a span')

        song.eraseColumns([70], 0)
        expect(current.longest.get(0)).toBe(5)
        expectExact(current, 'a column erased')

        song.moveTrack(0, 1)
        expect(current.longest.get(1)).toBe(5)
        expectExact(current, 'a track moved')

        song.setInstrument(2, new InstrumentData({name: INSTRUMENTS[1] ?? INSTRUMENT}))
        expectExact(current, 'an instrument changed')

        song.changeBasepoint('song', 'D')
        expectExact(current, 'the Basepoint changed')

        song.mergeTrackInto(1, 0)
        expectExact(current, 'a track merged')

        await song.removeInstrument(0)
        expectExact(current, 'a track removed')

        song.deleteColumns([0, 1, 2])
        expectExact(current, 'columns deleted')

        //a song install replaces `song`, which the derived reads as well as its columns
        const loaded = makeSong('loaded')
        loaded.addNoteAt(3, 2, number(1), 40)
        current.song = loaded
        expect(current.longest.get(2)).toBe(40)
        expectExact(current, 'another song loaded')

        //...and a whole pass over the song's columns moves the selection only: the bound is read,
        //never recomputed
        const runs = current.longestRuns
        for (let selected = 0; selected < loaded.columns.length; selected++) {
            loaded.selected = selected
            void current.held
        }
        expect(current.longestRuns).toBe(runs)
    })

    it('hands back one object while the held buttons stay the same, and the constant for none', () => {
        const song = makeSong()
        song.addNoteAt(10, 0, number(2), 20)
        const current = open(song)
        song.selected = 3
        expect(current.held).toBe(EMPTY)
        song.selected = 10
        const held = current.held
        expect(held.size).toBe(1)
        for (let selected = 11; selected < 30; selected++) {
            song.selected = selected
            expect(current.held).toBe(held)
        }
        song.selected = 30
        expect(current.held).toBe(EMPTY)
    })

    it('reads neither the song nor the bound while the marks are cleared', () => {
        const song = makeSong()
        song.addNoteAt(10, 0, number(2), 20)
        const current = open(song)
        song.selected = 12
        expect(current.held.size).toBe(1)
        current.cleared = true
        expect(current.held).toBe(EMPTY)
        const runs = current.longestRuns
        song.setNoteSpan(10, 0, number(2), 40)
        for (let selected = 0; selected < 60; selected++) {
            song.selected = selected
            expect(current.held).toBe(EMPTY)
        }
        expect(current.longestRuns).toBe(runs)
        //lifting the gate reads the edited song at once
        current.cleared = false
        song.selected = 45
        expect(current.held.size).toBe(1)
        expect(current.longest.get(0)).toBe(40)
    })
})

describe('Composer.svelte reads its held buttons through that chain', () => {
    const COMPOSER = readFileSync('src/lib/components/pages/Composer/Composer.svelte', 'utf8')
    /** The code from `const name = ` to the end of its statement, comments stripped. */
    function statement(name: string, end: string): string {
        const from = COMPOSER.indexOf(`const ${name} = `)
        expect(from, name).toBeGreaterThan(-1)
        return COMPOSER.slice(from, COMPOSER.indexOf(end, from)).replace(/\/\/.*$/gm, '')
    }

    it('keeps the bound as a derived of the song\'s columns alone', () => {
        expect(statement('longestSpanByTrack', ';\n')).toBe(
            'const longestSpanByTrack = $derived(longestSpansByTrack(song.columns))'
        )
    })

    it('walks through the reader, bounded by the current layer\'s longest span', () => {
        const held = statement('heldButtons', '\n  });\n')
        expect(held).toContain('if (noteStatesCleared) return NO_HELD_BUTTONS;')
        expect(held).toContain('return heldButtonsReader.read({')
        expect(held).toContain('longestSpan: longestSpanByTrack.get(layer) ?? 0,')
        expect(held).toContain('track: layer,')
        expect(held).toContain('selected: song.selected,')
        expect(held).toContain('pitch: song.instruments[layer]?.pitch || song.pitch,')
        //no walk of its own is left in the page
        expect(held).not.toContain('for (')
        expect(COMPOSER).toContain('const heldButtonsReader = new HeldButtonsReader(NO_HELD_BUTTONS);')
    })
})
