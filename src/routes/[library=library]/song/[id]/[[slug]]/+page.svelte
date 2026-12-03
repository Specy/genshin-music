<script lang="ts">
  import { untrack } from 'svelte';
  import { browser } from '$app/environment';
  import { resolve } from '$app/paths';
  import { game } from '$game';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import MusicOnly from '$cmp/music/MusicOnly.svelte';
  import SongPlaceholder from '$cmp/music/library/SongPlaceholder.svelte';
  import PageHeader from '$cmp/music/library/PageHeader.svelte';
  import { music, musicExpected } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // A Published Song's page, /library/song/<id>/<slug>, exists only where /library does
  // (src/params/library.ts). Until the start ends it shows the way back and the shape of the
  // song's hero card, as the page itself does while it loads, and with the switch off it is the
  // App's "page not found". The page itself, which names the song in the document's title, is
  // loaded behind the switch (MusicOnly).
  const starting = $derived(!music.on && !music.settled && browser && musicExpected());

  let { data } = $props();
  // The page the server rendered, with its song (./+page.ts): drawn at once, the same as the browser
  // takes it over, and kept while the person stays on this route. A song's page opened inside the
  // App afterwards comes behind the switch, as above.
  const rendered = untrack(() => data.rendered);
</script>

{#if rendered !== null}
  <DefaultPage>
    <rendered.Page initial={rendered.page} />
  </DefaultPage>
{:else if music.on || starting}
  <DefaultPage>
    {#if music.on}
      <MusicOnly whole load={() => import('$cmp/music/library/SongPage.svelte')} />
    {:else}
      <PageMetadata
        text={documentTitle(t('library:title'))}
        description={t('library_song:page_description', { app: game.display.name })}
      />
      <PageHeading text={t('library:title')} />
      <div class="song-starting">
        <PageHeader
          back={{
            href: resolve('/[library=library]', { library: 'library' }),
            label: t('library:title'),
          }}
        />
        <SongPlaceholder />
      </div>
    {/if}
  </DefaultPage>
{:else}
  <NotFound />
{/if}

<style>
  /* The page's own gap between the way back and the hero (SongPage). */
  .song-starting {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  @media only screen and (max-width: 920px) {
    .song-starting {
      gap: 0.25rem;
    }
  }
</style>
