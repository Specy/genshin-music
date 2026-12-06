/**
 * The return from the accounts site, as the App reads it from the address it opens at: the App
 * Service sends the browser back to `returnTo` with the result in its query, which the sign-in part
 * of the Contract's package reads (@specy/specy-client/sign-in, readSignInReturn), and the App says
 * what happened in the person's language.
 *
 * A part of the App that starts a sign-in for something of its own (a score kept to be sent once
 * signed in) marks the address it comes back to with a mark of its own: the App Service keeps each
 * sign-in's `returnTo`, so only the return of that one sign-in carries the mark
 * (AccountStore.takeMarkedReturn).
 */
import {
  readSignInReturn,
  SIGN_IN_RETURN_PARAMS,
  type SignInReturn,
} from '@specy/specy-client/sign-in';
import { emit } from '$lib/telemetry';

/** The result of a sign-in that came back, read by the Contract's package (its sign-in part). */
export { readSignInReturn };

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

/**
 * Counts the return of a sign-in the App opened at: `account.sign-in.finished` (value 1 on the
 * Account's first sign-in), or `account.sign-in.failed` with the return's reason, a code of the
 * Contract's package (never words a person typed).
 */
export function countSignInReturn(result: SignInReturn): void {
  if (result.kind === 'signed-in')
    emit('account.sign-in.finished', result.first === true ? { value: 1 } : undefined);
  else emit('account.sign-in.failed', { detail: result.reason });
}
