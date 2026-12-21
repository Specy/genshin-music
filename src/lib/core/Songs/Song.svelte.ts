import {APP_NAME, type Pitch, PITCHES} from "$core/legacyConfig"
import {InstrumentData, type SerializedInstrumentData, type SongData} from "./SongClasses"
import {AppError} from "../Errors"
import {readSongLibrary, type SongLibrary} from "./songLibrary"
import {readHistoryInto, type LastEditor, type NotesBefore, type SongHistory} from "./songHistory"

//bad thing i need to do to fix type infer
export interface SongStorable {
    id: string | null,
    folderId: string | null
    name: string
    type: SongType
    _thisIsNotASerializedSong: null
}

export type SongType = 'recorded' | 'composed' | 'midi' | 'vsrg'

export interface SerializedSong {
    id: string | null,
    type: SongType
    folderId: string | null,
    name: string,
    data: SongData,
    bpm: number,
    pitch: Pitch,
    version: number,
    // Absent in composed v4 / recorded v3, where each serialized track embeds its own
    // instrument; still present in vsrg and every legacy version.
    instruments?: SerializedInstrumentData[]
    /** What the song remembers of the Song Library (songLibrary.ts); absent when nothing. */
    library?: SongLibrary
    /** Its Last Editor and the dates it was created and last changed (songHistory.ts); each absent when nothing. */
    editedBy?: SongHistory['editedBy']
    createdAt?: number
    updatedAt?: number
}

/**
 * `.svelte.ts` because the scalars below are `$state` (2026-08-06 reactive-model plan, phase 1):
 * the composer used to publish every edit by CLONING the song, which gave every column and note a
 * new identity. Signals replace that. Every importer's specifier therefore carries the `.svelte`
 * segment ('$core/Songs/Song.svelte'), the same convention Instrument.svelte.ts and
 * ThemeProvider.svelte.ts already use - see VisualSong.ts's header.
 *
 * Which fields are signals is decided by CHANGE CADENCE, not by "is it observed": the five below
 * are watched independently by different parts of the UI (the title bar, the page metadata, the
 * song rows, the settings panel), so they each get their own. `data`, `type` and `version` are
 * write-once metadata nothing re-renders on and stay plain.
 *
 * Consequences of `$state` on a class field, which are load-bearing here:
 * - it compiles to a private source plus a PROTOTYPE get/set accessor pair, so external writes
 *   (`song.name = x`, `Song.deserializeTo`'s `to.bpm = ...`) keep working exactly as before;
 * - but the field is no longer an own enumerable property, so nothing may ENUMERATE a song
 *   instance. Persistence goes through serialize(); stripMetadata below takes an already
 *   -serialized object. Keep it that way.
 * - a SUBCLASS must never re-declare one of these fields: with `useDefineForClassFields` (target
 *   esnext) a bare `name: string` in a subclass defines an own property that shadows the accessor
 *   and silently kills the signal. RecordedSong used to re-declare `instruments`; it no longer does.
 */
export abstract class Song<T = any, T2 extends SerializedSong = any, T3 = number> {
    id: string | null = $state(null)
    type: SongType
    folderId: string | null = $state(null)
    name: string = $state("")
    data: SongData
    bpm: number = $state(220)
    pitch: Pitch = $state("C")
    version: T3

    //TODO Might not be ideal to have instrument data here
    //One signal for the whole roster (the inventory's `instruments`): the layer panel, the
    //keyboard and the canvas all re-read the entire array whenever any of it changes, so
    //per-instrument granularity would buy nothing. It lives on the base class because the field
    //always has - RecordedSong/VsrgSong inherit a signal they never observe, which costs one
    //source per song.
    //
    //`$state.raw`, not `$state`: the array handed out here must stay PLAIN. The composer's
    //renderer indexes it per note on every draw (ComposerRendererState.instruments), and a deep
    //`$state` array makes each of those element reads a Proxy trap plus a dependency
    //registration - measured ~20x the cost of a plain read, hundreds of reads per draw. Raw keeps
    //the whole-array signal (the accessor pair is identical, so `song.instruments = [...]`,
    //deserializeTo and the settings dispatch path are untouched) and drops the per-index sources,
    //which nothing reads.
    //THE RULE THAT COMES WITH IT: changing the roster means assigning a new array. An in-place
    //`instruments[i] = x` or `.push()` compiles, mutates, and publishes NOTHING.
    instruments: InstrumentData[] = $state.raw([])

    /**
     * Notes the LEGACY cross-game remap discarded while deserializing this song. Two discards,
     * both counted, both cross-game only:
     * - a source button index with no slot in the target game's keyboard (Genshin's top octave
     *   has no Sky button, `importPositions[index] === -1`);
     * - a remapped index with no button on the decoding instrument (`legacyIndexToId` returns
     *   null, e.g. a Genshin index against Sky's 8-button DunDun table).
     *
     * A SAME-GAME legacy load hits the second discard too - that is the historic silent ghost
     * note, inaudible in the legacy runtime as well - and deliberately does not count it.
     *
     * A dropped note is NOT a Stranded Note - it is gone, so countStrandedNotes() cannot see it -
     * yet the user loses it just the same, which is why the import warning reads both. Transient
     * and deliberately plain: set by the deserializers, never serialized, never cloned, and read
     * by the import surfaces right after parseSong.
     */
    legacyDroppedNotes = 0

    /**
     * What the song remembers of the Song Library (songLibrary.ts): plain, since nothing shows it
     * yet. clone() keeps it whole, being the same song; a copy, a conversion and an export for
     * another person forget `publishedAs` through libraryOfCopy.
     */
    library: SongLibrary | undefined = undefined

    /**
     * The Last Editor and the dates the song was created and last changed (songHistory.ts): plain,
     * as `library` is. They change by one rule, which every save an editor makes applies to the
     * song object before it is serialized (music/lastEditor.ts). clone() keeps them, and a
     * conversion carries them to the song it makes.
     */
    editedBy: LastEditor | undefined = undefined
    createdAt: number | undefined = undefined
    updatedAt: number | undefined = undefined
    /** The Notes Fingerprint of the song as it was last saved, as far as this object knows it. Never serialized. */
    notesBefore: NotesBefore = undefined

    constructor(name: string, version: T3, type: SongType, data?: SongData) {
        this.name = name
        this.version = version
        this.type = type
        this.data = {
            isComposed: false,
            isComposedVersion: false,
            appName: APP_NAME,
            ...data
        }
    }

    static stripMetadata(song: SerializedSong): SerializedSong {
        const obj = {...song}
        //@ts-ignore
        delete obj._id
        return obj
    }

    static getSongType(song: SerializedSong | SongStorable): SongType | null {
        if (song.type) return song.type
        //@ts-ignore legacy format support
        if (song.data?.isComposedVersion === true) return "composed"
        //@ts-ignore
        if (song.data?.isComposedVersion === false) return 'recorded'
        return null
    }

    static deserializeTo<T extends Song>(to: T, fromSong: Partial<SerializedSong>): T {
        const sanitizedBpm = Number(fromSong.bpm)
        const instruments = Array.isArray(fromSong.instruments) ? fromSong.instruments.map(InstrumentData.deserialize) : []
        //read through storedScalar and songNameOf, not `??`: see them for what a stored record
        //can hold here and why it must not reach a `$state` field
        to.id = storedScalar(fromSong.id, null)
        to.folderId = storedScalar(fromSong.folderId, null)
        to.name = songNameOf(fromSong.name)
        //only the header's own keys: a stored song can hold others here, left by an older app, and
        //the music App Service refuses a song with a key it does not know
        const {isComposed, isComposedVersion, appName} = {...to.data, ...fromSong.data}
        to.data = {isComposed, isComposedVersion, appName}
        to.bpm = Number.isFinite(sanitizedBpm) ? sanitizedBpm : 220
        to.pitch = PITCHES.includes(fromSong.pitch!) ? fromSong.pitch! : "C"
        to.instruments = instruments
        to.library = readSongLibrary(fromSong.library)
        readHistoryInto(to, fromSong)
        //what the Last Editor rule compares the first save against (music/lastEditor.ts): the
        //notes of the song this one was read from, whatever becomes of the stored song meanwhile
        to.notesBefore = {source: () => fromSong}
        return to
    }


    static roundTime(time: number){
        return Math.round(time)
    }

    abstract serialize(): T2

    abstract clone(): T
}

/**
 * A stored value for one of a song's `$state` scalars: the value itself, or `otherwise` when the
 * record holds nothing there, or holds an object or an array (a hand-edited file, another tool's
 * export, a damaged record).
 *
 * Why an object must not get through: a `$state` field makes a reactive proxy of an object it is
 * given, `serialize()` then hands that proxy out, and IndexedDB refuses to store it
 * (DataCloneError). The song would open and could never be saved again. A string, a number or a
 * boolean is kept exactly as the record has it, as `??` kept it before.
 */
export function storedScalar<T>(stored: unknown, otherwise: T): T {
    if (stored === undefined || stored === null) return otherwise
    if (typeof stored === 'object' || typeof stored === 'function') return otherwise
    return stored as T
}

/**
 * A song's name as text, whatever the stored record holds: the text itself (an empty one stays
 * empty), a number as its digits, and "Untitled" for anything else, as for a record with no name.
 * The rest of the App reads a name as text (it searches and sorts by it), and an object there
 * could not be stored again: see storedScalar.
 */
export function songNameOf(stored: unknown): string {
    if (typeof stored === 'string') return stored
    if (typeof stored === 'number' && Number.isFinite(stored)) return String(stored)
    return "Untitled"
}

/**
 * The one case no deserializer can decode: a file written by a NEWER build than this one.
 *
 * Every song class dispatches on `version` and treats what it does not recognise as its OLDEST
 * format, so without this an unknown higher version would be read through the frozen legacy
 * tables and come back SILENTLY EMPTY - a vsrg v4's hit objects lose every note, a recorded v5
 * lands in the library with zero notes - instead of being reported. Each class states the
 * newest version it knows (its LATEST_VERSION) and calls this first; the import path catches per
 * song (FileService.importUnknownFile) and shows the message beside the file's name.
 *
 * Only versions ABOVE what the class knows are rejected. An unknown LOWER one keeps falling to
 * the legacy path it has always taken - those files predate the version field and there is
 * nothing newer about them.
 */
export function assertKnownSongVersion(type: SongType, version: unknown, latestKnown: number): void {
    if (typeof version === 'number' && version > latestKnown) {
        throw new AppError(
            `This ${type} song is saved in format v${version}, but this version of the app only reads up to v${latestKnown}. Update the app to open it.`
        )
    }
}


export function extractStorable<T extends SerializedSong>(song: T): SongStorable {
    return {
        id: song.id,
        folderId: song.folderId,
        name: song.name,
        type: song.type,
        _thisIsNotASerializedSong: null,
    }
}