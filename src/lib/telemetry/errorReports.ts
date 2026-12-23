/**
 * Error Reports of the App's errors (ADR-0022, the spec's "Errors and logs"). The App's error log
 * ($stores/LogsStore.svelte.ts, `createErrorLog` of @specy/specy-client/errors) hears each error
 * (an uncaught error, an unhandled rejection, console.error outside localhost, and the App's own
 * toasts and sync lines), keeps it, and sends each new one as an Error Report once, at most five
 * while the page stays loaded. It sends through `errorEvents` below, which lends it the Collector's
 * client once telemetry has started (./index.ts, `report()` and `snapshot()`): the report carries
 * the request ID of the call it came from where the failure was tagged with one (./requestIds.ts,
 * withRequestId), and never the visit ID; an error entry never keeps the request ID.
 *
 * The code a report gives back is what the person can quote: the /error page shows it beside the
 * error, and an error toast shown at the same moment shows it too (logsStore.recentCode, onCode).
 */
import type { ReportCode, ReportSnapshot } from '@specy/specy-client/events';
import { report, snapshot } from './index';
import { requestIdOf } from './requestIds';

/** How long after a report a toast shown counts as showing that error (logsStore.recentCode). */
export const REPORT_TOAST_MS = 1500;

/** The events client as the error log reads it: the Collector's, once telemetry has started; none before. */
export const errorEvents = {
  report(failure: unknown, context: { readonly requestId?: string } = {}): ReportCode | null {
    const requestId = context.requestId ?? requestIdOf(failure);
    return report(failure, requestId === undefined ? undefined : { requestId });
  },
  snapshot(): ReportSnapshot {
    return snapshot();
  },
};
