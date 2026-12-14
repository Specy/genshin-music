// TRACK COLOUR (CONTEXT.md, ADR-0031): the number a Track stores, and how it travels. It is left out
// of a file at colour 1 so that songs without colours keep their bytes, it is read back as colour 1
// when it is missing or not a number this version accepts, and a number past this version's palette
// is kept as it was stored and only DRAWN wrapped, so a song written by a later version is not
// rewritten into these six by being opened and saved here. It is a field of the Track, like its Note
// icon: swaps, copies, reorders and merges carry it, and a new Track starts on colour 1.
import {describe, expect, it} from 'vite-plus/test'
import {ComposedSong, INSTRUMENTS, InstrumentData, RecordedSong, VsrgSong} from './imports'
import {decodeMidiMetadata, encodeMidiMetadata} from '$core/Songs/midiMetadata'
import {
    DEFAULT_TRACK_COLOR,
    TRACK_COLOR_COUNT,
    TRACK_COLOR_STORED_MAX,
    drawnTrackColor,
    normalizeTrackColor,
} from '$core/Songs/trackColor'

const OTHER_INSTRUMENT = INSTRUMENTS[1] ?? INSTRUMENTS[0]

describe('the stored number', () => {
    it('is colour 1 for a new track, and a file at colour 1 has no field for it', () => {
        const data = new InstrumentData()
        expect(data.color).toBe(DEFAULT_TRACK_COLOR)
        expect(data.serialize()).not.toHaveProperty('color')
        expect(new InstrumentData({color: 1}).serialize()).not.toHaveProperty('color')
    })

    it('serializes a song with no colours to the very bytes it had', () => {
        //what the file held before the field existed, read back and written again
        const song = new ComposedSong('no colours', [INSTRUMENTS[0], OTHER_INSTRUMENT])
        const saved = song.serialize()
        expect(JSON.stringify(saved)).not.toContain('"color"')
        const again = ComposedSong.deserialize(JSON.parse(JSON.stringify(saved))).serialize()
        expect(JSON.stringify(again.tracks)).toBe(JSON.stringify(saved.tracks))
    })

    it('round-trips every colour of the palette', () => {
        for (let color = 1; color <= TRACK_COLOR_COUNT; color++) {
            const saved = new InstrumentData({color}).serialize()
            if (color === 1) expect(saved).not.toHaveProperty('color')
            else expect(saved.color).toBe(color)
            expect(InstrumentData.deserialize(saved).color).toBe(color)
        }
    })

    it.each([
        [0, 1],
        [-2, 1],
        [2.5, 1],
        [TRACK_COLOR_STORED_MAX + 1, 1],
        [NaN, 1],
        [Infinity, 1],
        [null, 1],
        ['3', 1],
        [undefined, 1],
        [TRACK_COLOR_STORED_MAX, TRACK_COLOR_STORED_MAX],
    ])('reads %s as %s, from a file, a constructor and set()', (color, expected) => {
        const saved = {...new InstrumentData().serialize(), color}
        expect(InstrumentData.deserialize(saved as never).color).toBe(expected)
        expect(new InstrumentData({color: color as number}).color).toBe(expected)
        expect(new InstrumentData().set({color: color as number}).color).toBe(expected)
    })

    it('keeps a number past this palette as stored, and draws it wrapped', () => {
        const read = InstrumentData.deserialize({...new InstrumentData().serialize(), color: 9})
        expect(read.color).toBe(9)
        expect(drawnTrackColor(read.color)).toBe(3)
        expect(read.serialize().color).toBe(9)
        expect(read.clone().color).toBe(9)
    })

    it('draws every stored number as one of the palette', () => {
        expect(normalizeTrackColor(7)).toBe(7)
        for (let color = 1; color <= TRACK_COLOR_STORED_MAX; color++) {
            const drawn = drawnTrackColor(color)
            expect(drawn).toBeGreaterThanOrEqual(1)
            expect(drawn).toBeLessThanOrEqual(TRACK_COLOR_COUNT)
            expect(drawn).toBe(((color - 1) % TRACK_COLOR_COUNT) + 1)
        }
        expect(drawnTrackColor(0)).toBe(1)
    })

    it('does not touch set() when the change does not name it', () => {
        expect(new InstrumentData({color: 4}).set({volume: 50}).color).toBe(4)
    })
})

describe('a track keeps its colour', () => {
    function colouredSong() {
        const song = new ComposedSong('coloured', [INSTRUMENTS[0], OTHER_INSTRUMENT, INSTRUMENTS[0]])
        song.instruments = song.instruments.map((instrument, i) => instrument.clone().set({color: [2, 5, 9][i]}))
        return song
    }

    it('through saving, a copy, a conversion to a recorded song and back, and the MIDI metadata', () => {
        const song = colouredSong()
        const colors = [2, 5, 9]
        expect(ComposedSong.deserialize(song.serialize()).instruments.map(i => i.color)).toEqual(colors)
        expect(song.clone().instruments.map(i => i.color)).toEqual(colors)

        const recorded = song.toRecordedSong(0)
        expect(recorded.instruments.map(i => i.color)).toEqual(colors)
        expect(RecordedSong.deserialize(recorded.serialize()).instruments.map(i => i.color)).toEqual(colors)
        expect(recorded.clone().instruments.map(i => i.color)).toEqual(colors)
        expect(recorded.toComposedSong().instruments.map(i => i.color)).toEqual(colors)

        const text = encodeMidiMetadata({instruments: song.instruments, pitch: 'C', reverb: false})
        expect(decodeMidiMetadata([{type: 'text', text}])?.instruments.map(i => i.color)).toEqual(colors)
    })

    it('through a chart track saved and read back', () => {
        const vsrg = new VsrgSong('coloured chart')
        vsrg.addTrack(INSTRUMENTS[0])
        vsrg.tracks[0].instrument.set({color: 6})
        expect(VsrgSong.deserialize(vsrg.serialize()).tracks[0].instrument.color).toBe(6)
    })

    it('through an instrument swap, in the class and in the song', () => {
        const data = new InstrumentData({name: INSTRUMENTS[0], color: 4})
        expect(data.withInstrument(OTHER_INSTRUMENT).color).toBe(4)

        const song = colouredSong()
        song.setInstrument(0, song.instruments[0].clone().set({name: OTHER_INSTRUMENT}))
        expect(song.instruments[0].name).toBe(OTHER_INSTRUMENT)
        expect(song.instruments[0].color).toBe(2)
    })

    it('through a reorder, which moves the colour with its track', () => {
        const song = colouredSong()
        song.moveTrack(0, 2)
        expect(song.instruments.map(i => i.color)).toEqual([5, 9, 2])
    })

    it('through a merge, where the track merged into keeps its own colour', () => {
        const song = colouredSong()
        song.mergeTrackInto(1, 0)
        expect(song.instruments.map(i => i.color)).toEqual([2, 9])
        const other = colouredSong()
        other.mergeTrackInto(0, 1)
        expect(other.instruments.map(i => i.color)).toEqual([5, 9])
    })

    it('but a new track starts on colour 1, whatever its position', () => {
        const song = colouredSong()
        song.addInstrument(INSTRUMENTS[0])
        song.addInstrument(INSTRUMENTS[0])
        expect(song.instruments.map(i => i.color)).toEqual([2, 5, 9, 1, 1])
        const recorded = song.toRecordedSong(0)
        recorded.addInstrument(INSTRUMENTS[0])
        expect(recorded.instruments.at(-1)!.color).toBe(1)
    })
})

describe('picking a colour', () => {
    it('is one Undo Step, through the path a Note icon pick takes, and undo and redo restore it', () => {
        const song = new ComposedSong('pick', [INSTRUMENTS[0], OTHER_INSTRUMENT])
        const history = song.attachHistory()
        const before = song.instruments[1]
        //what InstrumentSettingsPopup's onChange hands the composer: a copy with the one change
        song.setInstrument(1, before.clone().set({color: 3}))
        expect(song.instruments[1].color).toBe(3)
        expect(before.color).toBe(1)
        song.undo()
        expect(song.instruments[1].color).toBe(1)
        expect(history.canUndo).toBe(false)
        song.redo()
        expect(song.instruments[1].color).toBe(3)
    })
})
