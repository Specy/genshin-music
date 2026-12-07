<script lang="ts">
  import { browser } from '$app/env';
  import { game } from '$game';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import OwnSongsPage from '$cmp/music/library/OwnSongsPage.svelte';
  import OwnSongsPlaceholder from '$cmp/music/library/OwnSongsPlaceholder.svelte';
  import { music, musicStarting } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // One's own Published Songs with their figures, /account/songs: there only where /account is
  // (src/lib/music/musicPagesBuilt.ts). Until the start ends the page shows its header and the
  // shape of its cards (the same OwnSongsPage shows until the songs are read, so nothing jumps
  // between them), and with the switch off it is the App's "page not found". The page itself is
  // loaded behind the switch (MusicOnly).
  const starting = $derived(musicStarting(browser));
</script>

{#if music.on || starting}
  <DefaultPage scroll showBack>
    <PageMetadata
      text={documentTitle(t('own_songs:page_title'))}
      description={t('own_songs:page_description', { app: game.display.name })}
    />
    <PageHeading text={t('own_songs:page_title')} />
    {#if music.on}
      <OwnSongsPage />
    {:else}
      <OwnSongsPlaceholder />
    {/if}
  </DefaultPage>
{:else}
  <NotFound />
{/if}
