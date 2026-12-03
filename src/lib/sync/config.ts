const serviceOrigin: unknown = import.meta.env.PUBLIC_MUSIC_SERVICE_ORIGIN;
/**
 * The music App Service's origin, such as https://music-api.specy.app: the build's
 * PUBLIC_MUSIC_SERVICE_ORIGIN, which the deploy workflows set from the repository's variables
 * (MUSIC_SERVICE_ORIGIN for production, MUSIC_SERVICE_ORIGIN_BETA for the betas). Empty in every
 * build without it: then the music switch is off (src/lib/music/switch.svelte.ts), no sync runs and
 * the service worker keeps what it kept before. Sync, the switch and the service worker read it
 * from here; the service worker imports this file, so it imports nothing.
 */
export const MUSIC_SERVICE_ORIGIN: string = typeof serviceOrigin === 'string' ? serviceOrigin : '';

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
