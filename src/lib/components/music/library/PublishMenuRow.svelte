<script lang="ts">
  /**
   * The row of a song's "⋯" in the Songs panels of the Player and the composer that publishes it in
   * the Song Library (the interface study, 3.9): "Publish to the Song Library", or "Publish update"
   * for a song that remembers what it was published as; both open the page that publishes. A chart
   * is not offered it, as the library takes none, nor is a Download as it was Downloaded
   * (unedited.svelte.ts): a Download shows the row once that is known, and is found out as the
   * panel lists it (OriginFilter.svelte), so that the menu has its answer as it opens. A song changed
   * on another device is published once the person has picked a version (songGuard). MusicPart
   * places it only while the music switch is on.
   */
  import { untrack } from 'svelte';
  import IconGlobe from '~icons/fa6-solid/globe';
  import IconRotate from '~icons/fa6-solid/rotate';
  import FloatingDropdownRow from '../../utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from '../../utility/FloatingDropdownText.svelte';
  import FloatingDropdownIcon from '../../utility/FloatingDropdownIcon.svelte';
  import { floatingDropdown } from '../../utility/floatingDropdown';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { guarded } from '$lib/music/songGuard';
  import { music } from '$lib/music/switch.svelte';
  import { downloadOf } from '$lib/music/library/ownDownloads.svelte';
  import { askUnedited, uneditedDownload } from '$lib/music/library/unedited.svelte';
  import {
    openPublishPage,
    publishable,
    publishedBySong,
    readPublishedSongs,
  } from '$lib/music/library/publish.svelte';
  import { t } from '$i18n/binding.svelte';

  let { id, name, type }: { id: string | null; name: string; type: string } = $props();

  const menu = floatingDropdown();
  const again = $derived(id !== null && publishedBySong.has(id));
  /**
   * Whether the row is offered: never for a Download as it was Downloaded, nor until that is known;
   * at once for a song published as a Published Song, which publishes it again.
   */
  const offered = $derived(again || downloadOf(id) === null || uneditedDownload(id) === false);

  $effect(() => {
    const song = id;
    const service = music.service;
    if (song === null || downloadOf(song) === null) return;
    untrack(() => void askUnedited(service, song));
  });

  // Which songs remember being published, read again whenever the person's songs change: the rows
  // that ask together share one read.
  $effect(() => {
    void songsStore.songs.map((song) => song.id).join();
    untrack(() => {
      readPublishedSongs().catch((error: unknown) =>
        console.error('library: the songs published were not read', error)
      );
    });
  });

  function press(song: string) {
    menu?.close();
    guarded(song, name, () => void openPublishPage(song));
  }
</script>

{#if id !== null && publishable(type) && offered}
  {@const song = id}
  <FloatingDropdownRow class="music-menu-row" onclick={() => press(song)}>
    {#if again}
      <FloatingDropdownIcon><IconRotate /></FloatingDropdownIcon>
      <FloatingDropdownText text={t('publish:publish_again')} />
    {:else}
      <FloatingDropdownIcon><IconGlobe /></FloatingDropdownIcon>
      <FloatingDropdownText text={t('publish:publish_to_library')} />
    {/if}
  </FloatingDropdownRow>
{/if}
