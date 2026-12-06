/**
 * Error Reports of the App's logs (ADR-0022, the spec's "Errors and logs"): each error the App
 * catches into its logs (an uncaught error, an unhandled rejection, console.error outside
 * localhost) is also sent to the Collector through `report()`, at most REPORTS_PER_VISIT of them
 * as the page stays loaded, the same error (its name and message) only once. The report carries
 * the request ID of the call it came from where the failure was tagged with one (./requestIds.ts,
 * withRequestId); the Collector's client adds the screen and the trail, never the visit ID.
 *
 * The code a report gives back is what the person can quote: the /error page shows it beside the
 * error, and an error toast shown at the same moment shows it too (recentReportCode,
 * onReportCode).
 */
import { report as sendReport } from './index';
import { requestIdOf } from './requestIds';

/** The most Error Reports sent while the page stays loaded. */
export const REPORTS_PER_VISIT = 5;
/** How long after a report a toast shown counts as showing that error (recentReportCode). */
export const REPORT_TOAST_MS = 1500;

type Send = (failure: unknown, context?: { requestId?: string }) => string | null;

/** Each error reported, by its name and message, with the code it got. */
const reported = new Map<string, string>();
let sentCount = 0;
let lastCode: { readonly code: string; readonly at: number } | null = null;
const listeners = new Set<(code: string) => void>();

function clock(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/** What tells one error from another: its name and message (`message` for what is not an Error). */
export function errorKey(failure: unknown, message: string): string {
  if (failure instanceof Error) return `${failure.name}\n${failure.message}`;
  return `log\n${message}`;
}

/**
 * Sends an Error Report of `failure` (an Error, or the logged text where there is none) and gives
 * the code to show, or null. The same error again gets the code it got the first time, without a
 * second report; past REPORTS_PER_VISIT, a new error gets none.
 */
export function reportError(
  failure: Error | undefined,
  message: string,
  send: Send = sendReport,
  now: () => number = clock
): string | null {
  try {
    const key = errorKey(failure, message);
    const known = reported.get(key);
    if (known !== undefined) return known;
    if (sentCount >= REPORTS_PER_VISIT) return null;
    const requestId = requestIdOf(failure);
    const code = send(failure ?? message, requestId === undefined ? undefined : { requestId });
    // None given (no Collector yet, or its client's own bound): the same error may be sent later.
    if (code === null) return null;
    reported.set(key, code);
    sentCount += 1;
    lastCode = { code, at: now() };
    for (const listener of listeners) {
      try {
        listener(code);
      } catch {
        // Telemetry never breaks the App.
      }
    }
    return code;
  } catch {
    return null;
  }
}

/** The code of the report sent in the last REPORT_TOAST_MS, if one was: for an error toast shown now. */
export function recentReportCode(now: () => number = clock): string | null {
  return lastCode !== null && now() - lastCode.at <= REPORT_TOAST_MS ? lastCode.code : null;
}

/** Calls `listener` with each new report's code; gives back what stops it. */
export function onReportCode(listener: (code: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Forgets what was reported; for the tests. */
export function resetErrorReports(): void {
  reported.clear();
  sentCount = 0;
  lastCode = null;
}
