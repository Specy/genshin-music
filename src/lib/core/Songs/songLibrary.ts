// What a song remembers of the Song Library: the optional `library` field of the song file format
// (packages/song-format, its songLibrarySchema; ADR 0027). Its parts:
// - `receipt`: the Library Receipt of the Published Song and version a Download was taken from: the
//   Song Library's signed statement of which song that is and who published it;
// - `downloadedFrom`: that song and version alone, where the song has no receipt of it: a Download
//   that was handed none, and what is left once the Published Song is gone from the Song Library.
//   Never beside `receipt`, which holds both itself (sourceOf reads either);
// - `publishedAs`: the Published Song this song was published as, to publish it again from its own
//   row, and the receipt of the version it was last published as.
// The rules of who keeps what:
// - a Download remembers where it came from (libraryOfDownload);
// - a song a person published remembers the Published Song it was published as, with its receipt
//   (libraryAfterPublishing);
// - a Download of the person's own Published Song, of the App's own game, is their song back: it
//   remembers being published as it as well as where it came from (libraryOfOwnDownload), so that
//   it can be published again as it on a device that never had the song they published. Published
//   again as it with its file, it is no Download of it any more (libraryAfterPublishing);
// - a copy keeps where a Download came from and forgets what its original was published as
//   (libraryOfCopy, serializedCopy): publishing the copy again would replace the person's Published
//   Song with a song that was never its source. A copy of the author's own Download remembers
//   nothing, as a copy of the song they published does, and so does the song once that Published
//   Song is taken down. A copy is a person's "clone", the copy "keep both" makes in a sync
//   conflict, and a conversion to the other game or to the other kind;
// - a file exported for another person, and a song added from a Share Link, carry one receipt: that
//   of the song they were published as when there is one, else the one they were taken with, and
//   nothing of `publishedAs` (libraryOfExport, serializedExport). So a file handed on says which
//   Published Song it is and who published it. A backup is neither: it is the person's own songs,
//   to be restored as they were.
import type {LibraryReceipt, SongLibrary} from "@specy/song-format"
import {canonicalJson} from "../utils/canonicalJson"

export type {LibraryReceipt, SongLibrary}

/**
 * A Published Song's ID as the format accepts it (its PUBLISHED_SONG_ID_PATTERN, the server
 * Contract's PublishedSongId). Restated rather than imported, so that the format's schemas stay
 * out of the App's bundle; test/songFormatDrift.test.ts pins the two together, as it does every
 * pattern and bound below.
 */
export const PUBLISHED_SONG_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/

/** A Published Song's highest version, as the format accepts it (its LIMITS.publishedSongVersion). */
export const PUBLISHED_SONG_VERSION_MAX = Number.MAX_SAFE_INTEGER

/** A music profile's public ID and its handle, as the format accepts them. */
export const PROFILE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/
export const PROFILE_HANDLE_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/

/** A Notes Fingerprint, a receipt's key ID and its signature, as the format accepts them. */
export const NOTES_FINGERPRINT_PATTERN = /^notes-v1:[A-Za-z0-9_-]{43}$/
export const RECEIPT_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/
export const RECEIPT_SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{86}$/

/** The longest text a receipt or a Last Editor holds, and what such a text may not hold. */
export const RECEIPT_TEXT_MAX = 255
export const RECEIPT_TEXT_REFUSED =
    // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
    /[\u0000-\u001f\u007f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

/** A Published Song and the version of its file, as a Download remembers them. */
export type PublishedSongSource = {id: string, version: number}

function readPublishedSongId(value: unknown): string | undefined {
    return typeof value === 'string' && PUBLISHED_SONG_ID_PATTERN.test(value) ? value : undefined
}

function readPublishedSongVersion(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= PUBLISHED_SONG_VERSION_MAX
        ? value
        : undefined
}

/** A text as a receipt or a Last Editor holds one: of 1 to RECEIPT_TEXT_MAX characters, none refused. */
export function readShownText(value: unknown): string | undefined {
    return typeof value === 'string' && value.length >= 1 && value.length <= RECEIPT_TEXT_MAX && !RECEIPT_TEXT_REFUSED.test(value)
        ? value
        : undefined
}

/** A moment as the format accepts it: whole milliseconds since 1970. */
export function readMoment(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

/** A text of the given shape, or nothing. */
export function readMatching(value: unknown, pattern: RegExp): string | undefined {
    return typeof value === 'string' && pattern.test(value) ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readSource(value: unknown): PublishedSongSource | undefined {
    if (!isRecord(value)) return undefined
    const id = readPublishedSongId(value.id)
    const version = readPublishedSongVersion(value.version)
    return id !== undefined && version !== undefined ? {id, version} : undefined
}

function readReceiptAuthor(value: unknown): LibraryReceipt['author'] | undefined {
    if (!isRecord(value)) return undefined
    const id = readMatching(value.id, PROFILE_ID_PATTERN)
    const handle = readMatching(value.handle, PROFILE_HANDLE_PATTERN)
    const name = value.name === null ? null : readShownText(value.name)
    return id !== undefined && handle !== undefined && name !== undefined ? {id, handle, name} : undefined
}

function readRemixOf(value: unknown): LibraryReceipt['remixOf'] | undefined {
    if (value === null) return null
    if (!isRecord(value)) return undefined
    const id = readPublishedSongId(value.id)
    const title = readShownText(value.title)
    const author = readReceiptAuthor(value.author)
    return id !== undefined && title !== undefined && author !== undefined ? {id, title, author} : undefined
}

/**
 * A Library Receipt as the App keeps one: whole and well formed, or nothing. Only what the format
 * accepts comes out, with the format's own fields and no other, so the App never writes a receipt
 * a server refuses. Nothing here says the receipt is true: that is the check's (music/receipts.ts).
 */
export function readLibraryReceipt(value: unknown): LibraryReceipt | undefined {
    if (!isRecord(value) || !isRecord(value.song)) return undefined
    const source = readSource(value.song)
    const title = readShownText(value.song.title)
    const author = readReceiptAuthor(value.author)
    const remixOf = readRemixOf(value.remixOf)
    const publishedAt = readMoment(value.publishedAt)
    const updatedAt = readMoment(value.updatedAt)
    const signedAt = readMoment(value.signedAt)
    const notes = readMatching(value.notes, NOTES_FINGERPRINT_PATTERN)
    const key = readMatching(value.key, RECEIPT_KEY_PATTERN)
    const signature = readMatching(value.signature, RECEIPT_SIGNATURE_PATTERN)
    if (source === undefined || title === undefined || author === undefined || remixOf === undefined) return undefined
    if (publishedAt === undefined || updatedAt === undefined || signedAt === undefined) return undefined
    if (notes === undefined || key === undefined || signature === undefined) return undefined
    return {song: {...source, title}, author, remixOf, publishedAt, updatedAt, signedAt, notes, key, signature}
}

/** The field as it is written: never an empty object, which the format refuses. */
function nonEmpty(library: SongLibrary): SongLibrary | undefined {
    return library.receipt === undefined && library.downloadedFrom === undefined && library.publishedAs === undefined
        ? undefined
        : library
}

/**
 * The `library` of a song as the App keeps it: each part that is well formed, and nothing when no
 * part is. A song comes from files and devices of any age, and the App reads what it can of one
 * (as it does a tempo it cannot use) rather than refuse it, so a malformed part is dropped, not
 * the song. A receipt that is not whole still gives the song and version it names, when those are
 * well formed, so that the song stays a Download. What is kept is what the format accepts.
 */
export function readSongLibrary(value: unknown): SongLibrary | undefined {
    if (!isRecord(value)) return undefined
    const library: SongLibrary = {}
    const receipt = readLibraryReceipt(value.receipt)
    if (receipt !== undefined) {
        library.receipt = receipt
    } else {
        const from = readSource(value.downloadedFrom) ?? (isRecord(value.receipt) ? readSource(value.receipt.song) : undefined)
        if (from !== undefined) library.downloadedFrom = from
    }
    if (isRecord(value.publishedAs)) {
        const id = readPublishedSongId(value.publishedAs.id)
        const own = readLibraryReceipt(value.publishedAs.receipt)
        if (id !== undefined) library.publishedAs = own !== undefined && own.song.id === id ? {id, receipt: own} : {id}
    }
    return nonEmpty(library)
}

/**
 * The Published Song and version a song was taken from: its receipt's, or the bare ones it keeps
 * where it has no receipt. Undefined for a song that is no Download.
 */
export function sourceOf(library: SongLibrary | undefined): PublishedSongSource | undefined {
    const receipt = library?.receipt
    if (receipt !== undefined) return {id: receipt.song.id, version: receipt.song.version}
    const from = library?.downloadedFrom
    return from === undefined ? undefined : {id: from.id, version: from.version}
}

/**
 * Whether two receipts are the same, field for field: a signature alone does not tell, since a
 * file from anywhere can carry a true signature beside fields it was not made for.
 */
function sameReceipt(a: LibraryReceipt | undefined, b: LibraryReceipt | undefined): boolean {
    if (a === undefined || b === undefined) return a === b
    return canonicalJson(a) === canonicalJson(b)
}

/**
 * Whether two receipts say the same of their song, whenever each was signed: every field but
 * `signedAt` and the signature, which are new each time the Song Library hands one out.
 */
export function receiptSaysSame(a: LibraryReceipt, b: LibraryReceipt): boolean {
    return canonicalJson({...a, signedAt: 0, signature: ''}) === canonicalJson({...b, signedAt: 0, signature: ''})
}

/** Whether two songs remember the same of the Song Library (each as readSongLibrary reads it). */
export function sameSongLibrary(a: SongLibrary | undefined, b: SongLibrary | undefined): boolean {
    const fromA = sourceOf(a)
    const fromB = sourceOf(b)
    return fromA?.id === fromB?.id
        && fromA?.version === fromB?.version
        && sameReceipt(a?.receipt, b?.receipt)
        && a?.publishedAs?.id === b?.publishedAs?.id
        && sameReceipt(a?.publishedAs?.receipt, b?.publishedAs?.receipt)
}

function copyReceipt(receipt: LibraryReceipt): LibraryReceipt {
    return {
        ...receipt,
        song: {...receipt.song},
        author: {...receipt.author},
        remixOf: receipt.remixOf === null ? null : {...receipt.remixOf, author: {...receipt.remixOf.author}},
    }
}

/** The part of `library` that says where a Download came from, copied: its receipt, or the bare song and version. */
function downloadPart(library: SongLibrary | undefined): Pick<SongLibrary, 'receipt' | 'downloadedFrom'> {
    if (library?.receipt !== undefined) return {receipt: copyReceipt(library.receipt)}
    if (library?.downloadedFrom !== undefined) return {downloadedFrom: {...library.downloadedFrom}}
    return {}
}

function copyPublishedAs(as: NonNullable<SongLibrary['publishedAs']>, receipt: LibraryReceipt | undefined): NonNullable<SongLibrary['publishedAs']> {
    return receipt === undefined ? {id: as.id} : {id: as.id, receipt: copyReceipt(receipt)}
}

/** A copy that shares nothing with `library`, for a song's clone() and serialize(). */
export function copySongLibrary(library: SongLibrary | undefined): SongLibrary | undefined {
    if (library === undefined) return undefined
    const as = library.publishedAs
    return nonEmpty({
        ...downloadPart(library),
        ...(as && {publishedAs: copyPublishedAs(as, as.receipt)}),
    })
}

/** The field for a serialized song: absent when the song remembers nothing, so such a file is as it was. */
export function libraryField(library: SongLibrary | undefined): {library?: SongLibrary} {
    const copy = copySongLibrary(library)
    return copy === undefined ? {} : {library: copy}
}

/**
 * What a copy of a song remembers: where a Download came from, and not what was published; nothing
 * for a copy of the author's own Download (libraryOfOwnDownload), which is a copy of their own song.
 */
export function libraryOfCopy(library: SongLibrary | undefined): SongLibrary | undefined {
    const from = sourceOf(library)
    if (from === undefined || from.id === library?.publishedAs?.id) return undefined
    return nonEmpty(downloadPart(library))
}

function withLibrary<T extends {library?: SongLibrary}>(song: T, library: SongLibrary | undefined): T {
    const copy = {...song}
    if (library === undefined) {
        delete copy.library
        return copy
    }
    return Object.assign(copy, {library})
}

/** A serialized song as a copy of it remembers it (libraryOfCopy), with no `library` when nothing is left. */
export function serializedCopy<T extends {library?: SongLibrary}>(song: T): T {
    return withLibrary(song, libraryOfCopy(song.library))
}

/**
 * What a file handed to another person carries: one receipt, of the Published Song the file is.
 * That is the receipt of the song it was published as, when it holds one, and else what says where
 * it was taken from. Never `publishedAs`: only its author publishes a song again.
 */
export function libraryOfExport(library: SongLibrary | undefined): SongLibrary | undefined {
    const own = library?.publishedAs?.receipt
    if (own !== undefined) return {receipt: copyReceipt(own)}
    return nonEmpty(downloadPart(library))
}

/** A serialized song as a file for another person carries it (libraryOfExport). */
export function serializedExport<T extends {library?: SongLibrary}>(song: T): T {
    return withLibrary(song, libraryOfExport(song.library))
}

/** The receipt, when it is of that Published Song and version: a receipt of another is no use here. */
function receiptOf(source: PublishedSongSource, receipt: LibraryReceipt | undefined): LibraryReceipt | undefined {
    const read = readLibraryReceipt(receipt)
    return read !== undefined && read.song.id === source.id && read.song.version === source.version ? read : undefined
}

/**
 * What a Download remembers: the receipt it was handed for the Published Song and the version it
 * was taken from, or those two alone when no receipt came, and nothing it was published as,
 * whatever the file carried. The IDs come from the server's answers, so one the format would
 * refuse is a fault here, not a person's mistake.
 */
export function libraryOfDownload(source: PublishedSongSource, receipt?: LibraryReceipt): SongLibrary {
    const id = readPublishedSongId(source.id)
    const version = readPublishedSongVersion(source.version)
    if (id === undefined || version === undefined) throw new Error('Not a Published Song and version the format accepts')
    const handed = receiptOf({id, version}, receipt)
    return handed === undefined ? {downloadedFrom: {id, version}} : {receipt: handed}
}

/**
 * What a Download of the person's own Published Song remembers: where it came from, as any Download
 * (libraryOfDownload), and being published as it, with the same receipt, so that it is published
 * again as it.
 */
export function libraryOfOwnDownload(source: PublishedSongSource, receipt?: LibraryReceipt): SongLibrary {
    const download = libraryOfDownload(source, receipt)
    return {...download, publishedAs: copyPublishedAs({id: source.id}, download.receipt)}
}

/**
 * What a song remembers once published, or published again, as the Published Song `id`: that, with
 * the receipt the Song Library answered when it is of that song, and where a Download came from.
 * Published again as the very song it came from with its file (`withFile`), it is the author's own
 * song back, and no Download of it; with the text alone, its notes are still that version's, which
 * it keeps remembering.
 */
export function libraryAfterPublishing(
    library: SongLibrary | undefined,
    id: string,
    withFile = true,
    receipt?: LibraryReceipt
): SongLibrary {
    const published = readPublishedSongId(id)
    if (published === undefined) throw new Error('Not a Published Song ID the format accepts')
    const from = sourceOf(library)
    const kept = from !== undefined && (from.id !== published || !withFile)
    const read = readLibraryReceipt(receipt)
    const own = read !== undefined && read.song.id === published ? read : undefined
    return {
        ...(kept ? downloadPart(library) : {}),
        publishedAs: copyPublishedAs({id: published}, own),
    }
}

/**
 * `library` once the Published Songs that `shown` does not show are known to be gone from the Song
 * Library, each receipt by the song it names: a receipt of a song that is gone leaves its song and
 * version behind, as `downloadedFrom`, and the receipt inside `publishedAs` is removed. The names
 * and the signature leave the song, and what it was taken from and published as stay, so that the
 * receipt can be had again if the song comes back (ADR 0027). The same object when nothing changes.
 */
export function libraryWithoutGone(library: SongLibrary | undefined, shown: (id: string) => boolean): SongLibrary | undefined {
    if (library === undefined) return undefined
    const receipt = library.receipt
    const as = library.publishedAs
    const taken = receipt !== undefined && !shown(receipt.song.id)
    const own = as?.receipt !== undefined && !shown(as.id)
    if (!taken && !own) return library
    return nonEmpty({
        ...(taken && receipt !== undefined
            ? {downloadedFrom: {id: receipt.song.id, version: receipt.song.version}}
            : downloadPart(library)),
        ...(as && {publishedAs: copyPublishedAs(as, own ? undefined : as.receipt)}),
    })
}

/**
 * Where a receipt goes in what a song remembers: `taken`, in place of what says where the song was
 * taken from, or `own`, inside `publishedAs`.
 */
export type ReceiptPlace = 'taken' | 'own'

/**
 * `library` with a receipt the Song Library handed out put where it belongs: in place of what
 * says where the song was taken from, when it is of that song and version, and inside
 * `publishedAs`, when it is of the song published and, where a receipt is there already, of that
 * receipt's version: a song's notes are those of the version it was published as, so a receipt of
 * a later version, which is of other notes, never takes its place here (a publishing again writes
 * its own, libraryAfterPublishing). With `place`, it goes there or nowhere. The same object when it
 * belongs nowhere.
 */
export function libraryWithReceipt(library: SongLibrary | undefined, receipt: LibraryReceipt, place?: ReceiptPlace): SongLibrary | undefined {
    const read = readLibraryReceipt(receipt)
    if (library === undefined || read === undefined) return library
    const from = sourceOf(library)
    const as = library.publishedAs
    const taken = place !== 'own' && from !== undefined && from.id === read.song.id && from.version === read.song.version
    const own = place !== 'taken' && as !== undefined && as.id === read.song.id
        && (as.receipt === undefined || as.receipt.song.version === read.song.version)
    if (!taken && !own) return library
    return nonEmpty({
        ...(taken ? {receipt: read} : downloadPart(library)),
        ...(as && {publishedAs: copyPublishedAs(as, own ? read : as.receipt)}),
    })
}
