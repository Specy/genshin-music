<svelte:options css="injected" />

<script lang="ts">
  /**
   * Shown on a folder header while any song inside it waits to be saved to the Account, with the
   * glyph the song's own row shows (PlaceGlyph.svelte): the cloud with an arrow while it waits, the
   * spinner while one is being sent (ADR-0025). Placed behind MusicPart with `signedIn`, so nothing
   * of sync loads when signed out or with the switch off.
   */
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import { followPlaces, placeMarkOf } from '$lib/music/placeMarks.svelte';
  import { t } from '$i18n/binding.svelte';
  import PlaceGlyph from './PlaceGlyph.svelte';

  let { songs }: { songs: readonly SongStorable[] } = $props();

  followPlaces();
  const kinds = $derived(
    songs.map((song) => {
      const view = placeMarkOf(song.id);
      return view?.kind === 'sending' || (view?.kind === 'waiting' && view.refusal === null)
        ? view.kind
        : null;
    })
  );
  const shown = $derived(
    kinds.includes('sending') ? 'sending' : kinds.includes('waiting') ? 'waiting' : null
  );
</script>

{#if shown !== null}
  <span
    class="folder-sync-mark"
    data-folder-sync={shown}
    role="img"
    aria-label={t(shown === 'sending' ? 'places:sending' : 'places:waiting')}
  >
    <PlaceGlyph view={{ kind: shown, refusal: null }} side="1.1em" />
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
</style>
