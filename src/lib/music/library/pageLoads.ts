/**
 * Whether the loads of the Song Library's three pages read for a page rendered on the server (the
 * library's home, a song's page, an author's profile): on the server, and in the browser for the
 * first page, as the browser takes over what the server sent, and only where the music switch can
 * be on for this page load. Everything they read with is behind a dynamic import
 * (./serverPages.ts), so that a load that reads nothing loads nothing of the Song Library.
 */
import { browser } from '$app/environment';
import { appStarted } from '$lib/appStarted';
import { musicExpected } from '../switch.svelte';
import { LIBRARY_SHELL_MARK } from '$lib/offlinePage';

/** A load's answer when the page is not drawn from what the server read. */
export const NOT_RENDERED = { rendered: null } as const;

/**
 * Whether the App started from the library's shell, which the service worker answers a library page
 * with when the network did not (src/service-worker.ts): no server rendered that page, and its first
 * load has nothing to take over.
 */
export function startedFromShell(): boolean {
  return document.documentElement.hasAttribute(LIBRARY_SHELL_MARK);
}

/** Whether this load reads for the page the server renders. */
export function readsForServer(): boolean {
  return !browser || (!appStarted() && musicExpected() && !startedFromShell());
}
