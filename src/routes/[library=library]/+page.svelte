<script lang="ts">
  import { untrack } from 'svelte';
  import { browser } from '$app/env';
  import { game } from '$game';
  import { documentTitle, jsonLdScriptTag, SHARE_IMAGES } from '$lib/seo';
  import { libraryLd } from '$lib/music/library/structuredData';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import LibraryPage from '$cmp/music/library/LibraryPage.svelte';
  import LibraryFooter from '$cmp/music/library/LibraryFooter.svelte';
  import LibraryPlaceholder from '$cmp/music/library/LibraryPlaceholder.svelte';
  import { music, musicStarting } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // The address exists only in a build that can turn the music switch on (src/lib/music/musicPagesBuilt.ts).
  // There, until the start ends the page shows the shape of its header and cards, and with the
  // switch off (the development server without the demo) it is the App's "page not found". The
  // page itself is loaded behind the switch (MusicOnly). The h1 is PageHeading's, off-screen in
  // every state: the page's visible title is only its face (LibraryPage).
  const starting = $derived(musicStarting(browser));

  let { data } = $props();
  // The view the server rendered (./+page.ts): drawn at once, the same as the browser takes it over,
  // and kept while the person stays on the page, whatever they search or filter after. The library
  // opened inside the App afterwards comes behind the switch, as below.
  const rendered = untrack(() => data.rendered);
  const description = $derived(t('library:page_description', { app: game.display.name }));
  // Built apart from the template, so that no translated string is written into {@html} as it is:
  // jsonLdScriptTag escapes what the payload holds.
  const structuredData = $derived(jsonLdScriptTag(libraryLd(t('library:title'), description)));
</script>

{#if rendered !== null || music.on || starting}
  <DefaultPage scroll showBack songsMenu>
    <PageMetadata
      text={documentTitle(t('library:title'))}
      {description}
      image={SHARE_IMAGES.library}
    >
      <!-- Machine-generated from the page's title and description; jsonLdScriptTag escapes < > &. -->
      <!-- eslint-disable-next-line svelte/no-at-html-tags -->
      {@html structuredData}
    </PageMetadata>
    <PageHeading text={t('library:title')} />
    {#if rendered !== null || music.on}
      <LibraryPage initial={rendered?.initial ?? null} />
    {:else}
      <LibraryPlaceholder head />
    {/if}
    <LibraryFooter />
  </DefaultPage>
{:else}
  <NotFound />
{/if}
