const serviceOrigin: unknown = import.meta.env.PUBLIC_MUSIC_SERVICE_ORIGIN;
/**
 * The music App Service's origin, such as https://nightchime-api.specy.app: the build's
 * PUBLIC_MUSIC_SERVICE_ORIGIN, which the deploy workflows set from the repository's variables
 * (MUSIC_SERVICE_ORIGIN for production, MUSIC_SERVICE_ORIGIN_BETA for the betas). Empty in every
 * build without it: then the music switch is off (src/lib/music/switch.svelte.ts), no sync runs and
 * the service worker keeps what it kept before. Sync, the switch and the service worker read it
 * from here; the service worker imports this file, so it imports nothing.
 */
export const MUSIC_SERVICE_ORIGIN: string = typeof serviceOrigin === 'string' ? serviceOrigin : '';

/** The production Platform, where Accounts are signed in to and managed. */
const PRODUCTION_ACCOUNTS_ORIGIN = 'https://accounts.specy.app';
const BETA_ACCOUNTS_ORIGIN = 'https://beta.accounts.specy.app';
const LOCAL_ACCOUNTS_ORIGIN = 'http://accounts.specy.localhost:8801';

const accountsOrigin: unknown = import.meta.env.PUBLIC_ACCOUNTS_ORIGIN;
const isBetaBuild = import.meta.env.PUBLIC_IS_BETA === 'true';
const isLocalDev =
  import.meta.env.DEV && import.meta.env.MODE !== 'test' && !import.meta.env.VITEST;
/**
 * The origin of the Platform the music App Service signs in with (accounts.specy.app), where the
 * Account's settings are: the build's PUBLIC_ACCOUNTS_ORIGIN where it is set, and otherwise the
 * Platform beside the music service, as specy-services places them, each environment's servers
 * under one name with `nightchime-api` and `accounts` swapped: https://nightchime-api.specy.app has
 * https://accounts.specy.app, https://beta.nightchime-api.specy.app has https://beta.accounts.specy.app,
 * and a local http://nightchime-api.specy.localhost:86n1 has http://accounts.specy.localhost:88n1. When
 * no music service is set, Beta builds fall back to Beta's Platform, local dev falls back to the
 * local Platform, and production/tests fall back to production's Platform.
 */
export const ACCOUNTS_ORIGIN: string =
  typeof accountsOrigin === 'string' && accountsOrigin !== ''
    ? accountsOrigin.replace(/\/$/, '')
    : MUSIC_SERVICE_ORIGIN !== ''
      ? accountsOriginBeside(MUSIC_SERVICE_ORIGIN)
      : isBetaBuild
        ? BETA_ACCOUNTS_ORIGIN
        : isLocalDev
          ? LOCAL_ACCOUNTS_ORIGIN
          : PRODUCTION_ACCOUNTS_ORIGIN;

/** The Platform's origin beside the music service at `serviceOrigin` (ACCOUNTS_ORIGIN). */
export function accountsOriginBeside(serviceOrigin: string): string {
  let service: URL;
  try {
    service = new URL(serviceOrigin);
  } catch {
    return PRODUCTION_ACCOUNTS_ORIGIN;
  }
  const labels = service.hostname.split('.');
  const at = labels.indexOf('nightchime-api');
  if (at === -1) return PRODUCTION_ACCOUNTS_ORIGIN;
  labels[at] = 'accounts';
  const accounts = new URL(service.origin);
  accounts.hostname = labels.join('.');
  // Locally, each lane's music service answers at 86n1 and its Platform at 88n1.
  if (service.port !== '' && service.hostname.endsWith('.localhost')) {
    accounts.port = String(Number(service.port) + 200);
  }
  return accounts.origin;
}

const signInHere: unknown = import.meta.env.PUBLIC_MUSIC_SIGN_IN;
/**
 * Whether signing in can work where the App runs: false only for a run on a developer's computer
 * against Beta's music service (scripts/musicService.js, --music=beta, which sets
 * PUBLIC_MUSIC_SIGN_IN=off). Beta takes from a local address only the public reads of the Song
 * Library, and its sign-in cookie, SameSite=Strict, is never sent from another site: the App then
 * says so in the place of signing in, and asks the service nothing about who is signed in.
 */
export const MUSIC_SIGN_IN_HERE: boolean = signInHere !== 'off';

const siteKey: unknown = import.meta.env.PUBLIC_TURNSTILE_SITE_KEY;
/**
 * The site key of the music Apps' Turnstile widget, which lets a reader with no sign-in have a
 * Reader Pass (src/lib/music/library/readerCheck.ts): the build's PUBLIC_TURNSTILE_SITE_KEY, which
 * the deploy workflows set from the repository's variables (MUSIC_TURNSTILE_SITE_KEY for production,
 * MUSIC_TURNSTILE_SITE_KEY_BETA for the betas). Empty until the owner sets it: the App then uses a
 * stand-in check and never Cloudflare's script.
 */
export const READER_CHECK_SITE_KEY: string = typeof siteKey === 'string' ? siteKey : '';

/** Whether a request goes to the music App Service, whose answers no cache may keep. */
export function isMusicServiceAddress(url: URL, origin: string = MUSIC_SERVICE_ORIGIN): boolean {
  if (origin === '') return false;
  try {
    return url.origin === new URL(origin).origin;
  } catch {
    return false;
  }
}
