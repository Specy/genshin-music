/**
 * A song's file as it travels to and from the music App Service: the song exactly as the device
 * stores it, as JSON, compressed with gzip by fflate, which the app already ships for its backups.
 * gzip because every runtime can open it (a browser's DecompressionStream, a Worker, any tool).
 * The synchronous helpers here run inside the song-file Web Worker (./songFile.worker.ts, via
 * ./songFileWorker.ts) in the browser and directly in Node/tests/SSR.
 */
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type { SerializedSong, SongType } from '$core/Songs/Song.svelte';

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

/** JSON with every object's keys in order, so that two equal songs read the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value)) {
    const keys = Object.keys(value)
      .filter((key) => key !== '_id' && value[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Whether two songs hold the same thing, whatever order their fields were written in. */
export function sameSong(a: SerializedSong, b: SerializedSong): boolean {
  return canonical(a) === canonical(b);
}

/**
 * Whether two songs hold the same thing beside their ID, name and folder, and what they remember of
 * the Song Library (songLibrary.ts), which is written as a name is: no part of the song's content.
 */
export function sameContent(a: SerializedSong, b: SerializedSong): boolean {
  const bare = (song: SerializedSong) =>
    canonical({ ...song, id: null, name: '', folderId: null, library: undefined });
  return bare(a) === bare(b);
}
