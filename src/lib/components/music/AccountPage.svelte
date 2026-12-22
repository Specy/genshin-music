<svelte:options css="injected" />

<script lang="ts">
  import AppLink from '$cmp/AppLink.svelte';
  import IconSignIn from '~icons/fa6-solid/right-to-bracket';
  import { LEGAL_TERMS, onHub } from '$lib/legal';
  /**
   * The account page (the interface study, 3.2 and 3.14). Signed out: one card that says what an
   * account adds, a line each, under a notice when the sign-in ended on its own. Signed in: a header card of who the person is, over the banner art, with their
   * profile's buttons and the account's own; the notices under it, where they are seen; then one's
   * Published Songs, and beside them where there is room (under them where there is not) the songs
   * kept in the account, with "Move songs to your account" while some are only on this device and
   * the recently deleted ones opened in place.
   */
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { authorRoute } from '$lib/music/library/addresses';
  import { game } from '$game';
  import IconChevronDown from '~icons/lucide/chevron-down';
  import IconClock from '~icons/lucide/clock';
  import IconCloud from '~icons/lucide/cloud';
  import IconStar from '~icons/lucide/star';
  import IconUpload from '~icons/lucide/upload';
  import IconUserRound from '~icons/lucide/user-round';
  import IconCircleCheck from '~icons/lucide/circle-check';
  import IconDownload from '~icons/lucide/download';
  import IconExternalLink from '~icons/lucide/external-link';
  import IconLogOut from '~icons/lucide/log-out';
  import IconPencil from '~icons/lucide/pencil';
  import IconSettings from '~icons/lucide/settings';
  import IconTrash from '~icons/lucide/trash-2';
  import IconTriangleAlert from '~icons/lucide/triangle-alert';
  import Card from '../layout/Card.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import Switch from '../inputs/Switch.svelte';
  import BannerArt from '../theme/BannerArt.svelte';
  import PanelCard from '$cmp/layout/PanelCard.svelte';
  import ProfilePicture from './ProfilePicture.svelte';
  import AccountDashboardPlaceholder from './AccountDashboardPlaceholder.svelte';
  import './accountLayout.css';
  import RecentlyDeleted from './RecentlyDeleted.svelte';
  import OwnSongsCard from './library/OwnSongsCard.svelte';
  import MoveSongsButton from './MoveSongsButton.svelte';
  import SyncNowButton from './SyncNowButton.svelte';
  import SyncedTime from './SyncedTime.svelte';
  import { statusText } from '$lib/music/places';
  import { ACCOUNT_PAGE_FRESH_MS, accountStore } from '$stores/AccountStore.svelte';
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
  import { messageOf, musicText, waitOf } from '$lib/music/messages';
  import {
    ACCOUNT_SETTINGS_ADDRESS,
    openAccountSettings,
    signIn,
    signOut,
  } from '$lib/music/account';
  import { FileDownloader } from '$core/utils/Utilities';
  import { SIGNED_OUT_CHECK_ON_ACCOUNT_MS } from '$lib/sync/rules';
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
  const localSongs = $derived(localSongCount(songsStore.songs, sync.songs));
  const signedInId = $derived(account.kind === 'signed-in' ? account.profile.id : null);
  const notices = $derived(accountStore.notices);
  /**
   * Why the music account download did not give a file: the download limit and when it resets,
   * an expired sign-in, or a failure the person can retry.
   */
  type ExportFailure =
    | { readonly kind: 'limited'; readonly retryAfterSeconds: number }
    | { readonly kind: 'signed-out' }
    | { readonly kind: 'failed' };

  /** Whether the last change of the Last Editor setting was not taken, until the next one. */
  let lastEditorFailed = $state(false);

  /**
   * Turns the Last Editor on or off for what leaves the person (ADR 0027): the switch shows what
   * the profile the service answers says, so a change that was not taken leaves it where it was.
   */
  async function setLastEditor(on: boolean) {
    lastEditorFailed = false;
    const answer = await accountStore.setSignsEdits(on);
    if (answer === null || !answer.ok) lastEditorFailed = true;
  }

  let exportingSession = $state<number | null>(null);
  let failedExport = $state.raw<{
    readonly session: number;
    readonly failure: ExportFailure;
  } | null>(null);
  const exporting = $derived(exportingSession === music.session);
  const exportFailure = $derived(
    failedExport !== null && failedExport.session === music.session ? failedExport.failure : null
  );
  // The lines that open in place remember the session they were opened in: another Account, or a
  // sign-in again, finds them closed.
  let earlierOpenIn = $state<number | null>(null);
  const earlierOpen = $derived(earlierOpenIn === music.session);
  let deletedOpenIn = $state<number | null>(null);
  const deletedOpen = $derived(deletedOpenIn === music.session);

  // Read on opening (its count is on the line that opens the list), again on "Try again" or once a
  // song came back, and when the person opens the list unless the page read it less than a minute
  // before with as many songs on the device: a song deleted since shows then.
  let reads = $state(0);
  /** When the list was last asked for (Date.now), and how many songs the device had then. */
  let lastRead = { at: Date.now(), songs: songsStore.songs.length };
  const deleted = $derived.by(() => {
    void reads;
    const engine = syncStore.engine;
    if (signedInId === null || engine === null) return null;
    return engine.recentlyDeleted();
  });

  function readDeleted() {
    lastRead = { at: Date.now(), songs: songsStore.songs.length };
    reads += 1;
  }

  onMount(() => setPageVisited('account'));

  // Opened while the device knows nobody is signed in, the page asks the service once, unless the
  // App's start has just asked: the start trusts that word for a day (SyncEngine.start), and a
  // sign-in made where the App did not hear its return, such as the other game's App in the same
  // browser, shows here as soon as the person looks for their account.
  let signedOutRechecked = false;
  $effect(() => {
    if (!music.ready || account.kind !== 'signed-out' || signedOutRechecked) return;
    signedOutRechecked = true;
    untrack(() => {
      void syncStore.engine
        ?.recheckSignedOut(SIGNED_OUT_CHECK_ON_ACCOUNT_MS)
        .catch((error: unknown) => console.error('account: the sign-in was not asked', error));
    });
  });

  // Read again on opening, unless read less than a minute ago (here, or by the App's start), and
  // whenever another Account is signed in while the page is open.
  $effect(() => {
    if (!music.ready || signedInId === null) return;
    untrack(() => void accountStore.load(ACCOUNT_PAGE_FRESH_MS));
  });

  function viewProfile(profileId: string, handle: string | null) {
    void goto(resolve('/[library=library]/author/[id]/[[slug]]', authorRoute(profileId, handle)));
  }

  async function downloadMusicData() {
    const data = music.service?.accountData;
    if (data === undefined || signedInId === null || exporting || offline) return;
    const session = music.session;
    const profileId = signedInId;
    exportingSession = session;
    failedExport = null;
    try {
      const answer = await data.download();
      if (music.session !== session || signedInId !== profileId) return;
      if (answer.ok) FileDownloader.download(answer.value, 'specy-music-data.json');
      else if (answer.error.code === 'RATE_LIMITED')
        failedExport = {
          session,
          failure: { kind: 'limited', retryAfterSeconds: answer.error.retryAfterSeconds },
        };
      else if (answer.error.code === 'SIGNED_OUT')
        failedExport = { session, failure: { kind: 'signed-out' } };
      else failedExport = { session, failure: { kind: 'failed' } };
    } catch {
      if (music.session === session && signedInId === profileId)
        failedExport = { session, failure: { kind: 'failed' } };
    } finally {
      if (exportingSession === session) exportingSession = null;
    }
  }
</script>

{#snippet notice(one: (typeof notices)[number])}
  {@const restored = one.kind === 'song-restored' || one.kind === 'profile-restored'}
  <div class={['account-notice', 'glass', { 'account-notice-restored': restored }]}>
    <span class="account-notice-icon" aria-hidden="true">
      {#if restored}<IconCircleCheck />{:else}<IconTriangleAlert />{/if}
    </span>
    <div class="account-notice-text">
      <span class="account-notice-date">{dates.format(one.at)}</span>
      {noticeText(one)}
      {#if 'statement' in one && one.statement !== undefined}
        {@const statement = one.statement}
        <p>{statement.facts}</p>
        <p>
          {#if statement.ground.kind === 'terms'}
            <AppLink href={`${LEGAL_TERMS}#moderation`}>{t('common:terms_of_service')}</AppLink>
            {#if onHub(statement.ground.reference) !== `${LEGAL_TERMS}#moderation`}
              {statement.ground.reference}
            {/if}
          {:else}
            <strong>{t('account:notice_legal_basis')}</strong>
            {statement.ground.reference}
          {/if}
        </p>
        <!-- `source` only where the statement says one this build knows: an older or a newer service
             may not. -->
        {@const source = 'source' in statement ? statement.source : undefined}
        <p>
          {#if source === 'report'}
            {t('account:notice_source_report')}
          {:else if source === 'own'}
            {t('account:notice_source_own')}
          {/if}
          {t(statement.automated ? 'account:notice_automated' : 'account:notice_manual')}
        </p>
        <p>{t('account:notice_scope')}</p>
        <AppLink href={onHub(statement.contestUrl)} target="_blank" rel="noreferrer">
          {t(statement.automated ? 'music:ask_human_review' : 'account:notice_contest')}
        </AppLink>
      {/if}
    </div>
  </div>
{/snippet}

{#if music.failed}
  <div class="account-page">
    <Card glass gap="0.875rem" padding="1.25rem 1.375rem" class="account-alone">
      <h2 class="account-alone-title">{t('account:account')}</h2>
      <div class="account-line">
        <div class="account-muted">{t('account:not_loaded')}</div>
        <div class="account-buttons">
          <AppButton onclick={() => void startMusic()}>{t('account:try_again')}</AppButton>
        </div>
      </div>
    </Card>
  </div>
{:else if !music.ready || accountStore.redirectingToProfile || (accountStore.signInReturn?.kind === 'signed-in' && accountStore.signInReturn.first)}
  <AccountDashboardPlaceholder showDataActions={music.service?.accountData !== undefined} />
{:else if account.kind === 'signed-out'}
  <div class="account-page">
    <Card glass gap="1.125rem" padding="1.5rem 1.5rem 1.25rem" class="account-alone">
      <BannerArt fade="side" />
      <div class="account-alone-head">
        <span class="account-alone-badge" aria-hidden="true"><IconUserRound /></span>
        <div class="account-alone-heading">
          <h2 class="account-alone-title">{t('account:account')}</h2>
          <p class="account-alone-lead">{t('account:signed_out_lead')}</p>
        </div>
      </div>
      {#if account.ended}
        <!-- Drawn as the signed-in page's notices are: the sign, then what happened and what is
             still true, so it reads as news and not as an error. -->
        <div class="account-notice account-alone-notice" role="status">
          <span class="account-notice-icon" aria-hidden="true"><IconClock /></span>
          <div class="account-notice-text">
            <strong class="account-notice-title">{t('account:sign_in_ended_title')}</strong>
            {t('account:sign_in_ended')}
          </div>
        </div>
      {/if}
      <!-- What an account adds, one line each, so it can be read at a glance. -->
      <ul class="account-perks">
        <li>
          <span class="account-perk-icon" aria-hidden="true"><IconCloud /></span>
          {t('account:perk_sync')}
        </li>
        <li>
          <span class="account-perk-icon" aria-hidden="true"><IconUpload /></span>
          {t('account:perk_publish')}
        </li>
        <li>
          <span class="account-perk-icon" aria-hidden="true"><IconStar /></span>
          {t('account:perk_review')}
        </li>
      </ul>
      <div class="account-alone-foot">
        <div class="account-muted">{t('account:works_without_account', { app: names.app })}</div>
        <div class="account-buttons">
          {#if account.ended}
            <AppButton onclick={() => void signOut()}>
              {#snippet icon()}<IconLogOut aria-hidden="true" />{/snippet}
              {t('account:sign_out')}
            </AppButton>
          {/if}
          <AppButton
            cssVar="accent"
            class="account-main-button"
            onclick={() => void signIn(undefined, { landOnAccount: true })}
          >
            {#snippet icon()}<IconSignIn aria-hidden="true" />{/snippet}
            {account.ended ? t('account:sign_in_again') : t('music:sign_in')}
          </AppButton>
        </div>
      </div>
    </Card>
  </div>
{:else}
  <div class="account-page">
    {#if offline}
      <div class="account-offline">{t('account:offline')}</div>
    {/if}
    <div class="account-identity glass">
      <BannerArt fade="side" />
      <h2 class="account-unseen">{t('account:account')}</h2>
      <div class="account-who">
        <!-- With no name checked yet, the handle is the person's name: in the picture too. -->
        <span class="account-picture">
          <ProfilePicture
            picture={own?.picture ?? null}
            name={name ?? handle}
            size="var(--account-picture-size)"
          />
        </span>
        <div class="account-who-text">
          <div class="account-name-line">
            {#if name !== null}
              <span class="account-name">{name}</span>
            {/if}
            {#if handle !== null}
              <span class={name === null ? 'account-name' : 'account-handle'}>@{handle}</span>
            {/if}
          </div>
        </div>
      </div>
      <!-- The profile's two buttons, then the account's two: one row beside the name on a wide card,
           under it on a narrow one, and two rows of two on a phone held upright. -->
      <div class="account-actions">
        {#if account.kind === 'signed-in'}
          <div class="account-identity-top">
            {#if profile !== null}
              {@const profileId = profile.id}
              <AppButton onclick={() => viewProfile(profileId, handle)}
                >{t('profile:view_profile')}</AppButton
              >
            {/if}
            <AppButton
              cssVar="accent"
              class="account-main-button"
              onclick={() =>
                void goto(resolve('/[account=account]/profile', { account: 'account' }))}
            >
              {#snippet icon()}<IconPencil />{/snippet}
              {t('profile:edit_profile')}
            </AppButton>
          </div>
        {/if}
        <div class="account-identity-foot">
          <AppButton
            class="account-settings-button"
            disabled={offline}
            onclick={() => void openAccountSettings()}
          >
            {#snippet icon()}<IconSettings />{/snippet}
            {t('account:account_settings')}
          </AppButton>
          <AppButton class="account-sign-out" onclick={() => void signOut()}>
            {#snippet icon()}<IconLogOut />{/snippet}
            {t('account:sign_out')}
          </AppButton>
        </div>
      </div>
      {#if account.kind === 'refused'}
        {@const refusal = messageOf({ code: 'ACCOUNT_REFUSED', reason: account.reason })}
        {#if refusal !== null}
          <div class="account-warning account-identity-wide">{musicText(refusal)}</div>
        {/if}
      {/if}
    </div>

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
            <span class="account-disclosure-text">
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
      {#if account.kind === 'signed-in' && music.on && music.signedIn}
        <OwnSongsCard />
      {/if}

      <PanelCard title={t('account:songs_title')} divided={false} class="account-storage">
        {#snippet actions()}
          {#if sync.allowance !== null}
            <span class="allowance-numbers">
              {t('account:allowance', {
                used: numbers.format(sync.allowance.used),
                allowed: numbers.format(sync.allowance.allowed),
              })}
            </span>
          {/if}
        {/snippet}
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
          <div class="account-muted">{t('account:allowance_both_apps')}</div>
        {/if}
        {#if music.on && music.signedIn}
          <!-- When this device last synced, the changes still waiting, and "Sync now". -->
          <div class="account-sync">
            <div class="account-sync-text">
              <span class="account-sync-time"><SyncedTime /></span>
              {#if sync.waiting > 0}
                <span class="account-muted">
                  {statusText({ kind: 'waiting', number: sync.waiting, offline })}
                </span>
              {/if}
            </div>
            <SyncNowButton class="account-sync-button" />
          </div>
        {/if}
        <!-- Said once: the count above says what the account holds, even none; the songs only on this
             device are said only while there are some, with the way to move them. -->
        {#if localSongs > 0}
          <div class="account-device">
            <div class="account-device-count">
              {t('account:only_on_device', { number: numbers.format(localSongs) })}
            </div>
            {#if music.on && music.signedIn}
              <MoveSongsButton />
            {/if}
          </div>
        {/if}
        <div class="account-deleted-group">
          <button
            type="button"
            class="account-disclosure recently-deleted-toggle"
            aria-expanded={deletedOpen}
            aria-controls="{id}-deleted"
            onclick={() => {
              // Opening reads the list again, unless the page read it less than a minute ago and no
              // song left the device since.
              const age = Date.now() - lastRead.at;
              const same =
                age >= 0 &&
                age < ACCOUNT_PAGE_FRESH_MS &&
                songsStore.songs.length === lastRead.songs;
              if (!deletedOpen && !same) readDeleted();
              deletedOpenIn = deletedOpen ? null : music.session;
            }}
          >
            <span class="account-disclosure-icon" aria-hidden="true"><IconTrash /></span>
            <span class="account-disclosure-text">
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
                      <AppButton onclick={readDeleted}>{t('account:try_again')}</AppButton>
                    </div>
                  </div>
                {:else}
                  <RecentlyDeleted {songs} {offline} onChanged={readDeleted} />
                {/if}
              {/await}
            {/if}
          </div>
        </div>
      </PanelCard>
    </div>

    {#if signedInId !== null && music.service?.accountData !== undefined}
      <PanelCard title={t('account:download_data_title')} titleId="account-data" divided={false}>
        <div class="account-data-actions">
          <div class="account-data-option" aria-busy={exporting}>
            <AppButton disabled={offline || exporting} onclick={downloadMusicData}>
              {#snippet icon()}<IconDownload aria-hidden="true" />{/snippet}
              {t('account:download_music_data')}
            </AppButton>
            <p>{t('account:download_music_data_description')}</p>
          </div>
          <div class="account-data-option">
            <AppLink
              href={`${ACCOUNT_SETTINGS_ADDRESS}#download-data`}
              target="_blank"
              rel="noreferrer"
              class="account-data-link"
            >
              {t('account:download_platform_data')}
              <IconExternalLink aria-hidden="true" />
            </AppLink>
            <p>{t('account:download_platform_data_description')}</p>
          </div>
        </div>
        {#if exportFailure?.kind === 'signed-out'}
          <div class="account-line account-warning" role="alert">
            <span>{t('account:download_music_data_signed_out')}</span>
            <div class="account-buttons">
              <AppButton
                cssVar="accent"
                onclick={() => void signIn(undefined, { landOnAccount: true })}
              >
                {#snippet icon()}<IconSignIn aria-hidden="true" />{/snippet}
                {t('music:sign_in')}
              </AppButton>
            </div>
          </div>
        {:else if exportFailure?.kind === 'limited'}
          <p class="account-warning" role="alert">
            {t('account:download_music_data_limited', {
              wait: waitOf(exportFailure.retryAfterSeconds, language()),
            })}
          </p>
        {:else if exportFailure?.kind === 'failed'}
          <p class="account-warning" role="alert">{t('account:download_music_data_error')}</p>
        {/if}
      </PanelCard>
    {/if}

    {#if profile !== null && music.on && music.signedIn}
      <PanelCard title={t('account:last_editor_title')} divided={false}>
        <div class="account-setting">
          <div class="account-setting-text">
            <span class="account-setting-label">{t('account:last_editor_switch')}</span>
            <p>{t('account:last_editor_description')}</p>
          </div>
          <Switch checked={profile.signsEdits} onchange={(on) => void setLastEditor(on)} />
        </div>
        {#if lastEditorFailed}
          <p class="account-warning" role="alert">{t('account:last_editor_error')}</p>
        {/if}
      </PanelCard>
    {/if}
  </div>
{/if}

<style>
  .account-page :global(.app-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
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

  .account-who-text {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }

  .account-name-line {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }

  .account-name {
    font-size: 2.375rem;
    font-weight: 700;
    line-height: 1.05;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .account-handle {
    color: var(--text-quiet);
    font-size: 1.125rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .account-identity-top,
  .account-identity-foot {
    display: contents;
  }

  .account-identity :global(.account-sign-out) {
    background-color: color-mix(in srgb, var(--background) 60%, transparent);
    box-shadow: inset 0 0 0 0.09375rem color-mix(in srgb, currentColor 40%, transparent);
  }

  .account-identity-wide {
    position: relative;
    flex: 1 1 100%;
  }

  @container (max-width: 30rem) {
    /* Its words fill half a phone: the sign would push them onto two lines. */
    .account-actions :global(.account-settings-button svg) {
      display: none;
    }
  }

  .account-line {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.625rem 1rem;
  }

  .account-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.625rem;
    margin-left: auto;
  }

  .account-muted {
    color: var(--text-quiet);
  }

  .account-warning {
    position: relative;
    padding: 0.625rem 0.875rem;
    border: 1px solid color-mix(in srgb, var(--orange) 65%, transparent);
    border-radius: var(--radius-card);
    background-color: color-mix(in srgb, var(--orange) 12%, transparent);
    font-weight: 600;
  }

  .account-offline {
    padding: 0.625rem 0.875rem;
    border-radius: var(--radius-card);
    background-color: var(--secondary);
    color: var(--secondary-text);
  }

  /* The card of a page with nothing else on it: signed out, or not loaded. */
  .account-page :global(.account-alone) {
    position: relative;
  }

  .account-alone-head {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.875rem;
  }

  /* The person's sign on the accent, the size of the title and the line under it. */
  .account-alone-badge {
    display: grid;
    flex: 0 0 3rem;
    place-items: center;
    height: 3rem;
    border-radius: 50%;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1.5rem;
  }

  .account-alone-heading {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }

  .account-alone-title {
    margin: 0;
    font-size: 1.625rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .account-alone-lead {
    margin: 0;
    color: var(--text-quiet);
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.35;
  }

  .account-alone-notice {
    position: relative;
    background-color: color-mix(in srgb, var(--orange) 10%, var(--inner-tile));
  }

  .account-notice-title {
    display: block;
    margin-bottom: 0.125rem;
    font-weight: 700;
  }

  /* Inside a card the notice's words are body text, not a headline. */
  .account-alone-notice .account-notice-text {
    font-weight: 500;
  }

  .account-perks {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 1.0625rem;
    font-weight: 600;
    line-height: 1.35;
  }

  .account-perks li {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .account-perk-icon {
    display: grid;
    flex: 0 0 2.25rem;
    place-items: center;
    height: 2.25rem;
    border-radius: 0.625rem;
    background-color: var(--inner-tile);
    color: var(--accent);
    font-size: 1.125rem;
  }

  /* The quiet line, then the buttons at the card's end; on a phone the buttons go under it. */
  .account-alone-foot {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    padding-top: 1rem;
    border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  }

  .account-alone-foot .account-muted {
    flex: 1 1 14rem;
    font-size: 0.9375rem;
  }

  /* The page for the Specy account export opens in a new tab. */
  .account-data-actions :global(.account-data-link) {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.75rem;
    color: var(--primary-text);
    font-size: 0.9375rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  .account-data-actions :global(.account-data-link svg) {
    flex-shrink: 0;
    width: 0.9em;
    height: 0.9em;
  }

  @media (hover: hover) {
    .account-data-actions :global(.account-data-link:hover) {
      text-decoration-thickness: 2px;
    }
  }

  .account-data-actions :global(.account-data-link:focus-visible) {
    border-radius: 0.25rem;
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .account-notices {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .account-earlier {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .account-earlier[hidden] {
    display: none;
  }

  .account-notice {
    display: flex;
    align-items: center;
    gap: 0.625rem 1rem;
    padding: 0.875rem 1rem;
    border: 1px solid var(--orange);
    border-radius: 0.875rem;
  }

  .account-notice-icon {
    display: grid;
    flex: 0 0 2.5rem;
    place-items: center;
    height: 2.5rem;
    border-radius: 0.625rem;
    background-color: var(--orange);
    color: var(--text-dark);
    font-size: 1.25rem;
  }

  .account-notice-restored {
    border-color: var(--accent);
  }

  .account-notice-restored .account-notice-icon {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  .account-notice-text {
    flex: 1;
    min-width: 0;
    font-size: 1.03125rem;
    font-weight: 600;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .account-notice-text p {
    margin: 0.4rem 0;
  }

  .account-notice-text :global(a) {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  /* The date on a line of its own, over what the notice says. */
  .account-notice-date {
    display: block;
    color: var(--text-quiet);
    font-size: 0.875rem;
    white-space: nowrap;
  }

  .allowance-numbers {
    font-size: 1.0625rem;
    line-height: var(--account-allowance-line-height);
    font-weight: 700;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .allowance-bar {
    height: var(--account-meter-height);
    border-radius: 0.3125rem;
    background-color: color-mix(in srgb, currentColor 16%, transparent);
    overflow: hidden;
  }

  .allowance-fill {
    height: 100%;
    background-color: var(--accent);
  }

  .account-device {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.625rem;
    padding: 0.875rem 1rem;
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
  }

  .account-sync {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.625rem 1rem;
  }

  .account-sync-text {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }

  .account-sync-time {
    font-weight: 700;
  }

  .account-sync :global(.account-sync-button) {
    flex-shrink: 0;
    background-color: var(--primary);
  }

  .account-device-count {
    font-size: 1.03125rem;
    font-weight: 700;
  }

  .account-device :global(.move-songs-button) {
    background-color: var(--primary);
  }

  .account-deleted-group {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }

  /* A quiet line that opens what is under it in place: the row of a list, outlined, not a button
     that shouts. */
  .account-disclosure {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    min-height: var(--account-deleted-height);
    padding: 0.375rem 0.75rem 0.375rem 1rem;
    border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
    border-radius: var(--radius-card);
    background-color: transparent;
    color: inherit;
    font: inherit;
    font-size: 1.03125rem;
    font-weight: 700;
    text-align: start;
    cursor: pointer;
  }

  @media (hover: hover) {
    .account-disclosure:hover {
      background-color: color-mix(in srgb, currentColor 6%, transparent);
    }
  }

  .account-disclosure:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .account-disclosure-quiet {
    min-height: 2.75rem;
    font-size: 0.9375rem;
    font-weight: 600;
  }

  .account-disclosure-icon {
    display: flex;
    color: var(--text-quiet);
  }

  .account-disclosure-text {
    flex: 1;
    min-width: 0;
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

  /* A phone, either way up: the phone renders' tighter card and smaller type. */
  @media only screen and (max-width: 920px) {
    .account-name {
      font-size: 1.75rem;
    }

    .account-handle {
      font-size: 0.96875rem;
    }

    .account-alone-title {
      font-size: 1.375rem;
    }

    .account-alone-badge {
      flex-basis: 2.625rem;
      height: 2.625rem;
      font-size: 1.25rem;
    }

    .account-alone-lead {
      font-size: 0.9375rem;
    }

    .account-perks {
      font-size: 0.96875rem;
    }

    .account-perk-icon {
      flex-basis: 2rem;
      height: 2rem;
      font-size: 1rem;
    }

    .account-alone-notice {
      gap: 0.75rem;
    }

    .account-alone-notice .account-notice-icon {
      flex-basis: 2rem;
      height: 2rem;
      font-size: 1rem;
    }

    .account-notice {
      align-items: flex-start;
      padding: 0.75rem 0.875rem;
    }

    .account-notice-text {
      font-size: 0.9375rem;
    }

    .account-device-count,
    .account-disclosure {
      font-size: 0.96875rem;
    }
  }
</style>
