/**
 * The Last Editor of a song and the dates it was created and last changed (ADR 0027), as one rule
 * that every save an editor makes applies to the song exactly as it writes it:
 *
 * - the notes changed when their Notes Fingerprint is not the one the song had when it was last
 *   saved, or when there was nothing before (a song made in the App: a new song in a Composer, a
 *   recording, a MIDI import, a generated chart);
 * - when the notes changed, `updatedAt` becomes the time, whoever is at the device;
 * - when the notes changed and a person is signed in, `editedBy` names them, with the new
 *   fingerprint. The Last Editor setting plays no part here: it governs what leaves the person;
 * - when the notes changed and nobody is signed in, `editedBy` is left as it is, and then reads
 *   "changed since"; this device alone remembers that the change was made here, by the new
 *   `updatedAt` (editorIdentity.ts, recordSignedOutEdit), so that its rows count it as the
 *   person's own (songCredits.ts);
 * - `createdAt` is set when a song with nothing before is first saved;
 * - nothing else touches the three fields: a rename, a folder move, a change of instrument.
 *
 * The rule is worked out from the serialized song a save is about to write, not from the song
 * object, and written into that: reading the notes takes a moment, and an edit made in that
 * moment, or while the save waits its turn, would otherwise be written under a fingerprint taken
 * before it. The song object is told what was written, so that the open song and the stored one
 * agree.
 *
 * It is never applied where a song only arrives (a Download, an import of a song file, sync), which
 * is why it is called by the editors and not by the stores.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import {
  historyFields,
  readLastEditor,
  type LastEditor,
  type SongHistory,
  type WithHistory,
} from '$core/Songs/songHistory';
import { readMoment } from '$core/Songs/songLibrary';
import { editorOf, recordSignedOutEdit, type EditorIdentity } from '$core/Services/editorIdentity';
import { songService } from '$core/Services/SongService';
import { accountStore } from '$stores/AccountStore.svelte';
import { formatInTime, notesFingerprintOf } from './receipts';

/**
 * The three fields after a save: `held` as they were, `before` the fingerprint of the notes as
 * last saved (null when there was nothing before), `after` the fingerprint of the notes being
 * saved, `editor` whoever is signed in.
 */
export function historyAfterSave(
  held: SongHistory,
  before: string | null,
  after: string,
  editor: EditorIdentity | null,
  now: number
): SongHistory {
  if (before !== null && before === after) return held;
  const editedBy: LastEditor | undefined =
    editor === null ? held.editedBy : { ...editor, notes: after };
  const createdAt = held.createdAt ?? (before === null ? now : undefined);
  return {
    ...(editedBy !== undefined && { editedBy }),
    ...(createdAt !== undefined && { createdAt }),
    updatedAt: now,
  };
}

/** Who is signed in, as a save names them; null when nobody is. */
export function currentEditor(): EditorIdentity | null {
  const state = accountStore.state;
  return state.kind === 'signed-in' ? editorOf(state.profile.id) : null;
}

/** A song as an editor holds one: the three fields, what it knows of its notes before, its ID. */
export type EditorSong = WithHistory & { readonly id: string | null };

/**
 * The fingerprint of the song's notes as it was last saved: null when there was nothing before,
 * undefined when it cannot be known (what was before cannot be read), which changes nothing.
 * A song read from a stored one knows it from that (Song.deserializeTo), whatever has become of
 * the stored song since. A song object made with the ID of a stored one and knowing nothing (a
 * chart made again over one) is given what the stored song says of itself, and its notes before
 * are that song's.
 */
async function notesBeforeOf(song: EditorSong): Promise<string | null | undefined> {
  const known = song.notesBefore;
  if (known === null || typeof known === 'string') return known;
  if (known !== undefined) {
    const source = known.source();
    if (typeof source !== 'object' || source === null) return undefined;
    return (await notesFingerprintOf(source as SerializedSong)) ?? undefined;
  }
  if (song.id === null) return null;
  const stored = await songService.getSongById(song.id);
  if (stored === null) return null;
  if (song.editedBy === undefined && song.createdAt === undefined && song.updatedAt === undefined) {
    song.editedBy = readLastEditor(stored.editedBy);
    song.createdAt = readMoment(stored.createdAt);
    song.updatedAt = readMoment(stored.updatedAt);
  }
  return (await notesFingerprintOf(stored)) ?? undefined;
}

/**
 * Applies the rule to `serialized`, the song `song` exactly as a save is about to write it, and
 * tells the song object the same. It never refuses a save: a song whose notes cannot be read is
 * written as it is, and so is one saved while the code that reads them does not come in time
 * (receipts.ts, formatInTime); the next save then says of its notes what this one could not.
 */
export async function stampSaved(
  song: EditorSong,
  serialized: SerializedSong,
  now: number = Date.now()
): Promise<void> {
  try {
    if (!(await formatInTime())) return;
    const after = await notesFingerprintOf(serialized);
    if (after === null) return;
    const before = await notesBeforeOf(song);
    if (before !== undefined) {
      const held = historyFields(song);
      const editor = currentEditor();
      const next = historyAfterSave(held, before, after, editor, now);
      // The notes changed with nobody signed in: this device remembers that the change was made
      // here (editorIdentity.ts), as the song names nobody for it.
      if (next !== held && editor === null && next.updatedAt !== undefined)
        recordSignedOutEdit(next.updatedAt, held.updatedAt);
      song.editedBy = next.editedBy;
      song.createdAt = next.createdAt;
      song.updatedAt = next.updatedAt;
      if (next.editedBy === undefined) delete serialized.editedBy;
      else serialized.editedBy = { ...next.editedBy };
      if (next.createdAt === undefined) delete serialized.createdAt;
      else serialized.createdAt = next.createdAt;
      if (next.updatedAt === undefined) delete serialized.updatedAt;
      else serialized.updatedAt = next.updatedAt;
    }
    song.notesBefore = after;
  } catch (error) {
    console.warn('music: the Last Editor was not worked out', error);
  }
}

/**
 * `song` as an editor's save writes it: serialized as this is called, with the rule applied to
 * that. What the save then writes is this, not the song serialized again: an edit made meanwhile
 * belongs to the next save.
 */
export async function savedForm(
  song: EditorSong & { serialize(): SerializedSong },
  now: number = Date.now()
): Promise<SerializedSong> {
  const serialized = song.serialize();
  await stampSaved(song, serialized, now);
  return serialized;
}
