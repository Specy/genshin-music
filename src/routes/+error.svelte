<script lang="ts">
  import { page } from '$app/state';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import PageNotLoaded from '$cmp/shell/PageNotLoaded.svelte';

  // SvelteKit's +error.svelte covers "route not found" and every other thrown/load error in one
  // place: status===404 gets its own content below; a page whose code could not be fetched, as with
  // no connection on a page not opened before (marked by src/hooks.client.ts), says so in the App's
  // own page, with the way back and Home; every other status falls through to the generic fallback.
  // No setPageVisited call here - PAGES_VERSIONS has no '404' key.
</script>

{#if page.status === 404}
  <NotFound />
{:else if page.error?.notLoaded === true}
  <PageNotLoaded home />
{:else}
  <main>
    <h1>{page.status}</h1>
    <p>{page.error?.message ?? 'Something went wrong'}</p>
  </main>
{/if}
