/**
 * What the App says about the songs' storage outside the gate's own frames (plan
 * docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 2.7): a damaged
 * song opened, the songs the update left as they were, the damaged songs a backup left out, and
 * the download of the songs as they were kept before the update ("Download my songs", "Download
 * the copy"), with the same toasts wherever it is pressed.
 *
 * A DAMAGED SONG is one whose notes are gone (task 2.5): reading it whole rejects with SongDamaged,
 * so that it is never opened as an empty song and saved over. Every place that opens a song by its
 * id reads it through `readStoredSong`, which says so in place of a generic error; and the shell's
 * catch of unhandled rejections (AppInit) says it for any read that escapes.
 */
import { SongDamaged } from '$core/Services/Database/songStorage';
import type { CopyFile } from '$core/Services/legacyCopyDownload';
import { APP_NAME } from '$core/legacyConfig';
import { language, t } from '$i18n/binding.svelte';
import { logger } from './LoggerStore.svelte';

/** Whether `error` is the rejection of a song read whole whose notes are gone. */
export function isSongDamaged(error: unknown): error is SongDamaged {
  return error instanceof SongDamaged;
}

/** Says that the song opened is damaged, and where to restore it. */
export function saySongDamaged(): void {
  logger.error(t('toast:song_damaged'), t('storage:damaged_text'));
}

/** Says it when `error` is a damaged song's rejection, and answers whether it did. */
export function sayIfDamaged(error: unknown): boolean {
  if (!isSongDamaged(error)) return false;
  saySongDamaged();
  return true;
}

/**
 * Reads a stored song to open it (`read`, songService's). A damaged song is said and answers null,
 * as does a song that is not stored, which calls `missing` (the caller's own message) first. Any
 * other failure rejects as it came.
 */
export async function readStoredSong<T>(
  read: () => Promise<T | null>,
  missing?: () => void
): Promise<T | null> {
  let song: T | null;
  try {
    song = await read();
  } catch (error) {
    if (sayIfDamaged(error)) return null;
    throw error;
  }
  if (song === null) missing?.();
  return song;
}

/** How a download of the songs as they were kept before the update went. */
export type CopyDownloadOutcome = 'downloaded' | 'empty' | 'failed';

/**
 * Runs `download` (downloadCopy of the library's copy) and says what happened: the file was
 * downloaded, there was nothing to download, or it failed. The songs the browser could no longer
 * read (`leftOut`) are not in the file, and how many is said, as a backup of the songs says the
 * damaged ones it left out (sayDamagedLeftOut): someone told only "downloaded" could clear the
 * browser's storage believing every song is in the file. When they were all there was, that is
 * said in place of "nothing to download".
 */
export async function downloadCopyAndSay(
  download: () => Promise<CopyFile>
): Promise<CopyDownloadOutcome> {
  let made: CopyFile;
  try {
    made = await download();
  } catch (error) {
    console.error('storage: the songs from before the update were not downloaded', error);
    logger.error(t('toast:songs_not_downloaded'));
    return 'failed';
  }
  const unread = made.leftOut.filter((piece) => piece.list === 'songs').length;
  const number = new Intl.NumberFormat(language()).format(unread);
  if (made.file === null) {
    if (unread > 0)
      logger.warn(
        t('toast:songs_not_downloaded'),
        t('storage:unreadable_only_text', { count: unread, number })
      );
    else logger.warn(t('toast:no_songs_to_download'));
    return 'empty';
  }
  logger.success(t('toast:songs_downloaded'));
  if (unread > 0)
    logger.warn(
      t('toast:songs_left_out'),
      t('storage:unreadable_left_out_text', { count: unread, number })
    );
  return 'downloaded';
}

/** Says that the update could not copy `count` songs, and where those in the account come back from. */
export function saySongsSkipped(count: number): void {
  const number = new Intl.NumberFormat(language()).format(count);
  logger.warn(t('toast:songs_not_updated'), t('storage:skipped_text', { count, number }));
}

/**
 * Says that a backup just downloaded left out `count` damaged songs (the ids `eachSong` answered),
 * and where to restore them. Says nothing for none.
 */
export function sayDamagedLeftOut(count: number): void {
  if (count <= 0) return;
  const number = new Intl.NumberFormat(language()).format(count);
  logger.warn(t('toast:songs_left_out'), t('storage:damaged_left_out_text', { count, number }));
}

/** Set once the songs the update could not copy have been said on this device. */
export const SKIPPED_TOLD_KEY = APP_NAME + '_storage_skipped_told';

/**
 * Says that the update could not copy `count` songs, once per device: not again once it was
 * said, on this page load or any later one. Without localStorage it is said on every page load.
 */
export function saySongsSkippedOnce(count: number): void {
  if (count <= 0) return;
  try {
    if (localStorage.getItem(SKIPPED_TOLD_KEY) !== null) return;
    localStorage.setItem(SKIPPED_TOLD_KEY, 'true');
  } catch {
    // no storage: said each time rather than never
  }
  saySongsSkipped(count);
}
