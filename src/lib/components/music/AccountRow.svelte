<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account row at the top of each Settings panel, for the pages whose rail has no room for the
   * account button: the picture, the name and @handle, how full the account is, and a button on
   * the right, "Account", or "Sign in" when signed out (the interface study, 3.2). It keeps the
   * panel's colours and takes the Song Library's sizes (HANDOFF.md): the picture and the button a
   * finger's height, the details in the quiet meta line.
   */
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import IconUser from '~icons/fa6-solid/user';
  import IconSignIn from '~icons/fa6-solid/right-to-bracket';
  import AppButton from '../inputs/AppButton.svelte';
  import ProfilePicture from './ProfilePicture.svelte';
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
  const detail = $derived.by(() => {
    if (account.kind === 'signed-out')
      return account.ended ? musicText({ key: 'signed_out' }) : t('account:keep_songs_everywhere');
    if (account.kind === 'refused') {
      const message = messageOf({ code: 'ACCOUNT_REFUSED', reason: account.reason });
      return message === null ? '' : musicText(message);
    }
    if (allowance === null) return t('account:allowance_unknown');
    return t('account:allowance_songs', {
      used: numbers.format(allowance.used),
      allowed: numbers.format(allowance.allowed),
    });
  });
</script>

<div class={['account-row', { 'account-row-loading': !music.ready }]}>
  {#if music.failed}
    <span class="account-row-icon" aria-hidden="true"><IconUser /></span>
    <div class="account-row-text">
      <div class="account-row-detail">{t('account:not_loaded')}</div>
    </div>
    <AppButton class="account-row-button" onclick={() => void startMusic()}>
      {t('account:try_again')}
    </AppButton>
  {:else if !music.ready}
    <span class="account-row-icon" aria-hidden="true"><IconUser /></span>
    <div class="account-row-text"></div>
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
      <div class="account-row-detail">{detail}</div>
    </div>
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

  .account-row :global(.account-row-button) {
    flex-shrink: 0;
    min-width: unset;
    min-height: 1.75rem;
    padding: 0 1.0625rem 0 0.625rem;
    border-radius: var(--control-radius-small);
    font-size: 1rem;
    font-weight: 700;
  }

  .account-row-loading .account-row-icon {
    opacity: 0.5;
  }
</style>
