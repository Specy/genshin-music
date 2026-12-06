import { APP_VERSION } from '$core/sharedConfig';

const collectorOrigin: unknown = import.meta.env.PUBLIC_COLLECTOR_ORIGIN;
/**
 * The Collector's origin, such as https://collector.specy.app: the build's PUBLIC_COLLECTOR_ORIGIN,
 * which the deploy workflows set from the repository's variables (COLLECTOR_ORIGIN for production,
 * COLLECTOR_ORIGIN_BETA for the betas), scripts/experiment.js for experiment and
 * scripts/musicService.js for a local run against the local servers. Empty without it: then no
 * event leaves the page for the Collector. Read through import.meta.env, as
 * PUBLIC_MUSIC_SERVICE_ORIGIN is (src/lib/sync/config.ts).
 */
export const COLLECTOR_ORIGIN: string =
  typeof collectorOrigin === 'string' ? collectorOrigin.trim().replace(/\/$/, '') : '';

/** The Collector's shape of a build number (BUILD_PATTERN in @specy/specy-client/events) and its bound. */
const BUILD = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const BUILD_MAX = 24;

/**
 * The build number events and reports carry: the App's version and the build's own stamp
 * (PUBLIC_SW_VERSION, the per-build time scripts/buildApp.js sets, as `5.0.0+2026-12-6_14-5`), or
 * the version alone where there is no stamp or the two do not fit.
 */
export function buildNumber(version: string, stamp: unknown): string {
  const both = typeof stamp === 'string' && stamp !== '' ? `${version}+${stamp}` : version;
  return both.length <= BUILD_MAX && BUILD.test(both) ? both : version;
}

export const BUILD_NUMBER = buildNumber(APP_VERSION, import.meta.env.PUBLIC_SW_VERSION);

/**
 * The plan of the person using the App, which every batch's context carries so that every query
 * can split paying from free use the day paid plans exist. Always `free` until then: THIS is the
 * one place to change when paid tiers ship (read the Account's plan here).
 */
export function plan(): 'free' | 'paid' {
  return 'free';
}
