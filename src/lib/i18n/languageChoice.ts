/**
 * The language a page is rendered in, chosen on the server so that the page arrives translated
 * (src/hooks.server.ts): the cookie the App writes whenever the language is set (setI18nLanguage),
 * else the first language of the browser's Accept-Language the App has, else English. The browser
 * keeps the chosen language in localStorage too (LANG_PREFERENCE_KEY_NAME), which the server never
 * sees; the cookie is how it learns it.
 */
import { AVAILABLE_LANGUAGES, type AppLanguage } from './i18n';

/** The cookie the chosen language is kept in, for the server. */
export const LANGUAGE_COOKIE = 'app_language';

/** A year, in seconds: how long the cookie lasts. */
export const LANGUAGE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

/** The App's language a tag names, as it is or by its root; Chinese by its script or region. */
export function languageOfTag(tag: string): AppLanguage | null {
  const parts = tag.trim().toLowerCase().split(/[-_]/);
  if (parts[0] === '' || parts[0] === undefined) return null;
  const exact = AVAILABLE_LANGUAGES.find((language) => language.toLowerCase() === parts.join('-'));
  if (exact !== undefined) return exact;
  if (parts[0] === 'zh') {
    if (parts.includes('hk') || parts.includes('mo')) return 'zh-HK';
    if (parts.includes('hant') || parts.includes('tw')) return 'zh-TW';
    return 'zh';
  }
  return AVAILABLE_LANGUAGES.find((language) => language === parts[0]) ?? null;
}

/** The languages of an Accept-Language header, the most wanted first (by q, then by order). */
export function acceptedLanguages(header: string | null): string[] {
  if (header === null) return [];
  return header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((param) => param.trim()).find((param) => param.startsWith('q='));
      const weight = q === undefined ? 1 : Number(q.slice(2));
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((one) => one.tag !== '' && one.tag !== '*' && one.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((one) => one.tag);
}

/** The language to render a page in: the cookie's, else the first of Accept-Language the App has, else English. */
export function chooseLanguage(
  cookie: string | undefined,
  acceptLanguage: string | null
): AppLanguage {
  const kept = AVAILABLE_LANGUAGES.find((language) => language === cookie);
  if (kept !== undefined) return kept;
  for (const tag of acceptedLanguages(acceptLanguage)) {
    const language = languageOfTag(tag);
    if (language !== null) return language;
  }
  return 'en';
}

/** The cookie's own text, for document.cookie: on the App's path, for a year, sent with links from other sites. */
export function languageCookie(language: AppLanguage, path: string, secure: boolean): string {
  return [
    `${LANGUAGE_COOKIE}=${language}`,
    `Path=${path === '' ? '/' : path}`,
    `Max-Age=${LANGUAGE_COOKIE_MAX_AGE}`,
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** The language the cookie holds in this browser, or null. */
export function cookieLanguage(cookies: string): AppLanguage | null {
  for (const part of cookies.split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === LANGUAGE_COOKIE)
      return AVAILABLE_LANGUAGES.find((language) => language === value) ?? null;
  }
  return null;
}
