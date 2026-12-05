/**
 * The addresses of the Song Library's pages, built here and nowhere else: the library's home
 * (/library, its view in the query, ./view.ts), a Published Song's page (/library/song/<id>/<slug>)
 * and an author's public profile (/library/author/<id>/<slug>). The ID decides what is shown; the
 * slug is only for people and search engines, made from the song's title or the author's handle,
 * and left out when nothing of it remains. A page loaded at an address with a missing or outdated
 * slug answers with a permanent redirect to its canonical one (the routes' loads), and a page
 * reached inside the App puts its canonical address in place once it knows the slug.
 *
 * The paths are the App's own, without the base path: AppLink and resolve() add it.
 */
import { PUBLISHED_SONG_ID_PATTERN } from '../../core/Songs/songLibrary';

/** The library's home page. */
export const LIBRARY_PATH = '/library';

/** About as long as a slug gets, in characters (code points): a longer one is cut at a word. */
export const SLUG_MAX = 60;

/** A profile's public ID, as the Contract's ProfileId takes one. */
const PROFILE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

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

/** Whether the slug an address gave (none: undefined or '') is the canonical one. */
export function slugIsCanonical(given: string | undefined, canonical: string): boolean {
  return (given ?? '') === canonical;
}
