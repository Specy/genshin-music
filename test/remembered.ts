// What a stored song remembers of the Song Library, as the tests compare it: each Library Receipt
// (ADR 0027) reduced to the Published Song, and the version, that it names. A Download holds a
// receipt when the service handed one out and `downloadedFrom` when it did not, and both say the
// same of where the song came from, which is what most tests are about; the receipts themselves
// are tested in songReceipt.test.ts.
import {readSongLibrary, sourceOf} from '$core/Songs/songLibrary'

export type Remembered = {
    downloadedFrom?: {id: string, version: number}
    publishedAs?: {id: string}
}

export function rememberedOf(library: unknown): Remembered | undefined {
    const read = readSongLibrary(library)
    if (read === undefined) return undefined
    const from = sourceOf(read)
    return {
        ...(from !== undefined && {downloadedFrom: from}),
        ...(read.publishedAs !== undefined && {publishedAs: {id: read.publishedAs.id}}),
    }
}
