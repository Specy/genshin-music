/**
 * The Download and Open of a page's rows of the Song Library (LibrarySongRow, and the mini player's
 * own buttons): one piece for the library's page, a song's page and an author's page. A row's
 * Download makes no second copy of a song the person has; Open opens their copy in the Player once
 * their songs are looked at again, with a look-up of its own, so that a read of their songs started
 * in the background meanwhile does not cancel it. Loaded only while the music switch is on.
 */
import { openInPlayer } from '$stores/PlayerSongRoute';
import type { LibrarySong } from '../contract';
import { music } from '../switch.svelte';
import { downloadedSongs, downloadsUnderWay } from './download';
import { downloadAndSay } from './songActions';

export class RowDownloads {
  /** The person's songs Downloaded from each Published Song, read from their songs. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never changed in place
  downloads: ReadonlyMap<string, string> = $state.raw(new Map());
  /** Whether the person's songs were read at least once: until then `downloads` knows nothing. */
  known = $state(false);
  #reads = 0;
  readonly #alive: () => boolean;

  /** `alive` says whether the page is still open: nothing is shown or opened once it is left. */
  constructor(alive: () => boolean) {
    this.#alive = alive;
  }

  /**
   * Reads which songs the person has from the library, as the newest read: an older read that
   * ends after it changes nothing. Answers what it found, or null when a newer read started.
   */
  read = async (): Promise<ReadonlyMap<string, string> | null> => {
    const read = ++this.#reads;
    try {
      const found = await downloadedSongs();
      if (!this.#alive() || read !== this.#reads) return null;
      this.downloads = found;
      this.known = true;
      return found;
    } catch (error) {
      console.error('library: the songs Downloaded were not read', error);
      return null;
    }
  };

  /** A row's Download, said as every Download is (downloadAndSay): no second copy from a row. */
  download = async (song: LibrarySong): Promise<void> => {
    const service = music.service;
    if (service === null || downloadsUnderWay.has(song.id) || this.downloads.has(song.id)) return;
    await downloadAndSay(service, song);
    await this.read();
  };

  /**
   * Opens the person's song from `song` in the Player. Its look-up is its own, never cancelled; it
   * shows what it found unless a newer read started meanwhile, so that a song deleted since the
   * last read is no longer offered and its button is Download again.
   */
  open = async (song: LibrarySong): Promise<void> => {
    const read = ++this.#reads;
    let found: ReadonlyMap<string, string>;
    try {
      found = await downloadedSongs();
    } catch (error) {
      console.error('library: the songs Downloaded were not read', error);
      return;
    }
    if (!this.#alive()) return;
    if (read === this.#reads) {
      this.downloads = found;
      this.known = true;
    }
    const songId = found.get(song.id);
    if (songId !== undefined) await openInPlayer(songId);
  };
}
