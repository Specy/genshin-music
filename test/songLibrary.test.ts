// What a song remembers of the Song Library (src/lib/core/Songs/songLibrary.ts): the optional
// `library` field through every path a song takes. A song without it is written without it; the
// same song (a load, a save, clone()) keeps it whole; a copy, a conversion and a file exported for
// another person keep where a Download came from and forget what the original was published as.
import {readFileSync} from 'node:fs'
import {describe, expect, it} from 'vite-plus/test'
import {APP_NAME, ComposedSong, INSTRUMENTS, RecordedSong, songService, VsrgSong} from './imports'
import {buildComposedSong, buildRecordedSong} from './builders'
import {fileService} from '$core/Services/FileService'
import type {SerializedSong} from '$core/Songs/Song.svelte'
import {
    libraryAfterPublishing,
    libraryOfCopy,
    libraryOfDownload,
    libraryOfOwnDownload,
    PUBLISHED_SONG_VERSION_MAX,
    readSongLibrary,
    serializedCopy,
    type SongLibrary,
} from '$core/Songs/songLibrary'

const SOURCE = 'Downloaded_from-0123'
const PUBLISHED = 'Published_as-012345'
const BOTH: SongLibrary = {downloadedFrom: {id: SOURCE, version: 7}, publishedAs: {id: PUBLISHED}}
const DOWNLOADED_ONLY: SongLibrary = {downloadedFrom: {id: SOURCE, version: 7}}

function buildChart(): VsrgSong {
    const chart = new VsrgSong('Library chart')
    chart.addTrack(INSTRUMENTS[0])
    chart.createHitObjectInTrack(0, 500, 0)
    return chart
}

const KINDS: [string, () => ComposedSong | RecordedSong | VsrgSong][] = [
    ['composed', buildComposedSong],
    ['recorded', buildRecordedSong],
    ['vsrg', buildChart],
]

function remembering<S extends ComposedSong | RecordedSong | VsrgSong>(song: S, library: SongLibrary): S {
    song.library = structuredClone(library)
    return song
}

/** A song of the OTHER game exactly as that game's build wrote it, from the golden fixtures. */
function otherGameFile(name: string): SerializedSong {
    const other = APP_NAME === 'Sky' ? 'Genshin' : 'Sky'
    return JSON.parse(readFileSync(`test/fixtures/${other}/${name}.json`, 'utf8')).serialized
}

describe('readSongLibrary keeps each well-formed part, and nothing else', () => {
    it.each<[string, unknown, SongLibrary | undefined]>([
        ['both parts', BOTH, BOTH],
        ['a Download alone', DOWNLOADED_ONLY, DOWNLOADED_ONLY],
        ['the highest version', {downloadedFrom: {id: SOURCE, version: PUBLISHED_SONG_VERSION_MAX}}, {downloadedFrom: {id: SOURCE, version: PUBLISHED_SONG_VERSION_MAX}}],
        ['no field', undefined, undefined],
        ['an empty object', {}, undefined],
        ['null', null, undefined],
        ['a list', [BOTH], undefined],
        ['a text', SOURCE, undefined],
        ['unknown keys, which it drops', {...BOTH, extra: 1, publishedAs: {id: PUBLISHED, x: 2}}, BOTH],
        ['a version of 0', {downloadedFrom: {id: SOURCE, version: 0}, publishedAs: {id: PUBLISHED}}, {publishedAs: {id: PUBLISHED}}],
        ['a fractional version', {downloadedFrom: {id: SOURCE, version: 1.5}}, undefined],
        ['a version in text', {downloadedFrom: {id: SOURCE, version: '7'}}, undefined],
        ['a version past the bound', {downloadedFrom: {id: SOURCE, version: PUBLISHED_SONG_VERSION_MAX + 2}}, undefined],
        ['an ID too short', {publishedAs: {id: 'x'.repeat(15)}}, undefined],
        ['an ID too long', {publishedAs: {id: 'x'.repeat(65)}}, undefined],
        ['an ID with a space', {publishedAs: {id: 'Published as 012345'}}, undefined],
        ['an ID that is a number', {publishedAs: {id: 1234567890123456}}, undefined],
        ['a Download with no version', {downloadedFrom: {id: SOURCE}, publishedAs: {id: PUBLISHED}}, {publishedAs: {id: PUBLISHED}}],
    ])('%s', (_, value, expected) => {
        expect(readSongLibrary(value)).toEqual(expected)
    })
})

describe('a song without the field', () => {
    it.each(KINDS)('is written without it: %s', (_, build) => {
        const song = build()
        expect(song.serialize()).not.toHaveProperty('library')
        expect(songService.parseSong(song.serialize()).serialize()).not.toHaveProperty('library')
        expect(song.clone().serialize()).not.toHaveProperty('library')
        expect(serializedCopy(song.serialize())).not.toHaveProperty('library')
    })

    it("is written without it when converted from the other game", () => {
        for (const name of ['composed-song-v5', 'recorded-song-v4', 'vsrg-song-v3'])
            expect(songService.parseSong(otherGameFile(name)).serialize()).not.toHaveProperty('library')
    })

    it('loses nothing a malformed field held, and gains no field', () => {
        const file = {...buildComposedSong().serialize(), library: {publishedAs: {id: 'too short'}}}
        expect(songService.parseSong(file).serialize()).not.toHaveProperty('library')
    })
})

describe('the same song keeps the whole field', () => {
    it.each(KINDS)('through a save and a load: %s', (_, build) => {
        const file = remembering(build(), BOTH).serialize()
        expect(file.library).toEqual(BOTH)
        expect(songService.parseSong(JSON.parse(JSON.stringify(file))).library).toEqual(BOTH)
    })

    it.each(KINDS)('through clone(), sharing nothing: %s', (_, build) => {
        const song = remembering(build(), BOTH)
        const clone = song.clone()
        expect(clone.library).toEqual(BOTH)
        expect(clone.library).not.toBe(song.library)
        expect(clone.library?.downloadedFrom).not.toBe(song.library?.downloadedFrom)
    })

    it('in a download as a file of the current format, legacy sheet fields and all', async () => {
        const {serializeForDownload} = await import('$core/Songs/legacySheetExport')
        const {file} = serializeForDownload(remembering(buildComposedSong(), BOTH), true)
        expect(file.library).toEqual(BOTH)
    })

    it('when a file is imported, and drops only a malformed part', async () => {
        const kept = {...remembering(buildComposedSong(), BOTH).serialize(), name: 'Library import kept'}
        const mended = {...buildRecordedSong().serialize(), name: 'Library import mended', library: {...DOWNLOADED_ONLY, publishedAs: {id: 'x'}}}
        await fileService.importUnknownFile(JSON.parse(JSON.stringify([kept, mended])))
        const stored = await songService.getSongs()
        expect(stored.find(song => song.name === 'Library import kept')?.library).toEqual(BOTH)
        expect(stored.find(song => song.name === 'Library import mended')?.library).toEqual(DOWNLOADED_ONLY)
    })
})

describe('a copy keeps where a Download came from and forgets what was published', () => {
    it('libraryOfCopy, which a person\'s "clone" of a song row sets', () => {
        expect(libraryOfCopy(BOTH)).toEqual(DOWNLOADED_ONLY)
        expect(libraryOfCopy({publishedAs: {id: PUBLISHED}})).toBeUndefined()
        expect(libraryOfCopy(undefined)).toBeUndefined()
        const copy = libraryOfCopy(BOTH)
        expect(copy?.downloadedFrom).not.toBe(BOTH.downloadedFrom)
    })

    it('a clone made into a copy, as the composer\'s song row makes it', () => {
        const song = remembering(buildComposedSong(), BOTH)
        const copy = song.clone()
        copy.library = libraryOfCopy(song.library)
        expect(copy.serialize().library).toEqual(DOWNLOADED_ONLY)
        expect(song.library).toEqual(BOTH)
    })

    it('serializedCopy, on a serialized song, with no field when nothing is left', () => {
        const file = remembering(buildRecordedSong(), BOTH).serialize()
        expect(serializedCopy(file).library).toEqual(DOWNLOADED_ONLY)
        expect(file.library).toEqual(BOTH)
        const published = remembering(buildRecordedSong(), {publishedAs: {id: PUBLISHED}}).serialize()
        expect(serializedCopy(published)).not.toHaveProperty('library')
        expect(serializedCopy(published)).toEqual({...published, library: undefined})
    })

    it.each(['composed-song-v5', 'recorded-song-v4', 'vsrg-song-v3'])("converting %s from the other game", (name) => {
        const converted = songService.parseSong({...otherGameFile(name), library: BOTH})
        expect(converted.data.appName).toBe(APP_NAME)
        expect(converted.library).toEqual(DOWNLOADED_ONLY)
        expect(songService.parseSong({...otherGameFile(name), library: {publishedAs: {id: PUBLISHED}}}).serialize())
            .not.toHaveProperty('library')
    })

    it('converting a composed song to a recorded one, and back', () => {
        expect(remembering(buildComposedSong(), BOTH).toRecordedSong().library).toEqual(DOWNLOADED_ONLY)
        expect(remembering(buildRecordedSong(), BOTH).toComposedSong().library).toEqual(DOWNLOADED_ONLY)
    })

    it('a file exported to disk for another person, with the song its chart plays over', async () => {
        const audioSong = remembering(buildComposedSong(), BOTH)
        audioSong.name = 'Library export audio'
        const audioSongId = await songService.addSong(audioSong.serialize())
        const chart = remembering(buildChart(), {publishedAs: {id: PUBLISHED}})
        chart.audioSongId = audioSongId
        const files = await fileService.prepareSongDownload(chart.serialize())
        expect(files).toHaveLength(2)
        expect(files[0]).not.toHaveProperty('library')
        expect(files[1]?.library).toEqual(DOWNLOADED_ONLY)
        //what is stored is not touched
        expect((await songService.getSongById(audioSongId))?.library).toEqual(BOTH)
    })
})

describe('what the Song Library\'s pages will set', () => {
    it('a Download remembers its source and version, and nothing it was published as', () => {
        const file = remembering(buildComposedSong(), BOTH).serialize()
        const downloaded = songService.parseSong(file)
        downloaded.library = libraryOfDownload({id: SOURCE, version: 3})
        expect(downloaded.serialize().library).toEqual({downloadedFrom: {id: SOURCE, version: 3}})
    })

    it('a Download refuses a source the format would refuse', () => {
        expect(() => libraryOfDownload({id: 'short', version: 1})).toThrow()
        expect(() => libraryOfDownload({id: SOURCE, version: 0})).toThrow()
        expect(() => libraryOfDownload({id: SOURCE, version: 2.5})).toThrow()
    })

    it('publishing sets what the song was published as, and keeps where it was downloaded from', () => {
        expect(libraryAfterPublishing(undefined, PUBLISHED)).toEqual({publishedAs: {id: PUBLISHED}})
        expect(libraryAfterPublishing(DOWNLOADED_ONLY, PUBLISHED)).toEqual(BOTH)
        expect(libraryAfterPublishing({...DOWNLOADED_ONLY, publishedAs: {id: 'Another_published-01'}}, PUBLISHED)).toEqual(BOTH)
        // A Download of the very song it is published again as: the author's own song back, no Download.
        expect(libraryAfterPublishing(DOWNLOADED_ONLY, SOURCE)).toEqual({publishedAs: {id: SOURCE}})
        expect(libraryAfterPublishing(libraryOfOwnDownload({id: SOURCE, version: 7}), SOURCE)).toEqual({publishedAs: {id: SOURCE}})
        expect(() => libraryAfterPublishing(undefined, 'not an id')).toThrow()
    })

    it('published again with its text alone, a song keeps where it was Downloaded from, the same song too', () => {
        expect(libraryAfterPublishing(DOWNLOADED_ONLY, SOURCE, false)).toEqual({downloadedFrom: {id: SOURCE, version: 7}, publishedAs: {id: SOURCE}})
        expect(libraryAfterPublishing(DOWNLOADED_ONLY, PUBLISHED, false)).toEqual(BOTH)
        // Published as a new song, an author's own Download keeps where it came from: a remix of it.
        expect(libraryAfterPublishing(libraryOfOwnDownload({id: SOURCE, version: 7}), PUBLISHED)).toEqual(BOTH)
    })

    it('a copy of an author\'s own Download remembers nothing, as a copy of the song they published', () => {
        expect(libraryOfCopy(libraryOfOwnDownload({id: SOURCE, version: 7}))).toBeUndefined()
        expect(libraryOfCopy({publishedAs: {id: PUBLISHED}})).toBeUndefined()
        expect(libraryOfCopy(BOTH)).toEqual(DOWNLOADED_ONLY)
        const copy = serializedCopy({name: 'Mine', library: libraryOfOwnDownload({id: SOURCE, version: 7})})
        expect(copy).not.toHaveProperty('library')
    })

    it('an author\'s own Download remembers where it came from and being published as it', () => {
        expect(libraryOfOwnDownload({id: SOURCE, version: 7})).toEqual({downloadedFrom: {id: SOURCE, version: 7}, publishedAs: {id: SOURCE}})
        expect(readSongLibrary(libraryOfOwnDownload({id: SOURCE, version: 7}))).toEqual({downloadedFrom: {id: SOURCE, version: 7}, publishedAs: {id: SOURCE}})
        expect(() => libraryOfOwnDownload({id: 'not an id', version: 1})).toThrow()
    })
})
