<script lang="ts">
  /**
   * The error page of the routes of accounts, sync and the Song Library ([library=library] and
   * [account=account]): a page of these features that could not be loaded, as with no connection on
   * a first visit, says so in its place (PageNotLoaded), with "Try again" and the way back, and
   * loads again by itself once the connection is back. The App's own pages keep the root error page
   * (src/routes/+error.svelte), which says so only for a page whose code was not fetched.
   */
  import { page } from '$app/state';
  import NotFound from '../shell/NotFound.svelte';
  import PageNotLoaded from '../shell/PageNotLoaded.svelte';
</script>

{#if page.status === 404}
  <NotFound />
{:else}
  <PageNotLoaded />
{/if}
