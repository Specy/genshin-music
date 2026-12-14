/**
 * THE MARKS (ADR-0022): the catalogue's second, short list, of what `mark()` accepts. A mark is a
 * step of the trail an Error Report carries: something that helps read a failure and is no measure
 * of use. Nothing is counted or sent for it; it leaves the page only inside a report, with how long
 * before the report it happened as a rough word. The Collector's client makes four more by itself
 * (CLIENT_MARKS in @specy/specy-client/events: the page hidden and shown, the browser offline and
 * online).
 *
 * A mark's name and its detail follow the events' rules (./index.ts): the Collector's word shape,
 * no name shared with an event, a detail from a fixed set in code and never text a person typed.
 */
export const MARK_NAMES = [
  /**
   * A call to the music service ended without what it asked for (src/lib/music/clientService.ts);
   * detail: the code it ended with, as a word (`no_answer`, `rate_limited`, `signed_out`, …).
   */
  'call.failed',
  /** The account's start has not read this device's memory of sync in time (src/lib/sync/firstReadWatch.ts). */
  'sync.start.slow',
] as const;

/** A name of the marks: what `mark()` takes. */
export type MarkName = (typeof MARK_NAMES)[number];
