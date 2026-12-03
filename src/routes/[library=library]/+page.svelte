<script lang="ts">
  import { untrack } from 'svelte';
  import { browser } from '$app/environment';
  import { game } from '$game';
  import { documentTitle, jsonLdScriptTag } from '$lib/seo';
  import { libraryLd } from '$lib/music/library/structuredData';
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
  <DefaultPage>
    <PageMetadata text={documentTitle(t('library:title'))} {description}>
      <!-- Machine-generated from the page's title and description; jsonLdScriptTag escapes < > &. -->
      <!-- eslint-disable-next-line svelte/no-at-html-tags -->
      {@html structuredData}
    </PageMetadata>
    <PageHeading text={t('library:title')} />
    {#if rendered !== null}
      <rendered.Page initial={rendered.initial} />
    {:else if music.on}
      <MusicOnly whole load={() => import('$cmp/music/library/LibraryPage.svelte')} />
    {:else}
      <LibraryPlaceholder head />
    {/if}
  </DefaultPage>
{:else}
  <NotFound />
{/if}
