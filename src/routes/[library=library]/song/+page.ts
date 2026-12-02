import type { EntryGenerator } from './$types';
import { musicPagesBuilt } from '../../../params/account';

// Prerendered where the address exists (src/params/library.ts), as one page for every song: the
// song is read from the address once the page runs. Elsewhere there is no page.
export const prerender = musicPagesBuilt();

export const entries: EntryGenerator = () => (musicPagesBuilt() ? [{ library: 'library' }] : []);
