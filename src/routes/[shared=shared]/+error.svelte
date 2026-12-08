<script lang="ts">
  import { page } from '$app/state';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import MusicPageError from '$cmp/music/MusicPageError.svelte';
  import SharedLinkGone from '$cmp/music/SharedLinkGone.svelte';

  // A Share Link's page that could not be drawn. A link that no longer works is answered 410 Gone
  // by the server ($lib/music/library/serverPages.ts, loadSharePage), with its page of its own: it
  // says so, and offers the Song Library instead. Anything else is the music pages' own error page
  // (MusicPageError): "page not found", or the page that offers to try again.
</script>

{#if page.status === 410}
  <DefaultPage scroll showBack>
    <SharedLinkGone slug={page.params.slug} />
  </DefaultPage>
{:else}
  <MusicPageError />
{/if}
