import { IS_BETA } from '$lib/env';
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';

/** The production Hub, where the legal pages are. */
const PRODUCTION_HUB_ORIGIN = 'https://specy.app';

/** The Beta Hub, built from specy.app's `beta` branch (specy-services decision 0018). */
const BETA_HUB_ORIGIN = 'https://beta.specy.app';

/** The local Hub dev server (specy-app's `pnpm dev`, port 3000 in its vite.config.ts). */
const LOCAL_HUB_ORIGIN = 'http://specy.localhost:3000';

const hubOverride: unknown = import.meta.env.PUBLIC_HUB_ORIGIN;
const IS_LOCAL_DEV =
  import.meta.env.DEV && import.meta.env.MODE !== 'test' && !import.meta.env.VITEST;

/**
 * The Hub origin for the environment the App runs in:
 * - PUBLIC_HUB_ORIGIN when explicitly set;
 * - https://beta.specy.app in a Beta build or when talking to Beta's music service;
 * - http://specy.localhost:3000 when talking to a local music service (`*.localhost`) or running in
 *   local dev (`pnpm run dev:*`);
 * - https://specy.app in production and tests.
 */
export function hubOriginFor({
  override = '',
  isBeta = false,
  musicServiceOrigin = '',
  isLocalDev = false,
}: {
  override?: string;
  isBeta?: boolean;
  musicServiceOrigin?: string;
  isLocalDev?: boolean;
} = {}): string {
  if (override !== '') return override.replace(/\/$/, '');
  if (isBeta) return BETA_HUB_ORIGIN;
  if (musicServiceOrigin !== '') {
    try {
      const { hostname } = new URL(musicServiceOrigin);
      if (hostname === 'beta.nightchime-api.specy.app' || hostname.startsWith('beta.')) {
        return BETA_HUB_ORIGIN;
      }
      if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
        return LOCAL_HUB_ORIGIN;
      }
    } catch {
      // Ignore malformed origin and fall through to isLocalDev / production.
    }
  }
  return isLocalDev ? LOCAL_HUB_ORIGIN : PRODUCTION_HUB_ORIGIN;
}

/**
 * The Hub the App's legal links go to: Beta's Hub in beta builds or against Beta's music service,
 * http://specy.localhost:3000 in local development or against the local music service, and production's
 * otherwise (overridable via PUBLIC_HUB_ORIGIN).
 */
export const HUB_ORIGIN = hubOriginFor({
  override: typeof hubOverride === 'string' ? hubOverride : '',
  isBeta: IS_BETA,
  musicServiceOrigin: MUSIC_SERVICE_ORIGIN,
  isLocalDev: IS_LOCAL_DEV,
});

export const LEGAL_TERMS = `${HUB_ORIGIN}/legal/terms`;
export const LEGAL_PRIVACY = `${HUB_ORIGIN}/legal/privacy`;
export const LEGAL_MUSIC_TERMS = `${HUB_ORIGIN}/legal/music/terms`;
export const LEGAL_MUSIC_PRIVACY = `${HUB_ORIGIN}/legal/music/privacy`;
export const LEGAL_COPYRIGHT = `${HUB_ORIGIN}/legal/copyright`;

/**
 * A link to a production Hub page, as the music service writes it into a moderation statement
 * (its contest link, the Terms it rests on: @specy/specy-client spells them on specy.app in every
 * environment), moved to the Hub the App links to. Any other link comes back as it was.
 */
export function onHub(link: string): string {
  return link.startsWith(`${PRODUCTION_HUB_ORIGIN}/`)
    ? `${HUB_ORIGIN}${link.slice(PRODUCTION_HUB_ORIGIN.length)}`
    : link;
}
