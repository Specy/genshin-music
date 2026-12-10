<script lang="ts">
  /**
   * The error page of the routes of accounts, sync and the Song Library ([library=library],
   * [shared=shared] and [account=account]): a page of these features that could not be loaded,
   * as with no connection on a first visit or a service error, says so in its place
   * (PageNotLoaded), with "Try again" and the way back, and loads again by itself once the
   * connection is back.
   */
  import { page } from '$app/state';
  import { appPathname } from '$lib/utils/appPathname';
  import { LIBRARY_PATH } from '$lib/music/library/addresses';
  import { t } from '$i18n/binding.svelte';
  import NotFound from '../shell/NotFound.svelte';
  import PageNotLoaded from '../shell/PageNotLoaded.svelte';

  const pathname = $derived(appPathname(page.url.pathname));
  const backLink = $derived(
    pathname.startsWith(`${LIBRARY_PATH}/`) || pathname.startsWith('/shared/')
      ? { href: LIBRARY_PATH, label: t('library:title') }
      : undefined
  );
</script>

{#if page.status === 404}
  <NotFound />
{:else}
  <PageNotLoaded home musicRoute {backLink} />
{/if}
