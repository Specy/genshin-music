<script lang="ts">
  import { browser } from '$app/environment';
  import { game } from '$game';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import MusicOnly from '$cmp/music/MusicOnly.svelte';
  import AccountPlaceholder from '$cmp/music/AccountPlaceholder.svelte';
  import { music, musicStarting } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // The address exists only in a build that can turn the music switch on (src/params/account.ts).
  // There, until the start ends the page shows the shape of its cards, and with the switch off
  // (the development server without the demo) it is the App's "page not found". The page as it is
  // prerendered shows the shape too (musicStarting), never "page not found": the browser would show
  // that first, until it takes the page over. The page's own cards are loaded behind the switch
  // (MusicOnly).
  const starting = $derived(musicStarting(browser));
</script>

{#if music.on || starting}
  <DefaultPage>
    <PageMetadata
      text={documentTitle(t('account:page_title'))}
      description={t('account:page_description', { app: game.display.name })}
    />
    <PageHeading text={t('account:page_title')} />
    {#if music.on}
      <MusicOnly whole load={() => import('$cmp/music/AccountPage.svelte')} />
    {:else}
      <AccountPlaceholder />
    {/if}
  </DefaultPage>
{:else}
  <NotFound />
{/if}
