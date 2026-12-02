/**
 * The return from the accounts site, as the App reads it from the address it opens at: the App
 * Service sends the browser back to `returnTo` with the result in its query (contract.ts, the
 * return), and the App says what happened in the person's language. A part of the App that starts
 * a sign-in for something of its own (a score kept to be sent once signed in) marks the address it
 * comes back to with a mark of its own: the App Service keeps each sign-in's `returnTo`, so only
 * the return of that one sign-in carries the mark (AccountStore.takeMarkedReturn).
 */
import { REFUSAL_REASONS } from '../sync/service';
import { SIGN_IN_FAILURES, SIGN_IN_RETURN_PARAMS, type SignInReturn } from './contract';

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

/** What the address says of a return, or null when it holds none. */
export function readSignInReturn(address: URL): SignInReturn | null {
  const params = address.searchParams;
  const result = params.get(SIGN_IN_RETURN_PARAMS.result);
  const reason = params.get(SIGN_IN_RETURN_PARAMS.reason);
  if (result === null) return null;
  if (result === 'signed-in') return { result };
  const refusal = REFUSAL_REASONS.find((known) => known === reason);
  if (result === 'refused' && refusal !== undefined) return { result, reason: refusal };
  const retryAfter = Number(params.get(SIGN_IN_RETURN_PARAMS.retryAfter));
  return {
    result: 'failed',
    reason: SIGN_IN_FAILURES.find((known) => known === reason) ?? null,
    retryAfterSeconds: Number.isInteger(retryAfter) && retryAfter >= 1 ? retryAfter : null,
  };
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

/** The address without what a return added to it, to put in its place once it is read. */
export function withoutSignInReturn(address: URL): URL {
  const cleaned = new URL(address);
  for (const name of Object.values(SIGN_IN_RETURN_PARAMS)) cleaned.searchParams.delete(name);
  cleaned.searchParams.delete(SIGN_IN_MARK_PARAM);
  return cleaned;
}
