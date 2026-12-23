import { appPathname } from '$lib/utils/appPathname';

/**
 * THE PAGES THAT ASK TO TURN THE DEVICE, and the whole of them: the editing/performance surfaces
 * whose layout is landscape-only (a canvas with a keyboard under it, a scrolling track, a rail of
 * tools). The rotate warning shows on them alone (AppInit.svelte), and a phone in the browser's
 * fullscreen is locked to landscape on them (browserFullscreen.svelte.ts). It used to show on
 * EVERY route but /blog, which meant a phone held upright was refused the donate page, the
 * changelog, the theme picker and the blog index - pages that are just text and cards and read
 * fine in portrait. Those now render normally and get the bottom-bar menu instead (App.css'
 * "Portrait shell" block).
 *
 * /vsrg-player is NOT on it: upright, its play column takes the whole width and its keys always
 * sit at the foot of the columns, whatever the Keyboard layout setting says (the route's
 * `keyboardLayout`), because the side buttons have no room beside a full-width column.
 *
 * Typed as readonly string[] rather than a const tuple so `.includes()` takes a plain string.
 */
const LANDSCAPE_ONLY_ROUTES: readonly string[] = [
  '/composer',
  '/player',
  '/vsrg-composer',
  '/zen-keyboard',
];

/**
 * Whether the page at `pathname` (a URL's, as `page.url.pathname` gives it) is one of them. The
 * SvelteKit base prefix of a no-root build is stripped (appPathname) and a trailing slash
 * normalised away, so a `trailingSlash: 'always'` build still matches.
 */
export function isLandscapeOnlyPath(pathname: string): boolean {
  const path = appPathname(pathname).replace(/\/+$/, '');
  return LANDSCAPE_ONLY_ROUTES.includes(path === '' ? '/' : path);
}
