/**
 * The return from the accounts site, as the App reads it from the address it opens at: the App
 * Service sends the browser back to `returnTo` with the result in its query (contract.ts, the
 * return), and the App says what happened in the person's language. The reader reads exactly what
 * the Contract's package reads (specy-services, packages/specy-client/src/sign-in/return.ts), under
 * its names, so that the published one can take its place by its import alone.
 *
 * A part of the App that starts a sign-in for something of its own (a score kept to be sent once
 * signed in) marks the address it comes back to with a mark of its own: the App Service keeps each
 * sign-in's `returnTo`, so only the return of that one sign-in carries the mark
 * (AccountStore.takeMarkedReturn).
 */
import {
  SIGN_IN_FAILURES,
  SIGN_IN_REFUSALS,
  SIGN_IN_RESULTS,
  SIGN_IN_RETURN_PARAMS,
  UNREADABLE_RETURN,
  type ReadSignInReturn,
  type SignInReturn,
} from './contract';

/** The name of the mark in the address a sign-in comes back to. */
export const SIGN_IN_MARK_PARAM = 'signin_for';
const SIGN_IN_MARK_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/** A new mark for a sign-in about to start. */
export function newSignInMark(): string {
  return crypto.randomUUID();
}

/** The mark of the sign-in whose return the address holds, or null for none. */
export function readSignInMark(address: URL): string | null {
  const mark = address.searchParams.get(SIGN_IN_MARK_PARAM);
  return mark !== null && SIGN_IN_MARK_PATTERN.test(mark) ? mark : null;
}

const UNREADABLE: SignInReturn = { kind: 'failed', reason: UNREADABLE_RETURN };

/** One of the values, as its own type, or null. */
function oneOf<const T extends string>(values: readonly T[], value: string | null): T | null {
  return values.find((known) => known === value) ?? null;
}

/** Whole seconds, at least one, as the App Service writes them. */
function readSeconds(value: string | null): number | null {
  if (value === null || !/^[1-9][0-9]*$/.test(value)) return null;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

/** The result in the query, exactly as the App Service writes it, or else UNREADABLE. */
function readResult(query: URLSearchParams): SignInReturn {
  const { result, reason, retryAfter } = SIGN_IN_RETURN_PARAMS;
  const values = (name: string) => query.getAll(name);
  if (values(result).length !== 1 || values(reason).length > 1 || values(retryAfter).length > 1)
    return UNREADABLE;
  const given = { reason: query.get(reason), retryAfter: query.get(retryAfter) };
  switch (oneOf(SIGN_IN_RESULTS, query.get(result))) {
    case null:
      return UNREADABLE;
    case 'signed-in':
      return given.reason === null && given.retryAfter === null
        ? { kind: 'signed-in' }
        : UNREADABLE;
    case 'refused': {
      const refusal = oneOf(SIGN_IN_REFUSALS, given.reason);
      return refusal !== null && given.retryAfter === null
        ? { kind: 'refused', reason: refusal }
        : UNREADABLE;
    }
    case 'failed': {
      const failure = oneOf(SIGN_IN_FAILURES, given.reason);
      if (failure === null) return UNREADABLE;
      if (failure === 'rate_limited') {
        const seconds = readSeconds(given.retryAfter);
        return seconds === null
          ? UNREADABLE
          : { kind: 'failed', reason: failure, retryAfterSeconds: seconds };
      }
      return given.retryAfter === null ? { kind: 'failed', reason: failure } : UNREADABLE;
    }
  }
}

/** The address as a URL, or null for one that is no address. */
function urlOf(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/**
 * The result of a sign-in that came back, read from the address the App was opened with, and the
 * same address without it. Nothing is thrown: an address that is no address carries no result, and
 * a result the App does not know is a failure, UNREADABLE_RETURN.
 */
export function readSignInReturn(address: string | URL): ReadSignInReturn {
  const given = String(address);
  const url = urlOf(given);
  if (url === null || !url.searchParams.has(SIGN_IN_RETURN_PARAMS.result))
    return { result: null, address: given };
  const result = readResult(url.searchParams);
  for (const name of Object.values(SIGN_IN_RETURN_PARAMS)) url.searchParams.delete(name);
  return { result, address: url.href };
}

/**
 * Where a sign-in started at `address` comes back to: the address, without a former return's
 * result, and with `mark` when the sign-in was started for something that waits for its return.
 */
export function returnAddress(address: string, mark?: string): string {
  const back = withoutSignInReturn(new URL(address));
  if (mark !== undefined) back.searchParams.set(SIGN_IN_MARK_PARAM, mark);
  return back.href;
}

/** The address without what a return added to it, its mark too, to put in its place once it is read. */
export function withoutSignInReturn(address: URL): URL {
  const cleaned = new URL(address);
  for (const name of Object.values(SIGN_IN_RETURN_PARAMS)) cleaned.searchParams.delete(name);
  cleaned.searchParams.delete(SIGN_IN_MARK_PARAM);
  return cleaned;
}
