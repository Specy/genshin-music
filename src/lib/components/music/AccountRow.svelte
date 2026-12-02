<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account row at the top of each Settings panel, for the pages whose rail has no room for the
   * account button: the picture, the name and @handle, how full the account is, and a button on
   * the right, "Account", or "Sign in" when signed out (the interface study, 3.2).
   */
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import IconUser from '~icons/fa6-solid/user';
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
    <AppButton onclick={() => void startMusic()}>{t('account:try_again')}</AppButton>
  {:else if !music.ready}
    <span class="account-row-icon" aria-hidden="true"><IconUser /></span>
    <div class="account-row-text"></div>
  {:else if account.kind === 'signed-out'}
    <span class="account-row-icon" aria-hidden="true"><IconUser /></span>
    <div class="account-row-text">
      <div class="account-row-name">{t('account:not_signed_in')}</div>
      <div class="account-row-detail">{detail}</div>
    </div>
    <AppButton cssVar="accent" onclick={() => void signIn()}>{t('music:sign_in')}</AppButton>
  {:else}
    <ProfilePicture picture={own?.picture ?? null} name={shownName(account, own)} />
    <div class="account-row-text">
      <div class="account-row-name">
        <span class="account-row-shown-name">{shownName(account, own) ?? ''}</span>
        {#if handle !== null}
          <span class="account-row-handle">@{handle}</span>
        {/if}
      </div>
      <div class="account-row-detail">{detail}</div>
    </div>
    <AppButton onclick={() => goto(resolve('/[account=account]', { account: 'account' }))}
      >{t('account:account')}</AppButton
    >
  {/if}
</div>

<style>
  .account-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 3.4rem;
    padding: 0.4rem 0 0.7rem;
    margin-bottom: 0.2rem;
    border-bottom: 1px solid var(--secondary);
  }

  .account-row-icon {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 50%;
    background-color: var(--primary);
    color: var(--icon-color);
    font-size: 1.1rem;
  }

  .account-row-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
  }

  .account-row-name {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 0.4rem;
    font-weight: bold;
    overflow-wrap: anywhere;
  }

  .account-row-handle,
  .account-row-detail {
    font-size: 0.85rem;
    font-weight: normal;
    opacity: 0.8;
  }

  .account-row-detail {
    overflow-wrap: anywhere;
  }

  .account-row :global(.app-button) {
    flex-shrink: 0;
  }

  .account-row-loading .account-row-icon {
    opacity: 0.5;
  }
</style>
