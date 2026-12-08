/**
 * Whether a Download of the person's is still as it was Downloaded, for the "⋯" menu of its row,
 * which offers no "Publish to the Song Library" for one that is: published, it would be the song it
 * came from over again. The rule: a song that remembers the Published Song and version it was
 * Downloaded from (songLibrary.ts, downloadedFrom), remembers no Published Song of its own
 * (publishedAs), and holds the notes of that version, measured as the Song Library measures an exact
 * copy (the server's notesFingerprint, which the stand-in restates: standIn.ts), so that the menu
 * offers the row exactly when the library could take the song. The person's song keeps no mark of
 * an edit, so its notes are what tells: the version's file is read once (kept.ts keeps it), and the
 * answer is kept for the session, asked again only when the song itself changed. Loaded only while
 * the music switch is on; the song format, which reads the notes, only for a Download.
 */
import { SvelteMap } from 'svelte/reactivity';
import { songService } from '$core/Services/SongService';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { readSongLibrary, type PublishedSongSource } from '$core/Songs/songLibrary';
import type { MusicAppService } from '../service';
import { publishedSongFile } from './download';
import { readKeptSongFile } from './kept';
import { publishedCopyOf } from './publish.svelte';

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

/**
 * The notes of a song as an exact copy is measured: each note's start from the first note, how
 * long it is held and its Note Number from the octave of the lowest, in order and each once; null
 * for what the format does not read as a song.
 */
async function notesOf(song: SerializedSong): Promise<string | null> {
  const { readSong, timedNotes } = await import('@specy/song-format');
  const read = readSong(JSON.parse(JSON.stringify(publishedCopyOf(song))));
  if (!read.ok) return null;
  const notes = timedNotes(read.song).map((note) => ({
    timeMs: Math.round(note.timeMs),
    durationMs: Math.round(note.durationMs),
    key: note.key,
  }));
  const start = notes.reduce((first, note) => Math.min(first, note.timeMs), Infinity);
  const lowest = notes.reduce((low, note) => Math.min(low, note.key), Infinity);
  const octave = Number.isFinite(lowest) ? 12 * Math.floor(lowest / 12) : 0;
  const lines = new Set(
    notes.map((note) => `${note.timeMs - start}:${note.durationMs}:${note.key - octave}`)
  );
  return [...lines].sort().join(';');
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
 * again next time.
 */
export async function askUnedited(
  service: MusicAppService | null,
  id: string,
  options: { readonly read: 'kept' | 'fetched' } = { read: 'kept' }
): Promise<boolean | null> {
  const song = await songService.getSongById(id);
  if (song === null) {
    answers.delete(id);
    return null;
  }
  const seen = sumOf(JSON.stringify(song));
  const known = answers.get(id);
  if (known?.seen === seen) return known.unedited;
  const library = readSongLibrary(song.library);
  const source = library?.downloadedFrom;
  if (source === undefined || library?.publishedAs !== undefined) {
    answers.set(id, { seen, unedited: false });
    return false;
  }
  const unknown = { seen: '', unedited: false };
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
