import {
  createEvents,
  EVENTS_PATH,
  type EventContext,
  type Events,
  type EventsOptions,
} from '@specy/specy-client/events';
import { EVENT_NAMES, type EventName } from './catalog';
import { MARK_NAMES, type MarkName } from './catalog/marks';
import type { Reporter } from './index';
import type { TelemetrySink } from './sink';

export interface CollectorSinkOptions {
  /** The Collector's origin (./config.ts, COLLECTOR_ORIGIN). */
  readonly collector: string;
  /** The build number (./config.ts, BUILD_NUMBER). */
  readonly build: string;
  /** The screen shown now (./screen.ts). */
  readonly screen: () => string | null;
  /** What is true of the visit now (./context.ts). */
  readonly context: () => EventContext;
  /** The device ID, only once the person agreed (./consent.svelte.ts). */
  readonly device: () => string | null;
  /** Whether Usage Events may be sent now (./usageCounts.svelte.ts). */
  readonly counting: () => boolean;
  /** Replaces the browser's fetch and its page events, for tests. */
  readonly testing?: Pick<
    EventsOptions<EventName, MarkName>,
    'fetch' | 'whenPageHides' | 'whenPageShows' | 'whenNetworkChanges' | 'shown' | 'online'
  >;
}

/**
 * The Collector (ADR-0022), through the client of @specy/specy-client/events, which batches events
 * (one request per 30 s at most while the page is shown, the rest at once as it hides), holds the
 * visit's ID in memory, numbers the events, keeps the trail for reports (the events, the App's marks
 * and its own of the page and the network, each with how long before) and backs off when refused.
 * It sends for everyone who has not turned the usage counts off: the visit is not personal data under
 * specy-services' amended ADR 0012; the device ID only goes once the person agreed. Silent on every
 * failure.
 *
 * With the usage counts off, an event is only a step of the trail, and the events that waited are
 * dropped as they would leave. Reports go on, so the client's own switch, which stops them too, is
 * not used.
 */
export function collectorSink(options: CollectorSinkOptions): {
  sink: TelemetrySink;
  reporter: Reporter;
} {
  const { fetch: send = (url: string, init: RequestInit) => fetch(url, init), ...testing } =
    options.testing ?? {};
  const events: Events<EventName, MarkName | EventName> = createEvents({
    collector: options.collector,
    build: options.build,
    names: EVENT_NAMES,
    marks: [...MARK_NAMES, ...EVENT_NAMES],
    screen: options.screen,
    context: options.context,
    device: options.device,
    ...testing,
    fetch: (url, init) =>
      url.endsWith(EVENTS_PATH) && !options.counting() ? Promise.resolve(null) : send(url, init),
  });
  return {
    sink: {
      send({ name, ...extra }) {
        if (options.counting()) events.count(name, extra);
        else events.mark(name);
      },
      mark(name, detail) {
        events.mark(name, detail);
      },
      flush() {
        events.send();
      },
      stop() {
        events.send();
        events.setCollection('off');
      },
    },
    reporter: {
      report: (failure, context) => events.report(failure, context),
      snapshot: () => events.snapshot(),
    },
  };
}
