/**
 * The strings of the language a page is rendered in, on the server (src/hooks.server.ts): English is
 * bundled with the App; the others are its static/locales/*.json, read once for each language on
 * this server, through SvelteKit's fetch, which on the Worker reads the static assets through their
 * binding. A language that cannot be read is rendered in English.
 */
import { base } from '$app/paths';
import { i18n, isLanguageLoaded, type AppLanguage } from '$i18n/i18n';

const reading = new Map<AppLanguage, Promise<boolean>>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function read(fetch: typeof globalThis.fetch, language: AppLanguage): Promise<boolean> {
  const response = await fetch(`${base}/locales/${language}.json`);
  if (!response.ok) return false;
  const locale: unknown = await response.json();
  if (!isRecord(locale)) return false;
  for (const [namespace, strings] of Object.entries(locale))
    if (isRecord(strings)) i18n.addResourceBundle(language, namespace, strings, true, true);
  return true;
}

/** Whether `language`'s strings are there to render a page in, read now if they were not. */
export function loadServerLanguage(
  fetch: typeof globalThis.fetch,
  language: AppLanguage
): Promise<boolean> {
  if (language === 'en' || isLanguageLoaded(language)) return Promise.resolve(true);
  let read_ = reading.get(language);
  if (read_ === undefined) {
    read_ = read(fetch, language).catch((error: unknown) => {
      console.error(`i18n: the strings of ${language} were not read`, error);
      return false;
    });
    reading.set(language, read_);
    // A failed read is tried again with the next page.
    void read_.then((done) => {
      if (!done) reading.delete(language);
    });
  }
  return read_;
}
