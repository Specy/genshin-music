import { PAGES_VERSIONS, type PagesVersionsKeys } from '$core/PagesVersions';
import { APP_NAME } from '$core/legacyConfig';
import { logger } from './LoggerStore.svelte';
import { i18n } from '$i18n/i18n';

const localStorageKey = `${APP_NAME}_visited_pages`;

class PageVisitStore {
  // A plain $state counter, read (via hasVisitedPage) before an otherwise-non-reactive
  // localStorage lookup - same role as I18nBinding.tick. Bumping it in setPageVisited() forces
  // any $derived/template that called hasVisitedPage() to re-run.
  tick = $state(0);

  refreshKey() {
    this.tick++;
  }
}

const store = new PageVisitStore();

/** Keeps the record. With storage full the pages still open: what is new may only be said again. */
function writeVisited(visited: Record<string, number>): void {
  try {
    localStorage.setItem(localStorageKey, JSON.stringify(visited));
  } catch (e) {
    console.error('The visited pages could not be saved', e);
  }
}

/**
 * The versions of the pages the person has seen. "New" (the home page's tags, the toast of a page's
 * changes) is for someone who comes back after an update, never for a first visit: so the first
 * time the App is opened, with no record and no sign of an earlier visit (the welcome closed), the
 * record starts at every page's current version, and only later changes are new to them.
 */
function readVisited(): Record<string, number> {
  const stored = localStorage.getItem(localStorageKey);
  if (stored !== null) return JSON.parse(stored) || {};
  const returning = localStorage.getItem(APP_NAME + '_Visited') !== null;
  if (returning) return {};
  const seeded = Object.fromEntries(
    Object.entries(PAGES_VERSIONS).map(([key, page]) => [key, page.version])
  );
  writeVisited(seeded);
  return seeded;
}

export function hasVisitedPage(pageKey: PagesVersionsKeys): boolean {
  void store.tick;
  // SSR/prerendering guard (same pattern as PwaStore.load()/GlobalConfigStore.load()): no
  // localStorage during the build's prerender pass. Defaults to "visited" (no badge)
  // server-side; the client corrects it post-hydration.
  if (typeof localStorage === 'undefined') return true;
  const visitedPages = readVisited();
  const visitedPageVersion = visitedPages[pageKey] ?? -1;
  // Pages at version 0 have no changelog entries to flag, so they're always treated as visited.
  if (!(PAGES_VERSIONS[pageKey]?.version > 0)) return true;
  const currentVersion = PAGES_VERSIONS[pageKey]?.version;
  return visitedPageVersion >= currentVersion;
}

export function setPageVisited(key: PagesVersionsKeys) {
  // Same SSR guard as hasVisitedPage() above.
  if (typeof localStorage === 'undefined') return;
  const visitedPages = readVisited();
  const currentVersion = PAGES_VERSIONS[key].version;
  const visitedVersion = visitedPages[key] ?? -1;
  //if there are changes to this page, log them
  if (currentVersion > visitedVersion) {
    const changes = PAGES_VERSIONS[key].changes.map((e) => `- ${e}`).join('\n');
    if (changes) {
      setTimeout(() => {
        logger.success(
          i18n.t('toast:whats_new'),
          `${i18n.t('home:new_changes_to_page')}\n\n${changes}`
        );
      }, 500);
    }
  }
  visitedPages[key] = PAGES_VERSIONS[key].version;
  writeVisited(visitedPages);
  store.refreshKey();
}
