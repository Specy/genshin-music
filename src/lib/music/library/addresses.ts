/**
 * The addresses of the Song Library's pages, built here and nowhere else: the library's home
 * (/library, its view in the query, ./view.ts), a Published Song's page (/library/song/<id>/<slug>)
 * and an author's public profile (/library/author/<id>/<slug>). The ID decides what is shown; the
 * slug is only for people and search engines, made from the song's title or the author's handle,
 * and left out when nothing of it remains. A page loaded at an address with a missing or outdated
 * slug answers with a permanent redirect to its canonical one (the routes' loads), and a page
 * reached inside the App puts its canonical address in place once it knows the slug.
 *
 * Sharing a song gives one of two addresses (the music Apps' decision 0023): a song in the person's
 * account by its Share Link's page (/shared/<linkId>/<slug>, specy-services decision 0047), and a
 * Download of a Published Song not edited since by the Library page's own address with
 * `?from=share`, so that every link to a Library song counts for the one page of it that search
 * engines know (its canonical address is its path alone), while the page can still tell a shared
 * visit apart.
 *
 * The paths are the App's own, without the base path: AppLink and resolve() add it.
 */
import { PUBLISHED_SONG_ID_PATTERN } from '../../core/Songs/songLibrary';

/** The library's home page. */
export const LIBRARY_PATH = '/library';

/** Where a Share Link's page is, before its ID [0047]. */
export const SHARED_PATH = '/shared';

/**
 * The query a shared Library page carries, `?from=share`: for usage figures now, and for a behaviour
 * of the page's own later. It never makes a second address in search: the canonical one has none.
 */
export const FROM_PARAM = 'from';
export const FROM_SHARE = 'share';

/** About as long as a slug gets, in characters (code points): a longer one is cut at a word. */
export const SLUG_MAX = 60;

/** A profile's public ID, as the Contract's ProfileId takes one. */
const PROFILE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * A Share Link's ID, as the Contract's ShareLinkId takes one: 128 random bits in base64url, so
 * always 22 characters, which no word of the App's addresses, such as `library`, can be.
 */
const SHARE_LINK_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** What a slug keeps: letters (with their marks) and digits, of any script. */
const NOT_KEPT = /[^\p{L}\p{M}\p{N}]+/gu;

/**
 * The slug of a title or a handle: lowercase, its letters and digits of any script kept, anything
 * else between them one hyphen, no hyphen at either end, and at most SLUG_MAX characters, cut after
 * a whole word where one ends past half of them. '' when nothing remains.
 */
export function slugOf(text: string): string {
  const whole = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(NOT_KEPT, '-')
    .replace(/^-+|-+$/g, '');
  const characters = Array.from(whole);
  if (characters.length <= SLUG_MAX) return whole;
  const cut = characters.slice(0, SLUG_MAX);
  const wordEnds = characters[SLUG_MAX] === '-';
  const lastBreak = cut.lastIndexOf('-');
  const kept = wordEnds || lastBreak < SLUG_MAX / 2 ? cut : cut.slice(0, lastBreak);
  return kept.join('').replace(/-+$/, '');
}

function withSlug(path: string, slug: string): string {
  return slug === '' ? path : `${path}/${slug}`;
}

/** A Published Song's page; with no title, the address without its slug, which leads to it. */
export function songPagePath(id: string, title?: string): string {
  return withSlug(`${LIBRARY_PATH}/song/${id}`, title === undefined ? '' : slugOf(title));
}

/** An author's profile; with no handle, the address without its slug, which leads to it. */
export function authorPagePath(id: string, handle?: string | null): string {
  return withSlug(`${LIBRARY_PATH}/author/${id}`, handle == null ? '' : slugOf(handle));
}

/**
 * A Share Link's page [0047], with the slug of the title its page shows (`public.shares.get`); with
 * none (null: the title was not let through the check), the address without its slug, which is
 * then the canonical one.
 */
export function shareLinkAddress(id: string, title?: string | null): string {
  return withSlug(`${SHARED_PATH}/${id}`, title == null ? '' : slugOf(title));
}

/**
 * How a Download of a Published Song is shared, and the Library page's own Share (decision 0023):
 * the Library page of `publishedId`, with its slug, and `?from=share`. The page shows the song's
 * current version, whatever version the person has.
 */
export function sharedSongAddress(publishedId: string, title?: string): string {
  const query = new URLSearchParams({ [FROM_PARAM]: FROM_SHARE });
  return `${songPagePath(publishedId, title)}?${query.toString()}`;
}

/** A Published Song's canonical page. */
export function songPageOf(song: { readonly id: string; readonly title: string }): string {
  return songPagePath(song.id, song.title);
}

/** An author's canonical profile. */
export function authorPageOf(author: { readonly id: string; readonly handle: string }): string {
  return authorPagePath(author.id, author.handle);
}

/** The song an address names, or null for an ID the service could not know. */
export function readSongIdParam(value: string | undefined | null): string | null {
  return value != null && PUBLISHED_SONG_ID_PATTERN.test(value) ? value : null;
}

/** The profile an address names, or null for an ID the service could not know. */
export function readProfileIdParam(value: string | undefined | null): string | null {
  return value != null && PROFILE_ID_PATTERN.test(value) ? value : null;
}

/** The Share Link an address names, or null for an ID the service could not have made. */
export function readShareLinkIdParam(value: string | undefined | null): string | null {
  return value != null && SHARE_LINK_ID_PATTERN.test(value) ? value : null;
}

/**
 * Whether `href`, the App's own address as AppLink is given one (no base path), leads to a page of
 * the Song Library (/library and every page under it) or to a Share Link's page (/shared/...). Their
 * loads read the music service in the browser, so a link to one never preloads its data as the
 * pointer rests on it or a finger touches it (AppLink): each such preload would be a call to the
 * music service's Worker for a page the person may never open. The page's code still loads ahead,
 * which is a static file.
 */
export function isLibraryPageHref(href: string): boolean {
  const path = href.split(/[?#]/, 1)[0] ?? '';
  return [LIBRARY_PATH, SHARED_PATH].some((page) => path === page || path.startsWith(`${page}/`));
}

/** Whether a Library page's address says it was opened from a share (`?from=share`). */
export function openedFromShare(query: Pick<URLSearchParams, 'get'>): boolean {
  return query.get(FROM_PARAM) === FROM_SHARE;
}

/** A song's page as resolve() takes its route, '/[library=library]/song/[id]/[[slug]]'. */
export function songRoute(
  id: string,
  title?: string
): { library: 'library'; id: string; slug?: string } {
  const slug = title === undefined ? '' : slugOf(title);
  return slug === '' ? { library: 'library', id } : { library: 'library', id, slug };
}

/** An author's page as resolve() takes its route, '/[library=library]/author/[id]/[[slug]]'. */
export function authorRoute(
  id: string,
  handle?: string | null
): { library: 'library'; id: string; slug?: string } {
  const slug = handle == null ? '' : slugOf(handle);
  return slug === '' ? { library: 'library', id } : { library: 'library', id, slug };
}

/**
 * A Share Link's page as resolve() takes its route, '/[shared=shared]/[id]/[[slug]]', with the slug
 * of the title its page shows, when there is one.
 */
export function shareLinkRoute(
  id: string,
  title?: string | null
): { shared: 'shared'; id: string; slug?: string } {
  const slug = title == null ? '' : slugOf(title);
  return slug === '' ? { shared: 'shared', id } : { shared: 'shared', id, slug };
}

/** Whether the slug an address gave (none: undefined or '') is the canonical one. */
export function slugIsCanonical(given: string | undefined, canonical: string): boolean {
  return (given ?? '') === canonical;
}
