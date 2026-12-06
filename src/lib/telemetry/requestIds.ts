/**
 * The request IDs of the App's calls to its servers (ADR-0022): one fresh ID for each call, which
 * the server writes on its Log, so that a failed call reported later can be found there. Every
 * music client is created with `requestId: requestIds.next`. The visit ID is never sent to a
 * server: a request ID is the only link, and it ties nothing but that one call.
 */
import { createRequestIds } from '@specy/specy-client/events';

export const requestIds = createRequestIds();

/** The ID of the App's last call to a server, or null before the first: for an Error Report of a failed call. */
export function lastRequestId(): string | null {
  return requestIds.last();
}
