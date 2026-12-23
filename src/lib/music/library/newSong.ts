/**
 * When a song of the Song Library is called "New" where the average of its Reviews would be: it
 * has too few Reviews for an average, and it was published lately. An older song with too few
 * Reviews is called nothing. The rows ask this; nothing else decides it.
 */
import { REVIEW_AVERAGE_MIN, type LibrarySong } from '../contract';

/** How many days after it was published a song with too few Reviews is "New". */
export const NEW_SONG_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether `song` is "New" at `now` (milliseconds since the epoch). */
export function isNewSong(
  song: Pick<LibrarySong, 'reviews' | 'publishedAt'>,
  now: number
): boolean {
  return (
    song.reviews.count < REVIEW_AVERAGE_MIN &&
    now - song.publishedAt.getTime() < NEW_SONG_DAYS * DAY_MS
  );
}
