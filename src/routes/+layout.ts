import type { LayoutLoad } from './$types';
import { browser } from '$app/environment';
import { i18n, setI18nLanguage } from '$i18n/i18n';
import { languageOfTag } from '$i18n/languageChoice';
import { appStarted } from '$lib/appStarted';

// Spec §4.2: every route prerenders at build time, save the Song Library's pages, which are rendered
// on the server for each request (src/routes/[library=library]).
export const prerender = true;

// A page the server rendered in another language than English (src/hooks.server.ts, which writes
// it in <html lang>): its strings are loaded before the browser takes the page over, so that it is
// not drawn in English for a moment and switched. A prerendered page is English, and AppInit
// switches it to the person's language once it starts, as it always did.
export const load: LayoutLoad = async () => {
  if (!browser || appStarted()) return;
  const lang = languageOfTag(document.documentElement.lang);
  if (lang === null || lang === 'en' || i18n.language === lang) return;
  // With no strings to be had (no connection since the page came), the page is taken over in
  // English, and says so, until AppInit switches it as the App starts.
  if (!(await setI18nLanguage(i18n, lang))) document.documentElement.lang = 'en';
};
