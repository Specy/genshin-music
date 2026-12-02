<script lang="ts">
  /**
   * "Publish to the Song Library", or "Publish again", for the song open in the composer, in its
   * Songs panel (the interface study, 3.9): it opens the page that publishes, which the composer's
   * own question about unsaved changes guards. Nothing for a song never saved. MusicPart places it
   * only while the music switch is on.
   */
  import { untrack } from 'svelte';
  import IconGlobe from '~icons/fa6-solid/globe';
  import IconRotate from '~icons/fa6-solid/rotate';
  import AppButton from '../../inputs/AppButton.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { guarded } from '$lib/music/songGuard';
  import {
    openPublishPage,
    publishedBySong,
    readPublishedSongs,
  } from '$lib/music/library/publish.svelte';
  import { t } from '$i18n/binding.svelte';

  let { id }: { id: string | null } = $props();

  const stored = $derived(
    id === null ? undefined : songsStore.songs.find((song) => song.id === id)
  );
  const again = $derived(id !== null && publishedBySong.has(id));

  $effect(() => {
    void songsStore.songs.map((song) => song.id).join();
    untrack(() => {
      readPublishedSongs().catch((error: unknown) =>
        console.error('library: the songs published were not read', error)
      );
    });
  });
</script>

{#if stored !== undefined && stored.id !== null && stored.type === 'composed'}
  {@const song = stored.id}
  {@const name = stored.name}
  <AppButton
    style="margin-top:0.5rem;width:fit-content"
    onclick={() => guarded(song, name, () => void openPublishPage(song))}
  >
    {#snippet icon()}
      {#if again}<IconRotate />{:else}<IconGlobe />{/if}
    {/snippet}
    {again ? t('publish:publish_again') : t('publish:publish_to_library')}
  </AppButton>
{/if}
