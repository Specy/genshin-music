import { browser } from '$app/env';
import type { PageLoad } from './$types';
import { game } from '$game';
import { musicGameOf } from '$lib/music/accountView';
import { NOT_RENDERED, readsForServer } from '$lib/music/library/pageLoads';
import { readProfileIdParam } from '$lib/music/library/addresses';
import { authorQueryOf, EMPTY_VIEW } from '$lib/music/library/view';
import { music } from '$lib/music/switch.svelte';

// An author's profile, /library/author/<id>/<slug> (src/lib/music/library/addresses.ts), there only
// where /library is (src/lib/music/musicPagesBuilt.ts). Rendered on the server for each request, never
// prerendered ($lib/music/library/serverPages.ts): an address with a missing or outdated slug is
// sent to the canonical one.
export const prerender = false;

export const load: PageLoad = async (event) => {
  if (readsForServer()) {
    const { loadAuthorPage } = await import('$lib/music/library/serverPages');
    return loadAuthorPage(event);
  }
  if (browser && music.service !== null && window.location.pathname !== event.url.pathname) {
    const id = readProfileIdParam(event.params.id);
    if (id !== null) {
      try {
        const got = await music.service.public.authors.get(
          authorQueryOf(id, EMPTY_VIEW, musicGameOf(game.id))
        );
        if (got.ok) return { rendered: { page: got.value } };
      } catch {
        // Fall through to let AuthorPage show its inline offline / retry state.
      }
    }
  }
  return NOT_RENDERED;
};
