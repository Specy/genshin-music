<svelte:options css="injected" />

<script lang="ts">
  /**
   * Where a new song is kept, chosen under its name in the App's prompt while signed in (the
   * interface study, 3.3): "In my account" or "On this device", and under them the Allowance's
   * numbers, with the bar the account page draws for them. With the Allowance full, "In my account"
   * cannot be chosen and the line says why.
   * AsyncPrompt places it behind MusicPart, so that a prompt with the switch off loads none of it.
   */
  import MultipleOptionSlider from '../MultipleOptionSlider.svelte';
  import PlaceIcon from './PlaceIcon.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { syncStore } from '$stores/SyncStore.svelte';
  import type { SongPlace } from '$lib/sync/memory';
  import { allowanceFullText, promptedPlace } from '$lib/music/places';
  import { allowanceShare } from '$lib/music/accountView';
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

{#snippet deviceIcon()}<PlaceIcon place="device" />{/snippet}
{#snippet accountIcon()}<PlaceIcon place="account" />{/snippet}

<div class="place-choice">
  <MultipleOptionSlider
    label={t('places:place_label')}
    style="width:100%;min-height:2.25rem;--slider-option-white-space:normal;--slider-option-padding:0.2rem 0.5rem"
    options={[
      { value: 'device', text: t('places:place_device'), color, labelIcon: deviceIcon },
      {
        value: 'account',
        text: t('places:place_account'),
        color,
        labelIcon: accountIcon,
        disabled: !accountAvailable,
      },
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
    <!-- The numbers drawn, as on the account page; the line says them, so it is not read. -->
    <div class="place-choice-bar" aria-hidden="true">
      <div
        class="place-choice-fill"
        style="width:{Math.round(allowanceShare(allowance) * 1000) / 10}%"
      ></div>
    </div>
  {/if}
</div>

<style>
  .place-choice {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 0.625rem;
  }

  .place-choice-line {
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
    line-height: 1.35;
  }

  .place-choice-full {
    color: inherit;
  }

  .place-choice-bar {
    height: 0.5rem;
    border-radius: 0.25rem;
    background-color: color-mix(in srgb, currentColor 16%, transparent);
    overflow: hidden;
  }

  .place-choice-fill {
    height: 100%;
    background-color: var(--accent);
  }

  .place-choice-full + .place-choice-bar .place-choice-fill {
    background-color: var(--orange);
  }
</style>
