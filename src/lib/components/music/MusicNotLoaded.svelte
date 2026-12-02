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
</script>

<script lang="ts">
  /**
   * What MusicOnly and MusicPart show in the place of a part of accounts, sync or the Song Library
   * that could not be loaded, as with no connection on a first visit: the App's line for it, and
   * "Try again". Imported by both, so it imports nothing of those features. In the place of a whole
   * page (`whole`, and the error page of these pages' routes): the line says the page could not be
   * loaded, and when the reason is no connection, with a way back, and the page loads again by
   * itself once the connection is back.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AppButton from '../inputs/AppButton.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    retry,
    retried,
    reload = () => window.location.reload(),
    whole = false,
    home = false,
    failedOffline = false,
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
  } = $props();

  /** Whether there is a page of the App's own before this one, as it opened. */
  const pageBefore = moved;

  let online = $state(typeof navigator === 'undefined' || navigator.onLine);
  /**
   * Whether this page saw the connection gone, as it opened or since: a whole page loads again by
   * itself only on a change from offline to online that it saw, and once.
   */
  let sawOffline = typeof navigator !== 'undefined' && !navigator.onLine;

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

<div class={['music-not-loaded', { 'music-not-loaded-page': whole }]} role="status">
  <span>
    {whole
      ? online
        ? t('account:page_not_loaded')
        : t('account:page_offline')
      : t('account:not_loaded')}
  </span>
  <div class="music-not-loaded-buttons">
    {#if whole}
      {#if !home || pageBefore}
        <AppButton onclick={back}>{t('account:go_back')}</AppButton>
      {/if}
      {#if home}
        <AppButton onclick={() => void goto(resolve('/'))}>{t('account:go_home')}</AppButton>
      {/if}
    {/if}
    <AppButton
      onclick={() => {
        // Chromium keeps an import that failed as failed for as long as the page is open, without
        // asking the network again: once a try failed with a connection, only loading the page
        // again loads the part. Without one, trying in place is all there is.
        if ((retried || whole) && navigator.onLine) reload();
        else retry();
      }}
    >
      {t('account:try_again')}
    </AppButton>
  </div>
</div>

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

  /* In the place of a page: the line in the page's own card. */
  .music-not-loaded-page {
    padding: 0.8rem;
    border: solid 2px var(--secondary);
    border-radius: 0.5rem;
  }
</style>
