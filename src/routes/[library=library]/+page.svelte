<script lang="ts">
  import { browser } from '$app/environment';
  import { game } from '$game';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import MusicOnly from '$cmp/music/MusicOnly.svelte';
  import LibraryPlaceholder from '$cmp/music/library/LibraryPlaceholder.svelte';
  import { music, musicExpected } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // The address exists only in a build that can turn the music switch on (src/params/library.ts).
  // There, until the start ends the page shows the shape of its header and cards, and with the
  // switch off (the development server without the demo) it is the App's "page not found". The
  // page itself is loaded behind the switch (MusicOnly). The h1 is PageHeading's, off-screen in
  // every state: the page's visible title is only its face (LibraryPage).
  const starting = $derived(!music.on && !music.settled && browser && musicExpected());
</script>

{#if music.on || starting}
  <DefaultPage>
    <PageMetadata
      text={documentTitle(t('library:title'))}
      description={t('library:page_description', { app: game.display.name })}
    />
    <PageHeading text={t('library:title')} />
    {#if music.on}
      <MusicOnly whole load={() => import('$cmp/music/library/LibraryPage.svelte')} />
    {:else}
      <LibraryPlaceholder head />
    {/if}
  </DefaultPage>
{:else}
  <NotFound />
{/if}
