import { FeedbackError } from '@specy/specy-client/feedback';
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';

// Only the music service receives the session cookie and the profile the person selected.
// Recheck the selection after the asynchronous request, including on every retry.
export async function accountProof(
  idempotencyKey: string,
  profileId: string | undefined,
  currentProfile: () => string | undefined,
  signal: AbortSignal,
  origin = MUSIC_SERVICE_ORIGIN
): Promise<string | undefined> {
  if (profileId === undefined) return;
  if (!origin || currentProfile() !== profileId) throw new FeedbackError('invalid_account');
  const response = await fetch(new URL('/feedback/account', origin), {
    method: 'POST',
    credentials: 'include',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idempotencyKey, profileId }),
    signal,
  });
  if (response.status === 429) throw new FeedbackError('rate_limited');
  if (response.status >= 500) throw new FeedbackError('unavailable');
  if (!response.ok) throw new FeedbackError('invalid_account');
  const data: unknown = await response.json();
  if (
    currentProfile() !== profileId ||
    !data ||
    typeof data !== 'object' ||
    !('proof' in data) ||
    typeof data.proof !== 'string' ||
    !data.proof
  ) {
    throw new FeedbackError('invalid_account');
  }
  return data.proof;
}
