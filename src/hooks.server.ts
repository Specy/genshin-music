import type { Handle, HandleFetch } from '@sveltejs/kit';
import { answerPagesReadOf, isMusicPagesRead } from '$lib/server/musicPages';
import { loadServerLanguage } from '$lib/server/serverLanguage';
import { chooseLanguage, LANGUAGE_COOKIE } from '$i18n/languageChoice';

// The language a page is rendered in ($i18n/languageChoice.ts): its strings read before the page
// is rendered, and the page's <html lang> set to it. A prerendered page is rendered at build time
// with no cookie and no Accept-Language, in English, as it always was.
export const handle: Handle = async ({ event, resolve }) => {
  const chosen = chooseLanguage(
    event.cookies.get(LANGUAGE_COOKIE),
    event.request.headers.get('accept-language')
  );
  const lang = (await loadServerLanguage(event.fetch, chosen)) ? chosen : 'en';
  event.locals.lang = lang;
  return resolve(event, {
    transformPageChunk: ({ html }) => html.replace('%app.lang%', lang),
  });
};

// The Song Library's pages, rendered on the server, read the music service through its binding, not
// over the internet ($lib/server/musicPages.ts). Every other fetch goes as it would.
export const handleFetch: HandleFetch = async ({ event, request, fetch }) =>
  isMusicPagesRead(new URL(request.url)) ? answerPagesReadOf(request, event) : fetch(request);
