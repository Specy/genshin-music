// The shapes a song, a folder and a theme take in storage, and the one rule that splits a song into
// what lists read (its light part) and what only playing or editing it needs (its notes). Pure on
// purpose: every storage implementation and the move from the v4 stores share it, and it must
// behave the same in each (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md,
// "Records").
import type {SerializedSong} from "../../Songs/Song.svelte"
import type {SerializedFolder} from "../../Folder"
import type {SerializedTheme} from "../../theme/ThemeProvider.svelte"

/**
 * The fields that hold a song's notes, in every format a library may hold: `tracks` (composed v4
 * and later, recorded v3 and later, and VSRG, whose hit objects live in its tracks),
 * `columnTempos` and `columns` (composed), `notes` (recorded), and `songNotes` and `composedSong`,
 * the oldest format.
 */
export const NOTE_FIELDS = [
    "tracks",
    "columns",
    "notes",
    "columnTempos",
    "songNotes",
    "composedSong",
] as const
export type NoteField = (typeof NOTE_FIELDS)[number]

const NOTE_FIELD_SET: ReadonlySet<string> = new Set(NOTE_FIELDS)

export function isNoteField(key: string): key is NoteField {
    return NOTE_FIELD_SET.has(key)
}

/**
 * The song's own fields except its notes, as the storage hands them out. `_light` marks it as not
 * a whole song: it survives a spread, every write of a whole song refuses it, and it is never stored.
 */
export type LightSong = Omit<SerializedSong, NoteField> & {id: string, readonly _light: true}
/** What anything that writes a whole song takes: a light song does not fit. */
export type WholeSong = SerializedSong & {_light?: never}

export type StoredFields = {
    /** null for a song moved from the v4 stores */
    createdAt: number | null
    writtenAt: number | null
    /** raised by every put and patch */
    revision: number
    /** the v4 record this song was moved from */
    fromV4: IDBValidKey | null
}
/** A cache worked out from the song, never the truth. */
export type DerivedFields = {version: number} & Record<string, unknown>

export type SongDetailsRecord = {
    /** primary key, always equal to song.id */
    id: string
    /** list order, always a finite number */
    order: number
    /** the library this song came from (plan, "Ready for one App for every game") */
    game: string
    song: Omit<LightSong, "_light">
    stored: StoredFields
    derived: DerivedFields
}
export type SongNotesRecord = {id: string, fields: Partial<Record<NoteField, unknown>>}
export type FolderRecord = {
    id: string
    order: number
    game: string
    fromV4: IDBValidKey | null
    folder: SerializedFolder
}
export type ThemeRecord = {
    id: string
    order: number
    game: string
    fromV4: IDBValidKey | null
    theme: SerializedTheme
}

// `light[key] = value` with the key "__proto__" (an own key JSON.parse can make) would set the
// object's prototype instead of a field, and the field would be lost.
function setOwn(target: Record<string, unknown>, key: string, value: unknown) {
    Object.defineProperty(target, key, {value, enumerable: true, writable: true, configurable: true})
}

/**
 * The song's light part and its notes, by its own keys: a key in NOTE_FIELDS goes to `fields`,
 * every other key to `song`. Nothing is copied deeply, so both parts share their values with the
 * song. Throws for a light song: one would split into no notes, and storing that loses them.
 */
export function split(song: WholeSong & {id: string}): {
    song: SongDetailsRecord["song"]
    fields: SongNotesRecord["fields"]
} {
    if ("_light" in song) throw new TypeError("split: a light song has no notes to store")
    const light: Record<string, unknown> = {}
    const fields: Record<string, unknown> = {}
    const source = song as unknown as Record<string, unknown>
    for (const key of Object.keys(source)) {
        setOwn(isNoteField(key) ? fields : light, key, source[key])
    }
    return {song: light as SongDetailsRecord["song"], fields: fields as SongNotesRecord["fields"]}
}

/** The whole song again. Its key order can differ from the stored song's; nothing may rely on key order. */
export function join(song: SongDetailsRecord["song"], fields: SongNotesRecord["fields"]): SerializedSong {
    return {...song, ...fields} as SerializedSong
}

/** A new id for a song, folder or theme, in the shape every id the App made has (8-4-4-4 hex). */
export function newId(): string {
    function s4() {
        return Math.floor((1 + Math.random()) * 0x10000)
            .toString(16)
            .substring(1)
    }

    return s4() + s4() + "-" + s4() + "-" + s4() + "-" + s4()
}

// Compile-time facts `pnpm run check` holds the types to. The brand only protects the notes if the
// compiler refuses a light song wherever a whole one is written: if one of these stops holding,
// `check` fails here.
type Assert<T extends true> = T
type Not<T extends boolean> = T extends true ? false : true
type Assignable<From, To> = [From] extends [To] ? true : false
export type RecordTypeFacts = [
    // a light song, or a spread of one with a field changed, is not a whole song
    Assert<Not<Assignable<LightSong, WholeSong>>>,
    Assert<Not<Assignable<LightSong & {name: string}, WholeSong>>>,
    Assert<Not<Assignable<LightSong, WholeSong & {id: string}>>>,
    // every serialized song is a whole song, and a whole song is not a light one
    Assert<Assignable<SerializedSong, WholeSong>>,
    Assert<Not<Assignable<WholeSong, LightSong>>>,
]
