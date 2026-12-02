<svelte:options css="injected" />

<script lang="ts">
  /**
   * Where a new song is kept, chosen under its name in the App's prompt while signed in (the
   * interface study, 3.3): "In my account" or "On this device", and under them the Allowance's
   * numbers. With the Allowance full, "In my account" cannot be chosen and the line says why.
   * AsyncPrompt places it behind MusicPart, so that a prompt with the switch off loads none of it.
   */
  import MultipleOptionSlider from '../MultipleOptionSlider.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { syncStore } from '$stores/SyncStore.svelte';
  import type { SongPlace } from '$lib/sync/memory';
  import { allowanceFullText, promptedPlace } from '$lib/music/places';
  import { language, t } from '$i18n/binding.svelte';

  let { place, onChange }: { place: SongPlace; onChange: (place: SongPlace) => void } = $props();

  const color = $derived(ThemeProvider.getValue('accent').toString());
  const rule = $derived(promptedPlace(syncStore.state));
  const accountAvailable = $derived(rule?.accountAvailable ?? false);
  const allowance = $derived(syncStore.state.allowance);
  const numbers = $derived(new Intl.NumberFormat(language()));
  // The line under the choice says why "In my account" cannot be chosen: a screen reader reads it
  // with the choice.
  const uid = $props.id();
  const lineId = `${uid}-line`;
</script>

<div class="place-choice">
  <MultipleOptionSlider
    label={t('places:place_label')}
    style="width:100%;min-height:2.2rem;--slider-option-white-space:normal;--slider-option-padding:0.3rem 0.6rem"
    options={[
      {
        value: 'account',
        text: t('places:place_account'),
        color,
        disabled: !accountAvailable,
      },
      { value: 'device', text: t('places:place_device'), color },
    ]}
    selected={accountAvailable ? place : 'device'}
    describedBy={allowance === null ? undefined : lineId}
    {onChange}
  />
  {#if allowance !== null}
    <div id={lineId} class={['place-choice-line', { 'place-choice-full': !accountAvailable }]}>
      {accountAvailable
        ? t('account:allowance_songs', {
            used: numbers.format(allowance.used),
            allowed: numbers.format(allowance.allowed),
          })
        : allowanceFullText(allowance)}
    </div>
  {/if}
</div>

<style>
  .place-choice {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin-top: 0.5rem;
  }

  .place-choice-line {
    font-size: 0.85rem;
    opacity: 0.85;
  }

  .place-choice-full {
    opacity: 1;
  }
</style>
