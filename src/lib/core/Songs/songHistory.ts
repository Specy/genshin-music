// What a song says of itself beside its notes (ADR 0027): its Last Editor, the person it names as
// the last to change its notes while signed in, and the dates it was created and last changed.
// They are three optional fields of the song file format (packages/song-format, its
// songHistoryFields), unsigned, so to anyone else a claim; the dates are for sorting and showing
// only. Here they are read, written and carried from a song to its copies. When they change is
// one rule, in music/lastEditor.ts, which every save an editor makes applies.
import type {LastEditor} from "@specy/song-format"
import {
    NOTES_FINGERPRINT_PATTERN,
    PROFILE_HANDLE_PATTERN,
    PROFILE_ID_PATTERN,
    readMatching,
    readMoment,
    readShownText,
} from "./songLibrary"

export type {LastEditor}

/** The three fields as a song file holds them: each absent when the song says nothing of it. */
export type SongHistory = {
    editedBy?: LastEditor
    createdAt?: number
    updatedAt?: number
}

/**
 * What a song object knows of the Notes Fingerprint its notes had when it was last saved, which is
 * what the Last Editor rule compares a save against. Never serialized.
 * - undefined: not known yet. It is worked out from the stored song at the first save.
 * - null: there was nothing before. The song was made in the App and has not been saved.
 * - a text: the fingerprint as last saved.
 * - a source: the song is a conversion of another, not saved yet, and what was before is that
 *   song's notes, read when the first save needs them.
 */
export type NotesBefore = undefined | null | string | {readonly source: () => unknown}

/** A song as these functions see one: the three fields and what it knows of its notes before. */
export interface WithHistory {
    editedBy: LastEditor | undefined
    createdAt: number | undefined
    updatedAt: number | undefined
    notesBefore: NotesBefore
}

/**
 * A Last Editor as the App keeps one, or nothing. The ID and the fingerprint make one; a handle or
 * a name that is not well formed is left out, and the rest kept. What is kept is what the format
 * accepts.
 */
export function readLastEditor(value: unknown): LastEditor | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    const id = 'id' in value ? readMatching(value.id, PROFILE_ID_PATTERN) : undefined
    const notes = 'notes' in value ? readMatching(value.notes, NOTES_FINGERPRINT_PATTERN) : undefined
    if (id === undefined || notes === undefined) return undefined
    const handle = 'handle' in value ? readMatching(value.handle, PROFILE_HANDLE_PATTERN) : undefined
    const name = 'name' in value ? readShownText(value.name) : undefined
    return {id, ...(handle !== undefined && {handle}), ...(name !== undefined && {name}), notes}
}

/** Reads the three fields of a stored song into a song object. */
export function readHistoryInto(to: WithHistory, from: {editedBy?: unknown, createdAt?: unknown, updatedAt?: unknown}): void {
    to.editedBy = readLastEditor(from.editedBy)
    to.createdAt = readMoment(from.createdAt)
    to.updatedAt = readMoment(from.updatedAt)
}

/** The three fields for a serialized song: each absent when the song says nothing of it. */
export function historyFields(song: WithHistory): SongHistory {
    return {
        ...(song.editedBy !== undefined && {editedBy: {...song.editedBy}}),
        ...(song.createdAt !== undefined && {createdAt: song.createdAt}),
        ...(song.updatedAt !== undefined && {updatedAt: song.updatedAt}),
    }
}

/** A clone is the same song: it keeps the three fields, and what the song knows of its notes before. */
export function copyHistory(from: WithHistory, to: WithHistory): void {
    to.editedBy = from.editedBy === undefined ? undefined : {...from.editedBy}
    to.createdAt = from.createdAt
    to.updatedAt = from.updatedAt
    to.notesBefore = from.notesBefore
}

/**
 * A conversion (to the other kind, to the other game) is a new song made of another: it keeps the
 * three fields, and what was before is its source's notes, so that the rule decides at its first
 * save whether converting changed them. `source` gives the source as it is serialized.
 */
export function carryHistory(from: WithHistory, to: WithHistory, source: () => unknown): void {
    to.editedBy = from.editedBy === undefined ? undefined : {...from.editedBy}
    to.createdAt = from.createdAt
    to.updatedAt = from.updatedAt
    to.notesBefore = typeof from.notesBefore === 'string' || from.notesBefore === null ? from.notesBefore : {source}
}
