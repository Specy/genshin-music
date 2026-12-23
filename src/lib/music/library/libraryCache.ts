/**
 * Client-side in-memory cache and loader for the Song Library's initial view. Populated during
 * client-side `+page.ts` loads (in-app navigation only: nothing preloads the library's data, which
 * would call the music service's Worker for a page that may never be opened) and kept updated
 * as `LibraryPage` reads lists, so navigating into `/library` renders populated (or the empty-
 * library message) on its first frame instead of flashing skeletons.
 */
import { game } from '$game';
import type { LibraryPage as LibraryPageData } from '$lib/music/contract';
import { musicGameOf } from '$lib/music/accountView';
import { music } from '$lib/music/switch.svelte';
import { narrowed, queryOf, readLibraryAddress, viewKey } from './view';

export interface InitialLibrary {
  readonly key: string;
  readonly first: LibraryPageData;
  readonly newest: LibraryPageData | null;
}

interface Entry {
  readonly service: NonNullable<typeof music.service>;
  readonly session: number;
  readonly data: InitialLibrary;
}

let cached: Entry | null = null;

/** Keeps the latest fetched first/newest pages for the active service and session. */
export function rememberLibraryView(data: InitialLibrary): void {
  const service = music.service;
  if (service === null) return;
  cached = { service, session: music.session, data };
}

/** Returns the cached view for `key` if it belongs to the active service and session. */
export function cachedLibraryView(key: string): InitialLibrary | null {
  if (cached === null) return null;
  if (cached.service !== music.service || cached.session !== music.session) {
    cached = null;
    return null;
  }
  return cached.data.key === key ? cached.data : null;
}

/** Reads the Song Library's first page (and Newest when showing sections) through `music.service`. */
export async function preloadClientLibrary(url: URL): Promise<InitialLibrary | null> {
  const service = music.service;
  const appGame = musicGameOf(game.id);
  if (service === null || appGame === null) return null;
  const view = readLibraryAddress(url.searchParams);
  const sections = !narrowed(view) && view.order === 'best';
  try {
    const [first, newest] = await Promise.all([
      service.public.songs.list(queryOf(view, appGame)),
      sections
        ? service.public.songs.list(queryOf({ ...view, order: 'newest' }, appGame))
        : Promise.resolve(null),
    ]);
    if (!first.ok) return null;
    if (newest !== null && !newest.ok) return null;
    const data: InitialLibrary = {
      key: viewKey(view),
      first: first.value,
      newest: newest?.value ?? null,
    };
    rememberLibraryView(data);
    return data;
  } catch {
    return null;
  }
}
