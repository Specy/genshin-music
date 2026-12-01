/**
 * The address /account (src/routes/[account=account]) is there only in a build that can turn the
 * music switch on (src/lib/music/switch.svelte.ts): the development server, where the demo can, and
 * a build with a music service configured. In any other build nothing matches it: the static host
 * answers "not found" for it, the App's own router shows its "page not found", and nothing of the
 * page is prerendered, listed or loaded.
 */
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';

export function musicPagesBuilt(
  origin: string = MUSIC_SERVICE_ORIGIN,
  development: boolean = import.meta.env.DEV
): boolean {
  return origin !== '' || development;
}

export function match(param: string): boolean {
  return param === 'account' && musicPagesBuilt();
}
