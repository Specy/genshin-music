/**
 * A newer version of the App deployed while a page runs an older one. A deploy takes the older
 * build's code away, so a page left open across it fails to load whatever it had not loaded yet;
 * and a page that loads went on with code that may no longer match the server's. So the page goes
 * to the new version at the next change of page (src/routes/+layout.svelte, ./newVersionWay.ts),
 * and offers a reload where it cannot: a navigation that hands something over, a song listened to,
 * or a part of the page whose code was not found.
 *
 * SvelteKit says that a newer version is out (`updated`, from `_app/version.json`): it asks when
 * the tab is shown again or focused, after a failed load, and every `version.pollInterval`
 * (vite.config.ts).
 */
import { updated } from '$app/state';
import { i18n } from '$i18n/i18n';
import { keptAcrossPages } from './keptAcrossPages';
import { logger } from '$stores/LoggerStore.svelte';
import { newVersionWay, type NewVersionNavigation, type NewVersionWay } from './newVersionWay';

/** What this navigation does about a newer version, now (newVersionWay). */
export function newVersionWayOf(navigation: NewVersionNavigation): NewVersionWay {
  return newVersionWay(navigation, {
    newer: updated.current,
    listening: keptAcrossPages(),
  });
}

/**
 * Goes where `navigation` goes by loading the page from the server. Back and Forward have moved
 * the address already, so the page there is loaded again; anything else is cancelled, as it would
 * otherwise write its own history entry beside the load's.
 */
export function loadNewVersion(navigation: NewVersionNavigation & { cancel(): void }): void {
  const url = navigation.to?.url;
  if (!url) return;
  if (navigation.type === 'popstate') {
    window.location.reload();
    return;
  }
  navigation.cancel();
  window.location.assign(url.href);
}

/** Each offer once a page: the person said no by leaving it, and the next change of page loads. */
const offered = new Set<'navigation' | 'part'>();

/**
 * A toast with a Reload button, once a page for each reason: `navigation`, a change of page that
 * could not load the new version; `part`, a part of the page whose code the new version took away.
 */
export function offerReload(reason: 'navigation' | 'part'): void {
  if (offered.has(reason)) return;
  offered.add(reason);
  logger.info(
    i18n.t('toast:update_available'),
    i18n.t(reason === 'part' ? 'logs:update_part_not_loaded' : 'logs:update_reload'),
    {
      actions: [
        { text: i18n.t('common:reload'), main: true, onClick: () => window.location.reload() },
      ],
    }
  );
}

/**
 * Offers a reload when code loaded on demand is not found (Vite's `vite:preloadError`) and a newer
 * version is out: its error goes on as it would, to whatever asked for the code. Gives back what
 * stops it.
 */
export function watchCodeNotFound(): () => void {
  const failed = () => {
    updated.check().then(
      (newer) => {
        if (newer) offerReload('part');
      },
      () => {}
    );
  };
  window.addEventListener('vite:preloadError', failed);
  return () => window.removeEventListener('vite:preloadError', failed);
}
