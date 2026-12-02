<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Songs panel's filter by place, beside its search, while signed in (the interface study,
   * addition A16): all songs, those in the Account, or those only on this device. MusicPart places
   * it only while someone is signed in.
   */
  import IconLayerGroup from '~icons/fa6-solid/layer-group';
  import IconCloud from '~icons/fa6-solid/cloud';
  import IconMobileScreen from '~icons/fa6-solid/mobile-screen';
  import MultipleOptionSlider from '../MultipleOptionSlider.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { placeFilter } from '$lib/music/places';
  import type { PlaceFilterChoice } from '$lib/music/songPlaces.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    selected,
    onChange,
  }: {
    selected: PlaceFilterChoice | null;
    onChange: (choice: PlaceFilterChoice | null) => void;
  } = $props();

  const color = $derived(ThemeProvider.getValue('accent').toString());
</script>

{#snippet all()}<IconLayerGroup />{/snippet}
{#snippet account()}<IconCloud />{/snippet}
{#snippet device()}<IconMobileScreen />{/snippet}

<div class="place-filter">
  <MultipleOptionSlider
    label={t('places:filter_label')}
    options={[
      { value: 'all', text: t('places:filter_all'), color, icon: all },
      { value: 'account', text: t('places:filter_account'), color, icon: account },
      { value: 'device', text: t('places:filter_device'), color, icon: device },
    ]}
    selected={selected?.value ?? 'all'}
    onChange={(value) => onChange(value === 'all' ? null : placeFilter(value))}
  />
</div>

<style>
  .place-filter {
    display: flex;
    flex-shrink: 0;
    align-self: stretch;
    margin-right: auto;
    min-height: 2.2rem;
  }

  /* The Songs panel's search row, while a filter is in it: it wraps where it no longer fits, its
     last control, the page's import, staying on the right. With no filter it lays out as it always
     did, as this is loaded only with the filter. */
  :global(.row:has(> .place-filter)) {
    flex-wrap: wrap;
  }

  :global(.row:has(> .place-filter) > :last-child) {
    margin-left: auto;
  }
</style>
