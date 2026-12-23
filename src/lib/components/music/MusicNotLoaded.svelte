<svelte:options css="injected" />

<script module lang="ts">
  /**
   * Whether the App has gone from page to page since it opened, as the root layout hears it: then
   * the page before is the App's own, loaded already, and Back is the way back from a page that
   * could not be loaded; otherwise the way back is the Home page.
   */
  let moved = false;

  /** A navigation ended, from the page `from`: null when it was the App opening. */
  export function heardNavigation(from: unknown): void {
    if (from !== null) moved = true;
  }

  /** Whether there is an earlier page of the App in history to go back to. */
  export function hasPageBefore(): boolean {
    return moved;
  }
</script>

<script lang="ts">
  /**
   * What MusicOnly and MusicPart show in the place of a part of accounts, sync or the Song Library
   * that could not be loaded, as with no connection on a first visit: the App's line for it, and
   * "Try again". Imported by both, so it imports nothing of those features. In the place of a whole
   * page (`whole`, and the error page of these pages' routes): a single StatusCard saying what
   * happened, with "Try again", the way back, local-tool shortcuts, and automatic reload once the
   * connection returns.
   */
  import { onMount } from 'svelte';
  import IconWifiOff from '~icons/lucide/wifi-off';
  import IconCompactDisc from '~icons/fa6-solid/compact-disc';
  import IconMusicPlayer from '~icons/bi/music-player-fill';
  import IconPianoFilled from '~icons/tabler/piano-filled';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AppButton from '../inputs/AppButton.svelte';
  import AppLink from '../AppLink.svelte';
  import StatusCard from '../shell/StatusCard.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    retry,
    retried,
    reload = () => window.location.reload(),
    whole = false,
    home = false,
    failedOffline = false,
    status,
    musicRoute = false,
    backLink,
  }: {
    /** Loads the part again. */
    retry: () => void;
    /** Whether it failed again after a try: `retry` alone may not help any more. */
    retried: boolean;
    reload?: () => void;
    /** Whether the part is the whole page. */
    whole?: boolean;
    /**
     * Whether a whole page offers Home beside the way back, as the App's own error page does: then
     * Back shows only when there is a page of the App's own to go back to.
     */
    home?: boolean;
    /**
     * Whether the page failed with no connection, as the client's handleError saw it (the error's
     * notLoaded mark): the framework mounts this page a little after, and a connection back in
     * between is a change from offline that this page could not see.
     */
    failedOffline?: boolean;
    /** Optional HTTP status code when rendered from an error route (for example 503 or 429). */
    status?: number;
    /** True when rendered for a Song Library, Share Link, or Account route. */
    musicRoute?: boolean;
    /** Optional breadcrumb above the card (for example back to the Song Library). */
    backLink?: { href: string; label: string };
  } = $props();

  /** Whether there is a page of the App's own before this one, as it opened. */
  const pageBefore = moved;

  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  /**
   * Whether this page saw the connection gone, as it opened or since: a whole page loads again by
   * itself only on a change from offline to online that it saw, and once.
   */
  let sawOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  /** A whole page that saw the connection gone loads again once it is back: once, never a loop. */
  function mendOnce() {
    if (!whole || !sawOffline || !navigator.onLine) return;
    sawOffline = false;
    reload();
  }

  onMount(() => {
    // Failed offline and mounted with the connection back already: it loads again, as on an online.
    if (failedOffline) sawOffline = true;
    mendOnce();
  });

  function back() {
    // The page before is the App's own, loaded already; else the Home page.
    if (moved) window.history.back();
    else void goto(resolve('/'));
  }

  function tryAgain() {
    // Chromium keeps an import that failed as failed for as long as the page is open, without
    // asking the network again: once a try failed with a connection, only loading the page
    // again loads the part. Without one, trying in place is all there is.
    if ((retried || whole) && navigator.onLine) reload();
    else retry();
  }

  const showStatusTag = $derived(online && status !== undefined && status >= 400 && status !== 404);

  const cardTitle = $derived(online ? t('account:page_not_loaded') : t('account:offline_title'));

  const cardCopy = $derived(
    !online
      ? t('account:page_offline')
      : status === 429
        ? t('account:page_rate_limited')
        : musicRoute
          ? t('account:page_service_unavailable')
          : t('account:page_load_failed')
  );
</script>

<svelte:window
  ononline={() => {
    // Chromium also tells an online, with navigator.onLine still false, as a page is left.
    online = navigator.onLine;
    // A page that could not be loaded with no connection mends itself once it is back.
    mendOnce();
  }}
  onoffline={() => {
    online = false;
    sawOffline = true;
  }}
/>

{#if whole}
  <StatusCard
    centered
    level={1}
    title={cardTitle}
    tag={!online ? t('account:offline_tag') : showStatusTag ? String(status) : undefined}
    tagTone={online ? 'danger' : 'neutral'}
    back={backLink}
    shortcutsLabel={!online ? t('account:works_offline') : t('account:local_tools')}
  >
    {#snippet tagIcon()}
      {#if !online}
        <IconWifiOff aria-hidden="true" />
      {/if}
    {/snippet}

    <p>{cardCopy}</p>

    {#snippet actions()}
      <AppButton cssVar="accent" onclick={tryAgain}>
        {t('account:try_again')}
      </AppButton>
      {#if !home || pageBefore}
        <AppButton onclick={back}>{t('account:go_back')}</AppButton>
      {/if}
      {#if home}
        <AppButton onclick={() => void goto(resolve('/'))}>
          {t('account:go_home')}
        </AppButton>
      {/if}
    {/snippet}

    {#snippet shortcuts()}
      <AppLink class="status-chip" href="/player">
        <IconMusicPlayer aria-hidden="true" />
        <span>{t('home:player_name')}</span>
      </AppLink>
      <AppLink class="status-chip" href="/composer">
        <IconCompactDisc aria-hidden="true" />
        <span>{t('home:composer_name')}</span>
      </AppLink>
      {#if !online}
        <AppLink class="status-chip" href="/zen-keyboard">
          <IconPianoFilled aria-hidden="true" />
          <span>{t('home:zen_keyboard_name')}</span>
        </AppLink>
      {/if}
    {/snippet}
  </StatusCard>
{:else}
  <div class="music-not-loaded" role="status">
    <span class="music-not-loaded-line">{t('account:not_loaded')}</span>
    <div class="music-not-loaded-buttons">
      <AppButton onclick={tryAgain}>
        {t('account:try_again')}
      </AppButton>
    </div>
  </div>
{/if}

<style>
  .music-not-loaded {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1rem;
  }

  .music-not-loaded-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-left: auto;
  }
</style>
