/**
 * Home's first visit, known before the first paint. The welcome is read by newcomers only, and who is
 * one is in localStorage, which the prerendered page cannot know: so the page holds the welcome for
 * everyone, hidden, and the second script at the top of app.html marks <html> on a first visit, which
 * shows it (HomeContent.svelte). Nothing on Home then moves once the App has started, for either.
 */

/** What the welcome's button writes: either says that it has been read. */
export function firstVisitKeys(appName: string): { visited: string; notice: string } {
  return { visited: `${appName}_Visited`, notice: `${appName}_WelcomeNotice_2` };
}

/** The mark on <html>, as app.html's script sets it and HomeContent's CSS reads it. */
export const FIRST_VISIT_MARK = 'data-first-visit';

export function isFirstVisit(storage: Pick<Storage, 'getItem'>, appName: string): boolean {
  const { visited, notice } = firstVisitKeys(appName);
  return storage.getItem(visited) !== 'true' && storage.getItem(notice) !== 'true';
}
