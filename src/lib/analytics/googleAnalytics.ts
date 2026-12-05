import type { AnalyticsEvents } from './events';
import type { AnalyticsSink } from './index';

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
const events: {
  [K in keyof AnalyticsEvents]: (params: AnalyticsEvents[K]) => [string, GoogleParameters];
} = {
  page_view: ({ path }) => ['page_view', { page_title: path }],
  app_version: ({ version }) => ['UI_version', { version }],
  song_created: ({ source }) => [
    'song_event',
    { type: source === 'midi' ? 'create_MIDI' : 'create' },
  ],
  song_recorded: ({ page }) => ['songs_record', { page }],
  song_deleted: ({ page }) => ['songs_delete', { page }],
  song_downloaded: ({ page }) => ['songs_download', { page }],
  song_played: ({ mode }) => ['song_event', { type: mode }],
  sheet_visualized: () => ['song_event', { type: 'visualize' }],
  song_searched: () => ['song_search', {}],
};

export function googleAnalytics({
  tagId,
  configId,
}: {
  tagId: string;
  configId: string;
}): AnalyticsSink {
  return {
    start() {
      window[`ga-disable-${tagId}`] = false;
      window[`ga-disable-${configId}`] = false;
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
    },
    stop() {
      window[`ga-disable-${tagId}`] = true;
      window[`ga-disable-${configId}`] = true;
    },
    send(name, params) {
      const [event, eventParams] = events[name](params);
      window.gtag?.('event', event, eventParams);
    },
  };
}
