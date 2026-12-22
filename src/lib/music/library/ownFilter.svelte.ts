/**
 * The Song Library's search and filters on the page of one's own Published Songs (/account/published):
 * the songs of the App's own game first, every game when the person asks, and the filters by a
 * song's kind, Complexity, length, instruments, categories and whether it fits one keyboard. The
 * figures carry the title, the artist and the game; the rest comes from the person's list of their
 * own Published Songs (library.listOwn), read only once the page needs it (the Filters panel opens,
 * or such a filter is chosen), and again after their Published Songs changed. As the figures, it
 * belongs to the session it was read in, and nothing of it is kept on the device.
 */
import {
  FITS_ONE_KEYBOARD_FROM,
  type Game,
  type OwnPublishedSong,
  type SongCategory,
  type SongFigures,
} from '../contract';
import type { MusicAppService } from '../service';
import { music } from '../switch.svelte';
import { lengthRangeOf, searchable, type LibraryView } from './view';

/** What the filters read of a Published Song that its figures do not carry. */
export interface OwnSongFacts {
  readonly facts: OwnPublishedSong['facts'];
  readonly categories: readonly SongCategory[];
}

/** How a reading of the facts stands. */
export type OwnFactsState = 'loading' | 'ready' | 'failed';

/**
 * The facts of the person's own Published Songs, by ID, read for the page that filters them. A
 * reading is asked for one count of changes of their Published Songs (changesOf): while a newer one
 * is under way, the facts read before it still serve.
 */
export class OwnFacts {
  /** The newest facts read, in the session they were read in. */
  #known = $state.raw<{
    readonly session: number;
    readonly byId: ReadonlyMap<string, OwnSongFacts>;
  } | null>(null);
  /** The reading under way, or the last one: for which changes, and how it stands. */
  #reading = $state.raw<{
    readonly session: number;
    readonly changes: number;
    readonly state: OwnFactsState;
  } | null>(null);
  #request = 0;
  #alive = true;

  /** The facts read in this session, by song ID: null until a reading answered. */
  get byId(): ReadonlyMap<string, OwnSongFacts> | null {
    const known = this.#known;
    return known !== null && known.session === music.session ? known.byId : null;
  }

  /** How the reading for `changes` stands in this session: null when none was asked. */
  stateFor(changes: number): OwnFactsState | null {
    const reading = this.#reading;
    return reading !== null && reading.session === music.session && reading.changes === changes
      ? reading.state
      : null;
  }

  /** Reads the facts of the person's Published Songs as they are after `changes` changes. */
  async read(service: MusicAppService, changes: number): Promise<void> {
    const session = music.session;
    const request = ++this.#request;
    this.#reading = { session, changes, state: 'loading' };
    let got: Awaited<ReturnType<MusicAppService['library']['listOwn']>>;
    try {
      got = await service.library.listOwn();
    } catch (error) {
      console.error('library: the facts of the published songs were not read', error);
      got = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (!this.#alive || request !== this.#request || music.session !== session) return;
    if (!got.ok) {
      this.#reading = { session, changes, state: 'failed' };
      return;
    }
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built here, then only replaced whole
    const byId = new Map<string, OwnSongFacts>();
    for (const song of got.value.songs)
      byId.set(song.id, { facts: song.facts, categories: song.categories });
    this.#known = { session, byId };
    this.#reading = { session, changes, state: 'ready' };
  }

  /** The page is gone: no answer is taken any more. */
  stop(): void {
    this.#alive = false;
    this.#request += 1;
  }
}

/** Whether `view` chooses anything the figures do not carry: then the facts are needed. */
export function needsFacts(view: LibraryView): boolean {
  return (
    view.playable ||
    view.kinds.length > 0 ||
    view.complexity.length > 0 ||
    view.lengths.length > 0 ||
    view.instruments.length > 0 ||
    view.categories.length > 0
  );
}

/**
 * The words of a search of one's own songs, made searchable as the library's search makes them:
 * each must be in the title or the original artist. Every word counts, however short, as the
 * songs are searched here, not by the service.
 */
export function ownSearchWords(typed: string): string[] {
  return searchable(typed)
    .split(' ')
    .filter((word) => word !== '');
}

/** Whether the list is empty, or has `value` in it: none chosen in a group means all of it. */
function any<T>(list: readonly T[], has: (value: T) => boolean): boolean {
  return list.length === 0 || list.some(has);
}

/**
 * Whether the page lists `song` under `view`, `words` searched (ownSearchWords): of `game`, the
 * App's own, unless every game is asked for; and, for the filters the figures do not carry, by its
 * facts, a song whose facts are not known being left out.
 */
export function ownSongShown(
  song: Pick<SongFigures, 'id' | 'title' | 'artist' | 'game'>,
  view: LibraryView,
  game: Game | null,
  words: readonly string[],
  facts: ReadonlyMap<string, OwnSongFacts> | null
): boolean {
  // A song with no game, from a service before figures named it, counts as the App's own.
  if (!view.allGames && game !== null && song.game !== undefined && song.game !== game)
    return false;
  if (words.length > 0) {
    const title = searchable(song.title);
    const artist = searchable(song.artist ?? '');
    if (!words.every((word) => title.includes(word) || artist.includes(word))) return false;
  }
  if (!needsFacts(view)) return true;
  const known = facts?.get(song.id);
  if (known === undefined) return false;
  const { facts: of, categories } = known;
  return (
    any(view.kinds, (kind) => of.kind === kind) &&
    any(view.complexity, (level) => of.complexity === level) &&
    any(view.lengths, (range) => lengthRangeOf(of.lengthMs) === range) &&
    any(view.instruments, (name) => of.instruments.includes(name)) &&
    any(view.categories, (category) => categories.includes(category)) &&
    (!view.playable || of.keyboardFit >= FITS_ONE_KEYBOARD_FROM)
  );
}
