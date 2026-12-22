/**
 * A song's file as it travels to and from the music App Service: the song exactly as the device
 * stores it, as JSON, compressed with gzip by fflate, which the app already ships for its backups.
 * gzip because every runtime can open it (a browser's DecompressionStream, a Worker, any tool).
 * The synchronous helpers here run inside the song-file Web Worker (./songFile.worker.ts, via
 * ./songFileWorker.ts) in the browser and directly in Node/tests/SSR.
 */
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type { SerializedSong, SongType } from '$core/Songs/Song.svelte';
import { canonicalJson } from '$core/utils/canonicalJson';

/** The compression a song's file is sent with, by name. */
export const SONG_FILE_COMPRESSION = 'gzip';

/** Default deflate level: within ~0–5% of level 9 in size while faster to compress. */
export const SONG_FILE_GZIP_LEVEL = 6;

const SONG_TYPES: readonly SongType[] = ['recorded', 'composed', 'midi', 'vsrg'];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

/**
 * Whether a value has the shape of a stored song: the fields every song class reads before it
 * looks at its notes. What the notes are is the song classes' business when the song is opened.
 */
export function isSerializedSong(value: unknown): value is SerializedSong {
  if (!isObject(value)) return false;
  return (
    isNullableString(value.id) &&
    isNullableString(value.folderId) &&
    typeof value.name === 'string' &&
    SONG_TYPES.some((type) => type === value.type) &&
    isObject(value.data) &&
    typeof value.bpm === 'number' &&
    typeof value.pitch === 'string' &&
    typeof value.version === 'number'
  );
}

/** The song as the device stores it, without the database's own key. */
function withoutDbKey(song: SerializedSong): Record<string, unknown> {
  return Object.fromEntries(Object.entries(song).filter(([key]) => key !== '_id'));
}

export function encodeSongFile(song: SerializedSong): Uint8Array<ArrayBuffer> {
  return new Uint8Array(
    gzipSync(strToU8(JSON.stringify(withoutDbKey(song))), { level: SONG_FILE_GZIP_LEVEL })
  );
}

/**
 * The song a file holds, under the ID the service gave it, or null when the file is no song: not
 * gzip, not JSON, or not shaped as a stored song.
 */
export function decodeSongFile(bytes: Uint8Array, id: string): SerializedSong | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(gunzipSync(bytes)));
  } catch {
    return null;
  }
  if (!isSerializedSong(parsed)) return null;
  const song = { ...parsed, id };
  return isSerializedSong(song) ? song : null;
}

/** Whether two songs hold the same thing, whatever order their fields were written in. */
export function sameSong(a: SerializedSong, b: SerializedSong): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/**
 * The song's content as one string: everything beside its ID, name and folder, and what it
 * remembers of the Song Library (songLibrary.ts), which is written as a name is: no part of the
 * song's content. Two songs with the same content give the same string.
 */
export function songContentKey(song: SerializedSong): string {
  return canonicalJson({ ...song, id: null, name: '', folderId: null, library: undefined });
}

/**
 * The song's content as an import compares it with the songs on the device: as songContentKey, and
 * also without its Last Editor and the dates it was created and last changed (songHistory.ts). A
 * file of a song that is already here is that song whoever it names and whenever it says it was
 * made: an export with the Last Editor off, or one from before these fields, is no second song.
 * Sync goes by songContentKey: there the three fields are part of what a song is.
 */
export function songImportKey(song: SerializedSong): string {
  return songContentKey({
    ...song,
    editedBy: undefined,
    createdAt: undefined,
    updatedAt: undefined,
  });
}

/**
 * What an edit made by a build from before accounts (5.x and older) changes of a song, as one string:
 * the whole song, its name and folder included, without its ID and the fields such a build does not
 * know. It leaves those out of any song it saves, so a song it opened and saved again is not edited
 * for that: what the song remembers of the Song Library, its Last Editor, its two dates and its
 * Tracks' colours. `song` is in the current format (serviceSong.ts inCurrentFormat).
 */
export function songEditKey(song: SerializedSong): string {
  return canonicalJson({
    ...song,
    id: null,
    library: undefined,
    editedBy: undefined,
    createdAt: undefined,
    updatedAt: undefined,
    ...('tracks' in song && Array.isArray(song.tracks) && { tracks: song.tracks.map(uncolored) }),
  });
}

/** A song's Track without its Track Colour, which only a colour someone picked is stored as. */
function uncolored(track: unknown): unknown {
  if (!isObject(track) || !isObject(track.instrument)) return track;
  return { ...track, instrument: { ...track.instrument, color: undefined } };
}

/** Whether two songs hold the same thing beside their ID, name, folder and Song Library details. */
export function sameContent(a: SerializedSong, b: SerializedSong): boolean {
  return songContentKey(a) === songContentKey(b);
}
