/**
 * USAGE TELEMETRY (ADR-0022, docs/superpowers/specs/2026-12-06-usage-telemetry-design.md): how the
 * App learns which screens people reach, what they open and do there, what fails and what is slow.
 *
 * - `emit(name, extra?)` counts one named action from the catalogue (./catalog). It never throws
 *   and never waits: a failing sink costs the event, never the App.
 * - `span(name)` times something: call the function it gives back when the thing is done.
 * - `mark(name, detail?)` notes a step for the trail an Error Report carries (./catalog/marks.ts):
 *   something that helps read a failure. Nothing is counted or sent for it.
 * - `setConsent(state)` keeps the person's answer, which decides the device ID (./consent.svelte.ts).
 * - `setUsageCounts(on)` keeps whether this browser sends Usage Events at all (./usageCounts.svelte.ts).
 *
 * Where events go is decided once, as the App's shell starts (./start.ts adds the sinks): the
 * Collector when an address is configured, for everyone who has not turned the usage counts off,
 * and the console in development. A caller never knows which.
 *
 * What is counted by itself (each documented where it lives):
 * - surfaces and tabs: ./surfaces.ts, through closesOnBack.svelte.ts (every surface named by its
 *   caller) and MenuPanelWrapper's panels;
 * - error reports: the App's error log ($stores/LogsStore.svelte.ts, createErrorLog of
 *   @specy/specy-client/errors) through ./errorReports.ts and `report()` and `snapshot()` below,
 *   with the request ID a failed music call tagged its failure with (./requestIds.ts, withRequestId);
 * - web vitals: ./webVitals.ts, as the page first hides; timings: `span('timing.*')` where each
 *   thing starts and ends (./catalog/ui.ts lists them);
 * - the "Remember this device" switch: `telemetryConsent.state` (reactive) and `setConsent()`;
 * - new events: a name in its domain's file under ./catalog.
 */
import type { ReportCode, ReportSnapshot } from '@specy/specy-client/events';
import type { EventName } from './catalog';
import type { MarkName } from './catalog/marks';
import { telemetryConsent, type Consent } from './consent.svelte';
import type { EventExtra, TelemetryEvent, TelemetrySink } from './sink';
import { usageCounts } from './usageCounts.svelte';

export type { EventName } from './catalog';
export type { MarkName } from './catalog/marks';
export type { Consent } from './consent.svelte';
export type { EventExtra, TelemetryEvent, TelemetrySink } from './sink';
export { telemetryConsent } from './consent.svelte';
export { currentScreen, screenOf } from './screen';
export { lastRequestId, requestIds } from './requestIds';

/** What sends Error Reports and tells what one made now would carry: the Collector's client. */
export interface Reporter {
  report(failure: unknown, context?: { requestId?: string }): ReportCode | null;
  snapshot(): ReportSnapshot;
}

/** What a report would carry when there is no Collector: nothing. */
const NO_SNAPSHOT: ReportSnapshot = { steps: [], state: null, screen: null };

let sinks: readonly TelemetrySink[] = [];
let reporter: Reporter | null = null;

function each(call: (sink: TelemetrySink) => void): void {
  for (const sink of sinks) {
    try {
      call(sink);
    } catch {
      // Telemetry never breaks the App.
    }
  }
}

/** Counts one Usage Event of the catalogue. Never throws, never waits. */
export function emit(name: EventName, extra?: EventExtra): void {
  try {
    const event: TelemetryEvent = { ...extra, name };
    each((sink) => sink.send(event));
  } catch {
    // Telemetry never breaks the App.
  }
}

/**
 * Notes a step for the trail an Error Report carries, with an optional word of detail (of an
 * event's detail's shape). Counted nowhere, and sent only inside a report. Never throws.
 */
export function mark(name: MarkName, detail?: string): void {
  each((sink) => sink.mark?.(name, detail));
}

/**
 * Starts timing `name`; the function it gives back emits it with the ms elapsed as `value` (and
 * `detail` when given), once: a second call does nothing.
 */
export function span(name: EventName): (detail?: string) => void {
  const start = now();
  let ended = false;
  return (detail) => {
    if (ended) return;
    ended = true;
    emit(name, { ...(detail !== undefined && { detail }), value: Math.round(now() - start) });
  };
}

function now(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/**
 * A name from configuration (an instrument's, such as `Vintage-Lyre` or `SFX_TR-909`) made the
 * detail of an event: lower-cased, and only where it then has the Collector's shape of a word
 * (EVENT_WORD_PATTERN in @specy/specy-client/events, at most 48 characters); undefined otherwise.
 * Never for text a person typed.
 */
export function eventWord(name: string): string | undefined {
  const word = name.toLowerCase();
  return word.length <= 48 && /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(word) ? word : undefined;
}

/** Keeps the person's answer about telemetry (./consent.svelte.ts) and tells every sink. */
export function setConsent(next: Consent): void {
  try {
    telemetryConsent.set(next);
  } catch {
    // Kept nowhere, but the sinks still follow it.
  }
  each((sink) => sink.consent?.(next));
}

/**
 * Keeps whether this browser sends Usage Events. Off, what waits is dropped (a flush with the counts
 * off sends nothing, ./collectorSink.ts), and the device ID, which only goes with them, is deleted.
 */
export function setUsageCounts(on: boolean): void {
  usageCounts.set(on);
  if (on) return;
  flush();
  if (telemetryConsent.state === 'granted') setConsent('denied');
}

/** Sends what the sinks hold now, or drops it where the usage counts are off. */
export function flush(): void {
  each((sink) => sink.flush?.());
}

/**
 * Sends an Error Report of `failure` to the Collector at once and gives the code to show the
 * person, or null when none is sent (no Collector, or the visit's allowance is spent). The report
 * never carries the visit ID; give it the request ID of the failed call where it is known. The
 * App's error log goes through ./errorReports.ts, and sends each error once and at most five a page.
 */
export function report(failure: unknown, context?: { requestId?: string }): ReportCode | null {
  try {
    return reporter?.report(failure, context) ?? null;
  } catch {
    return null;
  }
}

/**
 * The steps, state and screen a report made now would carry, without sending anything: what the
 * App's error log keeps with each error. Empty without a Collector.
 */
export function snapshot(): ReportSnapshot {
  try {
    return reporter?.snapshot() ?? NO_SNAPSHOT;
  } catch {
    return NO_SNAPSHOT;
  }
}

/**
 * Puts these sinks in the place of the ones there (each old one is stopped, each new one told the
 * answer now), and what sends a report. For ./start.ts and the tests.
 */
export function setSinks(
  next: readonly TelemetrySink[],
  nextReporter: Reporter | null = null
): void {
  const old = sinks;
  sinks = [];
  for (const sink of old) {
    try {
      sink.stop?.();
    } catch {
      // Telemetry never breaks the App.
    }
  }
  sinks = [...next];
  reporter = nextReporter;
  const answer = telemetryConsent.state;
  each((sink) => sink.consent?.(answer));
}
