// Export a ComposedSong to MIDI, read it back, and check you get the same song. The brief was
// "emphasis on how the timing is and notes played", so that is what these assert: column
// positions, and per-column (trackIndex, id, span).
//
// Everything here goes through REAL serialization — midi.toArray() and re-parse — because the
// defects this suite pins only appear once times have been through midi's tick grid. Nothing
// is asserted against a golden blob; the oracle is the source song.
//
// bpm 220 is the app default and the important case: 60000/220 = 272.727..., and every timing
// bug found in this pipeline was invisible at the integer-ms tempos (120, 240) and only bit
// where the column length is fractional.
import {describe, expect, it} from 'vite-plus/test'
import {CANONICAL_NOTE_IDS, INSTRUMENTS, INSTRUMENTS_DATA, PITCHES, TEMPO_CHANGERS} from './imports'
import {ComposedSong} from '../src/lib/core/Songs/ComposedSong.svelte'
import {NoteColumn} from '../src/lib/core/Songs/SongClasses'
import {Midi} from '../src/lib/core/Songs/midiConstructor'
import {
    basepointOffset,
    getNoteIdTable,
    getSoundingTable,
    isAccidentalMidi,
    numberToButton,
    registerShift,
} from '../src/lib/core/Songs/noteIds'
import type {Pitch} from '../src/lib/core/legacyConfig'
import {
    importMidiTracks,
    suggestOffset,
    type MidiImportLayer,
    type MidiOffsetSuggestionGroup,
    type MidiImportTrack,
} from '../src/lib/core/Songs/midiImport'
import {buildMidiTrackRoster} from '../src/lib/components/pages/Composer/MidiParser/midiTrackRoster'

const TEMPOS = [60, 120, 220, 400]

/**
 * A layer roster for the importer: every layer on the default instrument, holding where the case
 * says so. Capability is stated rather than read off the roster because neither shipped game is
 * guaranteed to ship a sustaining instrument (genshin ships none), and span layout has to be
 * exercised in both.
 */
const layersOf = (sustains: readonly boolean[]): MidiImportLayer[] =>
    sustains.map(holds => ({name: INSTRUMENTS[0], pitch: '', sustains: holds}))

/** A song of `layout` columns; each entry is the notes in that column, `null` for an empty one. */
function buildSong(
    bpm: number,
    layout: (null | {id: number; span?: number; track?: number}[])[],
    tempoChangers: number[] = [],
    pitch: Pitch = 'C'
): ComposedSong {
    //a fresh ComposedSong has NO instruments, and toMidi() iterates them to build tracks — so
    //the song needs a layer for every trackIndex used or it exports nothing at all
    const highestTrack = Math.max(
        0,
        ...layout.flatMap(entry => (entry ?? []).map(n => n.track ?? 0))
    )
    const song = new ComposedSong(
        'roundtrip',
        new Array(highestTrack + 1).fill(INSTRUMENTS[0])
    )
    song.bpm = bpm
    song.pitch = pitch
    const columns = layout.map((entry, index) => {
        const column = new NoteColumn()
        column.tempoChanger = tempoChangers[index] ?? 0
        column.notes = (entry ?? []).map(n => ({
            trackIndex: n.track ?? 0,
            id: n.id,
            span: n.span ?? 1,
        }))
        return column
    })
    song.initColumnsForConstruction(columns)
    return song
}

/**
 * The tracks of a song's own exported bytes, ready to hand back to the importer.
 *
 * Track selection and layer mapping are the importer screen's, not a shortcut: MidiParser drops
 * every noteless track, seeds each survivor's metadata from its ORIGINAL index, then builds a
 * compact file-order roster from the selected set.
 */
function exportedTracks(song: ComposedSong): {
    bpm: number
    tracks: MidiImportTrack[]
    layers: MidiImportLayer[]
} {
    const encoded = new Uint8Array(song.toMidi().toArray()).buffer as ArrayBuffer
    const midi = new Midi(encoded)
    const candidates = buildMidiTrackRoster(midi.tracks, song.instruments)
    return {
        bpm: Math.round((midi.header.tempos[0]?.bpm ?? 55) * 4) || 220,
        tracks: candidates.map(({track, localOffset, maxScaling}, layer) => ({
            notes: track.notes.map(n => ({midi: n.midi, time: n.time, duration: n.duration})),
            layer,
            localOffset,
            maxScaling,
        })),
        layers: candidates.map(({instrument}) => ({
            name: instrument.name,
            pitch: instrument.pitch,
        })),
    }
}

/** The full trip: song -> midi -> bytes -> midi -> columns, exactly as the app does it. */
function roundTrip(song: ComposedSong, layerSustains: boolean[] = [true, true, true]) {
    const {bpm, tracks, layers} = exportedTracks(song)
    return {
        bpm,
        ...importMidiTracks(tracks, {
            bpm,
            offset: 0,
            includeAccidentals: true,
            //re-imported at the Basepoint the export carries, which is what MidiParser does with
            //our own files (the key signature and our metadata both say it). The importer takes
            //that Basepoint off before snapping and puts it back after, so the comparison below
            //is against the source song's own numbers at ANY Basepoint, not a shifted copy.
            pitch: song.pitch,
            layers: layers.map((layer, index) => ({
                ...layer,
                sustains: layerSustains[index] ?? true,
            })),
        }),
    }
}

/** Column index -> sorted "id:span" list, skipping empties, for readable comparisons. */
function shape(columns: {notes: {trackIndex: number; id: number; span: number}[]}[]) {
    const out: Record<number, string[]> = {}
    columns.forEach((column, index) => {
        if (column.notes.length === 0) return
        out[index] = column.notes.map(n => `${n.trackIndex}:${n.id}:${n.span}`).sort()
    })
    return out
}

describe('midi round trip', () => {
    it('round-trips the tempo itself', () => {
        for (const bpm of TEMPOS) {
            const song = buildSong(bpm, [[{id: 60}]])
            expect(roundTrip(song).bpm, `bpm ${bpm}`).toBe(bpm)
        }
    })

    it('brings taps back as taps, not sustains', () => {
        //the defect this whole change exists for: taps were exported as a hard-coded 1 second,
        //which at bpm 220 re-imported as span 4 (and span 2 at 120, span 7 at 400)
        for (const bpm of TEMPOS) {
            const song = buildSong(bpm, [[{id: 60}], [{id: 62}], [{id: 64}]])
            const result = roundTrip(song)
            for (const column of result.columns) {
                for (const note of column.notes) {
                    expect(note.span, `bpm ${bpm}: tap came back as span ${note.span}`).toBe(1)
                }
            }
        }
    })

    it('preserves the spacing between notes', () => {
        //the compression bug: gaps were sized with Math.floor over whole-ms times, so at any
        //tempo whose column length is fractional an exact multi-column gap lost a column and
        //the song came back playing too fast
        for (const bpm of TEMPOS) {
            for (const gap of [1, 2, 3, 4]) {
                const layout: (null | {id: number}[])[] = []
                for (let i = 0; i < 8; i++) {
                    layout.push([{id: 60}])
                    for (let g = 1; g < gap; g++) layout.push(null)
                }
                const song = buildSong(bpm, layout)
                const positions = Object.keys(shape(roundTrip(song).columns)).map(Number)
                const expected = Array.from({length: 8}, (_, i) => i * gap)
                expect(positions, `bpm ${bpm}, gap ${gap}`).toEqual(expected)
            }
        }
    })

    it('preserves notes, chords and layers', () => {
        const song = buildSong(220, [
            [{id: 60, track: 0}, {id: 64, track: 0}, {id: 67, track: 0}],
            null,
            [{id: 62, track: 1}],
            [{id: 65, track: 0}, {id: 69, track: 2}],
        ])
        const result = roundTrip(song)
        expect(shape(result.columns)).toEqual({
            0: ['0:60:1', '0:64:1', '0:67:1'],
            2: ['1:62:1'],
            3: ['0:65:1', '2:69:1'],
        })
    })

    it('compacts a song whose middle layer is silent into the selected-track roster', () => {
        //toMidi writes one track per layer, silent layers included. The importer reads metadata
        //using those original indexes, then removes the silent track from the generated roster.
        const song = buildSong(220, [
            [{id: 60, track: 0}],
            null,
            [{id: 67, track: 2}],
        ])
        expect(song.instruments.length).toBe(3)
        expect(song.toMidi().tracks.length).toBe(3)
        const {tracks} = exportedTracks(song)
        expect(tracks.map(t => t.layer)).toEqual([0, 1])
        expect(shape(roundTrip(song).columns)).toEqual({0: ['0:60:1'], 2: ['1:67:1']})
    })

    it('keeps a sustain on a layer that can hold, at every tempo', () => {
        for (const bpm of TEMPOS) {
            const song = buildSong(bpm, [[{id: 60, span: 3}], null, null, [{id: 62}]])
            const result = roundTrip(song, [true])
            expect(shape(result.columns), `bpm ${bpm}`).toEqual({0: ['0:60:3'], 3: ['0:62:1']})
        }
    })

    it('drops the sustain when the layer cannot hold it', () => {
        //A: capability comes from instrument config; the composer already refuses to author a
        //hold on such a layer, so import was the only path producing unplayable spans
        const song = buildSong(220, [[{id: 60, span: 3}], null, null, [{id: 62}]])
        const result = roundTrip(song, [false])
        expect(shape(result.columns)).toEqual({0: ['0:60:1'], 3: ['0:62:1']})
    })

    it('gates each layer independently', () => {
        const song = buildSong(220, [[{id: 60, track: 0, span: 2}, {id: 67, track: 1, span: 2}], null])
        const result = roundTrip(song, [true, false])
        expect(shape(result.columns)).toEqual({0: ['0:60:2', '1:67:1']})
    })

    it('reconstructs sub-beat columns instead of stretching them to whole beats', () => {
        //tempo changers are consumed into ms on export and were never rebuilt, so a song of
        //1/4-length columns used to return uniform — i.e. four times too slow
        const song = buildSong(220, [[{id: 60}], [{id: 62}], [{id: 64}], [{id: 65}]], [2, 2, 2, 2])
        const result = roundTrip(song)
        expect(Object.keys(shape(result.columns)).map(Number)).toEqual([0, 1, 2, 3])
        //every column should be a quarter-length one, i.e. the timing is preserved, not just the count
        const durations = result.columns.map(c => c.tempoChanger)
        expect(durations.slice(0, 3)).toEqual([2, 2, 2])
    })

    it('does not drift over a long song', () => {
        //THE regression this suite exists to hold. The exporter used to accumulate ROUNDED
        //column lengths, gaining 0.273ms per column at bpm 220 — by column 63 that is a whole
        //1/8 of a beat, so every later note landed one column late and the song came back
        //peppered with sub-beat columns it never had. Short songs cannot see it: the earlier
        //spacing test tops out around column 28, and integer-ms tempos never drift at all.
        for (const bpm of [220, 333, 137, 999]) {
            const song = buildSong(bpm, Array.from({length: 200}, () => [{id: 60}]))
            const result = roundTrip(song)
            const occupied = result.columns
                .map((column, index) => (column.notes.length > 0 ? index : -1))
                .filter(index => index >= 0)
            expect(occupied, `bpm ${bpm} misplaced a note`).toEqual(
                Array.from({length: 200}, (_, i) => i)
            )
            expect(
                result.columns.filter(c => c.tempoChanger !== 0).length,
                `bpm ${bpm} invented sub-beat columns`
            ).toBe(0)
        }
    })

    it('keeps a tap inside a sub-beat column from swallowing the columns after it', () => {
        //a tap carries no duration of its own, so export substitutes one. Substituting a whole
        //BEAT overflows a 1/8 column and re-imports as a multi-column sustain on a layer that
        //can hold — the tap length has to respect the shortest column in the song.
        const song = buildSong(
            220,
            [[{id: 60}], [{id: 62}], [{id: 64}], [{id: 65}]],
            [3, 3, 3, 3]
        )
        const result = roundTrip(song, [true])
        for (const column of result.columns) {
            for (const note of column.notes) {
                expect(note.span, `tap in a 1/8 column came back as span ${note.span}`).toBe(1)
            }
        }
    })

    it('leaves a whole-column song using only whole columns', () => {
        //the gap filler is greedy over the changer table, so clean input must stay clean —
        //a uniform song must not come back peppered with sub-beat columns
        const song = buildSong(220, [[{id: 60}], [{id: 62}], null, [{id: 64}]])
        const result = roundTrip(song)
        expect(result.columns.every(c => c.tempoChanger === 0)).toBe(true)
    })

    it('reports the notes it could not place instead of silently dropping them', () => {
        const tracks: MidiImportTrack[] = [
            {
                //0 and 127 are outside every game's playable map
                notes: [
                    {midi: 0, time: 0, duration: 0.1},
                    {midi: 127, time: 1, duration: 0.1},
                    {midi: 60, time: 2, duration: 0.1},
                ],
                layer: 0,
                localOffset: null,
                maxScaling: 0,
            },
        ]
        const result = importMidiTracks(tracks, {
            bpm: 220,
            offset: 0,
            includeAccidentals: true,
            pitch: 'C',
            layers: layersOf([false]),
        })
        expect(result.totalNotes).toBe(3)
        expect(result.outOfRange).toBe(2)
        expect(result.perTrack[0].outOfRangeLower).toBe(1)
        expect(result.perTrack[0].outOfRangeUpper).toBe(1)
    })

    it('survives a bpm that midi cannot represent', () => {
        //the composer permits a bpm below midi's 3-byte tempo floor; export clamps rather than
        //writing a value that decodes as something else
        const song = buildSong(1, [[{id: 60}], null, [{id: 62}]])
        expect(() => roundTrip(song)).not.toThrow()
    })

    it('refuses to build columns from a nonsense bpm rather than hanging', () => {
        //the greedy fill walks a unit count derived from bpm; a zero or NaN bpm would make that
        //count non-finite and the loop would never terminate
        for (const bpm of [0, -10, NaN, Infinity]) {
            const result = importMidiTracks(
                [{notes: [{midi: 60, time: 0, duration: 1}], layer: 0, localOffset: null, maxScaling: 0}],
                {bpm, offset: 0, includeAccidentals: true, pitch: 'C', layers: layersOf([true])}
            )
            expect(result.columns, `bpm ${bpm}`).toEqual([])
        }
    })
})

/**
 * WHAT THE BASEPOINT DOES TO THIS PIPELINE, pinned because ADR-0007 moved BOTH halves of it and
 * they have to move together:
 *  - EXPORT is transposition-honest: `toMidi` writes the stored Note Numbers, which ARE the pitches
 *    the listener hears (the engine resolves a number to a button at the Basepoint and plays it at
 *    that Basepoint's rate), so a song at Basepoint D really does say D in a DAW;
 *  - IMPORT reads a file's numbers as the same thing — absolute sounding pitches — so it takes the
 *    layer's Basepoint OFF before snapping onto the grid (the nominal axis) and puts it back on
 *    after, through the layer's own instrument.
 * The two used to disagree: import treated every number as a grid nominal and lifted it a second
 * time, so our own non-C export came back shifted, with distinct notes colliding onto one row.
 */
describe('the Basepoint, on both sides of the pipeline', () => {
    const numbersOf = (columns: {notes: {id: number}[]}[]) =>
        columns.flatMap(column => column.notes.map(note => note.id)).sort((a, b) => a - b)

    it('re-imports our own export unchanged at every Basepoint', () => {
        for (const pitch of PITCHES as readonly Pitch[]) {
            //two notes the default instrument really voices at this Basepoint, so every case is a
            //song the composer could have authored: the same two buttons, carried by the Basepoint
            const carried = [60, 62].map(number => number + basepointOffset(pitch))
            const song = buildSong(220, [[{id: carried[0]}], null, [{id: carried[1]}]], [], pitch)
            expect(numbersOf(roundTrip(song).columns), pitch).toEqual(carried)
        }
    })

    /**
     * Pitched instruments moved by a register and by nothing else: every key sounds its nominal
     * moved by whole octaves. (A per-button flavored one - Vintage-Lyre - has no register; its
     * keys between the rows are pinned by the TUNED test below.)
     */
    const REGISTERED = INSTRUMENTS.filter((name: string) => registerShift(name) !== 0
        && INSTRUMENTS_DATA[name as keyof typeof INSTRUMENTS_DATA].notes.every(note => note.pitched)
        && getSoundingTable(name).every((sounding, button) =>
            sounding === getNoteIdTable(name)[button] + registerShift(name)))

    it.runIf(REGISTERED.length > 0)('re-imports our own export unchanged on a REGISTERED instrument, at every Basepoint', () => {
        //a register puts an instrument's pitches and the names of its keys octaves apart (Sky's
        //Guitar sounds C3-C5 on keys named C4-C6). The importer used to look a pitch up AS a key
        //name, so every pitch that is also one of its key names came back on THAT key, a register
        //away - half of any in-range file an octave low, merged into the notes really there
        for (const name of REGISTERED) {
            for (const pitch of PITCHES as readonly Pitch[]) {
                const carried = getSoundingTable(name).map(sounding => sounding + basepointOffset(pitch))
                const song = new ComposedSong('registered roundtrip', [name])
                song.bpm = 220
                song.pitch = pitch
                song.initColumnsForConstruction(carried.map(id => {
                    const column = new NoteColumn()
                    column.notes = [{trackIndex: 0, id, span: 1}]
                    return column
                }))
                const result = roundTrip(song)
                expect(numbersOf(result.columns), `${name} at ${pitch}`).toEqual([...carried].sort((a, b) => a - b))
                expect(result.merged).toBe(0)
            }
        }
    })

    /**
     * Instruments with a key that sounds BETWEEN the grid's rows (Genshin's Vintage-Lyre: Db, Eb, Ab,
     * Bb on the D, E, A, B rows). Chosen from config, so a game without one skips the test.
     */
    const TUNED = INSTRUMENTS.filter((name: string) =>
        getSoundingTable(name).some((sounding, button) =>
            INSTRUMENTS_DATA[name as keyof typeof INSTRUMENTS_DATA].notes[button]?.pitched !== false
            && isAccidentalMidi(sounding)))

    it.runIf(TUNED.length > 0)('lands a pitch between the rows on the key that sounds it, at every Basepoint', () => {
        //the snap picks a white row by distance alone, and on these instruments the key for an
        //accidental can sit on the row ABOVE: Eb (75) snapped down to the D row, whose key sounds
        //Db, so our own export came back a whole tone low - and so did a foreign file's Eb
        for (const name of TUNED) {
            for (const pitch of PITCHES as readonly Pitch[]) {
                const keys = getSoundingTable(name).map(sounding => sounding + basepointOffset(pitch))
                const result = importMidiTracks(
                    [{notes: keys.map((midi, index) => ({midi, time: index * 0.5, duration: 0.25})), layer: 0, localOffset: null, maxScaling: 0}],
                    {bpm: 120, offset: 0, includeAccidentals: false, pitch, layers: [{name, pitch: ''}]}
                )
                //every key comes back as itself, and none of them was an accidental to drop: a note
                //the layer's own instrument sounds exactly was not moved, so accidentals off keeps it
                expect(numbersOf(result.columns), `${name} at ${pitch}`).toEqual([...keys].sort((a, b) => a - b))
                expect(result.accidentals, `${name} at ${pitch}`).toBe(0)
            }
        }
    })

    it.runIf(TUNED.length > 0)('still snaps an accidental the tuned instrument has no key for', () => {
        //the exact-key rule is a lookup on the instrument, not a licence to keep every accidental
        const name = TUNED[0]
        const sounding = new Set(getSoundingTable(name))
        const missing = [...Array(128).keys()].find(n =>
            isAccidentalMidi(n) && !sounding.has(n)
            && n > Math.min(...sounding) && n < Math.max(...sounding))
        expect(missing).toBeDefined()
        const result = importMidiTracks(
            [{notes: [{midi: missing!, time: 0, duration: 0.25}], layer: 0, localOffset: null, maxScaling: 0}],
            {bpm: 120, offset: 0, includeAccidentals: true, pitch: 'C', layers: [{name, pitch: ''}]}
        )
        expect(result.accidentals).toBe(1)
        expect(numbersOf(result.columns)).not.toEqual([missing])
    })

    it('keeps two adjacent notes of a non-C song distinct instead of merging them', () => {
        //THE collision the double lift caused: at Db the buttons sounding E and F store 65 and 66,
        //and both used to snap to the nominal 65 and lift to 66 — one note absorbed by the other
        //(or dropped outright with accidentals off, since 66 read as an accidental).
        const song = buildSong(220, [[{id: 65}, {id: 66}]], [], 'Db')
        const result = roundTrip(song)
        expect(numbersOf(result.columns)).toEqual([65, 66])
        expect(result.merged).toBe(0)
        //and both are notes the layer can actually sound at that Basepoint
        for (const number of numbersOf(result.columns)) {
            expect(numberToButton(INSTRUMENTS[0], 'Db', number)).not.toBe(-1)
        }
    })

    it("honours a LAYER's own Basepoint, not just the song's", () => {
        //a track's override is part of what its numbers MEAN (ADR-0007 §4), so it has to be part
        //of what the trip through grid space takes off and puts back. The song below is the end
        //state the composer would leave after overriding layer 0 to D: the notes are already
        //carried, which is what setInstrument's rewrite does to them.
        //
        //The rows chosen are the ones that expose an import which ignores the override: carried,
        //they are accidentals in absolute space, so snapping them WITHOUT taking the override off
        //first pulls them onto a neighbouring row the track cannot voice at D.
        const rows = [...CANONICAL_NOTE_IDS]
            .sort((a, b) => a - b)
            .filter(id => isAccidentalMidi(id + basepointOffset('D')))
        expect(rows.length).toBeGreaterThanOrEqual(2)
        const carried = rows.slice(0, 2).map(id => id + basepointOffset('D'))
        const song = buildSong(220, [[{id: carried[0]}], null, [{id: carried[1]}]])
        song.instruments[0].pitch = 'D'
        const {bpm, tracks} = exportedTracks(song)
        const imported = numbersOf(importMidiTracks(tracks, {
            bpm,
            offset: 0,
            includeAccidentals: true,
            //the SONG stays at C; only the layer is at D, exactly as the metadata records it
            pitch: 'C',
            layers: [{name: INSTRUMENTS[0], pitch: 'D', sustains: true}],
        }).columns)
        expect(imported).toEqual(carried)
        for (const number of imported) expect(numberToButton(INSTRUMENTS[0], 'D', number)).not.toBe(-1)
    })

    it('snaps a foreign file onto the grid the Basepoint tunes, rather than transposing it', () => {
        //a file in C imported at Basepoint D: a note that Basepoint can voice keeps its own pitch,
        //and one it cannot snaps DOWN to the nearest it can, exactly as an accidental does at C.
        //What it must NOT do is shift the whole file UP by the Basepoint, which is what reading
        //its numbers as grid nominals did. Rows from the middle of the grid, so nothing falls off
        //the bottom once the Basepoint comes off.
        const grid = [...CANONICAL_NOTE_IDS].sort((a, b) => a - b)
        const source = [grid[3], grid[4]]
        const song = buildSong(220, [[{id: source[0]}], null, [{id: source[1]}]])
        const {tracks} = exportedTracks(song)
        const imported = numbersOf(importMidiTracks(tracks, {
            bpm: 220, offset: 0, includeAccidentals: true, pitch: 'D', layers: layersOf([true]),
        }).columns)
        expect(imported.length).toBe(2)
        imported.forEach((number, index) => {
            expect(source[index] - number).toBeGreaterThanOrEqual(0)
            expect(source[index] - number).toBeLessThanOrEqual(1)
            expect(numberToButton(INSTRUMENTS[0], 'D', number)).not.toBe(-1)
        })
    })
})

// The transposition search — the automation adapted from the Python lyre player's
// find_best_shift. Scored two ways on purpose: accidentals (a note snapped to a neighbouring
// key, i.e. audibly wrong) and stranded notes (no sound at all).
describe('suggestOffset', () => {
    const instrumentName = INSTRUMENTS[0]
    const playable = getNoteIdTable(instrumentName)
    const group = (
        midis: readonly number[],
        overrides: Partial<Omit<MidiOffsetSuggestionGroup, 'notes'>> = {}
    ): MidiOffsetSuggestionGroup => ({
        notes: midis.map(midi => ({midi})),
        instrumentName,
        pitch: 'C',
        localOffset: null,
        maxScaling: 0,
        ...overrides,
    })
    const at = (midis: number[]) => suggestOffset([group(midis)])

    it('leaves an already-diatonic song where it is', () => {
        //the round-trip guarantee: running this over the app's own export must never move it
        const inRange = [...playable].sort((a, b) => a - b)
        expect(at(inRange).offset).toBe(0)
        expect(at(inRange).accidentals).toBe(0)
        expect(at(inRange).stranded).toBe(0)
    })

    it('finds the shift that makes a transposed song diatonic again', () => {
        //take a clean C-major run, push it up a semitone, and it should be pushed back
        const inRange = [...playable].sort((a, b) => a - b).slice(0, 12)
        const sharped = inRange.map(m => m + 1)
        const suggestion = at(sharped)
        expect(suggestion.offset).toBe(1)
        expect(suggestion.accidentals).toBe(0)
    })

    it('beats leaving the offset alone on a song in a distant key', () => {
        //F# major against a C-major instrument is the worst case: 6 sharps
        const fSharpMajor = [66, 68, 70, 71, 73, 75, 77, 78]
        const suggestion = at(fSharpMajor)
        expect(suggestion.accidentals).toBe(0)
        expect(suggestion.offset).not.toBe(0)
    })

    it('pulls an out-of-range song back into the instrument by octaves', () => {
        //two octaves above anything the instrument has: every note is silent at offset 0
        const tooHigh = [...playable].sort((a, b) => a - b).slice(0, 6).map(m => m + 24)
        const suggestion = at(tooHigh)
        expect(suggestion.stranded).toBe(0)
        expect(suggestion.offset % 12).toBe(0)
    })

    it('reports a cost rather than pretending an impossible song fits', () => {
        //a chromatic run cannot be made diatonic by any shift; the count is what the user
        //needs to see, and it must be honest
        const chromatic = Array.from({length: 12}, (_, i) => 60 + i)
        expect(at(chromatic).accidentals).toBeGreaterThan(0)
    })

    it('handles an empty selection without proposing a shift', () => {
        expect(at([])).toEqual({offset: 0, accidentals: 0, stranded: 0})
    })

    it('scores each track against its own instrument and effective Basepoint', () => {
        const otherInstrument = INSTRUMENTS.find(name =>
            name !== instrumentName &&
            getSoundingTable(name).every(
                (number, button) => number === getNoteIdTable(name)[button]
            )
        ) ?? instrumentName
        const otherPitch: Pitch = 'D'
        const firstNumbers = getSoundingTable(instrumentName).slice(0, 3)
        const secondNumbers = getSoundingTable(otherInstrument)
            .slice(0, 3)
            .map(number => number + basepointOffset(otherPitch))

        const suggestion = suggestOffset([
            group(firstNumbers),
            group(secondNumbers, {instrumentName: otherInstrument, pitch: otherPitch}),
        ])

        expect(suggestion).toEqual({offset: 0, accidentals: 0, stranded: 0})
    })

    it('does not let a fixed local offset steer the global suggestion', () => {
        const clean = [...playable].sort((a, b) => a - b).slice(0, 12)
        const globallyShifted = clean.map(number => number + 1)
        const globalOnly = suggestOffset([group(globallyShifted)])
        expect(globalOnly.offset).toBe(1)

        // Repetition gives this track overwhelming weight under the old flat search. Its local
        // offset fixes its conversion, so every global candidate must see the same added cost.
        const fixed = Array.from({length: 20}, () => clean).flat()
        const fixedGroup = group(fixed, {localOffset: 0})
        const fixedOnly = suggestOffset([fixedGroup])
        const withFixedTrack = suggestOffset([
            group(globallyShifted),
            fixedGroup,
        ])

        expect(withFixedTrack.offset).toBe(globalOnly.offset)
        expect(withFixedTrack.accidentals)
            .toBe(globalOnly.accidentals + fixedOnly.accidentals)
        expect(withFixedTrack.stranded).toBe(globalOnly.stranded + fixedOnly.stranded)
    })
})

// `startMs`: where column 0 sits on the file's clock. Only the import of our own exports passes it
// (they put column 0 at MIDI_EXPORT_START_MS); a foreign file's lead-in stays dropped.
describe('the rest before the first note', () => {
    const at = (...seconds: number[]): MidiImportTrack[] => [{
        notes: seconds.map(time => ({midi: 60, time, duration: 0.25})),
        layer: 0,
        localOffset: null,
        maxScaling: 0,
    }]
    const noteColumns = (columns: {notes: unknown[]}[]) =>
        columns.flatMap((column, index) => (column.notes.length > 0 ? [index] : []))
    const options = {bpm: 120, offset: 0, includeAccidentals: true, pitch: 'C' as Pitch, layers: layersOf([false])}

    it('is dropped when the caller does not say where column 0 is', () => {
        expect(noteColumns(importMidiTracks(at(1.1, 1.6), options).columns)).toEqual([0, 1])
    })

    it('is kept as empty columns from `startMs`', () => {
        //two beats of rest at bpm 120, then the notes a beat apart
        const result = importMidiTracks(at(1.1, 1.6), {...options, startMs: 100})
        expect(noteColumns(result.columns)).toEqual([2, 3])
        expect(result.columns.slice(0, 2).every(column => column.notes.length === 0)).toBe(true)
    })

    const quarter = TEMPO_CHANGERS.findIndex(t => t.changer === 0.25)

    it.runIf(quarter !== -1)('fills a sub-beat rest with the largest columns that fit, like any other gap', () => {
        //a quarter beat of rest: one column of the changer a quarter beat long
        const result = importMidiTracks(at(0.225, 0.725), {...options, startMs: 100})
        expect(noteColumns(result.columns)).toEqual([1, 2])
        expect(result.columns[0].tempoChanger).toBe(quarter)
    })

    it('moves column 0 back to a note that comes before `startMs`, never ahead of it', () => {
        expect(noteColumns(importMidiTracks(at(0.1, 0.6), {...options, startMs: 600}).columns)).toEqual([0, 1])
    })

    it('measures a hold from the same start, so its span is unchanged', () => {
        const held: MidiImportTrack[] = [{notes: [{midi: 60, time: 1.1, duration: 1}], layer: 0, localOffset: null, maxScaling: 0}]
        const result = importMidiTracks(held, {...options, layers: layersOf([true]), startMs: 100})
        expect(result.columns[2].notes[0]?.span).toBe(2)
    })
})
