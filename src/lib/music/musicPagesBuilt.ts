/**
 * The addresses /account (src/routes/[account=account]), /library (src/routes/[library=library]) and
 * /shared (src/routes/[shared=shared], a Share Link's page) and the pages under them are there only
 * in a build that can turn the music switch on
 * (src/lib/music/switch.svelte.ts): the development server, where the demo can, and a build with a
 * music service configured. In any other build nothing matches them: the static host answers "not
 * found" for them, the App's own router shows its "page not found", and nothing of the pages is
 * prerendered, listed or loaded. src/params.ts gives the three matchers to SvelteKit.
 *
 * This file imports nothing and reads `import.meta.env` with `?.`: SvelteKit 3 imports src/params.ts,
 * and so this, with Node itself at build time, where no alias resolves and `import.meta.env` is
 * not there. It reads the music service's origin as $lib/sync/config.ts's MUSIC_SERVICE_ORIGIN does.
 */

/** The music service this build talks to, '' for none: MUSIC_SERVICE_ORIGIN's value. */
function configuredOrigin(): string {
  const origin: unknown = import.meta.env?.PUBLIC_MUSIC_SERVICE_ORIGIN;
  return typeof origin === 'string' ? origin : '';
}

export function musicPagesBuilt(
  origin: string = configuredOrigin(),
  development: boolean = import.meta.env?.DEV === true
): boolean {
  return origin !== '' || development;
}

/** Whether a route's `[account=account]` segment matches `param`. */
export function matchAccount(param: string): boolean {
  return param === 'account' && musicPagesBuilt();
}

/** Whether a route's `[library=library]` segment matches `param`. */
export function matchLibrary(param: string): boolean {
  return param === 'library' && musicPagesBuilt();
}

/** Whether a route's `[shared=shared]` segment matches `param`: a Share Link's page [0047]. */
export function matchShared(param: string): boolean {
  return param === 'shared' && musicPagesBuilt();
}
