import type { EntryGenerator } from './$types';
import { musicPagesBuilt } from '../../../params/account';

// Prerendered where the address exists (src/params/account.ts); elsewhere there is no page.
export const prerender = musicPagesBuilt();

export const entries: EntryGenerator = () => (musicPagesBuilt() ? [{ account: 'account' }] : []);
