/**
 * Calls `refresh` now, and whenever the choice kept in localStorage under `key` may have changed in
 * another tab: on its storage event, and as the page is restored or shown, since a page that slept
 * may have missed it. `refresh` reads the choice itself: a queued storage event can carry an older one.
 */
export function followStoredChoice(key: string, refresh: () => void): () => void {
  const changed = (event: StorageEvent) => {
    if (event.key === key || event.key === null) refresh();
  };
  const shown = () => {
    if (document.visibilityState === 'visible') refresh();
  };
  refresh();
  window.addEventListener('storage', changed);
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', shown);
  return () => {
    window.removeEventListener('storage', changed);
    window.removeEventListener('pageshow', refresh);
    document.removeEventListener('visibilitychange', shown);
  };
}
