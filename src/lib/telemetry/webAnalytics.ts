/**
 * Cloudflare Web Analytics (ADR-0022): page views, the site a visitor came from, their country,
 * browser and device, and load times, as totals in Cloudflare's dashboard. Loaded by the App itself,
 * so that the "Send usage counts" switch covers it (./usageCounts.svelte.ts).
 *
 * It keeps no cookie and nothing in the browser. It sends the page's address without the query or the
 * hash, and follows the App's own navigations. A Share Link's address holds its secret, so a visit that
 * starts on a shared page loads it only once the person leaves that page.
 *
 * What is loaded cannot be unloaded: with the switch off it is not loaded again, and the privacy page
 * reloads itself (stopWebAnalytics). Another tab that has it goes on until it is reloaded.
 */
import { usageCounts } from './usageCounts.svelte';

const SCRIPT = 'https://static.cloudflareinsights.com/beacon.min.js';
/** The zone's site in Web Analytics, which covers every address under specy.app. Not a secret: it is in each page. */
const TOKEN = '39f388aa519244be8d9e60294bbdcf5f';

/** Only the Apps' own addresses are counted: not a local run, a preview, or a copy elsewhere. */
export function countedHost(hostname: string): boolean {
  return hostname === 'specy.app' || hostname.endsWith('.specy.app');
}

/**
 * Whether the page has the script, this module's or the one Cloudflare puts into pages by itself while
 * the zone's setting is automatic: two would count a visit twice.
 */
function loaded(): boolean {
  return document.querySelector('script[data-cf-beacon]') !== null;
}

/** Loads the script, unless the person said no, the page is a shared one, or it is there already. */
export function countVisit(routeId: string | null): void {
  if (!countedHost(window.location.hostname) || !usageCounts.allowed() || loaded()) return;
  if (routeId?.startsWith('/[shared=shared]')) return;
  const script = document.createElement('script');
  script.defer = true;
  script.src = SCRIPT;
  script.dataset.cfBeacon = JSON.stringify({ token: TOKEN });
  document.head.append(script);
}

/** After the person turned the counts off, on the privacy page: a page that has the script starts again without it. */
export function stopWebAnalytics(): void {
  if (!usageCounts.unsaved && loaded()) window.location.reload();
}
