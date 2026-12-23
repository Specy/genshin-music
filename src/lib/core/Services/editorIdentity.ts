// Who the Last Editor of a song is while a person is signed in, as this device last read it, and
// which people turned the Last Editor off (ADR 0027). Kept on the device because both are needed
// with no network and no sign-in: a save made offline still names the person as their public
// profile shows them, and a file exported after signing out still leaves out a person who turned
// it off here. The Last Editor setting governs what leaves the person, not what is stored: the
// App goes on writing the Last Editor on the device, and takes it out of a file exported for
// another person (withoutEditorsOff); the music App Service does the same for a Share Link.
import {APP_NAME} from "$core/legacyConfig"
import {PROFILE_HANDLE_PATTERN, PROFILE_ID_PATTERN, readMatching, readMoment, readShownText} from "../Songs/songLibrary"
import type {LastEditor} from "../Songs/songHistory"

/** A person as a save names them: their profile's ID, and their handle and name as their public profile shows them. */
export type EditorIdentity = Omit<LastEditor, 'notes'>

/** What the music App Service answers of the person's own profile that bears on the Last Editor. */
export interface EditorProfile {
    readonly id: string
    /** Whether the Last Editor is on for what leaves the person. */
    readonly signsEdits: boolean
    /** How a public answer names the person now; null while their profile is not public. */
    readonly shownAs: {readonly handle: string, readonly name: string | null} | null
}

type Kept = {handle?: string, name?: string, signsEdits: boolean}

const STORAGE_KEY = `${APP_NAME}_Last_Editor`

function readAll(): Record<string, Kept> {
    try {
        const stored: unknown = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '{}')
        if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {}
        const all: Record<string, Kept> = {}
        for (const [id, value] of Object.entries(stored)) {
            if (!PROFILE_ID_PATTERN.test(id) || typeof value !== 'object' || value === null) continue
            const handle = 'handle' in value ? readMatching(value.handle, PROFILE_HANDLE_PATTERN) : undefined
            const name = 'name' in value ? readShownText(value.name) : undefined
            const signsEdits = !('signsEdits' in value) || value.signsEdits !== false
            all[id] = {...(handle !== undefined && {handle}), ...(name !== undefined && {name}), signsEdits}
        }
        return all
    } catch {
        return {}
    }
}

/** Keeps what the service answered of a person's own profile, for the saves and exports made without it. */
export function rememberEditor(profile: EditorProfile): void {
    if (!PROFILE_ID_PATTERN.test(profile.id)) return
    const handle = readMatching(profile.shownAs?.handle, PROFILE_HANDLE_PATTERN)
    const name = readShownText(profile.shownAs?.name)
    const all = readAll()
    all[profile.id] = {...(handle !== undefined && {handle}), ...(name !== undefined && {name}), signsEdits: profile.signsEdits}
    try {
        globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(all))
    } catch {
        // Not kept (storage full or refused): the next read of the profile keeps it again.
    }
}

/** The person signed in as a save names them: the ID always, the handle and name as last read here. */
export function editorOf(profileId: string): EditorIdentity | null {
    if (!PROFILE_ID_PATTERN.test(profileId)) return null
    const kept = readAll()[profileId]
    return {id: profileId, ...(kept?.handle !== undefined && {handle: kept.handle}), ...(kept?.name !== undefined && {name: kept.name})}
}

/** Whether the Last Editor is on for the person, as last read here: on until they turn it off. */
export function signsEdits(profileId: string): boolean {
    return readAll()[profileId]?.signsEdits !== false
}

/**
 * The profiles this device remembers having signed in: each one whose profile it read. While
 * nobody is signed in, a song whose Last Editor is one of them reads as the person's own.
 */
export function rememberedEditors(): ReadonlySet<string> {
    return new Set(Object.keys(readAll()))
}

/** The profiles that turned the Last Editor off, as this device last read them. */
export function editorsOff(): ReadonlySet<string> {
    return new Set(Object.entries(readAll()).flatMap(([id, kept]) => kept.signsEdits ? [] : [id]))
}

/**
 * A serialized song as a file for another person carries it: with no Last Editor that names a
 * person who turned it off on this device, and otherwise as it is.
 */
export function withoutEditorsOff<T extends {editedBy?: {id: string} | undefined}>(song: T, off: ReadonlySet<string> = editorsOff()): T {
    if (song.editedBy === undefined || !off.has(song.editedBy.id)) return song
    const copy = {...song}
    delete copy.editedBy
    return copy
}

// The edits this device made while nobody was signed in. Such a save moves a song's `updatedAt`
// and names nobody (music/lastEditor.ts), so the song alone cannot tell it from an edit made
// elsewhere; the device remembers the moment of each, and a song whose `updatedAt` is one of them
// was last changed here, by the person at the device. A moment rather than a song's ID: a new song
// has no ID yet when it is stamped, the moment is inside the song, a file from someone else carries
// another one, and the person's own file, exported and imported back here, still matches. Kept on
// this device only: never part of a song, never synced, never exported.

const SIGNED_OUT_EDITS_KEY = `${APP_NAME}_Signed_Out_Edits`

/** The moments recorded, as stored: an array of whole milliseconds; anything else is dropped. */
function readSignedOutEdits(): number[] {
    try {
        const stored: unknown = JSON.parse(globalThis.localStorage?.getItem(SIGNED_OUT_EDITS_KEY) ?? '[]')
        if (!Array.isArray(stored)) return []
        return stored.filter((moment): moment is number => readMoment(moment) !== undefined)
    } catch {
        return []
    }
}

function writeSignedOutEdits(moments: readonly number[]): void {
    try {
        if (moments.length === 0) globalThis.localStorage?.removeItem(SIGNED_OUT_EDITS_KEY)
        else globalThis.localStorage?.setItem(SIGNED_OUT_EDITS_KEY, JSON.stringify(moments))
    } catch {
        // Not kept (storage full or refused): the edit then reads as nobody's, as before this record.
    }
}

/** The moments of the note-changing saves this device made while nobody was signed in. */
export function signedOutEdits(): ReadonlySet<number> {
    return new Set(readSignedOutEdits())
}

/**
 * Records a note-changing save made while nobody was signed in, which gave its song the
 * `updatedAt` `moment`, and drops the song's `previous` one, so that the record holds about one
 * moment for each song.
 */
export function recordSignedOutEdit(moment: number, previous: number | undefined): void {
    if (readMoment(moment) === undefined) return
    const kept = readSignedOutEdits().filter(held => held !== moment && held !== previous)
    writeSignedOutEdits([...kept, moment])
}

/**
 * How long a moment is kept while no stored song has it: a save is stamped before it is written,
 * and can wait its turn behind sync, so a moment recorded just now may not be any song's yet.
 */
const SIGNED_OUT_EDIT_GRACE_MS = 60 * 60 * 1000

/**
 * Drops every moment that is no song's `updatedAt` any more, `stored` being those of the songs on
 * the device, so that the record cannot grow without bound; a moment recorded within the last hour
 * stays, as its save may not be written yet. Writes only when it drops one.
 */
export function keepSignedOutEdits(stored: ReadonlySet<number>, now: number = Date.now()): void {
    const held = readSignedOutEdits()
    const kept = held.filter(moment => stored.has(moment) || Math.abs(now - moment) < SIGNED_OUT_EDIT_GRACE_MS)
    if (kept.length !== held.length) writeSignedOutEdits(kept)
}
