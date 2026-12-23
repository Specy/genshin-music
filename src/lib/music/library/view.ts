/**
 * What the Song Library's page shows (the interface study, 3.4): its search, its order and its
 * filters, kept in the page's address (A3) so that Back restores them and a filtered list can be
 * shared. The address is read with the Contract's own limits, and what does not fit them is dropped,
 * never sent: a search too long, an order or a filter the Contract does not know, an instrument's
 * name too long, more instruments than a query may name. A song's page opens it with `madeFrom`, to
 * show only the Remixes made directly from that song (the study, 3.8). `playable` keeps the songs
 * one person can play whole on one instrument: the Contract's `fitsOneKeyboard`.
 */
import { PUBLISHED_SONG_ID_PATTERN } from '../../core/Songs/songLibrary';
import {
  COMPLEXITY_LEVELS,
  INSTRUMENT_NAME_MAX,
  LENGTH_RANGES,
  LIBRARY_INSTRUMENTS_MAX,
  LIBRARY_ORDERS,
  LIBRARY_PAGE_DEFAULT,
  LIBRARY_SEARCH_MAX,
  HANDLE_MARK,
  handleWordOf,
  PUBLISHED_KINDS,
  SONG_CATEGORIES,
  type Complexity,
  type AuthorPageInput,
  type Game,
  type LengthRange,
  type LibraryOrder,
  type LibraryQuery,
  type PublishedKind,
  type SongCategory,
} from '../contract';
import { withoutRefusedCharacters } from '../textFit';

export interface LibraryView {
  /** Trimmed; '' for none. */
  readonly search: string;
  readonly order: LibraryOrder;
  /** The other games' songs too, not only this App's game's. */
  readonly allGames: boolean;
  readonly kinds: readonly PublishedKind[];
  readonly complexity: readonly Complexity[];
  readonly lengths: readonly LengthRange[];
  readonly instruments: readonly string[];
  readonly categories: readonly SongCategory[];
  /** Only the songs that fit one keyboard whole (the Contract's FITS_ONE_KEYBOARD_FROM). */
  readonly playable: boolean;
  /** Only the Remixes made directly from this Published Song; '' for none. */
  readonly madeFrom: string;
}

export const EMPTY_VIEW: LibraryView = {
  search: '',
  order: 'best',
  allGames: false,
  kinds: [],
  complexity: [],
  lengths: [],
  instruments: [],
  categories: [],
  playable: false,
  madeFrom: '',
};

/** The address's names, short so that a shared address stays readable. */
export const ADDRESS_NAMES = {
  search: 'q',
  order: 'sort',
  games: 'games',
  kinds: 'kind',
  complexity: 'complexity',
  lengths: 'length',
  instruments: 'instrument',
  categories: 'category',
  playable: 'playable',
  madeFrom: 'madeFrom',
} as const;

/**
 * The ranges of length, from (inclusive) to (exclusive), as the service reads the Contract's
 * LENGTH_RANGES (the stand-in restates them as standIn.ts, LENGTH_RANGE_MS), so that a song read
 * in the App falls in the range the Song Library would put it in.
 */
const LENGTH_FROM_MS: readonly (readonly [LengthRange, number])[] = [
  ['over-5-min', 300_000],
  ['3-to-5-min', 180_000],
  ['1-to-3-min', 60_000],
  ['under-1-min', 0],
];

/** The Contract's range of length that a song `ms` long falls in. */
export function lengthRangeOf(ms: number): LengthRange {
  return LENGTH_FROM_MS.find(([, from]) => ms >= from)?.[0] ?? 'under-1-min';
}

/** The filters a person chooses values of, each a list in which none chosen means all. */
export type ListFilter = 'kinds' | 'complexity' | 'lengths' | 'instruments' | 'categories';

/**
 * A search as the Contract takes one: one line, trimmed, of 1 to LIBRARY_SEARCH_MAX characters,
 * without the characters no typed text may hold (a tab or a break between words read as a space);
 * '' for none, for one too long, and for one with no word long enough to search (searchTooShort).
 */
export function readSearch(value: string | null): string {
  const trimmed = withoutRefusedCharacters(value ?? '', false).trim();
  if (trimmed.length > LIBRARY_SEARCH_MAX) return '';
  return searchTooShort(trimmed) ? '' : trimmed;
}

/**
 * The fewest characters of a word the search matches. The service leaves a shorter word out, except
 * one with a Chinese, Japanese or Korean character, where a whole word is often one or two
 * characters. The Contract's LIBRARY_SEARCH_WORD_MIN and isSearchedWord, written again here until
 * the published @specy/specy-client has them; then import them from the Contract instead.
 */
export const SEARCH_WORD_MIN = 3;
const SHORT_WORD_SCRIPTS =
  /[\p{Script=Han}\p{Script=Bopomofo}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * A text as the library's search matches it: the service's own steps (reading/rules.ts, searchable),
 * so that a word is cut and counted here exactly as there.
 */
export function searchable(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u{300}-\u{36f}]/gu, '')
    .normalize('NFC')
    .replace(/[\u{30a1}-\u{30f6}]/gu, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60))
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Whether the service searches `word`, one word of a searchable text, counted in code points. */
export function isSearchedWord(word: string): boolean {
  return Array.from(word).length >= SEARCH_WORD_MIN || SHORT_WORD_SCRIPTS.test(word);
}

/**
 * The words the service searches in a typed text, as it cuts them (reading/rules.ts, searchWords):
 * the text made searchable and split at spaces; a word naming a handle ("@specy", the Contract's
 * handleWordOf) kept as HANDLE_MARK and the handle, at any length, for the songs of that author
 * alone; any other word without a leading @, and left out when too short.
 */
export function searchedWords(typed: string): string[] {
  return searchable(typed)
    .split(' ')
    .flatMap((word) => {
      const handle = handleWordOf(word);
      if (handle !== null) return [HANDLE_MARK + handle];
      const plain = word.replace(/^@+/u, '');
      return isSearchedWord(plain) ? [plain] : [];
    });
}

/** The handle a word of searchedWords names, or null for a word matched as text. */
export function handleOfSearchedWord(word: string): string | null {
  return word.startsWith(HANDLE_MARK) ? word.slice(HANDLE_MARK.length) : null;
}

/**
 * Whether something is typed but the service would search no word of it: then nothing is searched,
 * and the search box asks for more characters. Read as readSearch reads it, without the characters
 * no typed text may hold.
 */
export function searchTooShort(typed: string): boolean {
  const kept = withoutRefusedCharacters(typed, false).trim();
  return kept !== '' && searchedWords(kept).length === 0;
}

/** The values of `known` the address names, each once, in `known`'s order. */
function knownOf<T>(given: readonly string[], known: readonly T[]): T[] {
  return known.filter((value) => given.includes(String(value)));
}

/** Instruments' names as a query may name them: each once, in the address's order, at most the limit. */
function instrumentsOf(given: readonly string[]): string[] {
  const kept: string[] = [];
  for (const name of given) {
    if (name.length < 1 || name.length > INSTRUMENT_NAME_MAX || kept.includes(name)) continue;
    if (kept.length === LIBRARY_INSTRUMENTS_MAX) break;
    kept.push(name);
  }
  return kept;
}

/**
 * A query to read: a URLSearchParams, or `page.url.searchParams`, which SvelteKit 3 types as one
 * that cannot be changed.
 */
export type ReadQuery = Omit<URLSearchParams, 'set' | 'append' | 'delete' | 'sort'>;

export function readLibraryAddress(params: ReadQuery): LibraryView {
  const order = LIBRARY_ORDERS.find((known) => known === params.get(ADDRESS_NAMES.order));
  return {
    search: readSearch(params.get(ADDRESS_NAMES.search)),
    order: order ?? EMPTY_VIEW.order,
    allGames: params.get(ADDRESS_NAMES.games) === 'all',
    kinds: knownOf(params.getAll(ADDRESS_NAMES.kinds), PUBLISHED_KINDS),
    complexity: knownOf(params.getAll(ADDRESS_NAMES.complexity), COMPLEXITY_LEVELS),
    lengths: knownOf(params.getAll(ADDRESS_NAMES.lengths), LENGTH_RANGES),
    instruments: instrumentsOf(params.getAll(ADDRESS_NAMES.instruments)),
    categories: knownOf(params.getAll(ADDRESS_NAMES.categories), SONG_CATEGORIES),
    playable: params.get(ADDRESS_NAMES.playable) === '1',
    madeFrom: readMadeFrom(params.get(ADDRESS_NAMES.madeFrom)),
  };
}

/** A Published Song's ID as the Contract takes one; '' for none, or for one it would refuse. */
function readMadeFrom(value: string | null): string {
  return value !== null && PUBLISHED_SONG_ID_PATTERN.test(value) ? value : '';
}

/** The address's query for `view`: only what differs from showing everything, the best first. */
export function libraryAddress(view: LibraryView): URLSearchParams {
  const params = new URLSearchParams();
  if (view.search !== '') params.set(ADDRESS_NAMES.search, view.search);
  if (view.order !== EMPTY_VIEW.order) params.set(ADDRESS_NAMES.order, view.order);
  if (view.allGames) params.set(ADDRESS_NAMES.games, 'all');
  for (const kind of view.kinds) params.append(ADDRESS_NAMES.kinds, kind);
  for (const level of view.complexity) params.append(ADDRESS_NAMES.complexity, String(level));
  for (const range of view.lengths) params.append(ADDRESS_NAMES.lengths, range);
  for (const name of view.instruments) params.append(ADDRESS_NAMES.instruments, name);
  for (const category of view.categories) params.append(ADDRESS_NAMES.categories, category);
  if (view.playable) params.set(ADDRESS_NAMES.playable, '1');
  if (view.madeFrom !== '') params.set(ADDRESS_NAMES.madeFrom, view.madeFrom);
  return params;
}

/** The Contract's query for a page of `view`, for the App's `game`: a filter with none chosen is left out. */
export function queryOf(view: LibraryView, game: Game, cursor?: string): LibraryQuery {
  return {
    game,
    order: view.order,
    limit: LIBRARY_PAGE_DEFAULT,
    ...(cursor !== undefined && { cursor }),
    ...filtersOf(view),
    ...(view.madeFrom !== '' && { madeFrom: view.madeFrom }),
  };
}

/**
 * What an author's page asks for under `view` (AuthorPageInput): the author `id`'s songs, filtered
 * as a page of the library's; of the App's `game` unless the view asks for every game (every game
 * in an App with no game of the Song Library's, `game` null). The route's load asks for the first
 * page under EMPTY_VIEW, as the page first does, so that the page takes the server's as its answer.
 */
export function authorQueryOf(
  id: string,
  view: LibraryView,
  game: Game | null,
  cursor?: string
): AuthorPageInput {
  return {
    id,
    ...(game !== null && { game }),
    order: view.order,
    limit: LIBRARY_PAGE_DEFAULT,
    ...(cursor !== undefined && { cursor }),
    ...filtersOf(view),
  };
}

/** The filters `view` chooses as a query asks for them: one with none chosen left out. */
function filtersOf(view: LibraryView) {
  return {
    ...(view.allGames && { otherGames: true }),
    ...(view.search !== '' && { search: view.search }),
    ...(view.kinds.length > 0 && { kinds: view.kinds }),
    ...(view.complexity.length > 0 && { complexity: view.complexity }),
    ...(view.lengths.length > 0 && { lengths: view.lengths }),
    ...(view.instruments.length > 0 && { instruments: view.instruments }),
    ...(view.categories.length > 0 && { categories: view.categories }),
    ...(view.playable && { fitsOneKeyboard: true }),
  };
}

/** Names the songs a view asks for: two views with the same key ask for the same songs. */
export function viewKey(view: LibraryView): string {
  return libraryAddress(view).toString();
}

/** Whether a filter or a search narrows the songs shown: then an empty answer is "no songs match". */
export function narrowed(view: LibraryView): boolean {
  return view.search !== '' || filtersChosen(view) > 0;
}

/**
 * The words for a list of `view` with no songs in it: none match, there are none for this App's
 * game, or, with "all games" as the only thing chosen, there are none at all.
 */
export function emptyListKey(
  view: LibraryView
): 'library:no_results' | 'library:empty_for_app' | 'library:empty' {
  if (narrowed({ ...view, allGames: false })) return 'library:no_results';
  return view.allGames ? 'library:empty' : 'library:empty_for_app';
}

/** How many filters are chosen, each value once, and "all games", "playable" and "made from" as one each. */
export function filtersChosen(view: LibraryView): number {
  return (
    (view.allGames ? 1 : 0) +
    (view.madeFrom !== '' ? 1 : 0) +
    (view.playable ? 1 : 0) +
    view.kinds.length +
    view.complexity.length +
    view.lengths.length +
    view.instruments.length +
    view.categories.length
  );
}

/** `view` with every filter cleared; the search and the order stay. */
export function withoutFilters(view: LibraryView): LibraryView {
  return { ...EMPTY_VIEW, search: view.search, order: view.order };
}

/** Puts `value` in a list filter, or takes it out when it is there. */
export function toggled<T>(list: readonly T[], value: T, known: readonly T[]): T[] {
  return list.includes(value)
    ? list.filter((chosen) => chosen !== value)
    : known.filter((one) => one === value || list.includes(one));
}

/** Puts an instrument in the filter, after the others, or takes it out; never past the limit. */
export function toggledInstrument(list: readonly string[], name: string): string[] {
  if (list.includes(name)) return list.filter((chosen) => chosen !== name);
  return list.length >= LIBRARY_INSTRUMENTS_MAX ? [...list] : [...list, name];
}
