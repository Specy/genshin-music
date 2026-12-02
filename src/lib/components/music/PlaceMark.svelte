<svelte:options css="injected" />

<script module lang="ts">
  import { MediaQuery } from 'svelte/reactivity';

  /** One query for every mark: a desktop keeps its songs on a disk rather than a phone. */
  let desktopQuery: MediaQuery | null = null;
</script>

<script lang="ts">
  /**
   * The mark of where a song is kept, while signed in (the interface study, 3.3): in the Account,
   * waiting to be saved to it, only on this device, or changed on another device, that one in
   * orange and a button. Placed before the name in every song row, beside the row's own action
   * rather than inside it, and after the name in the Composer's song info, through MusicPart.
   */
  import IconCloud from '~icons/fa6-solid/cloud';
  import IconCloudArrowUp from '~icons/fa6-solid/cloud-arrow-up';
  import IconMobileScreen from '~icons/fa6-solid/mobile-screen';
  import IconHardDrive from '~icons/fa6-solid/hard-drive';
  import IconCodeCompare from '~icons/fa6-solid/code-compare';
  import Tooltip from '../utility/Tooltip.svelte';
  import { hasTooltip, type TooltipPosition } from '../utility/tooltip';
  import { markText } from '$lib/music/places';
  import { pickFirst } from '$lib/music/songGuard';
  import { followPlaces, placeMarkOf } from '$lib/music/placeMarks.svelte';

  let {
    id,
    name,
    tooltipPosition = 'bottom',
  }: { id: string | null; name: string; tooltipPosition?: TooltipPosition } = $props();

  desktopQuery ??= new MediaQuery('(hover: hover) and (pointer: fine)');
  const desktop = desktopQuery;
  followPlaces();
  // The song's own mark: it changes only when that song's does.
  const view = $derived(placeMarkOf(id));
  const kind = $derived(view?.kind ?? null);
  const text = $derived(view === null ? '' : markText(view, name));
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
    <IconCodeCompare />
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
      <IconCloud />
    {:else if kind === 'waiting'}
      <IconCloudArrowUp />
    {:else if desktop.current}
      <IconHardDrive />
    {:else}
      <IconMobileScreen />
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
  }

  /* A target a thumb can find, two rem square, without making the row taller: the margins it
     takes above and below give the room back. */
  .place-mark-changed {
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

  .place-mark-changed:focus-visible {
    outline: solid 2px var(--orange);
  }
</style>
