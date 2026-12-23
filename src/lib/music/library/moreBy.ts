/**
 * "More by" on a song's page: the author's other songs, read from the author's page. The server
 * reads it with the song as it renders the page (./serverPages.ts), so that the browser, taking the
 * page over, has it in the page instead of asking the service for it; a song's page opened inside
 * the App afterwards reads it itself (SongPage). Both ask with the same input, so that the
 * browser's first load is answered with what the server read.
 */
import type { LibrarySong } from '../contract';

/** How many of the author's other songs "More by" shows. */
export const MORE_BY_SHOWN = 4;

/** The read of the author's page "More by" makes: one song more than shown, as the page's own may be among them. */
export function moreByInput(author: string) {
  return { id: author, limit: MORE_BY_SHOWN + 1 };
}

/** The songs "More by" shows of the author's page, the page's own song left out. */
export function moreByOf(songs: readonly LibrarySong[], of: string): readonly LibrarySong[] {
  return songs.filter((other) => other.id !== of).slice(0, MORE_BY_SHOWN);
}

/** "More by" read with the page, for the song `song`: null where it did not come. */
export interface MoreByRead {
  readonly song: string;
  readonly songs: readonly LibrarySong[];
}
