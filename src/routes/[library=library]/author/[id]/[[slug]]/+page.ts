import type { PageLoad } from './$types';
import { NOT_RENDERED, readsForServer } from '$lib/music/library/pageLoads';

// An author's profile, /library/author/<id>/<slug> (src/lib/music/library/addresses.ts), there only
// where /library is (src/params/library.ts). Rendered on the server for each request, never
// prerendered ($lib/music/library/serverPages.ts): an address with a missing or outdated slug is
// sent to the canonical one.
export const prerender = false;

export const load: PageLoad = async (event) => {
  if (!readsForServer()) return NOT_RENDERED;
  const { loadAuthorPage } = await import('$lib/music/library/serverPages');
  return loadAuthorPage(event);
};
