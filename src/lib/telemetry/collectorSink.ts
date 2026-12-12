import {
  createEvents,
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
 * It sends for everyone: the visit is not personal data under specy-services' amended ADR 0012; the
 * device ID only goes once the person agreed. Silent on every failure.
 */
export function collectorSink(options: CollectorSinkOptions): {
  sink: TelemetrySink;
  reporter: Reporter;
} {
  const events: Events<EventName, MarkName> = createEvents({
    collector: options.collector,
    build: options.build,
    names: EVENT_NAMES,
    marks: MARK_NAMES,
    screen: options.screen,
    context: options.context,
    device: options.device,
    ...options.testing,
  });
  return {
    sink: {
      send({ name, ...extra }) {
        events.count(name, extra);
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
