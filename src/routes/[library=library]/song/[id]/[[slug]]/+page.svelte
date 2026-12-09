<script lang="ts">
  import { untrack } from 'svelte';
  import { browser } from '$app/env';
  import { game } from '$game';
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import SongPage from '$cmp/music/library/SongPage.svelte';
  import LibraryFooter from '$cmp/music/library/LibraryFooter.svelte';
  import SongPlaceholder from '$cmp/music/library/SongPlaceholder.svelte';
  import PageHeader from '$cmp/music/library/PageHeader.svelte';
  import { music, musicStarting } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // A Published Song's page, /library/song/<id>/<slug>, exists only where /library does
  // (src/lib/music/musicPagesBuilt.ts). Until the start ends it shows the way back and the shape of the
  // song's hero card, as the page itself does while it loads, and with the switch off it is the
  // App's "page not found". The page itself, which names the song in the document's title, is
  // loaded behind the switch (MusicOnly).
  const starting = $derived(musicStarting(browser));

  let { data } = $props();
  // The page the server rendered, with its song (./+page.ts): drawn at once, the same as the browser
  // takes it over, and kept while the person stays on this route. A song's page opened inside the
  // App afterwards comes behind the switch, as above, with the song the load read for it, which the
  // page shows in place of a read of its own (from another song's page too, where it stays open).
  const rendered = untrack(() => data.rendered);
</script>

{#if rendered !== null || music.on}
  <DefaultPage scroll songsMenu>
    <SongPage initial={data.rendered?.page ?? null} initialMoreBy={data.rendered?.moreBy ?? null} />
    <LibraryFooter />
  </DefaultPage>
{:else if starting}
  <DefaultPage scroll songsMenu>
    <PageMetadata
      image={SHARE_IMAGES.library}
      text={documentTitle(t('library:title'))}
      description={t('library_song:page_description', { app: game.display.name })}
    />
    <PageHeading text={t('library:title')} />
    <div class="song-starting">
      <PageHeader
        back={{
          href: '/library',
          label: t('library:title'),
        }}
      />
      <SongPlaceholder />
    </div>
    <LibraryFooter />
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
