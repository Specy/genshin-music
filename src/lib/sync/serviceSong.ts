/**
 * A song as it leaves the device for the music App Service (ADR-0024). The device's database keeps
 * each song in the format it was last saved in, which may be any older one, now and after the next
 * change of format; the service reads only the current one. So every song sent to it goes through
 * here, and the copy on the device is left as it is.
 */
import { songService } from '$core/Services/SongService';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import { VsrgSong } from '$core/Songs/VsrgSong.svelte';
import { digestOf } from '$core/utils/digest';
import { songNameForService } from './rules';
import { songEditKey } from './songFile';

/**
 * The form of what is sent: when it differs from the one a device last sent in, every song the
 * service refused as no song is sent once more (SyncEngine.retryUnreadSongs, from SyncStore). It
 * names the format's versions, so that a new format retries them by itself, and a number to raise
 * whenever what this module does to a song changes. 1: songs went as stored. 2: songs go in the
 * current format. 3: songs carry Library Receipts, a Last Editor and the dates they were created
 * and last changed (ADR 0027), which a service from before refuses as fields it does not know.
 * It also names the form of songDigest, which reads songs through this module.
 */
export const UPLOAD_FORM = [
  3,
  ComposedSong.LATEST_VERSION,
  RecordedSong.LATEST_VERSION,
  VsrgSong.LATEST_VERSION,
].join('.');

/**
 * `stored` in the current format, read by the song classes as opening it would and written again:
 * an older version converted, and fields the format no longer has left out. A song the app cannot
 * read (saved by a newer app, or no song it knows) comes back as it is, for the service to decide:
 * a newer device's song is never held back or changed here.
 */
export function inCurrentFormat(stored: SerializedSong): SerializedSong {
  try {
    // A copy, since reading a song writes on what it reads (its version, pitchLevel).
    return songService.parseSong({ ...stored }).serialize() as SerializedSong;
  } catch {
    return stored;
  }
}

/** The song `stored` as the sync engine sends it: in the current format, its name cut to fit. */
export function songAsSent(stored: SerializedSong): SerializedSong {
  const song = inCurrentFormat(stored);
  return { ...song, name: songNameForService(song.name) };
}

/**
 * A digest of the song `stored` that changes when a person edits it, also in a build from before
 * accounts (songEditKey), and not when the same song is only kept in another format: what the device
 * notes of a song as it agrees on it with the service (SongRecord.digest). Digests of another
 * UPLOAD_FORM are of songs read in another way, and say nothing about this one (comparableDigest).
 */
export async function songDigest(stored: SerializedSong): Promise<string> {
  return `${UPLOAD_FORM}:${await digestOf(songEditKey(inCurrentFormat(stored)))}`;
}

/** Whether `digest`, noted earlier, can be compared with one made now. */
export function comparableDigest(digest: string | null): boolean {
  return digest !== null && digest.startsWith(`${UPLOAD_FORM}:`);
}
