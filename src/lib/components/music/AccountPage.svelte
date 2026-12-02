<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account page (the interface study, 3.2 and 3.14). Signed out: one card that says what an
   * account adds. Signed in: one card of who the person is, with their profile and the account's
   * own buttons; the notices under it, where they are seen; then the songs kept in the account,
   * with "Move songs to your account" while some are only on this device and the recently deleted
   * ones opened in place, beside the card of one's Published Songs where there is room for two.
   */
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { game } from '$game';
  import IconArrowRightFromBracket from '~icons/fa6-solid/arrow-right-from-bracket';
  import IconChevronDown from '~icons/fa6-solid/chevron-down';
  import IconCircleCheck from '~icons/fa6-solid/circle-check';
  import IconPen from '~icons/fa6-solid/pen';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import Card from '../layout/Card.svelte';
  import Header from '../header/Header.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import ProfilePicture from './ProfilePicture.svelte';
  import AccountPlaceholder from './AccountPlaceholder.svelte';
  import RecentlyDeleted from './RecentlyDeleted.svelte';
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

  /** The newest notices shown at once; the earlier ones open in place under them. */
  const NOTICES_SHOWN = 2;

  const id = $props.id();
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
  /** The profile of the Account signed in, once it is read; null before, or for another Account. */
  const profile = $derived(
    own !== null && account.kind === 'signed-in' && own.id === account.profile.id ? own : null
  );
  const handle = $derived(
    own !== null && account.kind !== 'signed-out' && own.id === account.profile.id
      ? own.handle
      : null
  );
  const profileState = $derived(
    profile === null
      ? null
      : profile.hiddenFor !== null
        ? t('profile:state_hidden')
        : profile.public
          ? t('profile:state_public')
          : t('profile:state_not_public')
  );
  const localSongs = $derived(localSongCount(songsStore.songs, sync.songs));
  const signedInId = $derived(account.kind === 'signed-in' ? account.profile.id : null);
  const notices = $derived(accountStore.notices);
  // The lines that open in place remember the session they were opened in: another Account, or a
  // sign-in again, finds them closed.
  let earlierOpenIn = $state<number | null>(null);
  const earlierOpen = $derived(earlierOpenIn === music.session);
  let deletedOpenIn = $state<number | null>(null);
  const deletedOpen = $derived(deletedOpenIn === music.session);

  // Read again when the person asks, or once a song came back.
  let reads = $state(0);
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

  function viewProfile(profileId: string) {
    const path = resolve('/[library=library]/author', { library: 'library' });
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()'s, with the profile's ID after it
    void goto(`${path}?id=${encodeURIComponent(profileId)}`);
  }
</script>

{#snippet notice(one: (typeof notices)[number])}
  {@const restored = one.kind === 'song-restored' || one.kind === 'profile-restored'}
  <div class={['account-notice', { 'account-notice-restored': restored }]}>
    <span class="account-notice-icon" aria-hidden="true">
      {#if restored}<IconCircleCheck />{:else}<IconTriangleExclamation />{/if}
    </span>
    <div class="account-notice-text">
      <strong class="account-notice-date">{dates.format(one.at)}</strong>
      <span class="account-notice-dot" aria-hidden="true">·</span>
      {noticeText(one)}
    </div>
  </div>
{/snippet}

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
    <Card
      background="none"
      border="secondary"
      gap="0.7rem"
      padding="0.8rem 1rem"
      class="account-identity"
    >
      <h2 class="account-unseen">{t('account:account')}</h2>
      <div class="account-identity-top">
        <div class="account-who">
          <!-- With no name checked yet, the handle is the person's name: in the picture too. -->
          <ProfilePicture picture={own?.picture ?? null} name={name ?? handle} size="2.5rem" />
          <div class="account-who-text">
            <div class="account-name-line">
              {#if name !== null}
                <span class="account-name">{name}</span>
              {/if}
              {#if handle !== null}
                <span class={name === null ? 'account-name' : 'account-handle'}>@{handle}</span>
              {/if}
            </div>
            <!-- One line where the words allow; a fact that starts a line drops its dot. -->
            <div class="account-facts">
              <div class="account-facts-line">
                <span class="account-fact">{t('account:signed_in_to', { app: names.app })}</span>
                {#if profileState !== null}
                  <span class="account-fact account-profile-state">{profileState}</span>
                {/if}
              </div>
            </div>
          </div>
        </div>
        {#if account.kind === 'signed-in'}
          <div class="account-buttons">
            {#if profile !== null}
              {@const profileId = profile.id}
              <AppButton onclick={() => viewProfile(profileId)}
                >{t('profile:view_profile')}</AppButton
              >
            {/if}
            <AppButton
              cssVar="accent"
              onclick={() =>
                void goto(resolve('/[account=account]/profile', { account: 'account' }))}
            >
              {#snippet icon()}<IconPen />{/snippet}
              {t('profile:edit_profile')}
            </AppButton>
          </div>
        {/if}
      </div>
      {#if account.kind === 'refused'}
        {@const refusal = messageOf({ code: 'ACCOUNT_REFUSED', reason: account.reason })}
        {#if refusal !== null}
          <div class="account-warning">{musicText(refusal)}</div>
        {/if}
      {/if}
      <div class="account-identity-foot">
        {#if names.otherApp !== null}
          <div class="account-separately">
            {t('account:signed_in_separately', { app: names.app, other_app: names.otherApp })}
          </div>
        {/if}
        <div class="account-buttons">
          <AppButton disabled={offline} onclick={() => void openAccountSettings()}>
            {t('account:account_settings')}
          </AppButton>
          <AppButton class="account-sign-out" onclick={() => void signOut()}>
            {#snippet icon()}<IconArrowRightFromBracket />{/snippet}
            {t('account:sign_out')}
          </AppButton>
        </div>
      </div>
    </Card>

    {#if notices.length > 0}
      <section class="account-notices" aria-labelledby="{id}-notices">
        <h2 class="account-unseen" id="{id}-notices">{t('account:notices_title')}</h2>
        {#each notices.slice(0, NOTICES_SHOWN) as one (one.id)}
          {@render notice(one)}
        {/each}
        {#if notices.length > NOTICES_SHOWN}
          <button
            type="button"
            class="account-disclosure account-disclosure-quiet"
            aria-expanded={earlierOpen}
            aria-controls="{id}-earlier"
            onclick={() => (earlierOpenIn = earlierOpen ? null : music.session)}
          >
            <span>
              {t('account:earlier_notices', {
                number: numbers.format(notices.length - NOTICES_SHOWN),
              })}
            </span>
            <span
              class={['account-chevron', { 'account-chevron-open': earlierOpen }]}
              aria-hidden="true"
            >
              <IconChevronDown />
            </span>
          </button>
          <div class="account-earlier" id="{id}-earlier" hidden={!earlierOpen}>
            {#if earlierOpen}
              {#each notices.slice(NOTICES_SHOWN) as one (one.id)}
                {@render notice(one)}
              {/each}
            {/if}
          </div>
        {/if}
      </section>
    {/if}

    <div class="account-columns">
      <Card background="none" border="secondary" gap="0.7rem" padding="0.8rem 1rem">
        <div class="account-card-head">
          <Header type="h2" textSize="1.2rem">{t('account:songs_title')}</Header>
          {#if sync.allowance !== null}
            <span class="allowance-numbers">
              {t('account:allowance', {
                used: numbers.format(sync.allowance.used),
                allowed: numbers.format(sync.allowance.allowed),
              })}
            </span>
          {/if}
        </div>
        {#if sync.allowance === null}
          <div class="account-muted">{t('account:allowance_unknown')}</div>
        {:else}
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
        <button
          type="button"
          class="account-disclosure recently-deleted-toggle"
          aria-expanded={deletedOpen}
          aria-controls="{id}-deleted"
          onclick={() => {
            // Opening reads the list again: a song may have been deleted since the page opened.
            if (!deletedOpen) reads += 1;
            deletedOpenIn = deletedOpen ? null : music.session;
          }}
        >
          <span>
            {#await deleted}
              {t('account:recently_deleted')}
            {:then songs}
              {songs === null
                ? t('account:recently_deleted')
                : t('account:recently_deleted_count', { number: numbers.format(songs.length) })}
            {/await}
          </span>
          <span
            class={['account-chevron', { 'account-chevron-open': deletedOpen }]}
            aria-hidden="true"
          >
            <IconChevronDown />
          </span>
        </button>
        <div class="account-deleted" id="{id}-deleted" hidden={!deletedOpen}>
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
        </div>
      </Card>

      {#if account.kind === 'signed-in'}
        <!-- Loaded only while someone is signed in: it reads their figures and can take a song down. -->
        <MusicPart signedIn load={() => import('./library/OwnSongsCard.svelte')} props={{}} />
      {/if}
    </div>
  </div>
{/if}

<style>
  .account-page {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding-bottom: 1rem;
    container-type: inline-size;
  }

  .account-unseen {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  .account-identity-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
  }

  .account-who {
    display: flex;
    flex: 1 1 16rem;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }

  .account-who-text {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-width: 0;
  }

  .account-name-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 0.5rem;
    min-width: 0;
  }

  .account-name {
    font-size: 1.2rem;
    font-weight: bold;
    overflow-wrap: anywhere;
  }

  .account-handle {
    opacity: 0.8;
    overflow-wrap: anywhere;
  }

  .account-facts {
    overflow: hidden;
    font-size: 0.8rem;
    opacity: 0.85;
  }

  /* Each fact after a dot, and the line pulled left by a dot's width, which the box above cuts: the
     fact that starts a line, the first or one that wrapped, shows no dot. */
  .account-facts-line {
    display: flex;
    flex-wrap: wrap;
    margin-inline-start: -1em;
  }

  .account-fact::before {
    content: '·' / '';
    display: inline-block;
    width: 1em;
    text-align: center;
  }

  .account-identity-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    padding-top: 0.7rem;
    border-top: 1px solid var(--secondary);
  }

  .account-separately {
    flex: 1 1 14rem;
    font-size: 0.85rem;
    opacity: 0.8;
  }

  .account-identity-foot :global(.account-sign-out) {
    background-color: transparent;
    box-shadow: inset 0 0 0 0.1rem var(--secondary);
    color: inherit;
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

  .account-notices {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .account-earlier {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .account-earlier[hidden] {
    display: none;
  }

  .account-notice {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    padding: 0.5rem 0.8rem;
    border-left: 0.25rem solid var(--orange);
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .account-notice-restored {
    border-left-color: var(--accent);
  }

  .account-notice-icon {
    display: inline-flex;
    flex-shrink: 0;
    padding-top: 0.15rem;
  }

  .account-notice-text {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .account-notice-date {
    white-space: nowrap;
  }

  .account-notice-dot {
    opacity: 0.7;
  }

  .account-columns {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.8rem;
    align-items: start;
  }

  /* Two columns where each still holds a song's row: a desktop's page, not a phone held sideways. */
  /* Each column's heading as tall as the other's, which has a button: the two on one line. */
  @container (min-width: 46rem) {
    .account-columns {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .account-columns .account-card-head {
      align-items: center;
      min-height: 2rem;
    }
  }

  .account-card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.3rem 1rem;
  }

  .allowance-bar {
    height: 0.6rem;
    border-radius: 0.3rem;
    background-color: var(--primary);
    overflow: hidden;
  }

  .allowance-fill {
    height: 100%;
    border-radius: 0.3rem;
    background-color: var(--accent);
  }

  .allowance-numbers {
    margin-left: auto;
    font-variant-numeric: tabular-nums;
  }

  /* A quiet line that opens what is under it in place: the row of a list, not a button that shouts;
     drawn as the App's quiet buttons are (Sign out below), quieter than a button on every theme. */
  .account-disclosure {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    width: 100%;
    min-height: 2.5rem;
    padding: 0.4rem 0.8rem;
    border: none;
    border-radius: 0.3rem;
    background-color: transparent;
    box-shadow: inset 0 0 0 0.1rem var(--primary);
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .account-disclosure:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
  }

  .account-disclosure-quiet {
    font-size: 0.9rem;
  }

  .account-chevron {
    display: inline-flex;
    flex-shrink: 0;
    transition: transform 0.15s;
    transform: rotate(-90deg);
  }

  .account-chevron-open {
    transform: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .account-chevron {
      transition: none;
    }
  }

  .account-deleted[hidden] {
    display: none;
  }
</style>
