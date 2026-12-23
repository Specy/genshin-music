/**
 * Whether an error that stopped a page is its code or its styles not fetched with no connection, as
 * on a page not opened before: read by the client's handleError (src/hooks.client.ts), which marks
 * such an error so that the root error page says the page could not be loaded instead of the bare
 * error. Only with no connection: a page's code not found while online, as after a deploy, keeps
 * what the framework does with it; and only for these words, so that a bug in a page's code or a
 * failed fetch of data is never shown as no connection.
 */

/**
 * What each browser says when a page's code, a module, could not be fetched, and what the loader
 * of the build says when a page's stylesheet could not be: one list, which test/pageNotLoaded.test.ts
 * checks word for word.
 */
export const NOT_FETCHED = [
  'Failed to fetch dynamically imported module', // Chromium
  'error loading dynamically imported module', // Firefox
  'Importing a module script failed', // Safari
  'Unable to preload CSS for', // Vite's loader, the same in every browser: a page's stylesheet
] as const;

export function codeNotFetched(error: unknown, online: boolean): boolean {
  if (online || !(error instanceof Error)) return false;
  return NOT_FETCHED.some((words) => error.message.includes(words));
}
