import type { EntryGenerator } from './$types';
import { musicPagesBuilt } from '$lib/music/musicPagesBuilt';

// The Song Library's shell, for the service worker (src/service-worker.ts): a page of the library
// opened with no connection, and not kept, is answered with it, and the App, starting in the
// browser, draws the page its address asks for from what it kept (the library read with no
// answer). Prerendered with no page in it (ssr = false), so that it is the App and nothing more,
// where /library is (src/lib/music/musicPagesBuilt.ts).
export const prerender = musicPagesBuilt();
export const ssr = false;

export const entries: EntryGenerator = () => (musicPagesBuilt() ? [{ library: 'library' }] : []);
