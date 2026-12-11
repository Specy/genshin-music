// Who the Last Editor of a song is while a person is signed in, as this device last read it, and
// which people turned the Last Editor off (ADR 0027). Kept on the device because both are needed
// with no network and no sign-in: a save made offline still names the person as their public
// profile shows them, and a file exported after signing out still leaves out a person who turned
// it off here. The Last Editor setting governs what leaves the person, not what is stored: the
// App goes on writing the Last Editor on the device, and takes it out of a file exported for
// another person (withoutEditorsOff); the music App Service does the same for a Share Link.
import {APP_NAME} from "$core/legacyConfig"
import {PROFILE_HANDLE_PATTERN, PROFILE_ID_PATTERN, readMatching, readShownText} from "../Songs/songLibrary"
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
