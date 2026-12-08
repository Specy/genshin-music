<svelte:options css="injected" />

<script lang="ts">
  /**
   * The mark of where a song is kept, while signed in (the interface study, 3.3): in the Account,
   * waiting to be saved to it, only on this device, or changed on another device, that one in
   * orange and a button. Placed before the name in song rows and after the name in the Composer's
   * song info. In rows, a status mark shares the song's click target. A conflict has its own button. The
   * Account and this device are drawn with the icons of the panel's filters (PlaceIcon.svelte).
   */
  import IconCloudArrowUp from '~icons/fa6-solid/cloud-arrow-up';
  import IconCodeCompare from '~icons/fa6-solid/code-compare';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import PlaceIcon, { PLACE_GLYPH_INK } from './PlaceIcon.svelte';
  import Tooltip from '../utility/Tooltip.svelte';
  import { hasTooltip, type TooltipPosition } from '../utility/tooltip';
  import { markText } from '$lib/music/places';
  import { pickFirst } from '$lib/music/songGuard';
  import { followPlaces, placeMarkOf } from '$lib/music/placeMarks.svelte';
  import { inkScale, type Ink } from '../utility/inkFit';

  let {
    id,
    name,
    tooltipPosition = 'bottom',
  }: { id: string | null; name: string; tooltipPosition?: TooltipPosition } = $props();

  followPlaces();
  // The song's own mark: it changes only when that song's does.
  const view = $derived(placeMarkOf(id));
  const kind = $derived(view?.kind ?? null);
  const text = $derived(view === null ? '' : markText(view, name));

  /**
   * EVERY MARK BY ITS INK, at one side length (`--place-mark-side` below, inkFit.ts), so that a
   * narrow phone, a wide cloud and the round spinner read as one size (user, 2026-12-08). Each
   * glyph's height is that length times its own scale; PlaceIcon does the same for its three.
   */
  const SIDE = 'var(--place-mark-side)';
  const ROUND: Ink = [1, 1];
  const sizedBy = (ink: Ink) => `height:calc(${SIDE} * ${inkScale(ink).toFixed(3)});width:auto`;
</script>

{#if kind === 'changed-elsewhere'}
  <!-- The choice between the two versions opens from here. -->
  <button
    class={['place-mark', 'place-mark-changed', hasTooltip(true)]}
    data-place-mark={id}
    aria-label={text}
    aria-haspopup="dialog"
    onclick={(event) => {
      event.stopPropagation();
      if (id !== null) void pickFirst(id, name);
    }}
  >
    <IconCodeCompare style={sizedBy(ROUND)} />
    <Tooltip position={tooltipPosition}>{text}</Tooltip>
  </button>
{:else if kind !== null}
  <span
    class={['place-mark', hasTooltip(true)]}
    data-place-mark={id}
    data-place={kind}
    role="img"
    aria-label={text}
  >
    {#if kind === 'in-account'}
      <PlaceIcon place="account" side={SIDE} />
    {:else if kind === 'waiting'}
      {#if view?.refusal === null}
        <IconSpinner class="place-mark-spinner" style={sizedBy(ROUND)} />
      {:else}
        <IconCloudArrowUp style={sizedBy(PLACE_GLYPH_INK.cloud)} />
      {/if}
    {:else}
      <PlaceIcon place="device" side={SIDE} />
    {/if}
    <Tooltip position={tooltipPosition}>{text}</Tooltip>
  </span>
{/if}

<style>
  .place-mark {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    align-self: center;
    justify-content: center;
    margin-left: 0.3rem;
    font-size: 0.85rem;
    opacity: 0.6;
    vertical-align: middle;
    /* The side of the square every mark's ink has the area of (see SIDE above): 15px at the
       mark's size, about the average of what the cloud and the phone drew before. The song rows'
       slot is as wide as the widest mark at this side (App.css `.song-place-slot`). */
    --place-mark-side: 1.1em;
  }

  /* Drawn two rem square without making the row taller (the margins it takes above and below give
     the room back), and pressed over a finger's 2.75rem, which reaches past it. */
  .place-mark-changed {
    position: relative;
    min-width: 2rem;
    min-height: 2rem;
    padding: 0.2rem;
    margin: -0.45rem -0.2rem -0.45rem 0;
    border: none;
    border-radius: 0.3rem;
    background-color: transparent;
    color: var(--orange);
    font-size: 0.95rem;
    opacity: 1;
    cursor: pointer;
  }

  .place-mark-changed::before {
    content: '';
    position: absolute;
    inset: -0.375rem;
  }

  .place-mark-changed:focus-visible {
    outline: solid 2px var(--icon-color);
    outline-offset: 2px;
  }

  .place-mark :global(.place-mark-spinner) {
    animation: place-mark-spin 1.2s linear infinite;
  }

  @keyframes place-mark-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .place-mark :global(.place-mark-spinner) {
      animation: none;
    }
  }
</style>
