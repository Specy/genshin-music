// The build number, in a module of its own that imports nothing: scripts/buildMaps.js imports it
// too (Node strips its types), to name the source maps it keeps of a build with the number the
// App reports, so that the two cannot differ.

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
