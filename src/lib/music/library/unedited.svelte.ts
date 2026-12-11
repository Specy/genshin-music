/**
 * Whether a Download of the person's is still as it was Downloaded, for the "⋯" menu of its row,
 * which offers no "Publish to the Song Library" for one that is: published, it would be the song it
 * came from over again. The rule: a song that remembers the Published Song and version it was
 * Downloaded from (songLibrary.ts, sourceOf), remembers no Published Song of its own (publishedAs),
 * and holds the notes of that version, measured by the Notes Fingerprint, as the Song Library
 * measures an exact copy, so that the menu offers the row exactly when the library could take the
 * song. The person's song keeps no mark of an edit, so its notes are what tells.
 *
 * A Download with a Library Receipt is told with no call and no file: the receipt holds the
 * fingerprint of the version it names (ADR 0027). The receipt's signature plays no part here: the
 * answer only decides what a menu offers, and a receipt the App cannot check yet (its key not
 * known to this build) still says what the Song Library answered. A Download with no receipt is
 * told as before receipts: the version's file is read once (kept.ts keeps it). The answer is kept
 * for the session, asked again only when the song itself changed. Loaded only while the music
 * switch is on; the song format, which reads the notes, only for a Download.
 *
 * A DAMAGED song (its notes gone: reading it whole rejects with SongDamaged) is not known, as a
 * song that is not stored: its notes are what tells, and it has none. Nothing is said of it here.
 * The Songs panel asks about every Download it lists with no press, so a rejection let through
 * would reach the shell's catch (AppInit), which says a damaged song as a press that opened it.
 */
import { SvelteMap } from 'svelte/reactivity';
import { SongDamaged } from '$core/Services/Database/songStorage';
import { songService } from '$core/Services/SongService';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { readSongLibrary, sourceOf, type PublishedSongSource } from '$core/Songs/songLibrary';
import type { MusicAppService } from '../service';
import { publishedSongFile } from './download';
import { readKeptSongFile } from './kept';
import { notesFingerprintOf } from '../receipts';

/** Each song asked about, by its ID: whether it is an unedited Download, and the song it was asked of. */
const answers = new SvelteMap<string, { readonly seen: string; readonly unedited: boolean }>();
/** The notes of each Published Song's version read, by `id:version`. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- what was read, never shown
const sourceNotes = new Map<string, Promise<string | null>>();

/** Whether the song `id` is a Download as it was Downloaded: undefined while it is not known. */
export function uneditedDownload(id: string | null): boolean | undefined {
  return id === null ? false : answers.get(id)?.unedited;
}

/** A short sum of a song as stored (FNV-1a), to tell whether it changed since it was asked about. */
function sumOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at++) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length}:${hash.toString(36)}`;
}

/** The Notes Fingerprint of a song (receipts.ts): null for what the format does not read as a song. */
function notesOf(song: SerializedSong): Promise<string | null> {
  return notesFingerprintOf(song);
}

/** The notes of the Published Song's version a Download came from: null when it cannot be read. */
function notesOfSource(service: MusicAppService, source: PublishedSongSource) {
  const key = `${source.id}:${source.version}`;
  let notes = sourceNotes.get(key);
  if (notes === undefined) {
    // Only the copy kept, as a Download keeps it: the panel lists Downloads, and a list never
    // fetches files under the Listening Limit [0042]. With none, the Download keeps its row.
    notes = readKeptSongFile(source).then((read) => (read === null ? null : notesOf(read.song)));
    sourceNotes.set(key, notes);
    // Not read (no answer, nothing kept): asked again next time.
    void notes.then(
      (read) => {
        if (read === null) sourceNotes.delete(key);
      },
      () => sourceNotes.delete(key)
    );
  }
  return notes;
}

/**
 * Finds out whether the song `id` is an unedited Download (uneditedDownload reads the answer), and
 * answers it: null when it could not be found out. A song that is not a Download is answered at
 * once. A Download's version is read only from the copy kept, unless `read` is 'fetched': Share, one
 * press for one song, reads the file as a listen does (the copy kept first, the Reader Pass carried),
 * so that a Download whose kept copy went is not taken for an edited one. A Download whose version
 * cannot be read (no answer, nothing kept) is answered as edited, and so keeps its row, and is asked
 * again next time. A damaged song is answered null and left unknown, so that its menu offers no
 * publishing of a song with no notes; any other failure to read the song rejects as it came.
 */
export async function askUnedited(
  service: MusicAppService | null,
  id: string,
  options: { readonly read: 'kept' | 'fetched' } = { read: 'kept' }
): Promise<boolean | null> {
  let song: SerializedSong | null;
  try {
    song = await songService.getSongById(id);
  } catch (error) {
    if (!(error instanceof SongDamaged)) throw error;
    song = null;
  }
  if (song === null) {
    answers.delete(id);
    return null;
  }
  const seen = sumOf(JSON.stringify(song));
  const known = answers.get(id);
  if (known?.seen === seen) return known.unedited;
  const library = readSongLibrary(song.library);
  const source = sourceOf(library);
  if (source === undefined || library?.publishedAs !== undefined) {
    answers.set(id, { seen, unedited: false });
    return false;
  }
  const unknown = { seen: '', unedited: false };
  const receipt = library?.receipt;
  if (receipt !== undefined) {
    const own = await notesOf(song);
    if (own === null) {
      answers.set(id, unknown);
      return null;
    }
    answers.set(id, { seen, unedited: own === receipt.notes });
    return own === receipt.notes;
  }
  if (service === null) {
    answers.set(id, unknown);
    return null;
  }
  try {
    const [own, kept] = await Promise.all([notesOf(song), notesOfSource(service, source)]);
    let theirs = kept;
    if (theirs === null && options.read === 'fetched') {
      const read = await publishedSongFile(service, source);
      theirs = read.ok ? await notesOf(read.song) : null;
    }
    if (own === null || theirs === null) {
      answers.set(id, unknown);
      return null;
    }
    answers.set(id, { seen, unedited: own === theirs });
    return own === theirs;
  } catch (error) {
    console.warn('library: whether a Download was edited was not found out', error);
    answers.set(id, unknown);
    return null;
  }
}
