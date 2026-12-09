import { browser } from '$app/env';
import type { PageLoad } from './$types';
import { NOT_RENDERED, readsForServer } from '$lib/music/library/pageLoads';
import { readSongIdParam } from '$lib/music/library/addresses';
import { music } from '$lib/music/switch.svelte';

// A Published Song's page, /library/song/<id>/<slug> (src/lib/music/library/addresses.ts), there
// only where /library is (src/lib/music/musicPagesBuilt.ts). Rendered on the server for each request, never
// prerendered ($lib/music/library/serverPages.ts): an address with a missing or outdated slug is
// sent to the canonical one, and the song's notes stay out of the page.
export const prerender = false;

export const load: PageLoad = async (event) => {
  if (readsForServer()) {
    const { loadSongPage } = await import('$lib/music/library/serverPages');
    return loadSongPage(event);
  }
  if (browser && music.service !== null && window.location.pathname !== event.url.pathname) {
    const id = readSongIdParam(event.params.id);
    if (id !== null) {
      try {
        const got = await music.service.public.songs.get({ id });
        if (got.ok) return { rendered: { page: got.value, moreBy: null } };
      } catch {
        // Fall through to let SongPage show its inline offline / cached / retry state.
      }
    }
  }
  return NOT_RENDERED;
};
