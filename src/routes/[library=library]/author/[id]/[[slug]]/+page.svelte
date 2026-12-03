<script lang="ts">
  import { browser } from '$app/environment';
  import { game } from '$game';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import { resolve } from '$app/paths';
  import PageHeader from '$cmp/music/library/PageHeader.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import MusicOnly from '$cmp/music/MusicOnly.svelte';
  import { music, musicExpected } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // An author's profile, /library/author/<id>/<slug>: there only where /library is (src/params/library.ts).
  // Until the start ends the page shows the shape of its header, and with the switch off it is the
  // App's "page not found". The page itself is loaded behind the switch (MusicOnly), and reads the
  // profile's ID from the address there, never while it is prerendered; so is the shape shown
  // until the start ends, which a load with the switch off never asks for. "← Song Library" stands
  // above both, so that it does not move when the page comes.
  const starting = $derived(!music.on && !music.settled && browser && musicExpected());
</script>

{#if music.on || starting}
  <DefaultPage>
    <PageMetadata
      text={documentTitle(t('profile:page_title'))}
      description={t('profile:page_description', { app: game.display.name })}
    />
    <PageHeading text={t('profile:page_title')} />
    <div class="author-route">
      <PageHeader
        back={{
          href: resolve('/[library=library]', { library: 'library' }),
          label: t('library:title'),
        }}
      />
      {#if music.on}
        <MusicOnly whole load={() => import('$cmp/music/profile/AuthorPage.svelte')} />
      {:else}
        {#await import('$cmp/music/profile/AuthorPlaceholder.svelte') then placeholder}
          <placeholder.default />
        {/await}
      {/if}
    </div>
  </DefaultPage>
{:else}
  <NotFound />
{/if}

<style>
  /* The way back as far from the profile's card as from the window's top edge (PageHeader), as on
     a song's page. */
  .author-route {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  @media only screen and (max-width: 920px) {
    .author-route {
      gap: 0.25rem;
    }
  }
</style>
