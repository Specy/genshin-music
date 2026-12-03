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
   * itself once the connection is back. A part keeps the look of whatever it sits in; a whole page
   * is a see-through card in the column, as the Song Library's pages are (HANDOFF.md), with "Try
   * again" its main action.
   */
  import { onMount } from 'svelte';
  import IconTriangleAlert from '~icons/lucide/triangle-alert';
  import IconWifiOff from '~icons/lucide/wifi-off';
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

<div class={['music-not-loaded', { 'music-not-loaded-page glass': whole }]} role="status">
  {#if whole}
    <!-- A div, so that the line stays the status's first span. -->
    <div class="music-not-loaded-icon" aria-hidden="true">
      {#if online}<IconTriangleAlert />{:else}<IconWifiOff />{/if}
    </div>
  {/if}
  <span class="music-not-loaded-line">
    {whole
      ? online
        ? t('account:page_not_loaded')
        : t('account:page_offline')
      : t('account:not_loaded')}
  </span>
  <div class="music-not-loaded-buttons">
    {#if whole}
      {#if !home || pageBefore}
        <AppButton class="music-not-loaded-button" onclick={back}>{t('account:go_back')}</AppButton>
      {/if}
      {#if home}
        <AppButton class="music-not-loaded-button" onclick={() => void goto(resolve('/'))}>
          {t('account:go_home')}
        </AppButton>
      {/if}
    {/if}
    <AppButton
      class={{ 'music-not-loaded-button music-not-loaded-main': whole }}
      cssVar={whole ? 'accent' : undefined}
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

  /* In the place of a page: one see-through card in the middle of the column, its sign in a round
     inner tile, the line in a panel title's size, and the buttons under it, "Try again" last and in
     the main action's colour. */
  .music-not-loaded-page {
    flex-direction: column;
    justify-content: center;
    gap: 1rem;
    box-sizing: border-box;
    width: 100%;
    max-width: 38rem;
    margin: 2rem auto 0;
    padding: 2rem 2rem 1.75rem;
    border-radius: var(--radius-panel);
    text-align: center;
  }

  .music-not-loaded-icon {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 50%;
    background-color: var(--inner-tile);
    color: var(--icon-color);
    font-size: 1.5rem;
  }

  .music-not-loaded-page .music-not-loaded-line {
    max-width: 30rem;
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .music-not-loaded-page .music-not-loaded-buttons {
    justify-content: center;
    gap: 0.625rem;
    margin: 0.25rem 0 0;
  }

  .music-not-loaded-page :global(.music-not-loaded-button) {
    min-height: 2.75rem;
    padding: 0 1.25rem;
    border-radius: 0.625rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-size: 1rem;
    font-weight: 700;
  }

  .music-not-loaded-page :global(.music-not-loaded-main) {
    font-weight: 800;
  }

  .music-not-loaded-page :global(.music-not-loaded-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  /* A phone: the card a little tighter, and its buttons sharing its width. */
  @media only screen and (max-width: 920px) {
    .music-not-loaded-page {
      margin-top: 0.5rem;
      padding: 1.5rem 1rem 1rem;
      border-radius: 0.875rem;
    }

    .music-not-loaded-page .music-not-loaded-line {
      font-size: 1.125rem;
    }

    .music-not-loaded-page .music-not-loaded-buttons {
      align-self: stretch;
    }

    .music-not-loaded-page :global(.music-not-loaded-button) {
      flex: 1 1 auto;
    }
  }
</style>
