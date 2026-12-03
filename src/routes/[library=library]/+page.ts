import type { PageLoad } from './$types';
import { NOT_RENDERED, readsForServer } from '$lib/music/library/pageLoads';

// The Song Library's home, there only in a build that can turn the music switch on
// (src/params/library.ts). Rendered on the server for each request, never prerendered
// ($lib/music/library/serverPages.ts), in the view its address asks for.
export const prerender = false;

export const load: PageLoad = async (event) => {
  if (!readsForServer()) return NOT_RENDERED;
  const { loadLibraryPage } = await import('$lib/music/library/serverPages');
  return loadLibraryPage(event);
};
