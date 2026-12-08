import { browser } from '$app/env';
import type { PageLoad } from './$types';
import { NOT_RENDERED, readsForServer } from '$lib/music/library/pageLoads';
import { readShareLinkIdParam } from '$lib/music/library/addresses';
import { music } from '$lib/music/switch.svelte';

// A Share Link's page, /shared/<linkId>/<slug> (src/lib/music/library/addresses.ts; specy-services'
// decision 0047), there only where /library is (src/lib/music/musicPagesBuilt.ts). Rendered on the
// server for each request, never prerendered ($lib/music/library/serverPages.ts): an address with a
// missing or outdated slug is sent to the canonical one, a link that no longer works answers 410,
// and the song's file stays out of the page. It may be indexed, and is in no sitemap (a route with a
// parameter is never listed there, src/routes/sitemap.xml).
export const prerender = false;

export const load: PageLoad = async (event) => {
  if (readsForServer()) {
    const { loadSharePage } = await import('$lib/music/library/serverPages');
    return loadSharePage(event);
  }
  if (browser && music.service !== null && window.location.pathname !== event.url.pathname) {
    const id = readShareLinkIdParam(event.params.id);
    if (id !== null) {
      try {
        const got = await music.service.public.shares.get({ id });
        if (got.ok) return { rendered: { page: got.value } };
      } catch {
        // Fall through to let SharedSongPage read it itself, and show what came.
      }
    }
  }
  return NOT_RENDERED;
};
