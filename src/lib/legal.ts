import { IS_BETA } from '$lib/env';

/** The production Hub, where the legal pages are. */
const PRODUCTION_HUB_ORIGIN = 'https://specy.app';

/**
 * The Hub the App's legal links go to: Beta's Hub (specy.app's `beta` branch, specy-services
 * decision 0018) in a beta build, so a beta App shows the beta's Terms, Privacy and Copyright pages
 * (user, 2026-12-10); production's otherwise.
 */
const HUB_ORIGIN = IS_BETA ? 'https://beta.specy.app' : PRODUCTION_HUB_ORIGIN;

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
