/**
 * Whether the App has started in this tab: false until the root layout mounts, which is after the
 * page the server sent was hydrated (or, for a page with no server's HTML, first drawn). The Song
 * Library's pages read what the server rendered only for that first page (their loads); every
 * page after it reads the music service from the browser, as the App always has.
 */
let started = false;

export function markAppStarted(): void {
  started = true;
}

export function appStarted(): boolean {
  return started;
}
