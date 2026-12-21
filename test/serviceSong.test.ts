// A song leaves the device in the current format whatever format the device keeps it in (ADR-0024):
// every older version the app reads becomes a file the song format package, the service's reader,
// takes; the stored song is not changed; and a song the app cannot read goes as it is, for the
// service to decide. It runs once per game, like every test.
import {describe, expect, it} from 'vite-plus/test'
import {readSong} from '@specy/song-format'
import {inCurrentFormat, songAsSent} from '../src/lib/sync/serviceSong'
import {sameSong} from '../src/lib/sync/songFile'
import {SONG_NAME_MAX} from '../src/lib/sync/service'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'
import {readFixture} from './golden'
import {buildComposedSong, buildRecordedSong} from './builders'

/** A stored song from a fixture: an older version as the device database still holds it. */
function stored(name: string): SerializedSong {
    return {...readFixture(name).serialized, id: 'stored-song-id-0001', folderId: null}
}

function readAsTheService(song: SerializedSong) {
    // As the file the service reads holds it: JSON, read back.
    return readSong(JSON.parse(JSON.stringify(song)))
}

const OLDER = [
    ['composed v3', 'composed-song', 5],
    ['composed v4', 'composed-song-v4', 5],
    ['recorded v2', 'recorded-song', 4],
    ['recorded v3', 'recorded-song-v3', 4],
    ['vsrg v1', 'vsrg-song', 3],
    ['vsrg v2', 'vsrg-song-v2', 3],
] as const

describe('inCurrentFormat', () => {
    it.each(OLDER)('makes a stored %s song one the service reads', (_, fixture, version) => {
        const song = stored(fixture)
        expect(readAsTheService(song).ok).toBe(false)
        const sent = inCurrentFormat(song)
        const read = readAsTheService(sent)
        if (!read.ok) throw new Error(`refused: ${read.code} at ${read.path.join('.')}: ${read.message}`)
        expect(sent.version).toBe(version)
        expect(sent.id).toBe(song.id)
    })

    it('leaves the stored song as it was', () => {
        const song = stored('composed-song-v4')
        const before = JSON.stringify(song)
        inCurrentFormat(song)
        expect(JSON.stringify(song)).toBe(before)
    })

    it('sends a current song as the same song', () => {
        for (const song of [buildComposedSong().serialize(), buildRecordedSong().serialize()]) {
            const current = {...song, id: 'stored-song-id-0002', folderId: null} as SerializedSong
            expect(readAsTheService(inCurrentFormat(current)).ok).toBe(true)
            expect(sameSong(inCurrentFormat(current), current)).toBe(true)
        }
    })

    it('leaves out a field the format no longer has, which an older save left behind', () => {
        const song = {...buildComposedSong().serialize(), id: 'stored-song-id-0003', folderId: null,
            columns: [], instruments: []} as unknown as SerializedSong
        expect(readAsTheService(song).ok).toBe(false)
        expect(readAsTheService(inCurrentFormat(song)).ok).toBe(true)
    })

    it('leaves out a key of the header the format does not have', () => {
        for (const built of [buildComposedSong().serialize(), buildRecordedSong().serialize()]) {
            const song = {...built, id: 'stored-song-id-0005', folderId: null,
                data: {...built.data, leftByAnOlderApp: true}} as unknown as SerializedSong
            expect(readAsTheService(song).ok).toBe(false)
            const sent = inCurrentFormat(song)
            expect(readAsTheService(sent).ok).toBe(true)
            expect(sent.data).toEqual(built.data)
        }
    })

    it('sends a song saved by a newer app as it is', () => {
        const song = {...buildComposedSong().serialize(), id: 'stored-song-id-0004', folderId: null,
            version: 999} as SerializedSong
        expect(inCurrentFormat(song)).toBe(song)
    })
})

describe('songAsSent', () => {
    it('cuts a long name to what the service takes, and converts', () => {
        const song = {...stored('composed-song-v4'), name: 'x'.repeat(SONG_NAME_MAX + 20)}
        const sent = songAsSent(song)
        expect(sent.name).toHaveLength(SONG_NAME_MAX)
        expect(readAsTheService(sent).ok).toBe(true)
    })
})
