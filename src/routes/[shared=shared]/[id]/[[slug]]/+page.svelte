<script lang="ts">
  import { untrack } from 'svelte';
  import { browser } from '$app/env';
  import { game } from '$game';
  import { documentTitle, SHARE_IMAGES } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PageHeading from '$cmp/shell/PageHeading.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import SharedSongPage from '$cmp/music/SharedSongPage.svelte';
  import SharedSongPlaceholder from '$cmp/music/SharedSongPlaceholder.svelte';
  import { APP_NAMES } from '$lib/music/messages';
  import { musicGameOf } from '$lib/music/accountView';
  import { music, musicStarting } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // A Share Link's page, /shared/<linkId>/<slug>, exists only where /library does
  // (src/lib/music/musicPagesBuilt.ts). Until the start ends it shows the shape of the song's card,
  // as the page itself does while it loads, and with the switch off it is the App's "page not
  // found". It is not among the pages that ask for the screen turned sideways
  // (AppInit.svelte, LANDSCAPE_ONLY_ROUTES): a phone held upright opens it as it is.
  const starting = $derived(musicStarting(browser));

  let { data } = $props();
  // The link the server rendered (./+page.ts): drawn at once, the same as the browser takes it over,
  // and kept while the person stays on this route.
  const rendered = untrack(() => data.rendered);
</script>

{#if rendered !== null || music.on}
  <DefaultPage scroll showBack>
    <SharedSongPage initial={rendered?.page ?? null} />
  </DefaultPage>
{:else if starting}
  <DefaultPage scroll showBack>
    <PageMetadata
      image={SHARE_IMAGES.library}
      text={documentTitle(t('shared_song:a_shared_song'))}
      description={t('shared_song:page_description', {
        app: APP_NAMES[musicGameOf(game.id) ?? 'genshin'],
      })}
    />
    <PageHeading text={t('shared_song:a_shared_song')} />
    <SharedSongPlaceholder />
  </DefaultPage>
{:else}
  <NotFound />
{/if}
