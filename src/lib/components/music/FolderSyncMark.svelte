<svelte:options css="injected" />

<script lang="ts">
  /**
   * Shown on a folder header while any song inside it is waiting to be saved to the Account: the
   * same spinner that PlaceMark shows on the song row itself. Placed behind MusicPart with
   * `signedIn`, so nothing of sync loads when signed out or with the switch off.
   */
  import IconSpinner from '~icons/fa6-solid/spinner';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import { followPlaces, placeMarkOf } from '$lib/music/placeMarks.svelte';
  import { t } from '$i18n/binding.svelte';

  let { songs }: { songs: readonly SongStorable[] } = $props();

  followPlaces();
  const syncing = $derived(
    songs.some((song) => {
      const view = placeMarkOf(song.id);
      return view?.kind === 'waiting' && view.refusal === null;
    })
  );
</script>

{#if syncing}
  <span class="folder-sync-mark" data-folder-sync role="img" aria-label={t('places:waiting')}>
    <IconSpinner class="folder-sync-spinner" aria-hidden="true" />
  </span>
{/if}

<style>
  .folder-sync-mark {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    margin-left: auto;
    padding-left: 0.45rem;
    font-size: 0.85rem;
    opacity: 0.75;
  }

  .folder-sync-mark :global(.folder-sync-spinner) {
    animation: folder-sync-spin 1.2s linear infinite;
  }

  @keyframes folder-sync-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .folder-sync-mark :global(.folder-sync-spinner) {
      animation: none;
    }
  }
</style>
