<script lang="ts">
  import { browser } from '$app/environment';
  import { game } from '$game';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import MusicOnly from '$cmp/music/MusicOnly.svelte';
  import { music, musicExpected } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // One's own Published Songs with their figures, /account/songs: there only where /account is
  // (src/params/account.ts). Until the start ends the page shows the shape of its cards, and with
  // the switch off it is the App's "page not found". The page itself is loaded behind the switch
  // (MusicOnly), and so is the shape shown until the start ends, which a load with the switch off
  // never asks for.
  const starting = $derived(!music.on && !music.settled && browser && musicExpected());
</script>

{#if music.on || starting}
  <DefaultPage>
    <PageMetadata
      text={documentTitle(t('own_songs:page_title'))}
      description={t('own_songs:page_description', { app: game.display.name })}
    />
    <PageHeading text={t('own_songs:page_title')} />
    {#if music.on}
      <MusicOnly whole load={() => import('$cmp/music/library/OwnSongsPage.svelte')} />
    {:else}
      {#await import('$cmp/music/AccountPlaceholder.svelte') then placeholder}
        <placeholder.default />
      {/await}
    {/if}
  </DefaultPage>
{:else}
  <NotFound />
{/if}
