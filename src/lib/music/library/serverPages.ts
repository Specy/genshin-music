/**
 * What the loads of the Song Library's three pages rendered on the server share (the library's
 * home, a song's page, an author's profile), and a Share Link's page, rendered as they are. On the
 * server a load reads the music service's public read the page needs (../publicReads.ts) with
 * SvelteKit's fetch, and the page is drawn from it; in the browser the same load runs once more as
 * the browser takes the page over, and SvelteKit's fetch gives it the answer the server read, kept
 * in the page, instead of reading it again. After that ($lib/appStarted.ts) a load reads nothing:
 * the page reads the service from the browser, as it did before these pages were rendered on the
 * server.
 *
 * Only the server answers with an error: a song or an author not there, or not shown, is 404 with
 * the App's own page, and a Share Link not on 410 with a page of its own; the service saying no for now (its limit for the visitor) is 429, and no
 * answer 503, each with the page that offers to try again. In the browser what did not come is left
 * to the page, which reads it itself, or shows what it kept (the library read with no connection).
 */
import { browser } from '$app/env';
import { appBase } from '$lib/utils/appPathname';
import { error, redirect } from '@sveltejs/kit';
import type { LoadEvent } from '@sveltejs/kit';
import { game } from '$game';
import { musicGameOf } from '../accountView';
import {
  authorInput,
  listInput,
  musicPublicContract,
  pagesReader,
  readPublic,
  type PublicRead,
} from '../publicReads';
import {
  authorPageOf,
  readProfileIdParam,
  readShareLinkIdParam,
  readSongIdParam,
  shareLinkAddress,
  slugIsCanonical,
  slugOf,
  songPageOf,
} from './addresses';
import { moreByInput, moreByOf, type MoreByRead } from './moreBy';
import { NOT_RENDERED } from './pageLoads';
import { authorQueryOf, EMPTY_VIEW, narrowed, queryOf, readLibraryAddress, viewKey } from './view';

/** What a load does with a read that gave no value. */
export function withoutValue(
  read: Exclude<PublicRead<unknown>, { kind: 'found' }>
): typeof NOT_RENDERED {
  if (browser || read.kind === 'off') return NOT_RENDERED;
  if (read.kind === 'not-found') error(404, 'Not Found');
  if (read.kind === 'limited') error(429, 'Too Many Requests');
  error(503, 'Service Unavailable');
}

/**
 * A permanent redirect to the page's canonical address, `path` being the App's own, with the query
 * kept. The slug follows a title or a handle, which can change and change back: a browser that kept
 * the redirect from the old slug to the new one would then go round between the two, so the redirect
 * is kept by nothing (no-store), and asked for again each time.
 */
export function toCanonical(url: URL, path: string, setHeaders?: LoadEvent['setHeaders']): never {
  setHeaders?.({ 'cache-control': 'no-store' });
  // Through URL, so that the slug's letters of any script are written as an address writes them.
  redirect(301, `${new URL(appBase() + path, url.origin).pathname}${url.search}`);
}

type PageEvent = Pick<
  LoadEvent<Partial<Record<'id' | 'slug', string>>>,
  'params' | 'url' | 'fetch'
> &
  Partial<Pick<LoadEvent, 'setHeaders'>>;

/**
 * A Published Song's page: the song, read as the page reads it (`{ id }`); its file never, so that
 * its notes stay out of the page (the sheet, Listen and Play read it in the browser). Then "More
 * by", the author's page as the page reads it (./moreBy.ts), so that the browser asks the service
 * for neither as it takes the page over; one that did not come leaves the page to read it, as it
 * did before.
 */
export async function loadSongPage({ params, url, fetch, setHeaders }: PageEvent) {
  const id = readSongIdParam(params.id);
  if (id === null) error(404, 'Not Found');
  const reader = pagesReader(fetch);
  const read = await readPublic(reader.songs.get({ id }), musicPublicContract.songs.get);
  if (read.kind !== 'found') return withoutValue(read);
  const song = read.value.song;
  if (!slugIsCanonical(params.slug, slugOf(song.title)))
    toCanonical(url, songPageOf(song), setHeaders);
  const [{ default: Page }, author] = await Promise.all([
    import('$cmp/music/library/SongPage.svelte'),
    readPublic(reader.authors.get(moreByInput(song.author.id)), musicPublicContract.authors.get),
  ]);
  const moreBy: MoreByRead | null =
    author.kind === 'found'
      ? { song: song.id, songs: moreByOf(author.value.songs, song.id) }
      : null;
  return { rendered: { Page, page: read.value, moreBy } };
}

/**
 * An author's profile: with the first page of its songs as the page first asks for it, the App's own
 * game's in the first order (authorQueryOf).
 */
export async function loadAuthorPage({ params, url, fetch, setHeaders }: PageEvent) {
  const id = readProfileIdParam(params.id);
  if (id === null) error(404, 'Not Found');
  const read = await readPublic(
    pagesReader(fetch).authors.get(
      authorInput(authorQueryOf(id, EMPTY_VIEW, musicGameOf(game.id)))
    ),
    musicPublicContract.authors.get
  );
  if (read.kind !== 'found') return withoutValue(read);
  const author = read.value.author;
  if (!slugIsCanonical(params.slug, slugOf(author.handle)))
    toCanonical(url, authorPageOf(author), setHeaders);
  const { default: Page } = await import('$cmp/music/profile/AuthorPage.svelte');
  return { rendered: { Page, page: read.value } };
}

/**
 * A Share Link's page [0047], /shared/<linkId>/<slug>: the link, read as the page reads it (`{ id }`),
 * with the title the service let through its check of text, its game, its version and its sharer;
 * never its file, so that neither its notes nor the name inside it, which nobody checked, are in the
 * page (the page reads the file in the browser, for its facts, Play and Add). The slug is made from
 * the title answered; a link with none has no slug. A link that is not on, never made or ended for
 * good, answers 410 Gone (the music Apps' decision 0023): search engines let it go sooner than a 404,
 * and its page (src/routes/[shared=shared]/+error.svelte) offers the Song Library instead.
 */
export async function loadSharePage({ params, url, fetch, setHeaders }: PageEvent) {
  // Kept by no cache, the 410 and the redirect included: a link ends, or opens again with its
  // Account, and its title changes, at once (decision 0047), and only the service's own minute of
  // keeping may lag behind. Set once here, for every answer of this page.
  setHeaders?.({ 'cache-control': 'no-store' });
  const id = readShareLinkIdParam(params.id);
  if (id === null) error(404, 'Not Found');
  const read = await readPublic(
    pagesReader(fetch).shares.get({ id }),
    musicPublicContract.shares.get
  );
  if (read.kind === 'not-found' && !browser) error(410, 'Gone');
  if (read.kind !== 'found') return withoutValue(read);
  const { title } = read.value;
  if (!slugIsCanonical(params.slug, title === null ? '' : slugOf(title)))
    toCanonical(url, shareLinkAddress(id, title));
  const { default: Page } = await import('$cmp/music/SharedSongPage.svelte');
  return { rendered: { Page, page: read.value } };
}

/**
 * The library's home: the view its address asks for (search, filters, order), as the page reads it,
 * its first page and, while the page shows its two sections, the newest songs beside it.
 */
export async function loadLibraryPage({ url, fetch }: Pick<PageEvent, 'url' | 'fetch'>) {
  const appGame = musicGameOf(game.id);
  if (appGame === null) return NOT_RENDERED;
  const view = readLibraryAddress(url.searchParams);
  const sections = !narrowed(view) && view.order === 'best';
  const reader = pagesReader(fetch);
  const [first, newest] = await Promise.all([
    readPublic(
      reader.songs.list(listInput(queryOf(view, appGame))),
      musicPublicContract.songs.list
    ),
    sections
      ? readPublic(
          reader.songs.list(listInput(queryOf({ ...view, order: 'newest' }, appGame))),
          musicPublicContract.songs.list
        )
      : null,
  ]);
  if (first.kind !== 'found') return withoutValue(first);
  if (newest !== null && newest.kind !== 'found') return withoutValue(newest);
  const { default: Page } = await import('$cmp/music/library/LibraryPage.svelte');
  return {
    rendered: {
      Page,
      initial: { key: viewKey(view), first: first.value, newest: newest?.value ?? null },
    },
  };
}
