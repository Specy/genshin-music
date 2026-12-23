/**
 * What Share, in a song's "⋯" menu, does with the song (the share-links design's case table; the
 * music Apps' decision 0023, and specy-services' decision 0047), as a pure function of what is
 * known of the song, where it is kept and who is signed in, so that the table is tested as written:
 *
 * - a chart: no row, as charts are not shared at first;
 * - an unedited Download (unedited.svelte.ts): its Library page's address with `?from=share` at
 *   once, with no account and no call, whatever version the person has; while whether it is
 *   unedited is not known, asked first;
 * - a song in the account: its Share Link, made (or found) once what sync holds back of it is sent;
 * - a song only on this device, signed in: the question whether to move it to the account first;
 * - signed out, or a sign-in that ended: the question whether to sign in, which carries on with the
 *   move question on its return (shareKept.ts);
 * - an Account refused: what the refusal says, as anything else of the account does.
 *
 * A song changed on another device is shared only once the person picked a version (songGuard),
 * before any of this is asked: the guard is the press's own, as the place row's is.
 */
import type { SyncState } from '$lib/sync/engine';

/** The songs that can be shared: the Player's and the composer's, never a rhythm game chart. */
export function shareable(type: string): boolean {
  return type === 'recorded' || type === 'composed';
}

/** What is known of a song as its Share is pressed. */
export interface ShareFacts {
  /** The song's kind, as stored ('recorded', 'composed', 'vsrg'). */
  readonly type: string;
  /** The Published Song it remembers being Downloaded from, or null for none. */
  readonly downloadedFrom: string | null;
  /** Whether it is a Download as it was Downloaded: undefined while that is not known. */
  readonly unedited: boolean | undefined;
  /** Who is signed in on this device, as sync says. */
  readonly session: SyncState['session']['kind'];
  /** Whether the song is in the Account signed in (a Synced Song). */
  readonly inAccount: boolean;
}

export type ShareCase =
  /** Not shared: a chart. */
  | { readonly kind: 'none' }
  /** A Download whose being unedited is not known yet: asked, then the table read again. */
  | { readonly kind: 'ask-unedited' }
  /** An unedited Download: shared by the Library page of `publishedId`. */
  | { readonly kind: 'library'; readonly publishedId: string }
  /** In the account: shared by its Share Link. */
  | { readonly kind: 'link' }
  /** Only on this device, signed in: moved to the account first, once the person agrees. */
  | { readonly kind: 'move-first' }
  /** Nobody signed in: the person signs in first. */
  | { readonly kind: 'sign-in' }
  /** The Account is refused: nothing can be shared from it. */
  | { readonly kind: 'refused' };

/** What Share does with a song, as the case table says. */
export function shareCase(facts: ShareFacts): ShareCase {
  if (!shareable(facts.type)) return { kind: 'none' };
  if (facts.downloadedFrom !== null) {
    if (facts.unedited === undefined) return { kind: 'ask-unedited' };
    if (facts.unedited) return { kind: 'library', publishedId: facts.downloadedFrom };
  }
  switch (facts.session) {
    case 'signed-in':
      return facts.inAccount ? { kind: 'link' } : { kind: 'move-first' };
    case 'signed-out':
    case 'ended':
      return { kind: 'sign-in' };
    case 'refused':
      return { kind: 'refused' };
  }
}
