<script lang="ts">
  /**
   * The error page of the routes of accounts, sync and the Song Library ([library=library] and
   * [account=account]): a page of these features whose code could not be loaded, as with no
   * connection on a first visit, says so in its place, as one that loaded but whose part did not
   * (MusicNotLoaded, whole), with "Try again" and the way back, and loads again by itself once the
   * connection is back. The App's own pages keep the root error page (src/routes/+error.svelte).
   */
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '../shell/DefaultPage.svelte';
  import NotFound from '../shell/NotFound.svelte';
  import PageHeading from '../shell/PageHeading.svelte';
  import PageMetadata from '../shell/PageMetadata.svelte';
  import MusicNotLoaded from './MusicNotLoaded.svelte';
  import { t } from '$i18n/binding.svelte';
</script>

{#if page.status === 404}
  <NotFound />
{:else}
  <DefaultPage>
    <PageMetadata text={documentTitle(t('account:page_not_loaded'))} />
    <PageHeading text={t('account:page_not_loaded')} />
    <MusicNotLoaded
      whole
      retried={false}
      retry={() => {
        // The same address once more, in the place of this one: its code is asked for again.
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- the page's own address, as SvelteKit resolved it
        void goto(page.url, { replaceState: true, invalidateAll: true });
      }}
    />
  </DefaultPage>
{/if}
