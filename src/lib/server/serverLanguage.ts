/**
 * The strings of the language a page is rendered in, on the server (src/hooks.server.ts): English is
 * bundled with the App; the others are its static/locales/*.json, read once for each language on
 * this server. On the Worker they are read through its ASSETS binding (staticReader): SvelteKit's
 * fetch on a Worker reads only the server's own assets itself, and would ask for a static file over
 * the internet, at the Worker's own address. A language that cannot be read is rendered in English.
 */
import { asset } from '$app/paths';
import { i18n, isLanguageLoaded, type AppLanguage } from '$i18n/i18n';

const reading = new Map<AppLanguage, Promise<boolean>>();

/** Reads a file of the App's static assets by its path, such as /locales/it.json. */
export type StaticRead = (path: string) => Promise<Response>;

/** The Worker's binding to its static assets (wrangler.jsonc, assets.binding). */
export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

/**
 * Reads a static asset through `assets`, the Worker's binding, at the page's `origin`; with no
 * binding, or one that does not have it (the development server, whose files Vite serves), through
 * `fetch`, SvelteKit's. The binding is asked for only when a file is read: a page prerendered may
 * not even look at it.
 */
export function staticReader(
  bindingOf: () => AssetsBinding | null,
  origin: string,
  fetch: typeof globalThis.fetch
): StaticRead {
  return async (path) => {
    const assets = bindingOf();
    if (assets !== null) {
      try {
        const answer = await assets.fetch(new Request(new URL(path, origin)));
        if (answer.ok) return answer;
      } catch (error) {
        console.warn(`i18n: ${path} was not read from the assets`, error);
      }
    }
    return fetch(path);
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function read(readStatic: StaticRead, language: AppLanguage): Promise<boolean> {
  const response = await readStatic(asset(`locales/${language}.json`));
  if (!response.ok) return false;
  const locale: unknown = await response.json();
  if (!isRecord(locale)) return false;
  for (const [namespace, strings] of Object.entries(locale))
    if (isRecord(strings)) i18n.addResourceBundle(language, namespace, strings, true, true);
  return true;
}

/** Whether `language`'s strings are there to render a page in, read now if they were not. */
export function loadServerLanguage(
  readStatic: StaticRead,
  language: AppLanguage
): Promise<boolean> {
  if (language === 'en' || isLanguageLoaded(language)) return Promise.resolve(true);
  let read_ = reading.get(language);
  if (read_ === undefined) {
    read_ = read(readStatic, language).catch((error: unknown) => {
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
