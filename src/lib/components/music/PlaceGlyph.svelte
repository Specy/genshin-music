<svelte:options css="injected" />

<script lang="ts">
  /**
   * The glyph of a song's place (the interface study, 3.3; ADR-0025), one source for the mark before
   * a song's name, a folder's mark and the Composer's Save button, so that they never differ:
   *
   * - in the Account, or only on this device: the place icons of the Songs panel (PlaceIcon);
   * - an edit waiting to sync: a cloud with an arrow, still, however long it waits;
   * - an edit being sent: the spinner, only while its call is on its way;
   * - an edit the Account did not take: a warning;
   * - changed on another device: the two versions.
   *
   * Drawn by its INK at `side`, a CSS length (inkFit.ts), so that every glyph reads as one size.
   * `data-glyph` names what it draws.
   */
  import IconCloudArrowUp from '~icons/fa6-solid/cloud-arrow-up';
  import IconCodeCompare from '~icons/fa6-solid/code-compare';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import PlaceIcon, { PLACE_GLYPH_INK } from './PlaceIcon.svelte';
  import type { PlaceMarkView } from '$lib/music/places';
  import { inkScale, type Ink } from '../utility/inkFit';

  let { view, side }: { view: Pick<PlaceMarkView, 'kind' | 'refusal'>; side: string } = $props();

  const ROUND: Ink = [1, 1];
  const WARNING: Ink = [1, 0.875];
  const sizedBy = (ink: Ink) => `height:calc(${side} * ${inkScale(ink).toFixed(3)});width:auto`;
</script>

{#if view.kind === 'in-account'}
  <PlaceIcon place="account" {side} data-glyph="in-account" aria-hidden="true" />
{:else if view.kind === 'on-device'}
  <PlaceIcon place="device" {side} data-glyph="on-device" aria-hidden="true" />
{:else if view.kind === 'changed-elsewhere'}
  <IconCodeCompare style={sizedBy(ROUND)} data-glyph="changed-elsewhere" aria-hidden="true" />
{:else if view.kind === 'sending'}
  <IconSpinner
    class="place-glyph-spinner"
    style={sizedBy(ROUND)}
    data-glyph="sending"
    aria-hidden="true"
  />
{:else if view.refusal === null}
  <IconCloudArrowUp
    style={sizedBy(PLACE_GLYPH_INK.cloud)}
    data-glyph="waiting"
    aria-hidden="true"
  />
{:else}
  <IconTriangleExclamation style={sizedBy(WARNING)} data-glyph="not-taken" aria-hidden="true" />
{/if}

<style>
  :global(.place-glyph-spinner) {
    animation: place-glyph-spin 1.2s linear infinite;
  }

  @keyframes place-glyph-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.place-glyph-spinner) {
      animation: none;
    }
  }
</style>
