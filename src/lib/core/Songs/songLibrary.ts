// What a song remembers of the Song Library: the optional `library` field of the song file format
// (packages/song-format, its songLibrarySchema). No page reads or sets it yet; the Song Library's
// pages will, through the functions here. The rules of who keeps what:
// - a Download remembers the Published Song and version it came from (libraryOfDownload);
// - a song a person published remembers the Published Song it was published as
//   (libraryAfterPublishing), so that it can be published again from its own row;
// - a Download of the person's own Published Song, of the App's own game, is their song back: it
//   remembers being published as it as well as where it came from (libraryOfOwnDownload), so that
//   it can be published again as it on a device that never had the song they published. Published
//   again as it with its file, it is no Download of it any more (libraryAfterPublishing);
// - a copy keeps where a Download came from and forgets what its original was published as
//   (libraryOfCopy, serializedCopy): publishing the copy again would replace the person's Published
//   Song with a song that was never its source. A copy of the author's own Download remembers
//   nothing, as a copy of the song they published does, and so does the song once that Published
//   Song is taken down. A copy is a person's "clone", the copy "keep both"
//   makes in a sync conflict, a conversion to the other game or to the other kind, and a file
//   exported for another person (FileService.prepareSongDownload). A backup is not a copy: it is
//   the person's own songs, to be restored as they were.
import type {SongLibrary} from "@specy/song-format"

export type {SongLibrary}

/**
 * A Published Song's ID as the format accepts it (its PUBLISHED_SONG_ID_PATTERN, the server
 * Contract's PublishedSongId). Restated rather than imported, so that the format's schemas stay
 * out of the App's bundle; test/songFormatDrift.test.ts pins the two together.
 */
export const PUBLISHED_SONG_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/

/** A Published Song's highest version, as the format accepts it (its LIMITS.publishedSongVersion). */
export const PUBLISHED_SONG_VERSION_MAX = Number.MAX_SAFE_INTEGER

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

/** The field as it is written: never an empty object, which the format refuses. */
function nonEmpty(library: SongLibrary): SongLibrary | undefined {
    return library.downloadedFrom === undefined && library.publishedAs === undefined ? undefined : library
}

/**
 * The `library` of a song as the App keeps it: each part that is well formed, and nothing when no
 * part is. A song comes from files and devices of any age, and the App reads what it can of one
 * (as it does a tempo it cannot use) rather than refuse it, so a malformed part is dropped, not
 * the song. What is kept is what the format accepts, so the App never writes a field a server
 * refuses.
 */
export function readSongLibrary(value: unknown): SongLibrary | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    const library: SongLibrary = {}
    const from = 'downloadedFrom' in value ? value.downloadedFrom : undefined
    if (typeof from === 'object' && from !== null && 'id' in from && 'version' in from) {
        const id = readPublishedSongId(from.id)
        const version = readPublishedSongVersion(from.version)
        if (id !== undefined && version !== undefined) library.downloadedFrom = {id, version}
    }
    const as = 'publishedAs' in value ? value.publishedAs : undefined
    if (typeof as === 'object' && as !== null && 'id' in as) {
        const id = readPublishedSongId(as.id)
        if (id !== undefined) library.publishedAs = {id}
    }
    return nonEmpty(library)
}

/** Whether two songs remember the same of the Song Library (each as readSongLibrary reads it). */
export function sameSongLibrary(a: SongLibrary | undefined, b: SongLibrary | undefined): boolean {
    return a?.downloadedFrom?.id === b?.downloadedFrom?.id
        && a?.downloadedFrom?.version === b?.downloadedFrom?.version
        && a?.publishedAs?.id === b?.publishedAs?.id
}

/** A copy that shares nothing with `library`, for a song's clone() and serialize(). */
export function copySongLibrary(library: SongLibrary | undefined): SongLibrary | undefined {
    if (library === undefined) return undefined
    return nonEmpty({
        ...(library.downloadedFrom && {downloadedFrom: {...library.downloadedFrom}}),
        ...(library.publishedAs && {publishedAs: {...library.publishedAs}}),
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
    const from = library?.downloadedFrom
    if (from === undefined || from.id === library?.publishedAs?.id) return undefined
    return {downloadedFrom: {...from}}
}

/** A serialized song as a copy of it remembers it (libraryOfCopy), with no `library` when nothing is left. */
export function serializedCopy<T extends {library?: SongLibrary}>(song: T): T {
    const copy = {...song}
    const library = libraryOfCopy(song.library)
    if (library === undefined) {
        delete copy.library
        return copy
    }
    return Object.assign(copy, {library})
}

/**
 * What a Download remembers: the Published Song and the version of the file it was taken from, and
 * nothing it was published as, whatever the file carried. The IDs come from the server's answers,
 * so one the format would refuse is a fault here, not a person's mistake.
 */
export function libraryOfDownload(source: PublishedSongSource): SongLibrary {
    const id = readPublishedSongId(source.id)
    const version = readPublishedSongVersion(source.version)
    if (id === undefined || version === undefined) throw new Error('Not a Published Song and version the format accepts')
    return {downloadedFrom: {id, version}}
}

/**
 * What a Download of the person's own Published Song remembers: where it came from, as any Download
 * (libraryOfDownload), and being published as it, so that it is published again as it.
 */
export function libraryOfOwnDownload(source: PublishedSongSource): SongLibrary {
    return {...libraryOfDownload(source), publishedAs: {id: source.id}}
}

/**
 * What a song remembers once published, or published again, as the Published Song `id`: that, and
 * where a Download came from. Published again as the very song it came from with its file
 * (`withFile`), it is the author's own song back, and no Download of it; with the text alone, its
 * notes are still that version's, which it keeps remembering.
 */
export function libraryAfterPublishing(library: SongLibrary | undefined, id: string, withFile = true): SongLibrary {
    const published = readPublishedSongId(id)
    if (published === undefined) throw new Error('Not a Published Song ID the format accepts')
    const from = library?.downloadedFrom
    const kept = from !== undefined && (from.id !== published || !withFile)
    return {...(kept && {downloadedFrom: {...from}}), publishedAs: {id: published}}
}
