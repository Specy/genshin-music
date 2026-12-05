<script lang="ts">
  import { browser } from '$app/env';
  import { game } from '$game';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import PublishPage from '$cmp/music/library/PublishPage.svelte';
  import LibraryFooter from '$cmp/music/library/LibraryFooter.svelte';
  import { music, musicStarting } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // Publishing one of the person's songs, /library/publish?song=…: there only where /library is
  // (src/lib/music/musicPagesBuilt.ts). Until the start ends the page shows the shape of its form, and with the
  // switch off it is the App's "page not found". The page itself is loaded behind the switch
  // (MusicOnly), and reads the song's ID from the address there, never while it is prerendered; so
  // is the shape shown until the start ends, which a load with the switch off never asks for.
  const starting = $derived(musicStarting(browser));
</script>

{#if music.on || starting}
  <DefaultPage narrow scroll showBack>
    <PageMetadata
      text={documentTitle(t('publish:page_title'))}
      description={t('publish:page_description', { app: game.display.name })}
    />
    <PageHeading text={t('publish:page_title')} />
    <PublishPage />
    {#if music.on}
      <LibraryFooter />
    {/if}
  </DefaultPage>
{:else}
  <NotFound />
{/if}
