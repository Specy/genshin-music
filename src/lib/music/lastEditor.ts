/**
 * The Last Editor of a song and the dates it was created and last changed (ADR 0027), as one rule
 * that every save an editor makes applies to the song object before it is serialized, so that the
 * open song and the stored one agree:
 *
 * - the notes changed when their Notes Fingerprint is not the one the song had when it was last
 *   saved, or when there was nothing before (a song made in the App: a new song in a Composer, a
 *   recording, a MIDI import, a generated chart);
 * - when the notes changed, `updatedAt` becomes the time, whoever is at the device;
 * - when the notes changed and a person is signed in, `editedBy` names them, with the new
 *   fingerprint. The Last Editor setting plays no part here: it governs what leaves the person;
 * - when the notes changed and nobody is signed in, `editedBy` is left as it is, and then reads
 *   "changed since";
 * - `createdAt` is set when a song with nothing before is first saved;
 * - nothing else touches the three fields: a rename, a folder move, a change of instrument.
 *
 * It is never applied where a song only arrives (a Download, an import of a song file, sync), which
 * is why it is called by the editors and not by the stores.
 */
import type { Song, SerializedSong } from '$core/Songs/Song.svelte';
import { readLastEditor, type LastEditor, type SongHistory } from '$core/Songs/songHistory';
import { readMoment } from '$core/Songs/songLibrary';
import { editorOf, type EditorIdentity } from '$core/Services/editorIdentity';
import { songService } from '$core/Services/SongService';
import { accountStore } from '$stores/AccountStore.svelte';
import { notesFingerprintOf } from './receipts';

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

/**
 * The fingerprint of the song's notes as it was last saved: null when there was nothing before,
 * undefined when it cannot be known (what was before cannot be read), which changes nothing.
 * A song object that does not know it yet is given what the stored song says of itself, when the
 * object says nothing: a song made again over a stored one keeps its history.
 */
async function notesBeforeOf(song: Song): Promise<string | null | undefined> {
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
 * Applies the rule to a song an editor is about to save. It never refuses or delays a save by
 * more than reading the notes: a song whose notes cannot be read is left as it is.
 */
export async function stampEdit(song: Song, now: number = Date.now()): Promise<void> {
  try {
    const after = await notesFingerprintOf(song.serialize() as SerializedSong);
    if (after === null) return;
    const before = await notesBeforeOf(song);
    if (before !== undefined) {
      const next = historyAfterSave(
        {
          ...(song.editedBy !== undefined && { editedBy: song.editedBy }),
          ...(song.createdAt !== undefined && { createdAt: song.createdAt }),
          ...(song.updatedAt !== undefined && { updatedAt: song.updatedAt }),
        },
        before,
        after,
        currentEditor(),
        now
      );
      song.editedBy = next.editedBy;
      song.createdAt = next.createdAt;
      song.updatedAt = next.updatedAt;
    }
    song.notesBefore = after;
  } catch (error) {
    console.warn('music: the Last Editor was not worked out', error);
  }
}
