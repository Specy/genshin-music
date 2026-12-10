<script lang="ts">
  import { page } from '$app/state';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import PageNotLoaded from '$cmp/shell/PageNotLoaded.svelte';
  import UnexpectedError from '$cmp/shell/UnexpectedError.svelte';

  // SvelteKit's +error.svelte covers "route not found" and every other thrown/load error in one
  // place: status===404 shows NotFound; a page whose code could not be fetched with no connection
  // (marked by src/hooks.client.ts) shows PageNotLoaded with Home and auto-reload; every other
  // status shows UnexpectedError inside DefaultPage.
  // No setPageVisited call here - PAGES_VERSIONS has no '404' key.
</script>

{#if page.status === 404}
  <NotFound />
{:else if page.error?.notLoaded === true}
  <PageNotLoaded home />
{:else}
  <UnexpectedError />
{/if}
