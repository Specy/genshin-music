import type { Handle, HandleFetch } from '@sveltejs/kit';
import { getRequestEvent } from '$app/server';
import { building } from '$app/environment';
import { answerPagesReadOf, isMusicPagesRead } from '$lib/server/musicPages';
import { loadServerLanguage, staticReader } from '$lib/server/serverLanguage';
import { chooseLanguage, LANGUAGE_COOKIE } from '$i18n/languageChoice';
import { renderLanguageFrom } from '$i18n/renderLanguage';
import { APP_NAME } from '$core/legacyConfig';
import { themeCopyKey } from '$lib/components/theme/themeCopy';
import { clientReadsHeader } from '$lib/music/publicReads';
import { LIBRARY_SHELL_MARK } from '$lib/offlinePage';

/** The Song Library's shell (src/routes/[library=library]/shell), which its <html> marks. */
const LIBRARY_SHELL_ROUTE = '/[library=library]/shell';

// The root layout renders the page in the request's language ($i18n/renderLanguage.ts): SvelteKit
// renders within the request, so the request's own is read as the render starts.
renderLanguageFrom(() => getRequestEvent().locals.lang);

/** The key app.html's first-paint script reads the theme's copy under: the App's own. */
const THEME_KEY = themeCopyKey(APP_NAME);

// The language a page is rendered in ($i18n/languageChoice.ts): its strings read before the page
// is rendered, and the page's <html lang> set to it. A prerendered page is rendered at build time
// with no cookie and no Accept-Language, in English, as it always was. Every page, prerendered too,
// gets the key of the theme's copy its first-paint script reads (app.html).
export const handle: Handle = async ({ event, resolve }) => {
  const chosen = chooseLanguage(
    event.cookies.get(LANGUAGE_COOKIE),
    event.request.headers.get('accept-language')
  );
  // A page prerendered is English, and may not look at the Worker's environment at all.
  const assets = () => (building ? null : (event.platform?.env?.ASSETS ?? null));
  const readStatic = staticReader(assets, event.url.origin, event.fetch);
  const lang = (await loadServerLanguage(readStatic, chosen)) ? chosen : 'en';
  event.locals.lang = lang;
  return resolve(event, {
    // The Song Library's pages read the music service with the Contract's client, in their loads
    // (src/lib/music/publicReads.ts), which reads an answer by these headers: on the server, and
    // in the browser from the answer the server read and kept in the page.
    filterSerializedResponseHeaders: clientReadsHeader,
    // The library's shell marks itself, so that a page the App draws in it with no connection reads
    // nothing for the server's page (src/lib/music/library/pageLoads.ts).
    transformPageChunk: ({ html }) => {
      const page = html.replace('%app.lang%', lang).replace('%app.theme_key%', THEME_KEY);
      return event.route.id === LIBRARY_SHELL_ROUTE
        ? page.replace('<html ', `<html ${LIBRARY_SHELL_MARK} `)
        : page;
    },
  });
};

// The Song Library's pages, rendered on the server, read the music service through its binding, not
// over the internet ($lib/server/musicPages.ts). Every other fetch goes as it would.
export const handleFetch: HandleFetch = async ({ event, request, fetch }) =>
  isMusicPagesRead(new URL(request.url)) ? answerPagesReadOf(request, event) : fetch(request);
