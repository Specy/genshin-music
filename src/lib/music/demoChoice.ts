/**
 * Whether this page load runs the demo of accounts, sync and the Song Library (./demoService.ts),
 * and the name the App keeps its databases under: while the demo runs, a name of its own, so that
 * the demo's songs, folders and sync records are apart from the person's and nothing the demo does
 * reaches their library. The App's database is opened when the App loads, so the choice is made
 * then, once, and the switch (./switch.svelte.ts) asks the same answer. Imports nothing heavy.
 */
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';

/**
 * The demo's flag, in development only: `?music-demo` in the address turns it on and the browser
 * remembers it (localStorage, under the same name); `?music-demo=off` turns it off.
 */
export const MUSIC_DEMO_FLAG = 'music-demo';

export type FlagStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Whether the address, or what the browser remembers of it, asks for the demo. */
export function demoAsked(address: URL, storage: FlagStorage): boolean {
  const asked = address.searchParams.get(MUSIC_DEMO_FLAG);
  if (asked === 'off') storage.removeItem(MUSIC_DEMO_FLAG);
  else if (asked !== null) storage.setItem(MUSIC_DEMO_FLAG, 'on');
  return storage.getItem(MUSIC_DEMO_FLAG) === 'on';
}

let chosen: boolean | null = null;

/**
 * Whether this page load runs the demo, asked of the address and the browser's storage the first
 * time and kept for the page. Never in a build that is not a development one, nor where a music
 * service is configured, and then nothing is read.
 */
export function demoChosen(): boolean {
  if (!import.meta.env.DEV || MUSIC_SERVICE_ORIGIN !== '' || typeof window === 'undefined')
    return false;
  chosen ??= demoAsked(new URL(window.location.href), window.localStorage);
  return chosen;
}

/** The name the App keeps `appName`'s databases under: the demo's own while it runs. */
export function storageNameOf(appName: string): string {
  return import.meta.env.DEV && demoChosen() ? `${appName}_${MUSIC_DEMO_FLAG}` : appName;
}
