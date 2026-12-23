import type { EntryGenerator } from './$types';
import { musicPagesBuilt } from '$lib/music/musicPagesBuilt';

// Prerendered where the address exists (src/lib/music/musicPagesBuilt.ts); elsewhere there is no page.
export const prerender = musicPagesBuilt();

export const entries: EntryGenerator = () => (musicPagesBuilt() ? [{ library: 'library' }] : []);
