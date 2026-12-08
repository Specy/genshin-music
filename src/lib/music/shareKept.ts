/**
 * The song a person pressed Share on while signed out, kept in this tab for the one sign-in started
 * from that press (signInReturn.ts, newSignInMark), as the song page keeps a score
 * (library/review.svelte.ts): taken on that sign-in's own return, when it signed in, so that Share
 * carries on with its question to move the song to the account (share.svelte.ts). Every other
 * outcome drops it. Its own file, importing almost nothing, so that the App asks whether anything
 * is kept on every opening without loading Share.
 */
import { APP_NAME } from '$core/legacyConfig';
import type { SignInReturn } from './contract';

/** Where the song waits, in this tab, and for how long. */
const KEPT = `${APP_NAME}_music_share_kept`;
const KEPT_FOR_MS = 30 * 60 * 1000;

interface Kept {
  readonly songId: string;
  /** The mark of the sign-in it was kept for. */
  readonly mark: string;
  readonly at: number;
}

export function keepShare(kept: Kept): void {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify(kept));
  } catch (error) {
    console.warn('music: the song to share was not kept', error);
  }
}

export function forgetKeptShare(): void {
  try {
    sessionStorage.removeItem(KEPT);
  } catch (error) {
    console.warn('music: the song to share was not forgotten', error);
  }
}

/** Whether a song waits for a sign-in to be shared, cheaply, before Share is loaded. */
export function hasKeptShare(): boolean {
  try {
    return sessionStorage.getItem(KEPT) !== null;
  } catch {
    return false;
  }
}

function readKept(): Kept | null {
  let kept: unknown;
  try {
    kept = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null');
  } catch {
    return null;
  }
  if (typeof kept !== 'object' || kept === null) return null;
  const songId = 'songId' in kept ? kept.songId : undefined;
  const mark = 'mark' in kept ? kept.mark : undefined;
  const at = 'at' in kept ? kept.at : undefined;
  if (typeof songId !== 'string' || typeof mark !== 'string' || typeof at !== 'number') return null;
  return { songId, mark, at };
}

/**
 * The song kept to be shared, taken as the App opens again after the sign-in it was kept for: its
 * ID when that sign-in's own return (`returned`, asked by its mark) says it signed in, while it is
 * fresh; null otherwise. Whatever it answers, nothing stays kept.
 */
export function takeKeptShare(
  returned: (mark: string) => SignInReturn | null,
  now: number = Date.now()
): string | null {
  const kept = readKept();
  forgetKeptShare();
  if (kept === null || now - kept.at > KEPT_FOR_MS) return null;
  return returned(kept.mark)?.kind === 'signed-in' ? kept.songId : null;
}
