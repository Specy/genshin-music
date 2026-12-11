// What a song remembers of the Song Library once it carries Library Receipts (ADR 0027;
// src/lib/core/Songs/songLibrary.ts): each rule of who keeps what, the receipts a song loses when
// its Published Song is gone and gets back when one is handed out, and the reader, which keeps
// only what the format accepts.
import {describe, expect, it} from 'vite-plus/test'
import {readSong, type LibraryReceipt} from '@specy/song-format'
import {RECEIPT_VECTOR} from '@specy/song-format/receiptVector'
import {buildComposedSong} from './builders'
import {fileService} from '$core/Services/FileService'
import {
    libraryAfterPublishing,
    libraryOfCopy,
    libraryOfDownload,
    libraryOfExport,
    libraryOfOwnDownload,
    libraryWithReceipt,
    libraryWithoutGone,
    readLibraryReceipt,
    readSongLibrary,
    receiptSaysSame,
    sameSongLibrary,
    serializedExport,
    sourceOf,
    type SongLibrary,
} from '$core/Songs/songLibrary'

const B = RECEIPT_VECTOR
const B_ID = B.song.id
const B_SOURCE = {id: B_ID, version: B.song.version}
/** A receipt of another Published Song, C, a Remix of B: its fields are well formed, its signature is not checked here. */
const C: LibraryReceipt = {
    ...B,
    song: {id: 'Published_as-C-01234', version: 1, title: 'C'},
    remixOf: {id: B_ID, title: B.song.title, author: B.author},
    signature: `C${B.signature.slice(1)}`,
}
const C_ID = C.song.id
const newer = (receipt: LibraryReceipt, version: number): LibraryReceipt => ({
    ...receipt,
    song: {...receipt.song, version},
    signedAt: receipt.signedAt + 1000,
    signature: `${version % 10}${receipt.signature.slice(1)}`,
})

describe('a Download', () => {
    it('remembers the receipt it was handed', () => {
        expect(libraryOfDownload(B_SOURCE, B)).toEqual({receipt: B})
        expect(sourceOf(libraryOfDownload(B_SOURCE, B))).toEqual(B_SOURCE)
    })
    it('remembers the song and version alone when no receipt came', () => {
        expect(libraryOfDownload(B_SOURCE)).toEqual({downloadedFrom: B_SOURCE})
        expect(sourceOf(libraryOfDownload(B_SOURCE))).toEqual(B_SOURCE)
    })
    it('takes no receipt of another song or another version', () => {
        expect(libraryOfDownload(B_SOURCE, C)).toEqual({downloadedFrom: B_SOURCE})
        expect(libraryOfDownload({id: B_ID, version: 9}, B)).toEqual({downloadedFrom: {id: B_ID, version: 9}})
    })
    it("of one's own Published Song remembers being published as it, with the same receipt", () => {
        expect(libraryOfOwnDownload(B_SOURCE, B)).toEqual({receipt: B, publishedAs: {id: B_ID, receipt: B}})
        expect(libraryOfOwnDownload(B_SOURCE)).toEqual({downloadedFrom: B_SOURCE, publishedAs: {id: B_ID}})
    })
})

describe('after a publishing', () => {
    it('a song of the person remembers what it was published as, with its receipt', () => {
        expect(libraryAfterPublishing(undefined, C_ID, true, C)).toEqual({publishedAs: {id: C_ID, receipt: C}})
    })
    it('an edited Download published as a new song keeps where it came from', () => {
        expect(libraryAfterPublishing({receipt: B}, C_ID, true, C)).toEqual({receipt: B, publishedAs: {id: C_ID, receipt: C}})
    })
    it('a Download published again as the song it came from, with its file, is no Download of it any more', () => {
        const again = newer(B, 4)
        expect(libraryAfterPublishing(libraryOfOwnDownload(B_SOURCE, B), B_ID, true, again)).toEqual({publishedAs: {id: B_ID, receipt: again}})
    })
    it('with the text alone, it keeps remembering the version its notes are', () => {
        expect(libraryAfterPublishing(libraryOfOwnDownload(B_SOURCE, B), B_ID, false, B)).toEqual({receipt: B, publishedAs: {id: B_ID, receipt: B}})
    })
    it('a receipt of another song is not taken, and none answered leaves none', () => {
        expect(libraryAfterPublishing(undefined, C_ID, true, B)).toEqual({publishedAs: {id: C_ID}})
        expect(libraryAfterPublishing(undefined, C_ID)).toEqual({publishedAs: {id: C_ID}})
    })
})

describe('a copy', () => {
    it('keeps where a Download came from, and nothing of what was published', () => {
        expect(libraryOfCopy({receipt: B, publishedAs: {id: C_ID, receipt: C}})).toEqual({receipt: B})
        expect(libraryOfCopy({downloadedFrom: B_SOURCE, publishedAs: {id: C_ID}})).toEqual({downloadedFrom: B_SOURCE})
    })
    it("of the person's own song, or of their own Download, remembers nothing", () => {
        expect(libraryOfCopy({publishedAs: {id: C_ID, receipt: C}})).toBeUndefined()
        expect(libraryOfCopy(libraryOfOwnDownload(B_SOURCE, B))).toBeUndefined()
    })
})

describe('a file for another person', () => {
    it("carries the receipt of the song it was published as, in the place a Download's is", () => {
        expect(libraryOfExport({publishedAs: {id: C_ID, receipt: C}})).toEqual({receipt: C})
        expect(libraryOfExport({receipt: B, publishedAs: {id: C_ID, receipt: C}})).toEqual({receipt: C})
    })
    it('carries where it was taken from when it was published as nothing, or has no receipt of that', () => {
        expect(libraryOfExport({receipt: B})).toEqual({receipt: B})
        expect(libraryOfExport({downloadedFrom: B_SOURCE})).toEqual({downloadedFrom: B_SOURCE})
        expect(libraryOfExport({receipt: B, publishedAs: {id: C_ID}})).toEqual({receipt: B})
        expect(libraryOfExport(libraryOfOwnDownload(B_SOURCE, B))).toEqual({receipt: B})
    })
    it('carries nothing of a song that was only published, with no receipt yet', () => {
        expect(libraryOfExport({publishedAs: {id: C_ID}})).toBeUndefined()
        expect(serializedExport({name: 'Mine', library: {publishedAs: {id: C_ID}}})).not.toHaveProperty('library')
    })
    it('is what an export writes, and what the format takes', async () => {
        const song = buildComposedSong()
        song.library = {receipt: B, publishedAs: {id: C_ID, receipt: C}}
        const [file] = await fileService.prepareSongDownload(song.serialize())
        expect(file?.library).toEqual({receipt: C})
        expect(readSong(JSON.parse(JSON.stringify(file)))).toMatchObject({ok: true})
    })
})

describe('a song whose Published Song is gone', () => {
    const shown = (...ids: string[]) => (id: string) => ids.includes(id)
    it('keeps the song and version its receipt named, and nothing else of it', () => {
        expect(libraryWithoutGone({receipt: B}, shown())).toEqual({downloadedFrom: B_SOURCE})
    })
    it('keeps what it was published as, with no receipt', () => {
        expect(libraryWithoutGone({publishedAs: {id: C_ID, receipt: C}}, shown())).toEqual({publishedAs: {id: C_ID}})
    })
    it('loses each receipt by the song it names, and keeps the one still shown', () => {
        const both: SongLibrary = {receipt: B, publishedAs: {id: C_ID, receipt: C}}
        expect(libraryWithoutGone(both, shown(B_ID))).toEqual({receipt: B, publishedAs: {id: C_ID}})
        expect(libraryWithoutGone(both, shown(C_ID))).toEqual({downloadedFrom: B_SOURCE, publishedAs: {id: C_ID, receipt: C}})
    })
    it('is the same object when nothing is gone, or nothing was a receipt', () => {
        const both: SongLibrary = {receipt: B, publishedAs: {id: C_ID, receipt: C}}
        expect(libraryWithoutGone(both, shown(B_ID, C_ID))).toBe(both)
        const bare: SongLibrary = {downloadedFrom: B_SOURCE, publishedAs: {id: C_ID}}
        expect(libraryWithoutGone(bare, shown())).toBe(bare)
        expect(libraryWithoutGone(undefined, shown())).toBeUndefined()
    })
    it('is still a Download, and what the format takes', () => {
        const left = libraryWithoutGone({receipt: B}, shown())
        expect(sourceOf(left)).toEqual(B_SOURCE)
        const song = {...buildComposedSong().serialize(), id: null, library: left}
        expect(readSong(JSON.parse(JSON.stringify(song)))).toMatchObject({ok: true})
    })
})

describe('a receipt handed out', () => {
    it('takes the place of the bare song and version it is of', () => {
        expect(libraryWithReceipt({downloadedFrom: B_SOURCE}, B)).toEqual({receipt: B})
    })
    it('takes the place of the receipt before it', () => {
        const later = {...B, signedAt: B.signedAt + 1, signature: `Z${B.signature.slice(1)}`}
        expect(libraryWithReceipt({receipt: B}, later)).toEqual({receipt: later})
    })
    it('goes inside publishedAs when it is of the song published', () => {
        expect(libraryWithReceipt({publishedAs: {id: C_ID}}, C)).toEqual({publishedAs: {id: C_ID, receipt: C}})
        expect(libraryWithReceipt({receipt: B, publishedAs: {id: C_ID}}, C)).toEqual({receipt: B, publishedAs: {id: C_ID, receipt: C}})
    })
    it("goes in both places of the person's own Download", () => {
        expect(libraryWithReceipt({downloadedFrom: B_SOURCE, publishedAs: {id: B_ID}}, B)).toEqual({receipt: B, publishedAs: {id: B_ID, receipt: B}})
    })
    it('of another version does not take the place of where a Download came from', () => {
        const other = newer(B, 9)
        const held: SongLibrary = {downloadedFrom: B_SOURCE}
        expect(libraryWithReceipt(held, other)).toBe(held)
    })
    it('of another version does not take the place of the one a song was last published as: its notes are that version\'s', () => {
        const held: SongLibrary = {publishedAs: {id: B_ID, receipt: newer(B, 5)}}
        expect(libraryWithReceipt(held, B)).toBe(held)
        expect(libraryWithReceipt(held, newer(B, 6))).toBe(held)
        const again = {...newer(B, 5), signedAt: B.signedAt + 5000}
        expect(libraryWithReceipt(held, again)).toEqual({publishedAs: {id: B_ID, receipt: again}})
    })
    it('goes only to the place it was asked for, when one is said', () => {
        const own: SongLibrary = {downloadedFrom: B_SOURCE, publishedAs: {id: B_ID}}
        expect(libraryWithReceipt(own, B, 'taken')).toEqual({receipt: B, publishedAs: {id: B_ID}})
        expect(libraryWithReceipt(own, B, 'own')).toEqual({downloadedFrom: B_SOURCE, publishedAs: {id: B_ID, receipt: B}})
        // A Download of an older version of the song it was published as: the later one's receipt
        // is its own, and never the Download's.
        const later = newer(B, 9)
        expect(libraryWithReceipt(own, later, 'own')).toEqual({downloadedFrom: B_SOURCE, publishedAs: {id: B_ID, receipt: later}})
        expect(libraryWithReceipt(own, later, 'taken')).toBe(own)
    })
    it('of a song the song does not name belongs nowhere', () => {
        const held: SongLibrary = {receipt: B}
        expect(libraryWithReceipt(held, C)).toBe(held)
        expect(libraryWithReceipt(undefined, B)).toBeUndefined()
    })
})

describe('whether two songs remember the same', () => {
    it('goes by the receipts too', () => {
        expect(sameSongLibrary({receipt: B}, {receipt: {...B}})).toBe(true)
        expect(sameSongLibrary({receipt: B}, {downloadedFrom: B_SOURCE})).toBe(false)
        expect(sameSongLibrary({receipt: B}, {receipt: {...B, signature: `Z${B.signature.slice(1)}`}})).toBe(false)
        expect(sameSongLibrary({publishedAs: {id: C_ID}}, {publishedAs: {id: C_ID, receipt: C}})).toBe(false)
    })
    it('goes by every field of a receipt, not its signature alone', () => {
        const renamed = {...B, author: {...B.author, name: 'Mallory'}}
        expect(sameSongLibrary({receipt: B}, {receipt: renamed})).toBe(false)
        expect(sameSongLibrary({receipt: B}, {receipt: {...B, signedAt: B.signedAt + 1}})).toBe(false)
        expect(sameSongLibrary({publishedAs: {id: C_ID, receipt: C}}, {publishedAs: {id: C_ID, receipt: {...C, song: {...C.song, title: 'Another'}}}})).toBe(false)
        expect(sameSongLibrary({publishedAs: {id: C_ID, receipt: C}}, {publishedAs: {id: C_ID, receipt: JSON.parse(JSON.stringify(C))}})).toBe(true)
    })
    it('two receipts say the same whenever each was signed, and not once a field differs', () => {
        expect(receiptSaysSame(B, {...B, signedAt: B.signedAt + 9, signature: `Z${B.signature.slice(1)}`})).toBe(true)
        expect(receiptSaysSame(B, {...B, author: {...B.author, name: null}})).toBe(false)
        expect(receiptSaysSame(B, {...B, key: 'another-1'})).toBe(false)
    })
})

describe('reading what a stored song remembers', () => {
    it('keeps a whole receipt, with its own fields and no other', () => {
        expect(readSongLibrary({receipt: {...B, extra: 1}})).toEqual({receipt: B})
        expect(readLibraryReceipt(JSON.parse(JSON.stringify(B)))).toEqual(B)
    })
    it('keeps the song and version of a receipt that is not whole, so the song stays a Download', () => {
        const {signature: _, ...unsigned} = B
        expect(readSongLibrary({receipt: unsigned})).toEqual({downloadedFrom: B_SOURCE})
        expect(readSongLibrary({receipt: {...B, song: {...B.song, title: 'two\nlines'}}})).toEqual({downloadedFrom: B_SOURCE})
    })
    it('never keeps a receipt and the bare song and version together', () => {
        expect(readSongLibrary({receipt: B, downloadedFrom: {id: C_ID, version: 2}})).toEqual({receipt: B})
    })
    it('drops a receipt inside publishedAs that is of another song, and keeps the rest', () => {
        expect(readSongLibrary({publishedAs: {id: C_ID, receipt: B}})).toEqual({publishedAs: {id: C_ID}})
        expect(readSongLibrary({publishedAs: {id: C_ID, receipt: C}})).toEqual({publishedAs: {id: C_ID, receipt: C}})
    })
    it.each<[string, Record<string, unknown>]>([
        ['a control character in a title', {song: {...B.song, title: 'a\u0000b'}}],
        ['half a surrogate pair in a name', {author: {...B.author, name: 'a\ud83d'}}],
        ['a handle with a space', {author: {...B.author, handle: 'bob the builder'}}],
        ['a date before 1970', {signedAt: -1}],
        ['a fingerprint of another tag', {notes: `notes-v2:${'A'.repeat(43)}`}],
        ['a key in capitals', {key: 'Beta-1'}],
        ['a signature too short', {signature: 'abc'}],
        ['no original field', {remixOf: undefined}],
    ])('takes for no receipt one with %s, as the format refuses it', (_, change) => {
        const broken = {...B, ...change}
        expect(readLibraryReceipt(broken)).toBeUndefined()
        const song = {...buildComposedSong().serialize(), id: null, library: {publishedAs: {id: B_ID, receipt: broken}}}
        expect(readSong(JSON.parse(JSON.stringify(song)))).toMatchObject({ok: false})
    })
})
