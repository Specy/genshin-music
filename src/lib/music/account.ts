/**
 * What the person does with their account, as the interface study words it (3.2): signing in,
 * which leaves the App for the accounts site; signing out, which asks first and may ask again about
 * songs that could not be sent; opening the account's settings on the accounts site; and restoring
 * a deleted song. Each asks and says what it must through the App's own prompts, pill and toasts.
 */
import { on } from 'svelte/events';
import { resolve } from '$app/paths';
import { game } from '$game';
import { language, t } from '$i18n/binding.svelte';
import { asyncConfirm, asyncSelect } from '$stores/AsyncPromptStore.svelte';
import { accountStore } from '$stores/AccountStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { canLeave } from '$stores/navigationGuard.svelte';
import { songsStore } from '$stores/SongsStore.svelte';
import { syncStore } from '$stores/SyncStore.svelte';
import type { DeletedSong } from '$lib/sync/service';
import { ACCOUNTS_ORIGIN, MUSIC_SIGN_IN_HERE } from '$lib/sync/config';
import { appNamesOf, musicGameOf } from './accountView';
import { messageOf, musicText } from './messages';

/**
 * The accounts site of the music service this build talks to (ACCOUNTS_ORIGIN), by its host as the
 * App names it when leaving for it, and its page of an Account's settings.
 */
export const ACCOUNTS_SITE = new URL(ACCOUNTS_ORIGIN).host;
export const ACCOUNT_SETTINGS_ADDRESS = `${ACCOUNTS_ORIGIN}/settings`;

function appName(): string {
  const musicGame = musicGameOf(game.id);
  return musicGame === null ? game.display.name : appNamesOf(musicGame).app;
}

/**
 * Leaves for the accounts site, to come back where the person is, with `mark` in the address when
 * a part of the App waits for this sign-in's own return (signInReturn.ts). What is open is saved
 * first, as the page asks before any leaving (the Composer's own question); the pill says it is
 * signing in until the browser has left, and a toast says why when it cannot. Answers whether the
 * browser is leaving. Where signing in cannot work (a local run against Beta's service,
 * MUSIC_SIGN_IN_HERE), the toast says so, and nothing else happens.
 */
export async function signIn(
  mark?: string,
  options: { readonly landOnAccount?: boolean } = {}
): Promise<boolean> {
  if (!MUSIC_SIGN_IN_HERE) {
    logger.warn(t('toast:sign_in_unavailable'), t('account:sign_in_needs_local'));
    return false;
  }
  if (!(await canLeave(ACCOUNTS_SITE))) return false;
  logger.showPill(t('account:signing_in'), { spinner: true });
  const returnTo = options.landOnAccount
    ? new URL(resolve('/[account=account]', { account: 'account' }), window.location.origin).href
    : window.location.href;
  const refusal = await accountStore.signIn(returnTo, mark);
  if (refusal === null) {
    // The browser is leaving. Brought back by its back button from its page cache, the App is
    // as it was, pill included: it goes then.
    on(
      window,
      'pageshow',
      (event) => {
        if (event.persisted) logger.hidePill();
      },
      { once: true }
    );
    return true;
  }
  logger.hidePill();
  const message = messageOf(refusal);
  if (message !== null) logger.error(t('account:not_signed_in'), musicText(message));
  return false;
}

/** The names of songs on this device, as a list in the person's language. */
export function songNames(ids: readonly string[]): string[] {
  return ids.map(
    (id) => songsStore.songs.find((song) => song.id === id)?.name || t('account:unnamed_song')
  );
}

type NotSavedAnswer = 'keep' | 'remove' | 'cancel';

/**
 * Signs out after the person agrees: the songs of the account leave this device, and those only on
 * this device stay. Changes still waiting are sent first, with the pill up; when some cannot be
 * sent, the person keeps them on this device, removes them, or cancels, which stops the sign-out.
 * Once the sign-in has ended or the account is refused, which its deletion does too, nothing says
 * that the account still has its songs. The person is then asked about all of them, and not told
 * first that they stay in the account.
 */
export async function signOut(): Promise<void> {
  // The question is about the Account signed in when it is asked: another one signed in by then
  // stops the sign-out.
  const { session } = syncStore.state;
  const account = session.kind === 'signed-out' ? undefined : session.profile.id;
  if (session.kind === 'signed-in') {
    const agreed = await asyncConfirm(t('account:sign_out_question', { app: appName() }), true, {
      safe: true,
      labels: { yes: t('account:sign_out'), no: t('common:cancel') },
    });
    if (agreed !== true) return;
  }
  const saving = syncStore.state.waiting > 0;
  if (saving) logger.showPill(t('account:saving_changes'), { spinner: true });
  let outcome: Awaited<ReturnType<typeof accountStore.signOut>>;
  try {
    outcome = await accountStore.signOut(account);
  } finally {
    if (saving) logger.hidePill();
  }
  if (outcome.kind === 'waiting' || outcome.kind === 'unsure') {
    const unsure = outcome.kind === 'unsure';
    const songs = songNames(outcome.songs)
      .map((name) => `• ${name}`)
      .join('\n');
    const answer = await asyncSelect<NotSavedAnswer>(
      unsure
        ? t('account:unsure_songs_question', { songs })
        : t('account:not_saved_question', { songs }),
      [
        {
          value: 'keep',
          text: t('account:keep_on_device'),
          description: t('account:keep_on_device_text'),
        },
        {
          value: 'remove',
          text: t('account:remove_them'),
          description: unsure ? t('account:remove_unsure_text') : t('account:remove_them_text'),
        },
        { value: 'cancel', text: t('common:cancel') },
      ],
      true,
      { focus: unsure ? 'keep' : 'cancel' }
    );
    if (answer !== 'keep' && answer !== 'remove') {
      await accountStore.cancelSignOut();
      return;
    }
    outcome = await accountStore.finishSignOut(answer === 'keep');
  }
  if (outcome.kind === 'account-changed') {
    logger.warn(t('toast:sign_out_canceled'), t('account:sign_out_stopped'));
    return;
  }
  if (outcome.kind !== 'signed-out') return;
  if (outcome.kept.length > 0) {
    const list = new Intl.ListFormat(language(), { type: 'conjunction' });
    logger.warn(
      t('toast:songs_stayed_here'),
      t('account:changed_songs_kept', { songs: list.format(songNames(outcome.kept)) })
    );
  }
  logger.success(t('account:signed_out'));
}

/** Opens the Account's settings on the accounts site in a new tab, after the App's usual question. */
export async function openAccountSettings(): Promise<void> {
  const agreed = await asyncConfirm(t('home:about_to_leave_warning', { to: ACCOUNTS_SITE }));
  if (agreed !== true) return;
  window.open(ACCOUNT_SETTINGS_ADDRESS, '_blank', 'noopener,noreferrer');
}

/**
 * Brings a deleted Synced Song back to the account. Answers whether it came back, or is no longer
 * there to bring back (its 30 days ran out, or another device restored it): either way the list
 * is out of date.
 */
export async function restoreSong(song: DeletedSong): Promise<'restored' | 'gone' | 'failed'> {
  const engine = syncStore.engine;
  if (engine === null) return 'failed';
  const error = await engine.restoreDeleted(song.id);
  const name = song.name || t('account:unnamed_song');
  if (error === null) {
    logger.success(t('toast:song_restored'), t('account:restored', { song_name: name }));
    return 'restored';
  }
  if (error.code === 'SONG_NOT_FOUND') {
    logger.warn(t('toast:song_not_restored'), t('account:restore_gone', { song_name: name }));
    return 'gone';
  }
  const message = messageOf(error);
  logger.error(t('toast:song_not_restored'), musicText(message ?? { key: 'no_answer' }));
  return 'failed';
}
