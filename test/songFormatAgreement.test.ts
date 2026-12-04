// The song file format package (packages/song-format) and the app agree: whatever the app's own song
// classes build and serialize in the running game is a song to the package, and the facts the
// package works out are the ones the app's own model gives. It runs once per game, like every test.
import {readFileSync} from 'node:fs'
import {describe, expect, it} from 'vite-plus/test'
import {complexity, GAMES, KEY_PATTERN, LIMITS, readSong, songFacts, type SongFile} from '@specy/song-format'
import {
    APP_NAME,
    ComposedSong,
    INSTRUMENTS_DATA,
    InstrumentData,
    RecordedNote,
    RecordedSong,
    VsrgSong,
    songService,
} from './imports'
import {nominalToNumber} from '$core/Songs/noteIds'
import {serializeForDownload} from '$core/Songs/legacySheetExport'
import {generateChart} from '$core/Songs/vsrgGenerate'
import {VSRG_TRACK_COLORS} from '$core/sharedConfig'
import type {InstrumentNoteIcon} from '$core/Songs/SongClasses'
import {libraryAfterPublishing, libraryOfCopy, libraryOfDownload, readSongLibrary} from '$core/Songs/songLibrary'

const ICONS: InstrumentNoteIcon[] = ['border', 'circle', 'line']

function read(file: unknown): SongFile {
    const result = readSong(file)
    if (!result.ok) throw new Error(`refused: ${result.code} at ${result.path.join('.')}: ${result.message}`)
    expect(GAMES[result.game].storageId).toBe(APP_NAME)
    return result.song
}

/** The last option of each setting the instrument declares, so no track leans on a default. */
function chosenSettings(name: string): Record<string, string> {
    const declared = INSTRUMENTS_DATA[name].settings ?? {}
    return Object.fromEntries(Object.entries(declared).map(([id, setting]) => [id, setting.options[setting.options.length - 1].id]))
}

/**
 * One track per instrument the game has, Unlisted Instruments included, each pressing every button
 * it has at its own Basepoint, with spans, tempo changers, breakpoints and every track property set
 * to something other than its default.
 */
function buildEveryInstrumentSong(): ComposedSong {
    const names = Object.keys(INSTRUMENTS_DATA)
    const song = new ComposedSong('Every instrument', names)
    song.bpm = 137
    song.pitch = 'Gb'
    song.reverb = true
    song.instruments = song.instruments.map((instrument, index) => new InstrumentData({
        ...instrument,
        volume: 125 - index,
        pan: index % 2 === 0 ? 0.25 : -1,
        pitch: index % 3 === 0 ? 'A' : '',
        visible: index !== 3,
        icon: ICONS[index % ICONS.length],
        alias: index === 0 ? 'x'.repeat(50) : `Track ${index}`,
        muted: index === 2,
        solo: index === 1,
        reverbOverride: index % 2 === 0 ? null : index % 4 === 1,
        settings: chosenSettings(instrument.name),
    }))
    song.columns[1].tempoChanger = 1
    song.columns[4].tempoChanger = 2
    song.columns[9].tempoChanger = 3
    names.forEach((name, track) => {
        const pitch = song.instruments[track].pitch || song.pitch
        INSTRUMENTS_DATA[name].notes.forEach((note, button) => {
            const span = button % 3 === 0 ? 2 : 1
            song.columns[button * 2].addNote(track, nominalToNumber(name, pitch, note.nominal), span)
        })
    })
    //a pitch strand at each end of the MIDI axis: the app keeps a note there, voiced or not
    song.columns[60].addNote(0, 0)
    song.columns[61].addNote(0, 127)
    song.breakpoints = [0, 12, 30]
    return song
}

function buildRecordedSong(): RecordedSong {
    const names = Object.keys(INSTRUMENTS_DATA)
    const song = new RecordedSong('Recorded', [], [names[0], names[names.length - 1]])
    song.bpm = 97.5
    song.pitch = 'B'
    song.notes = [
        new RecordedNote(60, 100, 0, 0),
        new RecordedNote(64, 100, 340, 1),
        new RecordedNote(67, 512, 1, 0),
        new RecordedNote(72, 2048, 0, 1),
    ]
    return song
}

/** What the app's own model says about a song, for the package to agree with. */
function appFacts(song: ComposedSong | RecordedSong) {
    const recorded = song instanceof ComposedSong ? song.toRecordedSong(0) : song
    const tracksWithNotes = new Set(recorded.notes.map(note => note.trackIndex))
    return {
        lengthMs: recorded.notes.reduce((length, note) => Math.max(length, note.time + note.duration), 0),
        noteCount: recorded.notes.length,
        instruments: [...new Set(song.instruments.filter((_, index) => tracksWithNotes.has(index)).map(instrument => instrument.name))],
        bpm: song.bpm,
    }
}

describe('the song format package reads what the app writes', () => {
    it("names of the game's instruments, settings and options of the shape it accepts", () => {
        const names = Object.entries(INSTRUMENTS_DATA).flatMap(([name, instrument]) => [
            name,
            ...Object.entries(instrument.settings ?? {}).flatMap(([id, setting]) => [id, ...setting.options.map(option => option.id)]),
        ])
        for (const name of names) {
            expect(name).toMatch(KEY_PATTERN)
            expect(name.length).toBeLessThanOrEqual(LIMITS.keyLength)
        }
    })

    it('a composed song with every instrument of the game', () => {
        const song = buildEveryInstrumentSong()
        const facts = songFacts(read(song.serialize()))
        expect(facts).toMatchObject({kind: 'composed', ...appFacts(song)})
        expect(facts.instruments).toEqual(Object.keys(INSTRUMENTS_DATA))
    })

    it('its recorded conversion, with the same facts and the same Complexity', () => {
        const song = buildEveryInstrumentSong()
        const composed = read(song.serialize())
        const recorded = read(song.toRecordedSong(0).serialize())
        expect(songFacts(recorded)).toEqual({...songFacts(composed), kind: 'recorded'})
        expect(complexity(recorded)).toEqual(complexity(composed))
        //the player's conversion starts 100 ms in, which moves the song and not its pace
        expect(complexity(read(song.toRecordedSong().serialize()))).toEqual(complexity(composed))
    })

    it('a recorded song with held notes, on a tempo that is not whole', () => {
        const song = buildRecordedSong()
        expect(songFacts(read(song.serialize()))).toMatchObject({kind: 'recorded', ...appFacts(song)})
    })

    it('songs after a save and a load', () => {
        const composed = ComposedSong.deserialize(buildEveryInstrumentSong().serialize())
        const recorded = RecordedSong.deserialize(buildRecordedSong().serialize())
        expect(songFacts(read(composed.serialize()))).toMatchObject(appFacts(composed))
        expect(songFacts(read(recorded.serialize()))).toMatchObject(appFacts(recorded))
    })

    it('downloads, legacy sheet fields included, without those fields', () => {
        for (const song of [buildEveryInstrumentSong(), buildRecordedSong()]) {
            const {file} = serializeForDownload(song, true)
            expect(file).toHaveProperty('songNotes')
            const read1 = read([file])
            expect(read1).not.toHaveProperty('songNotes')
            expect(read1).toEqual(read(song.serialize()))
        }
    })

    it("the other game's songs once the app has converted them", () => {
        const other = APP_NAME === 'Sky' ? 'Genshin' : 'Sky'
        for (const name of ['composed-song-v5', 'recorded-song-v4']) {
            const fixture = JSON.parse(readFileSync(`test/fixtures/${other}/${name}.json`, 'utf8')).serialized
            const converted = songService.parseSong(fixture)
            expect(read(converted.serialize()).data.appName).toBe(APP_NAME)
        }
    })

    it('a chart built by hand, with a track of each palette colour', () => {
        const chart = new VsrgSong('Chart')
        const names = Object.keys(INSTRUMENTS_DATA)
        VSRG_TRACK_COLORS.forEach((_, index) => chart.addTrack(names[index % names.length]))
        chart.changeKeys(6)
        chart.set({difficulty: 9, snapPoint: 16, bpm: 180, pitch: 'D'})
        const tap = chart.createHitObjectInTrack(0, 125.5, 5)
        chart.toggleNoteInHitObject(tap, 60)
        chart.toggleNoteInHitObject(tap, 64)
        const held = chart.createHitObjectInTrack(1, 333.33, 0)
        chart.setHeldHitObjectTail(1, held, 500)
        chart.setBreakpoint(1000, true)
        const file = chart.serialize()
        expect(new Set(file.tracks.map(track => track.color))).toEqual(new Set(VSRG_TRACK_COLORS))
        expect(songFacts(read(file))).toMatchObject({kind: 'vsrg', noteCount: 2, lengthMs: held.timestamp + held.holdDuration, bpm: 180})
    })

    it('songs of every kind that remember the Song Library, with the same facts', () => {
        const library = libraryAfterPublishing(libraryOfDownload({id: 'Downloaded_from-0123', version: 12}), 'Published_as-012345')
        const chart = new VsrgSong('Chart')
        chart.addTrack(Object.keys(INSTRUMENTS_DATA)[0])
        chart.createHitObjectInTrack(0, 250, 0)
        for (const song of [buildEveryInstrumentSong(), buildRecordedSong(), chart]) {
            const plain = read(song.serialize())
            song.library = library
            const remembering = read(song.serialize())
            expect(remembering.library).toEqual(library)
            expect(songFacts(remembering)).toEqual(songFacts(plain))
            expect(read(serializeForDownload(song, true).file).library).toEqual(library)
            song.library = libraryOfCopy(library)
            expect(read(song.serialize()).library).toEqual({downloadedFrom: library.downloadedFrom})
        }
    })

    it('the App keeps of a library field what the package accepts, and nothing it refuses', () => {
        const id = 'AbCdEfGh_-012345'
        const candidates: unknown[] = [
            {downloadedFrom: {id, version: 1}},
            {publishedAs: {id}},
            {downloadedFrom: {id, version: Number.MAX_SAFE_INTEGER}, publishedAs: {id: 'x'.repeat(64)}},
            {},
            {extra: 1},
            {publishedAs: {id, extra: 1}},
            {publishedAs: {id: 'x'.repeat(15)}},
            {publishedAs: {id: 'x'.repeat(65)}},
            {publishedAs: {id: 'a b c d e f g h i'}},
            {publishedAs: {id: 'AbCdEfGh_-01234е'}},
            {downloadedFrom: {id, version: 0}},
            {downloadedFrom: {id, version: 1.5}},
            {downloadedFrom: {id, version: '1'}},
            {downloadedFrom: {id, version: Number.MAX_SAFE_INTEGER + 2}},
            {downloadedFrom: {id}},
            {publishedAs: null},
            null,
            [],
            id,
        ]
        const base = buildRecordedSong().serialize()
        for (const library of candidates) {
            const kept = readSongLibrary(library)
            const accepted = readSong({...base, library}).ok
            //what the App keeps of a value is the value itself exactly when the package accepts it
            expect(JSON.stringify(kept) === JSON.stringify(library), JSON.stringify(library)).toBe(accepted)
            //and whatever it keeps, the package accepts
            if (kept !== undefined) expect(readSong({...base, library: kept}).ok, JSON.stringify(library)).toBe(true)
        }
    })

    it('a chart the app generated over a song', () => {
        const song = buildEveryInstrumentSong()
        song.id = 'every-instrument'
        const source = song.toRecordedSong(0)
        const {song: chart} = generateChart({
            source,
            audioSong: song,
            sourceInstruments: song.instruments,
            sourceBpm: source.bpm,
            sourcePitch: source.pitch,
            keys: 6,
            level: 'hard',
            seed: 7,
            selection: null,
        })
        const facts = songFacts(read(chart.serialize()))
        expect(facts.kind).toBe('vsrg')
        expect(facts.noteCount).toBe(chart.tracks.reduce((count, track) => count + track.hitObjects.length, 0))
    })
})
