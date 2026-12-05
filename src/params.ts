import { defineParams } from '@sveltejs/kit/params';
// Relative, with its extension: SvelteKit imports this file with Node itself at build time.
import { matchAccount, matchLibrary } from './lib/music/musicPagesBuilt.ts';

/**
 * The route segments matched by name: /account and /library, there only in a build that can turn
 * the music switch on ($lib/music/musicPagesBuilt.ts says how).
 */
export const params = defineParams({
  account: (param) => (matchAccount(param) ? param : undefined),
  library: (param) => (matchLibrary(param) ? param : undefined),
});
