// Which open windows are other tabs of this App, as the service worker answers GET_UPDATE_STATUS
// (src/service-worker.ts). The update prompt reads the answer today; the storage's version change
// will wait on it (plan: docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md,
// F21, tasks 1.8 and 2.1).
//
// Imported by the service worker, so it imports nothing and names no DOM or worker type: it is
// type-checked both with the App (`lib: DOM`) and with the worker (`lib: webworker`).

/** What the decision reads of a `Client`. */
export type AppWindow = { id: string; url: string };

/**
 * Whether `url` is a page of the App registered at `scope` (a scope ends with a slash). The scope
 * without its slash counts too: on the single-domain Beta the App's home page is `…/genshinMusic`,
 * outside the worker's scope though it is the App. A longer name that starts the same
 * (`…/genshinMusicOther`) is another app.
 */
export function isAppAddress(url: string, scope: string): boolean {
  if (url.startsWith(scope)) return true;
  if (!scope.endsWith('/')) return false;
  const bare = scope.slice(0, -1);
  return url === bare || url.startsWith(`${bare}?`) || url.startsWith(`${bare}#`);
}

/**
 * Whether a window of the App other than the asking one is open. When the asker is not known, or
 * is not one of `windows` (a worker of the page, say), the answer is false: the asker's own window
 * would otherwise count as "another", and a tab that waits for the others to close would wait for
 * itself forever. Uncontrolled windows count: a hard-reloaded tab of the App holds the database
 * like any other.
 */
export function hasOtherAppWindows(
  scope: string,
  windows: readonly AppWindow[],
  askerId: string | null
): boolean {
  if (askerId === null || !windows.some((open) => open.id === askerId)) return false;
  return windows.some((open) => open.id !== askerId && isAppAddress(open.url, scope));
}
