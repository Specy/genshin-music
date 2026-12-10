import type { AppI18N, AppLanguage } from '$i18n/i18n';
import { localeDatabase } from '$core/Services/locales';
import { asset } from '$app/paths';

export type SerializedLocale = {
  id: AppLanguage;
  version: number;
  locale: AppI18N;
};

export const I18N_VERSIONS = {
  en: 16,
  es: 35,
  zh: 35,
  id: 35,
  it: 35,
  pt: 35,
  ru: 35,
  tr: 35,
  'zh-HK': 35,
  'zh-TW': 35,
  ja: 35,
  ko: 35,
} satisfies Record<AppLanguage, number>;

/**
 * Where the locales are kept on the device: the locale cache's own database (`<name>_locales`,
 * $core/Services/locales.ts), which waits for nothing the songs' storage waits for.
 */
export type LocaleStore = {
  get(id: AppLanguage): Promise<SerializedLocale | null>;
  /** Keeps the locale under its id, replacing what was kept. */
  put(locale: SerializedLocale): Promise<void>;
};

/**
 * The locales of the App's languages other than English, kept in a database of their own and read
 * again from static/locales when their version changed. Keeping is never in the way: with the
 * database failing (a private window, a browser that refuses IndexedDB) the locale fetched is still
 * the answer, and with no fetch the one kept, even of an older version, is better than none.
 */
export class I18nCache {
  readonly #store: () => LocaleStore;
  readonly #fetch: (address: string) => Promise<Response>;

  constructor(
    store: () => LocaleStore = localeDatabase,
    fetcher: (address: string) => Promise<Response> = (address) => fetch(address)
  ) {
    this.#store = store;
    this.#fetch = fetcher;
  }

  async getLocale(id: AppLanguage): Promise<AppI18N | null> {
    const kept = await this.#kept(id);
    if (kept !== null && kept.version === I18N_VERSIONS[id]) return kept.locale;
    const fetched = await this.fetchLocale(id);
    if (fetched === null) return kept?.locale ?? null;
    await this.#keep({ id, version: I18N_VERSIONS[id], locale: fetched });
    return fetched;
  }

  async #kept(id: AppLanguage): Promise<SerializedLocale | null> {
    try {
      return (await this.#store().get(id)) ?? null;
    } catch (error) {
      console.error('i18n: the locale kept was not read', error);
      return null;
    }
  }

  async #keep(locale: SerializedLocale): Promise<void> {
    try {
      await this.#store().put(locale);
    } catch (error) {
      console.error('i18n: the locale was not kept', error);
    }
  }

  async fetchLocale(id: AppLanguage): Promise<AppI18N | null> {
    try {
      const response = await this.#fetch(asset(`locales/${id}.json`));
      if (!response.ok) return null;
      const locale: AppI18N = await response.json();
      return locale;
    } catch (error) {
      console.error(error);
      return null;
    }
  }
}

export const I18nCacheInstance = new I18nCache();
