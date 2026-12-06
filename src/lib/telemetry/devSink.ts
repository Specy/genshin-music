import { currentScreen } from './screen';
import type { TelemetryEvent, TelemetrySink } from './sink';

/** One event as the development sink keeps it: the event, the screen it happened on and when (performance.now). */
export interface RecordedEvent extends TelemetryEvent {
  readonly screen: string | null;
  readonly at: number;
}

declare global {
  interface Window {
    /**
     * Every event of the page in development (./devSink.ts), oldest first, for a test to assert
     * that one fired: `await page.evaluate(() => window.__telemetry?.some((e) => e.name === '...'))`.
     */
    __telemetry?: RecordedEvent[];
  }
}

/** The most events kept, so that a page left open in development does not grow without end. */
export const DEV_EVENTS_MAX = 2000;

/**
 * The development sink (ADR-0022): a collapsed console group per event, and the events kept in
 * `window.__telemetry` for the browser tests. Whatever the person's answer, since nothing leaves
 * the page.
 */
export function devSink(): TelemetrySink {
  return {
    send(event) {
      const recorded: RecordedEvent = {
        ...event,
        screen: currentScreen(),
        at: Math.round(performance.now()),
      };
      const kept = (window.__telemetry ??= []);
      kept.push(recorded);
      if (kept.length > DEV_EVENTS_MAX) kept.splice(0, kept.length - DEV_EVENTS_MAX);
      const { name, ...rest } = recorded;
      const shown = [event.detail, event.value].filter((part) => part !== undefined).join(' ');
      console.groupCollapsed(
        `%c[telemetry]%c ${name}${shown ? ` ${shown}` : ''}`,
        'color: #8a8',
        ''
      );
      console.log(rest);
      console.groupEnd();
    },
  };
}
