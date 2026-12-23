import type { EventName } from './catalog';
import type { MarkName } from './catalog/marks';
import type { Consent } from './consent.svelte';

/** What an event may carry beside its name; what each holds is said by its name's comment in the catalogue. */
export interface EventExtra {
  /** A word from a fixed set in code, of an event name's shape, such as the mode a song is played in. */
  readonly detail?: string;
  readonly value?: number;
  readonly value2?: number;
  readonly value3?: number;
}

/** One event as every sink receives it. */
export interface TelemetryEvent extends EventExtra {
  readonly name: EventName;
}

/**
 * Where events go (ADR-0022): the Collector, and the console in development. A sink never throws
 * into the App; the module catches each call anyway.
 */
export interface TelemetrySink {
  send(event: TelemetryEvent): void;
  /**
   * A step for the trail an Error Report carries, counted nowhere (./catalog/marks.ts): only the
   * Collector's sink keeps it.
   */
  mark?(name: MarkName, detail?: string): void;
  /** The person's answer about telemetry, once as the sink is added and again whenever it changes. */
  consent?(consent: Consent): void;
  /** Sends what waits now, as the page is about to hide or close; with the usage counts off, drops it. */
  flush?(): void;
  /** The sink is removed. */
  stop?(): void;
}
