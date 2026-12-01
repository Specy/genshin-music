<script lang="ts">
  import { page } from '$app/state';
  import NotFound from '$cmp/shell/NotFound.svelte';

  // SvelteKit's +error.svelte covers "route not found" and every other thrown/load error in one
  // place: status===404 gets its own content below; every other status falls through to the
  // generic fallback. No setPageVisited call here - PAGES_VERSIONS has no '404' key.
</script>

{#if page.status === 404}
  <NotFound />
{:else}
  <main>
    <h1>{page.status}</h1>
    <p>{page.error?.message ?? 'Something went wrong'}</p>
  </main>
{/if}
