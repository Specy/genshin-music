/**
 * What the person confirms as they publish (specy-services, decision 0075): the box on the publish
 * page, whose words, in the language shown, the music App Service keeps a record of.
 *
 * The words of each version are kept in docs/legal/rights-confirmation/<version>.json, so that a
 * record can still be read once the App says something else. New words, in any language, take a new
 * version: a file there, RIGHTS_WORDING here, and first the service's list of them (RIGHTS_WORDINGS
 * in @specy/specy-client), since it refuses a version it does not know. test/rightsWording.test.ts
 * fails when the words and the file differ.
 *
 * The device keeps translations (i18nCache.ts), and an old one is shown when a new one cannot be read. So
 * with the second version, each locale has to carry the version of its words, and shownRights send that
 * one: a locale that carries none has the words of 2026-12-22.
 */
import { i18n, type AppLanguage, AVAILABLE_LANGUAGES } from '$i18n/i18n';

export const RIGHTS_WORDING = '2026-12-22';

/** What is sent with a publishing. */
export interface RightsConfirmation {
  readonly wording: typeof RIGHTS_WORDING;
  readonly language: AppLanguage;
}

/** The confirmation as the page shows it now: in the person's language, or in English while that one has not loaded. */
export function shownRights(): RightsConfirmation {
  const language = AVAILABLE_LANGUAGES.find((known) => known === i18n.language);
  const shown =
    language !== undefined &&
    i18n.getResource(language, 'publish', 'rights_confirmation') !== undefined;
  return { wording: RIGHTS_WORDING, language: shown ? language : 'en' };
}
