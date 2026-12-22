/**
 * Why the Account did not take a song, in the person's words: the refusal the sync engine keeps
 * for a song (memory.ts SongRefusal) told apart by what the person can do about it. The mark's
 * tooltip and the toast of a move (places.ts) say it, and so does the Error logs page, for a
 * refusal met by sync with no one watching (SyncStore). Apart from places.ts, which reads the
 * sync store, so that the store can say it too.
 */
import type { SongRefusal } from '$lib/sync/memory';
import type { Allowance } from '$lib/sync/service';
import { language, t } from '$i18n/binding.svelte';
import { musicText } from './messages';

/**
 * What a refusal comes to for the person:
 * - `full`: the Allowance has no room (known only once the Account has said its numbers);
 * - `too-large`: the song's file is larger than the Account keeps, packed or unpacked;
 * - `app-outdated`: the Account takes a newer format than this app writes, so the app is out of
 *   date (the service accepts a format before any App writes it, ADR-0024);
 * - `newer-song`: the song was saved by a newer version of the app;
 * - `newer-elsewhere`: a newer version of the app saved the Account's version, which this one cannot
 *   read;
 * - `unreadable`: the Account did not read the file as a song;
 * - `retried`: the service could not take it, for a reason this build does not know; it is tried
 *   again, and a newer version of the app may know;
 * - `other`: anything else (an ID the service does not take, a full Account with no numbers yet).
 */
export type RefusalKind =
  | 'full'
  | 'too-large'
  | 'app-outdated'
  | 'newer-song'
  | 'newer-elsewhere'
  | 'unreadable'
  | 'retried'
  | 'other';

export function refusalKindOf(refusal: SongRefusal, allowance: Allowance | null): RefusalKind {
  switch (refusal.code) {
    case 'ALLOWANCE_FULL':
      return allowance === null ? 'other' : 'full';
    case 'FILE_TOO_LARGE':
      return 'too-large';
    case 'NOT_A_SONG':
      switch (refusal.reason) {
        case 'too-large-unpacked':
          return 'too-large';
        case 'old-version':
          return 'app-outdated';
        case 'newer-version':
          return 'newer-song';
        default:
          return 'unreadable';
      }
    case 'VERSION_NOT_READ':
      return refusal.refused ? 'retried' : 'newer-elsewhere';
    case 'INPUT_REFUSED':
      return 'retried';
    case 'ID_NOT_TAKEN':
      return 'other';
  }
}

/** The Allowance's numbers, written as the language writes numbers. */
export function numbersOf(allowance: Allowance): { used: string; allowed: string } {
  const numbers = new Intl.NumberFormat(language());
  return { used: numbers.format(allowance.used), allowed: numbers.format(allowance.allowed) };
}

/** The words of a full Allowance, with its numbers. */
export function allowanceFullText(allowance: Allowance): string {
  return musicText({ key: 'allowance_full', values: numbersOf(allowance) });
}

/**
 * Why the song `name` was not taken, for `kind`, or null for `other`, which each place says in
 * words of its own (a tooltip with no name, a toast with it). `allowance` is the Allowance's numbers
 * for `full`.
 */
export function refusalText(
  kind: RefusalKind,
  name: string,
  allowance: Allowance | null
): string | null {
  switch (kind) {
    case 'full':
      return allowance === null ? null : allowanceFullText(allowance);
    case 'too-large':
      return musicText({ key: 'file_too_large', values: { song_name: name } });
    case 'app-outdated':
      return t('places:not_taken_app_outdated', { song_name: name });
    case 'newer-song':
      return t('places:not_taken_newer_song', { song_name: name });
    case 'unreadable':
      return t('places:not_taken_unreadable', { song_name: name });
    case 'newer-elsewhere':
      return t('places:not_taken_newer_elsewhere', { song_name: name });
    case 'retried':
      return t('places:not_taken_yet', { song_name: name });
    case 'other':
      return null;
  }
}

/** Why the Account did not take the song `name`, as a toast and the Error logs say it. */
export function songRefusalText(
  refusal: SongRefusal,
  name: string,
  allowance: Allowance | null
): string {
  return (
    refusalText(refusalKindOf(refusal, allowance), name, allowance) ??
    t('places:not_taken_song', { song_name: name })
  );
}

/**
 * The cause of a refusal as the error log keeps it beside the key of the words: for someone to look
 * up. Codes and the service's reason words only, never the song's ID or name.
 */
export function refusalCause(refusal: SongRefusal): string {
  const reason = refusal.code === 'NOT_A_SONG' ? ` (${refusal.reason})` : '';
  return `${refusal.code}${reason}`;
}
