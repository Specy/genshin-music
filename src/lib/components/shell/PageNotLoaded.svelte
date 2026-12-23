<script lang="ts">
  /**
   * In the place of a page whose code could not be loaded, as with no connection on a page not
   * opened before: the App's page saying so (MusicNotLoaded, whole), with "Try again" and the way
   * back, which loads again by itself once the connection is back. Drawn by the root error page
   * (src/routes/+error.svelte), with Home, and by the error page of the routes of accounts and the
   * Song Library (MusicPageError).
   */
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from './DefaultPage.svelte';
  import PageMetadata from './PageMetadata.svelte';
  import MusicNotLoaded from '../music/MusicNotLoaded.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    home = false,
    musicRoute = false,
    backLink,
  }: {
    /** Whether it offers Home too (MusicNotLoaded). */
    home?: boolean;
    /** Whether this page is under the Song Library, Share Links, or Account routes. */
    musicRoute?: boolean;
    /** Optional breadcrumb link above the card. */
    backLink?: { href: string; label: string };
  } = $props();
</script>

<DefaultPage>
  <PageMetadata text={documentTitle(t('account:page_not_loaded'))} />
  <MusicNotLoaded
    whole
    {home}
    {musicRoute}
    {backLink}
    status={page.status}
    failedOffline={page.error?.notLoaded === true}
    retried={false}
    retry={() => {
      // The same address once more, in the place of this one: its code is asked for again.
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- the page's own address, as SvelteKit resolved it
      void goto(page.url.href, { replace: true, refreshAll: true });
    }}
  />
</DefaultPage>
