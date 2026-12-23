// Keeping the Library Receipts of the person's songs true to the Song Library (ADR 0027;
// src/lib/music/library/receiptRefresh.ts): which receipts are asked for again, by what each song
// remembers and what the library shows now.
import {describe, expect, it} from 'vite-plus/test'
import {RECEIPT_VECTOR} from '@specy/song-format/receiptVector'
import type {LibraryReceipt} from '$core/Songs/songLibrary'
import {
    RECEIPT_KEPT_MS,
    UNTRUSTED_RECEIPT_KEPT_MS,
    receiptIsOld,
    receiptsToAsk,
    worthWriting,
} from '$lib/music/library/receiptRefresh'

const B = RECEIPT_VECTOR
const B_ID = B.song.id
const C_ID = 'Published_as-C-01234'
const C: LibraryReceipt = {...B, song: {id: C_ID, version: 2, title: 'C'}, signature: `C${B.signature.slice(1)}`}
const TRUSTED = new Set([B.key])
const NOBODY = new Set<string>()
const SOON = B.signedAt + 60_000
const MUCH_LATER = B.signedAt + RECEIPT_KEPT_MS + 1
const shown = (...pairs: [string, number][]) => new Map(pairs)

describe('whether another receipt is asked for in its place', () => {
    it('not while it was handed out recently and its key is trusted', () => {
        expect(receiptIsOld(B, TRUSTED, SOON)).toBe(false)
        expect(receiptIsOld(B, TRUSTED, B.signedAt + RECEIPT_KEPT_MS)).toBe(false)
    })
    it('once it is older than a receipt is kept, whatever its key', () => {
        expect(receiptIsOld(B, TRUSTED, MUCH_LATER)).toBe(true)
    })
    it('a day after it was handed out when its key is not trusted, and not at once', () => {
        expect(receiptIsOld(B, NOBODY, SOON)).toBe(false)
        expect(receiptIsOld(B, NOBODY, B.signedAt + UNTRUSTED_RECEIPT_KEPT_MS + 1)).toBe(true)
    })
    it('never for one dated after now, as a device with a slow clock sees it', () => {
        expect(receiptIsOld(B, NOBODY, B.signedAt - 5 * RECEIPT_KEPT_MS)).toBe(false)
    })
})

describe('the receipts to ask for', () => {
    it('none for a song that remembers nothing, or whose songs are not shown', () => {
        expect(receiptsToAsk(undefined, shown([B_ID, 3]), TRUSTED, SOON)).toEqual([])
        expect(receiptsToAsk({downloadedFrom: {id: B_ID, version: 3}}, shown(), TRUSTED, SOON)).toEqual([])
        expect(receiptsToAsk({publishedAs: {id: C_ID}}, shown([B_ID, 3]), TRUSTED, SOON)).toEqual([])
    })
    it('the version a Download with no receipt was taken from, though the library shows a later one', () => {
        expect(receiptsToAsk({downloadedFrom: {id: B_ID, version: 3}}, shown([B_ID, 9]), TRUSTED, SOON)).toEqual([{id: B_ID, version: 3, place: 'taken'}])
    })
    it('none for a Download whose receipt is recent and trusted', () => {
        expect(receiptsToAsk({receipt: B}, shown([B_ID, 3]), TRUSTED, SOON)).toEqual([])
    })
    it('the same version again for a receipt that is old, or signed with a key not trusted', () => {
        expect(receiptsToAsk({receipt: B}, shown([B_ID, 9]), TRUSTED, MUCH_LATER)).toEqual([{id: B_ID, version: 3, place: 'taken'}])
        expect(receiptsToAsk({receipt: B}, shown([B_ID, 3]), NOBODY, MUCH_LATER)).toEqual([{id: B_ID, version: 3, place: 'taken'}])
    })
    it('the version shown now for a song published with no receipt', () => {
        expect(receiptsToAsk({publishedAs: {id: C_ID}}, shown([C_ID, 4]), TRUSTED, SOON)).toEqual([{id: C_ID, version: 4, place: 'own'}])
    })
    it('the version it was last published as for a song whose own receipt is old', () => {
        expect(receiptsToAsk({publishedAs: {id: C_ID, receipt: C}}, shown([C_ID, 4]), TRUSTED, MUCH_LATER)).toEqual([{id: C_ID, version: 2, place: 'own'}])
        expect(receiptsToAsk({publishedAs: {id: C_ID, receipt: C}}, shown([C_ID, 4]), TRUSTED, SOON)).toEqual([])
    })
    it('each receipt of a song that holds two, by the song it names', () => {
        const both = {receipt: B, publishedAs: {id: C_ID}}
        expect(receiptsToAsk(both, shown([B_ID, 3], [C_ID, 1]), TRUSTED, MUCH_LATER)).toEqual([
            {id: B_ID, version: 3, place: 'taken'},
            {id: C_ID, version: 1, place: 'own'},
        ])
        expect(receiptsToAsk(both, shown([C_ID, 1]), TRUSTED, MUCH_LATER)).toEqual([{id: C_ID, version: 1, place: 'own'}])
    })
})

describe('whether a receipt that came back is written', () => {
    const signedAgain = (receipt: LibraryReceipt, at: number): LibraryReceipt => ({...receipt, signedAt: at, signature: `Z${receipt.signature.slice(1)}`})
    it('always where the song holds none, and when it says something else', () => {
        expect(worthWriting(undefined, B, TRUSTED, SOON)).toBe(true)
        expect(worthWriting(B, {...signedAgain(B, SOON), author: {...B.author, name: null}}, TRUSTED, SOON)).toBe(true)
        expect(worthWriting(B, {...signedAgain(B, SOON), song: {...B.song, title: 'Renamed'}}, NOBODY, SOON)).toBe(true)
    })
    it('when the one held was kept its whole time, and this one says the same and is new', () => {
        expect(worthWriting(B, signedAgain(B, MUCH_LATER), TRUSTED, MUCH_LATER)).toBe(true)
    })
    it('not when it says the same and the one held is within its time', () => {
        expect(worthWriting(B, signedAgain(B, SOON), TRUSTED, SOON)).toBe(false)
    })
    it('not while this build trusts neither key: a song would be written, and sent to the other devices, every day for nothing', () => {
        const nextDay = B.signedAt + UNTRUSTED_RECEIPT_KEPT_MS + 1
        expect(receiptIsOld(B, NOBODY, nextDay)).toBe(true)
        expect(worthWriting(B, signedAgain(B, nextDay), NOBODY, nextDay)).toBe(false)
    })
    it('when this build trusts the key of the one that came back and not the key of the one held', () => {
        const rekeyed = {...signedAgain(B, SOON), key: 'another-1'}
        // Another key is something else said, so it is written whoever is trusted.
        expect(worthWriting(B, rekeyed, new Set(['another-1']), SOON)).toBe(true)
        expect(worthWriting(B, rekeyed, NOBODY, SOON)).toBe(true)
    })
    it('not on a device whose clock runs ahead, which counts the one that came back as old too', () => {
        const ahead = B.signedAt + 3 * RECEIPT_KEPT_MS
        // Signed by the service a minute after the one held, long ago by this device's clock.
        expect(worthWriting(B, signedAgain(B, B.signedAt + 60_000), TRUSTED, ahead)).toBe(false)
    })
})

