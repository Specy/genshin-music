<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Songs panel's filter by where a song is kept, while signed in (the interface study,
   * addition A16): a group of its Filters (library/SongFilterMenu.svelte), "Account" and "Device",
   * each a chip with the icon the rows' marks use (PlaceIcon.svelte) and its word. A chip pressed
   * again lets the filter go. MusicPart places it only while someone is signed in.
   */
  import Chip from '../inputs/Chip.svelte';
  import PlaceIcon from './PlaceIcon.svelte';
  import { placeFilter } from '$lib/music/places';
  import type { SongPlace } from '$lib/sync/memory';
  import type { PlaceFilterChoice } from '$lib/music/songPlaces.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    place,
    onPlace,
  }: {
    place: PlaceFilterChoice | null;
    onPlace: (choice: PlaceFilterChoice | null) => void;
  } = $props();

  const id = $props.id();
  const PLACES: readonly SongPlace[] = ['account', 'device'];
</script>

<div class="song-filters song-filter-group" role="group" aria-labelledby={id}>
  <span class="song-filter-name" {id}>{t('places:filter_place')}</span>
  <div class="song-filter-chips">
    {#each PLACES as value (value)}
      <Chip
        on={place?.value === value}
        onclick={() => onPlace(place?.value === value ? null : placeFilter(value))}
      >
        <PlaceIcon place={value} aria-hidden="true" />
        {t(value === 'account' ? 'places:chip_account' : 'places:chip_device')}
      </Chip>
    {/each}
  </div>
</div>
