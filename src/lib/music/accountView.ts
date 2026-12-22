/**
 * What the account's pages show, worked out apart from the pages (the interface study, 3.2 and
 * 3.12): the name shown for the person, the songs kept only on this device, the days left of a
 * deleted song, and what a notice says in the person's language.
 */
import { t } from '$i18n/binding.svelte';
import type { AccountState } from '$stores/AccountStore.svelte';
import type { Allowance } from '$lib/sync/service';
import { GAMES, type Game, type Notice, type OwnProfile } from './contract';
import { APP_NAMES } from './messages';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The App's game as the Contract names it, or null for a game the Contract does not have. */
export function musicGameOf(id: string): Game | null {
  return GAMES.find((known) => known === id) ?? null;
}

/** This App's name and the other App's, as the Apps call themselves in every language. */
export function appNamesOf(game: Game): { readonly app: string; readonly otherApp: string } {
  const other = GAMES.find((known) => known !== game) ?? game;
  return { app: APP_NAMES[game], otherApp: APP_NAMES[other] };
}

/**
 * The name shown for the person signed in: the one their music profile chose, else their
 * Account's, else none.
 */
export function shownName(state: AccountState, own: OwnProfile | null): string | null {
  if (state.kind === 'signed-out') return null;
  const fromProfile =
    own !== null && own.id === state.profile.id ? (own.name ?? own.accountName) : null;
  return fromProfile ?? state.profile.displayName;
}

/** How many of the device's songs are Local Songs: those that sync holds no mark for. */
export function localSongCount(
  deviceSongs: readonly { readonly id: string | null }[],
  synced: ReadonlyMap<string, unknown>
): number {
  return deviceSongs.filter((song) => song.id === null || !synced.has(song.id)).length;
}

/** How full the Allowance is, from 0 to 1. */
export function allowanceShare(allowance: Allowance): number {
  if (allowance.allowed <= 0) return 1;
  return Math.min(1, Math.max(0, allowance.used / allowance.allowed));
}

/** Whole days until a deleted song is removed for good, rounded up, never below zero. */
export function daysLeft(keptUntil: Date, now: number): number {
  return Math.max(0, Math.ceil((keptUntil.getTime() - now) / DAY_MS));
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * When the device last synced with the Account, as "Synced 5 minutes ago", "Synced yesterday" or,
 * after a week, the day; "Not synced yet" when it never has (SyncState.readAt). `readAt` and `now`
 * are by the device's clock.
 */
export function syncedWords(readAt: number | null, now: number, locale: string): string {
  if (readAt === null) return t('account:not_synced_yet');
  const ago = Math.max(0, now - readAt);
  if (ago < MINUTE_MS) return t('account:synced_just_now');
  if (ago >= 7 * DAY_MS)
    return t('account:synced_on', {
      date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(readAt),
    });
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const when =
    ago < HOUR_MS
      ? relative.format(-Math.floor(ago / MINUTE_MS), 'minute')
      : ago < DAY_MS
        ? relative.format(-Math.floor(ago / HOUR_MS), 'hour')
        : relative.format(-Math.floor(ago / DAY_MS), 'day');
  return t('account:synced', { when });
}

/** "in 12 days", as the language says a time from now. */
export function inDays(days: number, locale: string): string {
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
}

/** What a notice from the App Service says, in the App's language. */
export function noticeText(notice: Notice): string {
  switch (notice.kind) {
    case 'song-hidden':
      return t('account:notice_song_hidden', {
        title: notice.song.title || t('account:unnamed_song'),
        reason: t(`account:song_hidden_reason.${notice.reason}`),
      });
    case 'song-restored':
      return t('account:notice_song_restored', {
        title: notice.song.title || t('account:unnamed_song'),
        reason: t(`account:restored_reason.${notice.reason}`),
      });
    case 'profile-hidden':
      return t('account:notice_profile_hidden', {
        reason: t(`account:profile_hidden_reason.${notice.reason}`),
      });
    case 'profile-restored':
      return t('account:notice_profile_restored', {
        reason: t(`account:restored_reason.${notice.reason}`),
      });
  }
}
