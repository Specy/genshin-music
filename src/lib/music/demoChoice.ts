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

/**
 * The cookie that tells the development server the demo is chosen, so that it renders the Song
 * Library's pages from the demo too (src/hooks.server.ts): written as the choice is read, in
 * development only.
 */
export const MUSIC_DEMO_COOKIE = 'music-demo';

/** Whether the development server renders a page from the demo: the address asks for it, or the cookie. */
export function demoAskedOfServer(address: URL, cookie: string | undefined): boolean {
  const asked = address.searchParams.get(MUSIC_DEMO_FLAG);
  if (asked !== null) return asked !== 'off';
  return cookie === 'on';
}

function writeDemoCookie(on: boolean): void {
  document.cookie = on
    ? `${MUSIC_DEMO_COOKIE}=on; Path=/; SameSite=Lax`
    : `${MUSIC_DEMO_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

/**
 * The demo's stand-in check of a reader with no sign-in (library/readerCheck.ts): `passed` unless
 * `?music-demo-check=failed`, `unavailable` (the check gives the service no answer, which lets
 * the pass through), `cannot-load` (Turnstile does not load, as in mainland China, and the device
 * works out the stand-in's proof of work in its place [0046]) or `nothing-loads` (no check at all)
 * asks for another, kept for the tab.
 */
export const MUSIC_DEMO_CHECK = 'music-demo-check';

/**
 * What the stand-in check does: give a token of a verdict, leave it to proof of work (`cannot-load`),
 * or not run at all (`nothing-loads`).
 */
export const STAND_IN_VERDICTS = [
  'passed',
  'failed',
  'unavailable',
  'cannot-load',
  'nothing-loads',
] as const;
export type StandInVerdict = (typeof STAND_IN_VERDICTS)[number];

export function demoCheckVerdict(
  address: URL = new URL(window.location.href),
  storage: FlagStorage = window.sessionStorage
): StandInVerdict {
  const asked = address.searchParams.get(MUSIC_DEMO_CHECK);
  if (asked !== null) storage.setItem(MUSIC_DEMO_CHECK, asked);
  const kept = storage.getItem(MUSIC_DEMO_CHECK);
  return STAND_IN_VERDICTS.find((verdict) => verdict === kept) ?? 'passed';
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
  if (chosen === null) {
    chosen = demoAsked(new URL(window.location.href), window.localStorage);
    writeDemoCookie(chosen);
  }
  return chosen;
}

/** The name the App keeps `appName`'s databases under: the demo's own while it runs. */
export function storageNameOf(appName: string): string {
  return import.meta.env.DEV && demoChosen() ? `${appName}_${MUSIC_DEMO_FLAG}` : appName;
}
