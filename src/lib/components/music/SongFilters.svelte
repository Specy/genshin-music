<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Songs panel's filters while signed in (the interface study, additions A16 and A17), under
   * its search: one row of chips, each an icon and a word, that scrolls sideways where it does not
   * fit. "All" shows every song; "Account" and "Device" filter by where a song is kept; "Yours" and
   * "Downloads", shown while the panel lists any Download, by where it came from. A place and an
   * origin may be chosen together; a chip pressed again lets its filter go. The panel's part of
   * the Song Library (OriginFilter.svelte) still reads the Downloads and asks once for their
   * versions. MusicPart places it only while someone is signed in.
   */
  import type { Component } from 'svelte';
  import IconLayerGroup from '~icons/fa6-solid/layer-group';
  import IconCloud from '~icons/fa6-solid/cloud';
  import IconMobileScreen from '~icons/fa6-solid/mobile-screen';
  import IconPenNib from '~icons/fa6-solid/pen-nib';
  import IconDownload from '~icons/fa6-solid/download';
  import { placeFilter } from '$lib/music/places';
  import type { SongPlace } from '$lib/sync/memory';
  import type { PlaceFilterChoice } from '$lib/music/songPlaces.svelte';
  import {
    downloadsBySong,
    originFilter,
    type OriginFilterChoice,
  } from '$lib/music/library/ownDownloads.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    place,
    origin,
    onPlace,
    onOrigin,
    shows,
  }: {
    place: PlaceFilterChoice | null;
    origin: OriginFilterChoice | null;
    onPlace: (choice: PlaceFilterChoice | null) => void;
    onOrigin: (choice: OriginFilterChoice | null) => void;
    /** Whether the panel lists the song, whatever its search and filters. */
    shows: (id: string) => boolean;
  } = $props();

  const downloads = $derived(
    origin !== null || [...downloadsBySong.keys()].some((id) => shows(id))
  );

  const PLACES: readonly SongPlace[] = ['account', 'device'];
  const ORIGINS: readonly OriginFilterChoice['value'][] = ['mine', 'downloads'];

  interface Chip {
    readonly value: string;
    readonly text: string;
    readonly Icon: Component;
    readonly pressed: boolean;
    readonly press: () => void;
  }

  const chips: Chip[] = $derived([
    {
      value: 'all',
      text: t('places:chip_all'),
      Icon: IconLayerGroup,
      pressed: place === null && origin === null,
      press: () => {
        onPlace(null);
        onOrigin(null);
      },
    },
    ...PLACES.map((value) => ({
      value,
      text: t(value === 'account' ? 'places:chip_account' : 'places:chip_device'),
      Icon: value === 'account' ? IconCloud : IconMobileScreen,
      pressed: place?.value === value,
      press: () => onPlace(place?.value === value ? null : placeFilter(value)),
    })),
    ...(downloads
      ? ORIGINS.map((value) => ({
          value,
          text: t(value === 'mine' ? 'places:chip_mine' : 'places:chip_downloads'),
          Icon: value === 'mine' ? IconPenNib : IconDownload,
          pressed: origin?.value === value,
          press: () => onOrigin(origin?.value === value ? null : originFilter(value)),
        }))
      : []),
  ]);
</script>

<div class="song-filters" role="group" aria-label={t('places:chips_label')}>
  {#each chips as chip (chip.value)}
    <button
      class={['song-filter', { 'song-filter-on': chip.pressed }]}
      data-value={chip.value}
      aria-pressed={chip.pressed}
      onclick={chip.press}
    >
      <chip.Icon />
      {chip.text}
    </button>
  {/each}
</div>

<style>
  /* Under the search, the panel's full width, scrolling sideways where the words do not fit. */
  .song-filters {
    display: flex;
    gap: 0.4rem;
    margin-top: 0.4rem;
    padding-bottom: 0.2rem;
    overflow-x: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--accent) transparent;
  }

  .song-filter {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.35rem;
    min-height: 2rem;
    padding: 0.2rem 0.75rem;
    border: 2px solid var(--secondary);
    border-radius: 1rem;
    background-color: transparent;
    color: var(--menu-background-text);
    font-family: inherit;
    font-size: 0.9rem;
    white-space: nowrap;
    cursor: pointer;
  }

  .song-filter-on {
    border-color: var(--primary);
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .song-filter:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 1px;
  }
</style>
