/**
 * What a Share Link's picture shows of its song (its instruments, its length, its Complexity),
 * worked out from the song's file as the endpoint draws the picture. The link's read gives none of
 * it, and its page works the same out in the browser once it has read the file
 * ($lib/music/sharedSong.ts, sharedFacts): both use the song format package, as the service does
 * for a Published Song, so the picture and the page say the same.
 *
 * The file is the one `public.shares.file` answers: gzip of JSON, as the sharer's App sent it. The
 * format's reading is loaded only here, as a drawing needs it.
 */
import { gunzipSync, strFromU8 } from 'fflate';
import { COMPLEXITY_LEVELS, SONG_FILE_MAX_UNPACKED_BYTES } from '$lib/music/contract';
import { cardFacts, type CardFacts } from '$lib/music/library/previewCard';

/**
 * The size a gzip file says it unpacks to, from its last four bytes. The service takes no song
 * past SONG_FILE_MAX_UNPACKED_BYTES; nothing larger is unpacked here either.
 */
function unpackedSize(bytes: Uint8Array): number {
  if (bytes.length < 18) return Infinity;
  const end = bytes.length;
  return (
    (bytes[end - 4] | (bytes[end - 3] << 8) | (bytes[end - 2] << 16) | (bytes[end - 1] << 24)) >>> 0
  );
}

/**
 * The facts of the song `file` holds, or null for what a picture names none of: a file that is not
 * gzip of JSON, one the format refuses, or a chart, which the App does not share.
 */
export async function factsOfSongFile(file: Uint8Array): Promise<CardFacts | null> {
  if (unpackedSize(file) > SONG_FILE_MAX_UNPACKED_BYTES) return null;
  let stored: unknown;
  try {
    stored = JSON.parse(strFromU8(gunzipSync(file)));
  } catch {
    return null;
  }
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return null;
  const { complexity, readSong, songFacts } = await import('@specy/song-format');
  // Under no ID, as sharedFacts reads it: the song's own is not the reader's to know.
  const read = readSong({ ...stored, id: null });
  if (!read.ok || read.song.type === 'vsrg') return null;
  const level = COMPLEXITY_LEVELS.find((known) => known === complexity(read.song).level);
  if (level === undefined) return null;
  const facts = songFacts(read.song);
  return cardFacts({ instruments: facts.instruments, lengthMs: facts.lengthMs, complexity: level });
}
