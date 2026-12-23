/**
 * The theme painted before the App's code runs. The theme's ID is in localStorage, but a custom
 * theme is in IndexedDB and is applied by ThemeProvider.load() once the App has started, so a page
 * would be painted in the default theme first and switch. Each time a theme is applied, ThemeVars
 * keeps a copy of what it made of it in localStorage, as finished CSS: the `:root` block, the
 * variables on `.theme-vars-root`, the theme-color, and the reading pages' background image when its
 * address is short. A small script at the top of app.html reads the copy before the first paint and
 * puts it in a <style> of its own, `!important` so that it outranks the default theme the page was
 * rendered with (ThemeVars' inline style on `.theme-vars-root` included), and a theme-color before
 * the page's own; ThemeVars removes both once ThemeProvider.load() has finished.
 */

/** Raised when the copy's form changes: a copy of another form is not read. */
export const THEME_COPY_VERSION = 1;

/** The id of the <style> and the <meta> the first paint's script adds. */
export const THEME_COPY_STYLE_ID = 'theme-copy';
export const THEME_COPY_COLOR_ID = 'theme-copy-color';

/** The longest background image address kept: a picture inside the address (data:) is not. */
export const THEME_COPY_IMAGE_MAX = 2048;

export interface ThemeCopy {
  readonly v: typeof THEME_COPY_VERSION;
  readonly css: string;
  readonly color: string;
}

/** Where the copy is kept: one for each App, as the single-domain beta holds both on one origin. */
export function themeCopyKey(appName: string): string {
  return `${appName}_ThemeCopy`;
}

function block(selector: string, vars: Iterable<readonly [string, string]>): string {
  const lines = [...vars].map(([name, value]) => `${name}:${value} !important`);
  return `${selector}{${lines.join(';')}}`;
}

/** The background image's address, when it is short enough to keep; null for none. */
export function keptImage(address: string): string | null {
  if (address === '' || address.length > THEME_COPY_IMAGE_MAX || address.startsWith('data:'))
    return null;
  return address;
}

/**
 * The copy of a theme as ThemeVars made it: the `:root` variables, the variables on
 * `.theme-vars-root`, the theme-color, and the reading pages' image under its veil (as
 * ReadingBackground draws it), in place of their pattern.
 */
export function themeCopy(
  root: Iterable<readonly [string, string]>,
  vars: Iterable<readonly [string, string]>,
  color: string,
  image: { readonly address: string; readonly veil: string } | null
): ThemeCopy {
  const parts = [block(':root', root), block('.theme-vars-root', vars)];
  if (image !== null) {
    parts.push(
      '.reading-background{display:none !important}',
      `body::before{content:'';position:fixed;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(${image.veil},${image.veil}),url(${JSON.stringify(image.address)}) center/cover no-repeat}`
    );
  }
  return { v: THEME_COPY_VERSION, css: parts.join(''), color };
}

/**
 * The script app.html runs before the first paint, with the copy's key put in (src/hooks.server.ts):
 * the same as `paintThemeCopy`, which the tests run, written for any browser and inline.
 */
export function paintThemeCopy(
  storage: Pick<Storage, 'getItem'>,
  document: Document,
  key: string
): boolean {
  try {
    const raw = storage.getItem(key);
    if (raw === null) return false;
    const copy: unknown = JSON.parse(raw);
    if (
      typeof copy !== 'object' ||
      copy === null ||
      !('v' in copy) ||
      copy.v !== THEME_COPY_VERSION
    )
      return false;
    if (
      !('css' in copy) ||
      typeof copy.css !== 'string' ||
      !('color' in copy) ||
      typeof copy.color !== 'string'
    )
      return false;
    const style = document.createElement('style');
    style.id = THEME_COPY_STYLE_ID;
    style.textContent = copy.css;
    document.head.appendChild(style);
    const meta = document.createElement('meta');
    meta.id = THEME_COPY_COLOR_ID;
    meta.name = 'theme-color';
    meta.content = copy.color;
    document.head.appendChild(meta);
    return true;
  } catch {
    return false;
  }
}

/** Takes the first paint's copy away: the theme is applied by the App now. */
export function removeThemeCopy(document: Document): void {
  document.getElementById(THEME_COPY_STYLE_ID)?.remove();
  document.getElementById(THEME_COPY_COLOR_ID)?.remove();
}
