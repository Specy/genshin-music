/**
 * The return from the accounts site, as the App reads it from the address it opens at: the App
 * Service sends the browser back to `returnTo` with the result in its query (contract.ts, the
 * return), and the App says what happened in the person's language.
 */
import { REFUSAL_REASONS } from '../sync/service';
import { SIGN_IN_FAILURES, SIGN_IN_RETURN_PARAMS, type SignInReturn } from './contract';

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

/** Where a sign-in started at `address` comes back to: the address, without a former return's result. */
export function returnAddress(address: string): string {
  return withoutSignInReturn(new URL(address)).href;
}

/** The address without what a return added to it, to put in its place once it is read. */
export function withoutSignInReturn(address: URL): URL {
  const cleaned = new URL(address);
  for (const name of Object.values(SIGN_IN_RETURN_PARAMS)) cleaned.searchParams.delete(name);
  return cleaned;
}
