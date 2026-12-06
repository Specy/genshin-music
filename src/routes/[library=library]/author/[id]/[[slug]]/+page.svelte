<script lang="ts">
  import { untrack } from 'svelte';
  import { browser } from '$app/env';
  import { game } from '$game';
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import { resolve } from '$app/paths';
  import PageHeader from '$cmp/music/library/PageHeader.svelte';
  import LibraryFooter from '$cmp/music/library/LibraryFooter.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import AuthorPage from '$cmp/music/profile/AuthorPage.svelte';
  import AuthorPlaceholder from '$cmp/music/profile/AuthorPlaceholder.svelte';
  import { music, musicStarting } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // An author's profile, /library/author/<id>/<slug>: there only where /library is (src/lib/music/musicPagesBuilt.ts).
  // Until the start ends the page shows the shape of its header, and with the switch off it is the
  // App's "page not found". The page itself is loaded behind the switch (MusicOnly), and reads the
  // profile's ID from the address there, never while it is prerendered; so is the shape shown
  // until the start ends, which a load with the switch off never asks for. "← Song Library" stands
  // above both, so that it does not move when the page comes.
  const starting = $derived(musicStarting(browser));

  let { data } = $props();
  // The profile the server rendered (./+page.ts): drawn at once, the same as the browser takes it
  // over, and kept while the person stays on this route. A profile opened inside the App afterwards
  // comes behind the switch, as below. The page names itself (AuthorPage); until it is there, the
  // route does.
  const rendered = untrack(() => data.rendered);
</script>

{#if rendered !== null || music.on || starting}
  <DefaultPage scroll showBack>
    {#if rendered === null && !music.on}
      <PageMetadata
        image={SHARE_IMAGES.library}
        text={documentTitle(t('profile:page_title'))}
        description={t('profile:page_description', { app: game.display.name })}
      />
    {/if}
    <PageHeading text={t('profile:page_title')} />
    <div class="author-route">
      <PageHeader
        back={{
          href: resolve('/[library=library]', { library: 'library' }),
          label: t('library:title'),
        }}
      />
      {#if rendered !== null || music.on}
        <AuthorPage initial={rendered?.page ?? null} />
        <LibraryFooter />
      {:else}
        <AuthorPlaceholder />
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
