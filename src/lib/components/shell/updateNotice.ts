import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { i18n } from '$i18n/i18n';
import { logger } from '$stores/LoggerStore.svelte';

/** How many of the version's changes the notice tells: the changelog lists them most telling first. */
const CHANGES_TOLD = 3;
/** Longer than any other toast: it is said once, and is all that a returning person is told. */
const SHOWN_MS = 20_000;

/**
 * Says that the App was updated, with the first changes of `version` as the changelog words them
 * (`versions.<version>.change-N`), so that they are in every language, and the way to the rest.
 */
export function sayUpdated(version: string): void {
  const changes = Array.from(
    { length: CHANGES_TOLD },
    (_, at) => `- ${i18n.t(`versions:${version.replaceAll('.', '-')}.change-${at + 1}`)}`
  );
  logger.info(i18n.t('toast:app_updated', { version }), changes.join('\n'), {
    duration: SHOWN_MS,
    actions: [
      {
        text: i18n.t('home:changelog_name'),
        main: true,
        onClick: () => void goto(resolve('/changelog')),
      },
    ],
  });
}
