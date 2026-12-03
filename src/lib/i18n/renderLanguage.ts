import { i18n, type AppLanguage } from './i18n';

/**
 * Renders the page in `language` on the server: called as the root layout starts to render, with
 * the language the request chose (src/hooks.server.ts, src/routes/+layout.server.ts). The render
 * is synchronous, so the whole page is in that language whatever other request the server renders
 * between its awaits.
 */
export function renderIn(language: AppLanguage): void {
  if (i18n.language !== language) i18n.changeLanguage(language);
}
