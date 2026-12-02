<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account page's cards (the interface study, 3.2 and 3.14). Signed out: one card that says
   * what an account adds. Signed in: the Account, the line that the two Apps sign in separately,
   * the card of one's profile, the songs kept in the account, with "Move songs to your account"
   * while some are only on this device, the card of one's Published Songs, and the notices.
   */
  import { onMount, untrack } from 'svelte';
  import { game } from '$game';
  import Card from '../layout/Card.svelte';
  import Header from '../header/Header.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import ProfilePicture from './ProfilePicture.svelte';
  import AccountPlaceholder from './AccountPlaceholder.svelte';
  import RecentlyDeleted from './RecentlyDeleted.svelte';
  import ProfileCard from './profile/ProfileCard.svelte';
  import MusicPart from './MusicPart.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { syncStore } from '$stores/SyncStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { music, startMusic } from '$lib/music/switch.svelte';
  import {
    allowanceShare,
    appNamesOf,
    localSongCount,
    musicGameOf,
    noticeText,
    shownName,
  } from '$lib/music/accountView';
  import { messageOf, musicText } from '$lib/music/messages';
  import { openAccountSettings, signIn, signOut } from '$lib/music/account';
  import { language, t } from '$i18n/binding.svelte';

  const musicGame = musicGameOf(game.id);
  const names =
    musicGame === null ? { app: game.display.name, otherApp: null } : appNamesOf(musicGame);

  const account = $derived(accountStore.state);
  const own = $derived(accountStore.ownProfile);
  const sync = $derived(syncStore.state);
  const offline = $derived(sync.activity.offline);
  const numbers = $derived(new Intl.NumberFormat(language()));
  const dates = $derived(new Intl.DateTimeFormat(language(), { dateStyle: 'medium' }));
  const name = $derived(shownName(account, own));
  const handle = $derived(
    own !== null && account.kind !== 'signed-out' && own.id === account.profile.id
      ? own.handle
      : null
  );
  const localSongs = $derived(localSongCount(songsStore.songs, sync.songs));
  const signedInId = $derived(account.kind === 'signed-in' ? account.profile.id : null);

  // Read again when the person asks, or once a song came back.
  let reads = $state(0);
  let deletedOpen = $state(false);
  const deleted = $derived.by(() => {
    void reads;
    const engine = syncStore.engine;
    if (signedInId === null || engine === null) return null;
    return engine.recentlyDeleted();
  });

  onMount(() => setPageVisited('account'));

  // Read again on opening, and whenever another Account is signed in while the page is open.
  $effect(() => {
    if (!music.ready || signedInId === null) return;
    untrack(() => void accountStore.load());
  });
</script>

{#if music.failed}
  <div class="account-page">
    <Card background="none" border="secondary" gap="0.8rem">
      <Header type="h2">{t('account:account')}</Header>
      <div class="account-line">
        <div class="account-muted">{t('account:not_loaded')}</div>
        <div class="account-buttons">
          <AppButton onclick={() => void startMusic()}>{t('account:try_again')}</AppButton>
        </div>
      </div>
    </Card>
  </div>
{:else if !music.ready}
  <AccountPlaceholder />
{:else if account.kind === 'signed-out'}
  <div class="account-page">
    <Card background="none" border="secondary" gap="0.8rem">
      <Header type="h2">{t('account:account')}</Header>
      {#if account.ended}
        <div class="account-warning">{t('account:sign_in_ended')}</div>
      {/if}
      <div>{t('account:signed_out_text')}</div>
      <div class="account-line">
        <div class="account-muted">{t('account:works_without_account', { app: names.app })}</div>
        <div class="account-buttons">
          {#if account.ended}
            <AppButton onclick={() => void signOut()}>{t('account:sign_out')}</AppButton>
          {/if}
          <AppButton cssVar="accent" onclick={() => void signIn()}>{t('music:sign_in')}</AppButton>
        </div>
      </div>
    </Card>
  </div>
{:else}
  <div class="account-page">
    {#if offline}
      <div class="account-offline">{t('account:offline')}</div>
    {/if}
    <Card background="none" border="secondary" gap="0.8rem">
      <Header type="h2">{t('account:account')}</Header>
      <div class="account-who">
        <ProfilePicture picture={own?.picture ?? null} {name} size="3rem" />
        <div class="account-who-text">
          <div class="account-name">{name ?? ''}</div>
          {#if handle !== null}
            <div class="account-muted">@{handle}</div>
          {/if}
        </div>
      </div>
      {#if account.kind === 'refused'}
        {@const refusal = messageOf({ code: 'ACCOUNT_REFUSED', reason: account.reason })}
        {#if refusal !== null}
          <div class="account-warning">{musicText(refusal)}</div>
        {/if}
      {/if}
      <div class="account-line">
        <div>{t('account:signed_in_to', { app: names.app })}</div>
        <div class="account-buttons">
          <AppButton disabled={offline} onclick={() => void openAccountSettings()}>
            {t('account:account_settings')}
          </AppButton>
          <AppButton onclick={() => void signOut()}>{t('account:sign_out')}</AppButton>
        </div>
      </div>
    </Card>
    {#if names.otherApp !== null}
      <div class="account-separately">
        {t('account:signed_in_separately', { app: names.app, other_app: names.otherApp })}
      </div>
    {/if}
    {#if account.kind === 'signed-in'}
      <ProfileCard profile={own} />
    {/if}

    <Card background="none" border="secondary" gap="0.8rem">
      <Header type="h2">{t('account:songs_title')}</Header>
      {#if sync.allowance === null}
        <div class="account-muted">{t('account:allowance_unknown')}</div>
      {:else}
        <div class="allowance">
          <div
            class="allowance-bar"
            role="meter"
            aria-label={t('account:songs_title')}
            aria-valuemin={0}
            aria-valuemax={sync.allowance.allowed}
            aria-valuenow={sync.allowance.used}
          >
            <div
              class="allowance-fill"
              style="width:{Math.round(allowanceShare(sync.allowance) * 1000) / 10}%"
            ></div>
          </div>
          <span class="allowance-numbers">
            {t('account:allowance', {
              used: numbers.format(sync.allowance.used),
              allowed: numbers.format(sync.allowance.allowed),
            })}
          </span>
        </div>
      {/if}
      <!-- Said once: the count above says what the account holds, even none; the songs only on this
           device are said only while there are some, with the way to move them. -->
      {#if localSongs > 0}
        <div class="account-line">
          <div>{t('account:only_on_device', { number: numbers.format(localSongs) })}</div>
          <div class="account-buttons">
            <!-- Loaded only while someone is signed in, as what it opens is. -->
            <MusicPart signedIn load={() => import('./MoveSongsButton.svelte')} props={{}} />
          </div>
        </div>
      {/if}
      <div class="account-line">
        <div>
          {#await deleted}
            {t('account:recently_deleted')}
          {:then songs}
            {songs === null
              ? t('account:recently_deleted')
              : t('account:recently_deleted_count', { number: numbers.format(songs.length) })}
          {/await}
        </div>
        <div class="account-buttons">
          <AppButton
            class="recently-deleted-toggle"
            toggled={deletedOpen}
            onclick={() => {
              // Opening reads the list again: a song may have been deleted since the page opened.
              if (!deletedOpen) reads += 1;
              deletedOpen = !deletedOpen;
            }}
          >
            {deletedOpen ? t('account:hide') : t('account:show')}
          </AppButton>
        </div>
      </div>
      {#if deletedOpen}
        {#await deleted}
          <div class="account-muted">{t('common:loading')}…</div>
        {:then songs}
          {#if songs === null}
            <div class="account-line">
              <div class="account-muted">{t('account:not_loaded')}</div>
              <div class="account-buttons">
                <AppButton onclick={() => (reads += 1)}>{t('account:try_again')}</AppButton>
              </div>
            </div>
          {:else}
            <RecentlyDeleted {songs} {offline} onChanged={() => (reads += 1)} />
          {/if}
        {/await}
      {/if}
    </Card>

    {#if account.kind === 'signed-in'}
      <!-- Loaded only while someone is signed in: it reads their figures and can take a song down. -->
      <MusicPart signedIn load={() => import('./library/OwnSongsCard.svelte')} props={{}} />
    {/if}

    {#if accountStore.notices.length > 0}
      <Card background="none" border="secondary" gap="0.8rem">
        <Header type="h2">{t('account:notices_title')}</Header>
        {#each accountStore.notices as notice (notice.id)}
          <div class="notice">
            <div class="account-muted">{dates.format(notice.at)}</div>
            <div>{noticeText(notice)}</div>
          </div>
        {/each}
      </Card>
    {/if}
  </div>
{/if}

<style>
  .account-page {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding-bottom: 1rem;
  }

  .account-who {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
  }

  .account-who-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .account-name {
    font-size: 1.2rem;
    font-weight: bold;
    overflow-wrap: anywhere;
  }

  .account-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .account-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-left: auto;
  }

  .account-muted {
    opacity: 0.8;
  }

  .account-warning {
    padding: 0.5rem 0.7rem;
    border-left: 0.25rem solid var(--orange);
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .account-offline {
    padding: 0.5rem 0.7rem;
    border-radius: 0.3rem;
    background-color: var(--secondary);
    color: var(--secondary-text);
  }

  .account-separately {
    margin-top: -0.5rem;
    padding: 0 0.2rem;
    font-size: 0.85rem;
    opacity: 0.75;
  }

  .allowance {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .allowance-bar {
    flex: 1;
    height: 0.7rem;
    border-radius: 0.35rem;
    background-color: var(--primary);
    overflow: hidden;
  }

  .allowance-fill {
    height: 100%;
    border-radius: 0.35rem;
    background-color: var(--accent);
  }

  .allowance-numbers {
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }

  .notice {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
</style>
