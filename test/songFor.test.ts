import {describe, expect, it} from 'vite-plus/test'

// Which of the person's songs stands for a Published Song (src/lib/music/library/songFor.ts): the
// one rule the "⋯" of their own Published Songs, a song's page and the library's rows all read.

import {songFor, songMemoriesOf, songsFor, type SongMemory} from '../src/lib/music/library/songFor'
import type {SongLibrary} from '../src/lib/core/Songs/songLibrary'

const X = 'Published_song_X-01'
const Y = 'Published_song_Y-01'

const song = (id: string, library?: SongLibrary): SongMemory => ({id, library})
const ownDownload = (id: string, version: number) => song(id, {downloadedFrom: {id: X, version}, publishedAs: {id: X}})
const download = (id: string, version: number) => song(id, {downloadedFrom: {id: X, version}})
const remix = (id: string) => song(id, {downloadedFrom: {id: X, version: 1}, publishedAs: {id: Y}})
const publishedHere = (id: string) => song(id, {publishedAs: {id: X}})

describe('the song that stands for a Published Song', () => {
    it('is the song published as it from this device, before the author\'s own Download of it, whatever the order', () => {
        expect(songFor(X, [ownDownload('a', 3), publishedHere('b')], 'own')).toBe('b')
        expect(songFor(X, [publishedHere('b'), ownDownload('a', 3)], 'own')).toBe('b')
    })

    it('of the author\'s own Downloads, is the one of the newest version, then the one listed last', () => {
        expect(songFor(X, [ownDownload('v2', 2), ownDownload('v1', 1)], 'own')).toBe('v2')
        expect(songFor(X, [ownDownload('first', 2), ownDownload('last', 2)], 'own')).toBe('last')
        expect(songFor(X, [publishedHere('first'), publishedHere('last')], 'own')).toBe('last')
    })

    it('reaches a plain Download only when asked to, and a remix of it only for the rows', () => {
        const songs = [remix('remix'), download('plain', 1)]
        expect(songFor(X, songs, 'own')).toBeNull()
        expect(songFor(X, songs, 'own-or-download')).toBe('plain')
        expect(songFor(X, songs, 'any')).toBe('plain')
        expect(songFor(X, [remix('remix')], 'own-or-download')).toBeNull()
        expect(songFor(X, [remix('remix')], 'any')).toBe('remix')
        // The remix stands for the song it was published as.
        expect(songFor(Y, [remix('remix')], 'own')).toBe('remix')
    })

    it('puts the person\'s own song before any Download, of any version', () => {
        expect(songFor(X, [download('plain', 9), ownDownload('own', 1)], 'own-or-download')).toBe('own')
        expect(songFor(X, [download('old', 1), download('new', 2)], 'own-or-download')).toBe('new')
    })

    it('answers every Published Song at once, and nothing for a song that remembers none', () => {
        const found = songsFor([remix('remix'), song('none'), ownDownload('own', 1)], 'any')
        expect([...found].sort()).toEqual([[X, 'own'], [Y, 'remix']])
        expect(songFor(X, [], 'any')).toBeNull()
    })

    it('reads the songs as the device lists them, dropping what the format would not take', () => {
        expect(songMemoriesOf([
            {song: {id: 'a', library: {publishedAs: {id: X}}}},
            {song: {id: 'b', library: {publishedAs: {id: 'no'}}}},
            {song: {id: 'c'}},
        ])).toEqual([{id: 'a', library: {publishedAs: {id: X}}}, {id: 'b', library: undefined}, {id: 'c', library: undefined}])
    })
})
