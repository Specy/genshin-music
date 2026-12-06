/**
 * Google Analytics, kept beside the Collector until the Collector's numbers have been checked
 * against it in production, then removed with this file (ADR-0022).
 *
 * Only the nine events GA had before the telemetry module reach it, each under its OLD name and
 * parameters, so that its numbers stay comparable across the change; every other event of the
 * catalogue stays out of GA. `screen.view` is GA's `page_view`, titled with the address's path and
 * query as before (a screen shown again after the page was hidden was never a page view, and is
 * not one now).
 */
import type { Consent } from './consent.svelte';
import type { TelemetryEvent, TelemetrySink } from './sink';

type GoogleParameters = Record<string, string>;
type GoogleCommand =
  | [command: 'js', date: Date]
  | [command: 'config', id: string, options: { send_page_view: boolean; anonymize_ip: boolean }]
  | [command: 'event', event: string, params: GoogleParameters];

declare global {
  interface Window {
    dataLayer?: IArguments[];
    gtag?: (...command: GoogleCommand) => void;
    [property: `ga-disable-${string}`]: boolean | undefined;
  }
}

const scriptId = 'google-analytics-script';

/** The modes a song is played in, which GA's `song_event` carried as its type. */
const PLAYED_MODES: ReadonlySet<string> = new Set(['play', 'practice', 'approaching']);

/**
 * Whether GA runs for this answer: whatever it is, until GA is removed. The answer is the person's
 * "Remember this device" switch (Settings and /privacy), which is about the Collector's device ID
 * only; GA runs as it always did, under the welcome screen's notice, so that its numbers stay
 * comparable with the Collector's while both run. Were it to follow the switch, GA would stop for
 * everyone who never turned it on, as the switch is off until then. The privacy page says the
 * switch does not change GA.
 */
export function googleAnalyticsAllowed(_consent: Consent): boolean {
  return true;
}

/** GA's old event and parameters for an event of the catalogue, or null for one GA never had. */
export function toGoogle(
  event: TelemetryEvent,
  version: string,
  path: () => string
): [string, GoogleParameters] | null {
  switch (event.name) {
    case 'screen.view':
      return event.value === 1 ? null : ['page_view', { page_title: path() }];
    case 'app.started':
      return ['UI_version', { version }];
    case 'composer.song.created':
      return ['song_event', { type: event.detail === 'midi' ? 'create_MIDI' : 'create' }];
    case 'player.recording.saved':
      return ['songs_record', { page: 'player' }];
    case 'player.song.deleted':
      return ['songs_delete', { page: 'player' }];
    case 'composer.song.deleted':
      return ['songs_delete', { page: 'composer' }];
    case 'player.song.downloaded':
      return ['songs_download', { page: 'player' }];
    case 'composer.song.downloaded':
      return ['songs_download', { page: 'composer' }];
    case 'player.song.played':
      return event.detail !== undefined && PLAYED_MODES.has(event.detail)
        ? ['song_event', { type: event.detail }]
        : null;
    case 'sheet.visualized':
      return ['song_event', { type: 'visualize' }];
    case 'player.song.searched':
      return ['song_search', {}];
    default:
      return null;
  }
}

/** The address's path and query, as GA's page titles always were (with the base path, if any). */
function browserPath(): string {
  return `${location.pathname}${location.search}`;
}

export function googleAnalytics({
  tagId,
  configId,
  version,
  path = browserPath,
}: {
  tagId: string;
  configId: string;
  /** The App's version, GA's `UI_version`. */
  version: string;
  /** The page's path and query; the browser's by default. For tests. */
  path?: () => string;
}): TelemetrySink {
  let running = false;

  function start(): void {
    window[`ga-disable-${tagId}`] = false;
    window[`ga-disable-${configId}`] = false;
    running = true;
    if (document.getElementById(scriptId)) return;

    window.dataLayer ??= [];
    window.gtag = function () {
      // Google reads the Arguments object as a command. An array has different semantics.
      // oxlint-disable-next-line prefer-rest-params
      window.dataLayer?.push(arguments);
    };
    window.gtag('js', new Date());
    window.gtag('config', configId, { send_page_view: false, anonymize_ip: true });

    // Genshin uses a different ID for the script and config. Both games also load in development.
    const script = document.createElement('script');
    script.id = scriptId;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${tagId}`;
    document.head.appendChild(script);
  }

  function stop(): void {
    if (!running) return;
    running = false;
    window[`ga-disable-${tagId}`] = true;
    window[`ga-disable-${configId}`] = true;
  }

  return {
    consent(consent) {
      if (googleAnalyticsAllowed(consent)) {
        if (!running) start();
      } else stop();
    },
    send(event) {
      if (!running) return;
      const google = toGoogle(event, version, path);
      if (google !== null) window.gtag?.('event', ...google);
    },
    stop,
  };
}
