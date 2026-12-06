<script lang="ts">
  /**
   * Whether one person can play a Published Song whole on one instrument, as one of its facts
   * inside a FactPill (a song's page, Publish): its Keyboard Fit read against the Contract's
   * FITS_ONE_KEYBOARD_FROM. `instrument` names the instrument that has a key for every note, once
   * the song's file is read; left out, the fact says "one instrument".
   */
  import IconCircleCheck from '~icons/fa6-solid/circle-check';
  import IconPeopleGroup from '~icons/fa6-solid/people-group';
  import { FITS_ONE_KEYBOARD_FROM } from '$lib/music/contract';
  import { t, tInstrument } from '$i18n/binding.svelte';

  let {
    fit,
    instrument = null,
  }: {
    /** The song's Keyboard Fit, in percent. */
    fit: number;
    instrument?: string | null;
  } = $props();

  const playable = $derived(fit >= FITS_ONE_KEYBOARD_FROM);
</script>

{#if playable}
  <IconCircleCheck aria-hidden="true" />
  {instrument === null
    ? t('library:playable_on_one')
    : t('library:playable_on', { instrument: tInstrument(instrument) })}
{:else}
  <IconPeopleGroup aria-hidden="true" />
  {t('library:playable_needs_more')}
{/if}
