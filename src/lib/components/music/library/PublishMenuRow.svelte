<script lang="ts">
  /**
   * The row of a song's "⋯" in the Songs panels of the Player and the composer that publishes it in
   * the Song Library (the interface study, 3.9): "Publish to the Song Library", or "Publish again"
   * for a song that remembers what it was published as; both open the page that publishes. A chart
   * is not offered it, as the library takes none. A song changed on another device is published
   * once the person has picked a version (songGuard). MusicPart places it only while the music
   * switch is on.
   */
  import { untrack } from 'svelte';
  import IconGlobe from '~icons/fa6-solid/globe';
  import IconRotate from '~icons/fa6-solid/rotate';
  import FloatingDropdownRow from '../../utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from '../../utility/FloatingDropdownText.svelte';
  import { floatingDropdown } from '../../utility/floatingDropdown';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { guarded } from '$lib/music/songGuard';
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

{#if id !== null && publishable(type)}
  {@const song = id}
  <FloatingDropdownRow class="music-menu-row" onclick={() => press(song)}>
    {#if again}
      <IconRotate style="margin-right:0.4rem" />
      <FloatingDropdownText text={t('publish:publish_again')} />
    {:else}
      <IconGlobe style="margin-right:0.4rem" />
      <FloatingDropdownText text={t('publish:publish_to_library')} />
    {/if}
  </FloatingDropdownRow>
{/if}
