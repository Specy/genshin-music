import { i18n, type AppLanguage } from './i18n';

/**
 * The language of the request the server is rendering, as src/hooks.server.ts reads it (the
 * request's locals, through SvelteKit's getRequestEvent, which this module cannot import, since the
 * root layout that calls it is the browser's too). None in the browser.
 */
let requestLanguage: (() => AppLanguage) | null = null;

export function renderLanguageFrom(read: () => AppLanguage): void {
  requestLanguage = read;
}

/**
 * Renders the page in the request's language: called as the root layout starts to render on the
 * server. The render is synchronous, so the whole page is in that language whatever other request
 * the server renders between its awaits.
 */
export function renderInRequestLanguage(): void {
  if (requestLanguage === null) return;
  const language = requestLanguage();
  if (i18n.language !== language) i18n.changeLanguage(language);
}
