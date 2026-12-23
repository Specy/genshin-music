import { browser } from '$app/env';
import type { PageLoad } from './$types';
import { NOT_RENDERED, readsForServer } from '$lib/music/library/pageLoads';
import { preloadClientLibrary } from '$lib/music/library/libraryCache';
import { music } from '$lib/music/switch.svelte';

// The Song Library's home, there only in a build that can turn the music switch on
// (src/lib/music/musicPagesBuilt.ts). Rendered on the server for each request, never prerendered
// ($lib/music/library/serverPages.ts), in the view its address asks for.
export const prerender = false;

export const load: PageLoad = async (event) => {
  if (readsForServer()) {
    const { loadLibraryPage } = await import('$lib/music/library/serverPages');
    return loadLibraryPage(event);
  }
  // On client-side navigation from another route, fetch the initial list ahead of mount so
  // LibraryPage renders its result (including the empty state) on frame 0 without skeletons. Never
  // on a preload: links to the library preload only its code (AppLink), and nothing else preloads it.
  // Skip when already on /library so in-page search/filter URL updates don't double-fetch.
  if (browser && music.service !== null && window.location.pathname !== event.url.pathname) {
    const initial = await preloadClientLibrary(event.url);
    if (initial !== null) return { rendered: { initial } };
  }
  return NOT_RENDERED;
};
