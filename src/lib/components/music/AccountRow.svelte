<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account row at the top of each Settings panel, for the pages whose rail has no room for the
   * account button: the picture, the name and @handle, how full the account is and when it last
   * synced, and on the right "Sync now" as an icon beside "Account", or "Sign in" when signed out
   * (the interface study, 3.2). It keeps the panel's colours and takes the Song Library's sizes
   * (HANDOFF.md): the picture and the buttons a finger's height, the details in the quiet meta line.
   * A person the device knows is signed in shows as soon as sync has read that from the device
   * (music.sessionRead), not once the whole start is over (music.ready): that waits for the service
   * to confirm the sign-in and for a pass of sync, which on a phone with many songs or a slow
   * network took long enough that the panel looked as if it had no account at all. "Not signed in"
   * still waits for the start, as the service may yet say otherwise.
   */
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import IconUser from '~icons/fa6-solid/user';
  import IconSignIn from '~icons/fa6-solid/right-to-bracket';
  import AppButton from '../inputs/AppButton.svelte';
  import ProfilePicture from './ProfilePicture.svelte';
  import SyncNowButton from './SyncNowButton.svelte';
  import SyncedTime from './SyncedTime.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { syncStore } from '$stores/SyncStore.svelte';
  import { music, startMusic } from '$lib/music/switch.svelte';
  import { shownName } from '$lib/music/accountView';
  import { messageOf, musicText } from '$lib/music/messages';
  import { signIn } from '$lib/music/account';
  import { language, t } from '$i18n/binding.svelte';

  const account = $derived(accountStore.state);
  const own = $derived(accountStore.ownProfile);
  const allowance = $derived(syncStore.state.allowance);
  const numbers = $derived(new Intl.NumberFormat(language()));
  const handle = $derived(
    own !== null && account.kind !== 'signed-out' && own.id === account.profile.id
      ? own.handle
      : null
  );
  /** Signed in with sync running: when it last synced, and "Sync now", show here too. */
  const synced = $derived(account.kind === 'signed-in' && music.on && music.signedIn);
  const loading = $derived(!music.sessionRead || (account.kind === 'signed-out' && !music.ready));
  const detail = $derived.by(() => {
    if (account.kind === 'signed-out')
      return account.ended ? musicText({ key: 'signed_out' }) : t('account:keep_songs_everywhere');
    if (account.kind === 'refused') {
      const message = messageOf({ code: 'ACCOUNT_REFUSED', reason: account.reason });
      return message === null ? '' : musicText(message);
    }
    // Not counted yet while the start may still count it: nothing rather than a guess.
    if (allowance === null) return music.ready ? t('account:allowance_unknown') : '';
    return t('account:allowance_songs', {
      used: numbers.format(allowance.used),
      allowed: numbers.format(allowance.allowed),
    });
  });
</script>

<div class={['account-row', { 'account-row-loading': loading }]}>
  {#if music.failed}
    <span class="account-row-icon" aria-hidden="true"><IconUser /></span>
    <div class="account-row-text">
      <div class="account-row-detail">{t('account:not_loaded')}</div>
    </div>
    <AppButton class="account-row-button" onclick={() => void startMusic()}>
      {t('account:try_again')}
    </AppButton>
  {:else if loading}
    <span class="account-row-icon" aria-hidden="true"><IconUser /></span>
    <div class="account-row-text">
      <div class="account-row-detail">{t('common:loading')}…</div>
    </div>
  {:else if account.kind === 'signed-out'}
    <span class="account-row-icon" aria-hidden="true"><IconUser /></span>
    <div class="account-row-text">
      <div class="account-row-name">{t('account:not_signed_in')}</div>
      <div class="account-row-detail">{detail}</div>
    </div>
    <AppButton
      class="account-row-button"
      cssVar="accent"
      onclick={() => void signIn(undefined, { landOnAccount: true })}
    >
      {#snippet icon()}<IconSignIn aria-hidden="true" />{/snippet}
      {t('music:sign_in')}
    </AppButton>
  {:else}
    <ProfilePicture picture={own?.picture ?? null} name={shownName(account, own)} size="2.75rem" />
    <div class="account-row-text">
      <div class="account-row-name">
        <span class="account-row-shown-name">{shownName(account, own) ?? ''}</span>
        {#if handle !== null}
          <span class="account-row-handle">@{handle}</span>
        {/if}
      </div>
      {#if detail !== ''}
        <div class="account-row-detail">{detail}</div>
      {/if}
      {#if synced}
        <div class="account-row-detail"><SyncedTime /></div>
      {/if}
    </div>
    {#if synced}
      <SyncNowButton compact class="account-row-button" />
    {/if}
    <AppButton
      class="account-row-button"
      onclick={() => goto(resolve('/[account=account]', { account: 'account' }))}
    >
      {#snippet icon()}<IconUser aria-hidden="true" />{/snippet}
      {t('account:account')}
    </AppButton>
  {/if}
</div>

<style>
  /* The panel redesign's account row: a 2.75rem picture, the name over a quiet line, the button
     at the end, and a rule on the paper under it (ThemeVars.svelte's PAPER'S TONES). */
  .account-row {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-height: 2.75rem;
    padding: 0.25rem 0 0.5rem;
    margin-bottom: 0.125rem;
    border-bottom: 1px solid var(--menu-line);
  }

  .account-row-icon {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 50%;
    background-color: var(--primary);
    color: var(--icon-color);
    font-size: 1.125rem;
  }

  .account-row-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }

  .account-row-name {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 0.4rem;
    font-size: 1.0625rem;
    font-weight: 700;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .account-row-handle,
  .account-row-detail {
    color: color-mix(in srgb, currentColor 78%, transparent);
    font-size: 0.84375rem;
    font-weight: 500;
    line-height: 1.25;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .account-row-detail {
    overflow-wrap: anywhere;
  }

  /* Account, Sign in and Try again are the App's button at its own size (padding, height,
     radius), not a compact one (user, 2026-12-10), with the row's 1rem text; they keep their width
     beside a long line. */
  .account-row :global(.account-row-button) {
    flex-shrink: 0;
    font-size: 1rem;
  }

  .account-row-loading .account-row-icon {
    opacity: 0.5;
  }
</style>
