import { resolve } from '$app/paths';

/**
 * The App's base path: '' at the root of its site, '/skyMusic' and the like where it is under one.
 * SvelteKit 3 no longer exports `base`; the root route resolved, less its last slash, is the same.
 * A static file's address is `asset(...)`'s, not this.
 */
export function appBase(): string {
  return resolve('/').slice(0, -1);
}

/**
 * The address of a file the build copies into static/ from the game's own folder
 * (src/lib/games/<id>/static, scripts/gameStatic.js): its icons, manifest, screenshots and
 * instrument samples. SvelteKit types `asset()` by the files static/ holds when it syncs, and these
 * are there only once a build or a development run has copied them, so they are addressed here,
 * as `asset()` would address them.
 */
export function gameAsset(path: string): string {
  return `${appBase()}/${path}`;
}

/**
 * Pathname with the SvelteKit base prefix stripped. Never compare
 * `page.url.pathname` to route literals directly - use this instead.
 */
export function appPathname(pathname: string): string {
  const base = appBase();
  if (base && pathname.startsWith(base)) {
    const stripped = pathname.slice(base.length);
    return stripped === '' ? '/' : stripped;
  }
  return pathname;
}
