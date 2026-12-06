<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Songs panel's Filters: one button at the end of its search field, the Song Library's filter
   * icon with how many filters are on, gold while any is, which opens a panel of them over the list
   * (rather than pushing it down), as the Song Library's own Filters panel (LibraryFilters.svelte)
   * does, in its colours and with its chips. Signed in, where a song is kept (../SongFilters.svelte,
   * placed only then); while the panel lists any Download, where it came from; and for every song
   * its Complexity and its length, in the Song Library's levels and ranges, worked out from the
   * song (songFacts.svelte.ts) only while one of them is chosen. Chips are OR inside a group and AND
   * across groups and with the search. "Done", Escape and a press outside close it, and the focus
   * goes back to the button. Placed by OriginFilter.svelte, the panel's part of the Song Library.
   */
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { TransitionConfig } from 'svelte/transition';
  import IconFilter from '~icons/lucide/funnel';
  import IconPenNib from '~icons/fa6-solid/pen-nib';
  import IconDownload from '~icons/fa6-solid/download';
  import Chip from '../../inputs/Chip.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import SongFilters from '../SongFilters.svelte';
  import ComplexityMark, { COMPLEXITY_WORDS } from './ComplexityMark.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { COMPLEXITY_LEVELS, LENGTH_RANGES } from '$lib/music/contract';
  import type { PlaceFilterChoice } from '$lib/music/songPlaces.svelte';
  import { toggled } from '$lib/music/library/view';
  import { originFilter, type OriginFilterChoice } from '$lib/music/library/ownDownloads.svelte';
  import {
    factsFilter,
    workOut,
    type FactsFilterChoice,
  } from '$lib/music/library/songFacts.svelte';
  import { language, t } from '$i18n/binding.svelte';
  import { closesOnBack } from '$cmp/shell/closesOnBack.svelte';

  let {
    place,
    origin,
    facts,
    onPlace,
    onOrigin,
    onFacts,
    shows,
    downloads,
  }: {
    place: PlaceFilterChoice | null;
    origin: OriginFilterChoice | null;
    facts: FactsFilterChoice | null;
    onPlace: (choice: PlaceFilterChoice | null) => void;
    onOrigin: (choice: OriginFilterChoice | null) => void;
    onFacts: (choice: FactsFilterChoice | null) => void;
    /** Whether the panel lists the song, whatever its search and filters. */
    shows: (id: string) => boolean;
    /** Whether the panel lists any Download: the filter by origin is offered then. */
    downloads: boolean;
  } = $props();

  const ORIGINS: readonly OriginFilterChoice['value'][] = ['mine', 'downloads'];
  /** How long the panel takes to open and to close; how long it fades with less motion asked for. */
  const MOVE_MS = 160;
  const FADE_MS = 120;

  const id = $props.id();
  let open = $state(false);
  let button = $state<HTMLButtonElement | null>(null);
  let panel = $state<HTMLDivElement | null>(null);
  /** How many of the songs listed are still to be worked out for the filter by Complexity and length. */
  let left = $state(0);

  const complexity = $derived(facts?.complexity ?? []);
  const lengths = $derived(facts?.lengths ?? []);
  const playable = $derived(facts?.playable ?? false);
  const chosen = $derived(
    (music.signedIn && place !== null ? 1 : 0) +
      (origin !== null ? 1 : 0) +
      complexity.length +
      lengths.length +
      (playable ? 1 : 0)
  );
  const counts = $derived(new Intl.NumberFormat(language()));

  // The songs listed are worked out while a filter by Complexity or length is on, again as they
  // change; each song once, unless it changed.
  $effect(() => {
    if (facts === null) return;
    const listed = songsStore.songs.filter((song) => song.id !== null && shows(song.id));
    const stop = workOut(listed, (songs) => (left = songs));
    return () => {
      stop();
      left = 0;
    };
  });

  /** The panel's coming and going: a short drop with a fade, only the fade with less motion asked for. */
  function move(node: HTMLElement): TransitionConfig {
    if (typeof node.animate !== 'function') return { duration: 0 };
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      return { duration: FADE_MS, css: (t) => `opacity:${t}` };
    return {
      duration: MOVE_MS,
      easing: (t) => 1 - (1 - t) ** 3,
      css: (t, u) => `opacity:${t};transform:translateY(${-0.375 * u}rem)`,
    };
  }

  /**
   * The room under the panel's top, to the bottom of what would cut it off, which it keeps to
   * (scrolling inside past it), its shadow's drop short of it (the style's --song-filter-menu-drop):
   * a phone held sideways has little height, and the list under it is in a menu that scrolls on its
   * own, which cuts off whatever reaches past it: the window's bottom, or that menu's.
   */
  const fitRoom: Attachment<HTMLElement> = (node) => {
    const room = () => {
      let bottom = innerHeight;
      for (let around = node.parentElement; around !== null; around = around.parentElement) {
        const style = getComputedStyle(around);
        if (style.overflowY === 'visible') continue;
        // Inside its padding: the side menu's scroller fades its content out across it (App.css).
        bottom = Math.min(
          bottom,
          around.getBoundingClientRect().bottom - parseFloat(style.paddingBottom)
        );
        break;
      }
      const top = node.getBoundingClientRect().top;
      node.style.setProperty('--song-filter-menu-room', `${Math.max(0, bottom - top)}px`);
    };
    room();
    addEventListener('resize', room);
    return () => removeEventListener('resize', room);
  };

  function close() {
    open = false;
    button?.focus();
  }

  // Back closes the panel the person opened, as "Done" does.
  const surface = closesOnBack(
    'songs.filters',
    () => open,
    () => close()
  );

  /** Clears every filter; the search stays. "Clear all" goes with them, and the focus to the button. */
  async function clearAll() {
    onPlace(null);
    onOrigin(null);
    onFacts(null);
    await tick();
    if (panel !== null && !panel.contains(document.activeElement)) button?.focus();
  }

  function pressedOutside(event: MouseEvent) {
    if (!open || panel === null) return;
    const path = event.composedPath();
    if (path.includes(panel) || (button !== null && path.includes(button))) return;
    surface.closing('backdrop');
    open = false;
    const now = document.activeElement;
    if (now === null || now === document.body || panel.contains(now)) button?.focus();
  }
</script>

<svelte:document
  onclick={pressedOutside}
  onkeydown={(event) => {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    surface.closing('escape');
    close();
  }}
/>

<span class="song-filters-at">
  <button
    type="button"
    bind:this={button}
    class={[
      'song-filters-button',
      hasTooltip(true),
      { 'song-filters-button-on': chosen > 0, 'song-filters-button-open': open },
    ]}
    aria-expanded={open}
    aria-controls={id}
    aria-label={chosen > 0
      ? t('library_song:filters_in_use', { number: counts.format(chosen) })
      : t('library:filters')}
    onclick={() => (open = !open)}
  >
    <IconFilter aria-hidden="true" />
    {#if chosen > 0}
      <span class="song-filters-count">{counts.format(chosen)}</span>
    {/if}
    <Tooltip position="left">{t('library:filters')}</Tooltip>
  </button>
</span>

{#if open}
  <div
    class="song-filter-menu"
    {id}
    role="group"
    aria-label={t('library:filters_label')}
    bind:this={panel}
    transition:move
    {@attach fitRoom}
  >
    {#if music.on && music.signedIn}
      <SongFilters {place} {onPlace} />
    {/if}
    {#if downloads || origin !== null}
      <div class="song-filter-group" role="group" aria-labelledby="{id}-origin">
        <span class="song-filter-name" id="{id}-origin">{t('library_song:filter_origin')}</span>
        <div class="song-filter-chips">
          {#each ORIGINS as value (value)}
            <Chip
              on={origin?.value === value}
              onclick={() => onOrigin(origin?.value === value ? null : originFilter(value))}
            >
              {#if value === 'mine'}
                <IconPenNib aria-hidden="true" />
              {:else}
                <IconDownload aria-hidden="true" />
              {/if}
              {t(value === 'mine' ? 'places:chip_mine' : 'places:chip_downloads')}
            </Chip>
          {/each}
        </div>
      </div>
    {/if}
    <div class="song-filter-group" role="group" aria-labelledby="{id}-complexity">
      <span class="song-filter-name" id="{id}-complexity">{t('library:complexity')}</span>
      <div class="song-filter-chips">
        {#each COMPLEXITY_LEVELS as level (level)}
          <Chip
            on={complexity.includes(level)}
            onclick={() =>
              onFacts(
                factsFilter(toggled(complexity, level, COMPLEXITY_LEVELS), lengths, playable)
              )}
          >
            <ComplexityMark {level} tooltip={false} />
            {t(`library:complexity_level.${COMPLEXITY_WORDS[level]}`)}
          </Chip>
        {/each}
      </div>
    </div>
    <div class="song-filter-group" role="group" aria-labelledby="{id}-length">
      <span class="song-filter-name" id="{id}-length">{t('library:length')}</span>
      <div class="song-filter-chips">
        {#each LENGTH_RANGES as range (range)}
          <Chip
            on={lengths.includes(range)}
            onclick={() =>
              onFacts(factsFilter(complexity, toggled(lengths, range, LENGTH_RANGES), playable))}
          >
            {t(`library:length_range.${range}`)}
          </Chip>
        {/each}
      </div>
    </div>
    <div class="song-filter-group" role="group" aria-labelledby="{id}-playable">
      <span class="song-filter-name" id="{id}-playable">{t('library:playable')}</span>
      <div class="song-filter-chips">
        <Chip on={playable} onclick={() => onFacts(factsFilter(complexity, lengths, !playable))}>
          {t('library:playable_one_instrument')}
        </Chip>
      </div>
    </div>
    <div class="song-filter-foot">
      <span class="song-filter-working" role="status">
        {#if facts !== null && left > 0}
          {t('library_song:filters_working_out', { number: counts.format(left) })}
        {/if}
      </span>
      <div class="song-filter-buttons">
        {#if chosen > 0}
          <button type="button" class="song-filter-clear" onclick={() => void clearAll()}>
            {t('library:clear_all')}
          </button>
        {/if}
        <button type="button" class="song-filter-done" onclick={close}>
          {t('common:done')}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  /* At the end of the search field, set off from what is typed by a full-height rule and flush
     with the field's top, bottom and right edges. */
  .song-filters-at {
    display: flex;
    flex-shrink: 0;
    align-self: stretch;
    align-items: stretch;
    padding-left: 0;
    border-left: solid 1px color-mix(in srgb, currentColor 25%, transparent);
  }

  /* Edge-to-edge part of the search field, in its colours until a filter is on; its reach past the
     field vertically keeps a comfortable finger target. */
  .song-filters-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    box-sizing: border-box;
    min-width: 2.35rem;
    height: 100%;
    padding: 0 0.6rem;
    border: none;
    border-radius: 0 0.4rem 0.4rem 0;
    background-color: transparent;
    color: inherit;
    font-size: 1rem;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s,
      filter 0.15s;
  }

  .song-filters-button::before {
    content: '';
    position: absolute;
    inset: -0.25rem 0;
  }

  /* Open, shaded and ringed in the field's own text colour. */
  .song-filters-button-open {
    background-color: color-mix(in srgb, currentColor 14%, transparent);
    box-shadow: inset 0 0 0 0.125rem currentColor;
  }

  /* With a filter on: gold, as the Song Library's chosen chip, ringed as well, as the field may be
     drawn in a colour close to the gold (the panel's folders, under the default theme). */
  .song-filters-button-on {
    background-color: var(--icon-color);
    color: var(--icon-color-text);
    box-shadow: inset 0 0 0 0.125rem currentColor;
  }

  .song-filters-count {
    min-width: 1.125rem;
    padding: 0 0.25rem;
    box-sizing: border-box;
    border-radius: 999px;
    background-color: var(--icon-color-text);
    color: var(--icon-color);
    font-size: 0.75rem;
    font-weight: 800;
    font-variant-numeric: lining-nums tabular-nums;
    line-height: 1.125rem;
    text-align: center;
  }

  .song-filters-button:focus-visible,
  .song-filter-clear:focus-visible,
  .song-filter-done:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  /* Under the search row (the positioned element it is placed in), over the list: a small popover
     with the Song Library's Filters panel's fill and blur (LibraryFilters.svelte), the theme's own
     colour a step darker and without the theme's alpha, a little see-through over a blur of what is
     under it. The two knobs: how much of that colour the fill is, and how much the blur is.
     Its shadow falls only below it, `--song-filter-menu-drop` deep: the menu around it scrolls, and
     cuts off whatever reaches past its sides, which leave no room, and past its bottom, which the
     panel's height keeps that far from (fitRoom). Pulled in by as much as it is blurred, it reaches
     past no side. */
  .song-filter-menu {
    --song-filter-menu-fill: 88%;
    --song-filter-menu-blur: 6px;
    --song-filter-menu-drop: 0.75rem;
    --song-filter-menu-bg: color-mix(
      in srgb,
      color-mix(in srgb, rgb(var(--primary-rgb)) 90%, black) var(--song-filter-menu-fill),
      transparent
    );
    position: absolute;
    z-index: 3;
    top: 100%;
    left: 0;
    right: 0;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    box-sizing: border-box;
    max-height: max(
      12rem,
      calc(var(--song-filter-menu-room, 100vh) - var(--song-filter-menu-drop))
    );
    margin-top: 0.375rem;
    padding: 0.625rem 0.75rem 0.5rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    border: 1px solid var(--secondary);
    border-radius: 0.75rem;
    background-color: var(--song-filter-menu-bg);
    color: var(--primary-text);
    box-shadow: 0 var(--song-filter-menu-drop) 1rem -1rem rgba(0, 0, 0, 0.75);
    font-size: 0.875rem;
    cursor: auto;
    -webkit-backdrop-filter: blur(var(--song-filter-menu-blur));
    backdrop-filter: blur(var(--song-filter-menu-blur));
  }

  /* Each group a line, its name small in a column, so that every group's chips start in line. */
  .song-filter-menu :global(.song-filter-group) {
    display: grid;
    grid-template-columns: 4.75rem minmax(0, 1fr);
    align-items: start;
    gap: 0.5rem 0.5rem;
    min-width: 0;
  }

  .song-filter-menu :global(.song-filter-name) {
    padding-top: 0.3125rem;
    color: var(--text-quiet);
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1.1;
  }

  /* The chips run 0.4rem apart from line to line, the room their reach takes. */
  .song-filter-menu :global(.song-filter-chips) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.375rem;
    min-width: 0;
  }

  /* Compact pills inside the menu popover. */
  .song-filter-menu :global(.song-filter-chips .chip) {
    gap: 0.35rem;
    min-height: 1.625rem;
    padding: 0 0.55rem;
    font-size: 0.8125rem;
  }

  .song-filter-menu :global(.song-filter-chips .chip::before) {
    inset: -0.2rem 0;
  }

  .song-filter-menu :global(.song-filter-chips .chip-text) {
    gap: 0.35rem;
  }

  /* The foot: the songs still being worked out, then "Clear all" and "Done" on the right. It stays
     in sight at the bottom while the panel scrolls. */
  .song-filter-foot {
    position: sticky;
    bottom: -0.5rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: -0.25rem -0.75rem -0.5rem;
    padding: 0.375rem 0.75rem 0.5rem;
    border-top: 1px solid color-mix(in srgb, var(--secondary) 80%, transparent);
    background-color: var(--song-filter-menu-bg);
    -webkit-backdrop-filter: blur(var(--song-filter-menu-blur));
    backdrop-filter: blur(var(--song-filter-menu-blur));
  }

  .song-filter-working {
    flex: 1 1 8rem;
    color: var(--text-quiet);
    font-size: 0.75rem;
    font-weight: 700;
    font-variant-numeric: lining-nums;
  }

  .song-filter-buttons {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
  }

  /* 2.25rem drawn, pressed over 2.75rem. */
  .song-filter-clear,
  .song-filter-done {
    position: relative;
    min-height: 2.25rem;
    padding: 0 0.75rem;
    border: none;
    border-radius: 0.5rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-family: inherit;
    font-size: 0.875rem;
    font-weight: 700;
    cursor: pointer;
  }

  .song-filter-clear::before,
  .song-filter-done::before {
    content: '';
    position: absolute;
    inset: -0.25rem 0;
  }

  .song-filter-done {
    padding: 0 1rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-weight: 800;
  }

  @media (hover: hover) {
    .song-filters-button:not(.song-filters-button-on):hover {
      background-color: color-mix(in srgb, currentColor 14%, transparent);
    }

    .song-filters-button-on:hover,
    .song-filter-clear:hover,
    .song-filter-done:hover {
      filter: brightness(1.1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .song-filters-button {
      transition: none;
    }
  }

  /* A phone held sideways: height runs out first, so each group keeps to one line, which scrolls
     sideways, as the Song Library's panel does: under a finger with no bar, the chip cut at the
     edge says there is more; under a mouse in the accent's thin bar, which it drags. */
  @media screen and (max-height: 500px) {
    .song-filter-menu :global(.song-filter-chips) {
      flex-wrap: nowrap;
      overflow-x: auto;
      margin: -0.2rem 0;
      padding: 0.2rem 0.125rem;
      scrollbar-width: thin;
      scrollbar-color: var(--accent) transparent;
    }

    @media (pointer: coarse) {
      .song-filter-menu :global(.song-filter-chips) {
        scrollbar-width: none;
      }

      .song-filter-menu :global(.song-filter-chips::-webkit-scrollbar) {
        display: none;
      }
    }

    .song-filter-menu :global(.song-filter-chips .chip:focus-visible) {
      outline-offset: -2px;
    }
  }
</style>
