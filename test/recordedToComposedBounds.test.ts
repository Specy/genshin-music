import vm from 'node:vm'
import {describe, expect, it} from 'vite-plus/test'
import {
    ComposedSong,
    ComposerSettings,
    INSTRUMENTS,
    MAX_CONVERTED_COLUMNS,
    MAX_SONG_BPM,
    PlayerSettings,
    RecordedNote,
    RecordedSong,
    songService,
    VsrgComposerSettings,
} from './imports'

// An oldest-format song (no `data`, the shape of test-songs/old-format-composed.json) is read by
// RecordedSong.fromOldFormat; a composed one then goes through toComposedSong, which cuts the gaps
// between notes into columns of a beat, a half, a quarter and an eighth of one, each rounded down
// to whole ms. A bpm of 0, a negative one or a huge one used to make that layout loop for ever: a
// stored song like that froze the tab that opened it, and the backup download, which parses every
// song. A note months in, or held for months, did the same at any bpm: the conversion lays out a
// column for every beat of silence, so it now stops at MAX_CONVERTED_COLUMNS.

/** Runs `run`, failing if it has not returned within `ms`; a synchronous loop is cut off, not waited on. */
function withinMs<T>(ms: number, run: () => T): T {
    // vm's timeout terminates whatever JavaScript is running, the functions handed in included,
    // so a parse that never ends fails here instead of hanging the whole run
    return vm.runInNewContext('run()', {run}, {timeout: ms}) as T
}

/** Notes over three seconds at several gaps, on two layers: what a real old composed song holds. */
const SONG_NOTES = [
    {time: 400, key: '1Key0'},
    {time: 400, key: '2Key5', l: 2},
    {time: 672, key: '1Key1'},
    {time: 944, key: '1Key2'},
    {time: 1080, key: '2Key8', l: 2},
    {time: 1216, key: '1Key4'},
    {time: 1284, key: '1Key5'},
    {time: 1352, key: '1Key6'},
    {time: 2000, key: '1Key7'},
    {time: 3052, key: '2Key9', l: 2},
]

function oldFormatSong(bpm: unknown, isComposed: boolean, songNotes: object[] = SONG_NOTES) {
    return {
        name: 'Old format bpm',
        bpm,
        bitsPerPage: 16,
        pitchLevel: 0,
        isComposed,
        songNotes: songNotes.map(note => ({...note})),
    }
}

/** The file's bpm, and the bpm the song is read with. */
const BPMS_OUTSIDE_THE_RANGE: [string, unknown, number][] = [
    ['0', 0, 220],
    ['a negative bpm', -220, 220],
    ['NaN', NaN, 220],
    ['Infinity', Infinity, 220],
    ['a string that is no number', 'fast', 220],
    ['a bpm of 20000', 2e4, MAX_SONG_BPM],
    ['a bpm of a million', 1e6, MAX_SONG_BPM],
    ['a huge bpm', 1e308, MAX_SONG_BPM],
]

describe('old-format songs with a bpm outside what the App allows', () => {
    for (const isComposed of [true, false]) {
        const kind = isComposed ? 'composed' : 'recorded'
        for (const [label, bpm, readAs] of BPMS_OUTSIDE_THE_RANGE) {
            it(`a ${kind} song with ${label} parses quickly, at bpm ${readAs}`, () => {
                const song = withinMs(2000, () => songService.parseSong(oldFormatSong(bpm, isComposed)))
                expect(song.isComposed).toBe(isComposed)
                expect(song.bpm).toBe(readAs)
            })
        }
        // inside the range the App allows, so kept as it is: the 1/8 beat rounds to 0 ms past 7500
        it(`a ${kind} song at bpm 9000 or the fastest the App allows parses quickly and keeps it`, () => {
            for (const bpm of [9000, MAX_SONG_BPM]) {
                const song = withinMs(2000, () => songService.parseSong(oldFormatSong(bpm, isComposed)))
                expect(song.bpm).toBe(bpm)
            }
        })
    }

    it('lays a fast composed song on columns that keep every note and its order', () => {
        const song = withinMs(2000, () => songService.parseSong(oldFormatSong(9000, true))) as ComposedSong
        const recorded = songService.parseSong(oldFormatSong(9000, false)) as RecordedSong
        const notesPerColumn = song.columns.map(column => column.notes.length).filter(count => count > 0)
        // notes at one time share a column, each later time starts a column of its own
        const notesPerTime: number[] = []
        recorded.notes.forEach((note, i) => {
            if (i > 0 && recorded.notes[i - 1].time === note.time) notesPerTime[notesPerTime.length - 1]++
            else notesPerTime.push(1)
        })
        expect(notesPerColumn).toEqual(notesPerTime)
        // 3052 - 400 ms of song at 6 ms a beat: hundreds of columns, not thousands or one
        expect(song.columns.length).toBeGreaterThan(300)
        expect(song.columns.length).toBeLessThan(3000)
    })

    it('a composed song with a note at time Infinity parses quickly', () => {
        // JSON reads 1e400 as Infinity, and an old-format note's time is read unchecked
        const notes = [...SONG_NOTES, {time: JSON.parse('1e400'), key: '1Key3'}]
        const song = withinMs(2000, () => songService.parseSong(oldFormatSong(220, true, notes)))
        expect(song.isComposed).toBe(true)
    })

    it('MAX_SONG_BPM is the top of every bpm setting', () => {
        for (const settings of [ComposerSettings, PlayerSettings, VsrgComposerSettings]) {
            expect(settings.data.bpm.threshold[1]).toBe(MAX_SONG_BPM)
        }
    })
})

describe('recorded to composed conversion at any bpm', () => {
    function recordedAt(bpm: number) {
        const song = new RecordedSong('Conversion bpm', [], [INSTRUMENTS[0]])
        song.bpm = bpm
        song.notes = [0, 0, 272, 1000, 1001, 2500].map((time, i) => new RecordedNote(i, time, i % 2 ? 300 : 0, 0))
        return song
    }

    // the old-format reader keeps its bpm inside the App's range, but the conversion is also what
    // a recorded song of any format goes through, so it has to finish at every bpm by itself
    for (const bpm of [0, -1, -220, 7501, 9000, 6e4, 1e6, 1e308, NaN]) {
        it(`finishes at bpm ${bpm}`, () => {
            const song = withinMs(2000, () => recordedAt(bpm).toComposedSong(4))
            expect(song.columns.length).toBeGreaterThan(0)
        })
    }

    it('finishes on a note at time Infinity', () => {
        const song = recordedAt(220)
        song.notes.push(new RecordedNote(3, Infinity, 0, 0))
        expect(withinMs(2000, () => song.toComposedSong(4)).columns.length).toBeGreaterThan(0)
    })
})

describe('recorded to composed conversion of notes far apart or held for ever', () => {
    /** The note ids of a composed song, column by column. */
    const idsInOrder = (song: ComposedSong) => song.columns.flatMap(column => column.notes.map(note => note.id))

    it('lays out a silence under the cap as it always has', () => {
        // 1000 s at bpm 220: the column count the conversion gave before the cap existed
        const notes = [{time: 0, key: '1Key0'}, {time: 1e6, key: '1Key1'}]
        const song = songService.parseSong(oldFormatSong(220, true, notes)) as ComposedSong
        expect(song.columns.length).toBe(3679)
    })

    // 28 hours in overflowed the stack, so the song could not be read; four months in never ended
    for (const time of [1e8, 1e10, 1e15]) {
        it(`an old-format composed song with a note ${time} ms in keeps every note, within the cap`, () => {
            const notes = [
                {time: 0, key: '1Key0'},
                {time: 400, key: '1Key1'},
                {time, key: '1Key2'},
                {time: time + 400, key: '1Key3'},
            ]
            const song = withinMs(2000, () => songService.parseSong(oldFormatSong(220, true, notes))) as ComposedSong
            expect(song.columns.length).toBeLessThanOrEqual(MAX_CONVERTED_COLUMNS)
            const recorded = songService.parseSong(oldFormatSong(220, false, notes)) as RecordedSong
            expect(idsInOrder(song)).toEqual(recorded.notes.map(note => note.id))
        })
    }

    it('a recorded song with a note four months in opens in the Composer within the cap', () => {
        const recorded = new RecordedSong('Far apart', [], [INSTRUMENTS[0]])
        recorded.notes = [0, 300, 1e10, 1e10 + 300].map((time, id) => new RecordedNote(id, time, 0, 0))
        // the Composer and the library convert a recorded song at bpm 400 (download.ts, composedOf)
        recorded.bpm = 400
        const song = withinMs(2000, () => recorded.toComposedSong(4))
        expect(song.columns.length).toBeLessThanOrEqual(MAX_CONVERTED_COLUMNS)
        expect(idsInOrder(song)).toEqual([0, 1, 2, 3])
    })

    it('the precision 1 layout stops at the cap too', () => {
        const recorded = new RecordedSong('Far apart', [], [INSTRUMENTS[0]])
        recorded.notes = [0, 1e10].map((time, id) => new RecordedNote(id, time, 0, 0))
        const song = withinMs(2000, () => recorded.toComposedSong(1))
        expect(song.columns.length).toBeLessThanOrEqual(MAX_CONVERTED_COLUMNS)
        expect(idsInOrder(song)).toEqual([0, 1])
    })

    for (const duration of [1e8, 1e10, 1e15]) {
        it(`a note held ${duration} ms is held to the end of a song that stops at the cap`, () => {
            const recorded = new RecordedSong('Held', [], [INSTRUMENTS[0]])
            recorded.bpm = 400
            recorded.notes = [new RecordedNote(0, 0, 0, 0), new RecordedNote(1, 300, duration, 0)]
            const song = withinMs(2000, () => recorded.toComposedSong(4))
            expect(song.columns.length).toBe(MAX_CONVERTED_COLUMNS)
            const start = song.columns.findIndex(column => column.notes.some(note => note.id === 1))
            const held = song.columns[start].notes.find(note => note.id === 1)!
            expect(start + held.span).toBe(song.columns.length)
        })
    }
})
