import { APP_VERSION } from '$core/sharedConfig';
import { buildNumber } from './buildNumber';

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

export { buildNumber };

/** The build number this build reports, which scripts/buildMaps.js writes beside its source maps. */
export const BUILD_NUMBER = buildNumber(APP_VERSION, import.meta.env.PUBLIC_SW_VERSION);

/**
 * The plan of the person using the App, which every batch's context carries so that every query
 * can split paying from free use the day paid plans exist. Always `free` until then: THIS is the
 * one place to change when paid tiers ship (read the Account's plan here).
 */
export function plan(): 'free' | 'paid' {
  return 'free';
}
