/**
 * Google Analytics, kept beside the Collector until the Collector's numbers have been checked
 * against it in production, then removed with this file (ADR-0022).
 *
 * Only the nine events GA had before the telemetry module reach it, each under its OLD name and
 * parameters. Page views use the path without query parameters or fragments. A screen shown again
 * after the page was hidden does not count as another page view. A Share Link's page is sent as
 * `/shared` alone: the link's ID is the whole of what opens someone's private song [0047].
 */
import { watchGoogleAnalyticsConsent } from './googleAnalyticsConsent.svelte';
import type { TelemetryEvent, TelemetrySink } from './sink';

type GoogleParameters = Record<string, string>;
type GoogleConfig = {
  send_page_view: boolean;
  page_location: string;
  page_referrer: string;
  page_title: string;
  allow_google_signals: boolean;
  allow_ad_personalization_signals: boolean;
  cookie_domain: string;
  cookie_prefix: string;
  cookie_expires: number;
  cookie_update: boolean;
};
type GoogleCommand =
  | [command: 'js', date: Date]
  | [command: 'config', id: string, options: GoogleConfig]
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
 * The path GA may see: `path` without its query or fragment, and a Share Link's page as `/shared`
 * alone (under the App's base path, if any), never with the link's ID or slug.
 */
export function shownPath(path: string): string {
  const bare = path.split(/[?#]/, 1)[0] || '/';
  return bare.replace(/\/shared\/.*$/, '/shared');
}

/** GA's old event and parameters for an event of the catalogue, or null for one GA never had. */
export function toGoogle(
  event: TelemetryEvent,
  version: string,
  path: () => string
): [string, GoogleParameters] | null {
  switch (event.name) {
    case 'screen.view':
      return event.value === 1 ? null : ['page_view', { page_title: shownPath(path()) }];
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

const cookiePrefix = 'specy_analytics';

function removeAnalyticsCookies(): void {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.trim().split('=', 1)[0];
    if (name?.startsWith(`${cookiePrefix}_`)) {
      document.cookie = `${name}=; Path=/; Max-Age=0`;
    }
  }
}

function browserPath(): string {
  return shownPath(location.pathname);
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
  /** The page's path; the browser's by default. For tests. */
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
    window.gtag('config', configId, {
      send_page_view: false,
      page_location: location.origin + shownPath(location.pathname),
      page_referrer: '',
      page_title: shownPath(location.pathname),
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_domain: 'none',
      cookie_prefix: cookiePrefix,
      cookie_expires: 60 * 60 * 24 * 180,
      cookie_update: false,
    });

    // Genshin uses a different ID for the script and config. Both games also load in development.
    const script = document.createElement('script');
    script.id = scriptId;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${tagId}`;
    document.head.appendChild(script);
  }

  function stop(): void {
    running = false;
    window[`ga-disable-${tagId}`] = true;
    window[`ga-disable-${configId}`] = true;
  }

  const unwatch = watchGoogleAnalyticsConsent((allowed) => {
    if (allowed) {
      if (!running) start();
    } else {
      stop();
      removeAnalyticsCookies();
    }
  });

  return {
    send(event) {
      if (!running) return;
      const google = toGoogle(event, version, path);
      if (google !== null) {
        const [name, parameters] = google;
        window.gtag?.('event', name, {
          page_location: location.origin + shownPath(location.pathname),
          page_referrer: '',
          page_title: shownPath(location.pathname),
          ...parameters,
        });
      }
    },
    stop() {
      unwatch();
      stop();
    },
  };
}
