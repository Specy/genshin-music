<svelte:options css="injected" />

<script lang="ts">
  /**
   * A search field with the Song Library's Filters button beside it, for the pages that list songs
   * with the library's filters: one's own Published Songs (OwnSongsPage) and an author's page
   * (AuthorPage). Drawn as the Song Library's own (LibraryPage.svelte, which keeps its copy: on a
   * phone held sideways its header's parts and these share one line). Filters says how many filters
   * are on; on a phone it is its icon alone, its word kept for screen readers. `panel` (the page's
   * LibraryFilters, given `open` by the page and in the page closed too, so that it can go back into
   * Filters as it closes) floats under the bar, over what follows it: the bar is positioned and
   * above the page's content. `busy` puts a spinner in the magnifier's place.
   */
  import type { Snippet } from 'svelte';
  import IconSearch from '~icons/lucide/search';
  import IconUserSearch from '~icons/lucide/user-round-search';
  import IconXmark from '~icons/lucide/x';
  import IconFilter from '~icons/lucide/funnel';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import Tooltip from '../../utility/Tooltip.svelte';
  import HandleMarks, { searchesByHandle } from './HandleMarks.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import { LIBRARY_SEARCH_MAX } from '$lib/music/contract';
  import { language, t } from '$i18n/binding.svelte';

  let {
    typed = $bindable(''),
    open = $bindable(false),
    button = $bindable(null),
    chosen,
    busy = false,
    controls,
    onEnter,
    panel,
  }: {
    /** What is typed in the search. */
    typed?: string;
    /** Whether the filters' panel is open. */
    open?: boolean;
    /** The Filters button: the panel's, and where the focus goes back to. */
    button?: HTMLButtonElement | null;
    /** How many filters are chosen. */
    chosen: number;
    busy?: boolean;
    /** The ID of the panel the button opens. */
    controls: string;
    /** Enter pressed in the search. */
    onEnter?: () => void;
    /** The filters' panel, under the bar: the page gives it `open`. */
    panel: Snippet;
  } = $props();

  const counts = $derived(new Intl.NumberFormat(language()));
</script>

<div class="song-search-top">
  <div class="song-search-row">
    <div class={['song-search', 'glass', { 'song-search-on': typed !== '' }]} role="search">
      <span class="song-search-glass" aria-hidden="true">
        {#if busy}
          <IconSpinner class="song-search-spinner" />
        {:else if searchesByHandle(typed)}
          <IconUserSearch />
        {:else}
          <IconSearch />
        {/if}
      </span>
      <HandleMarks text={typed}>
        <input
          type="search"
          enterkeyhint="search"
          maxlength={LIBRARY_SEARCH_MAX}
          placeholder={t('library:search_placeholder_short')}
          aria-label={t('library:search_placeholder_short')}
          bind:value={typed}
          onkeydown={(event) => {
            if (event.key !== 'Enter' || onEnter === undefined) return;
            event.preventDefault();
            onEnter();
          }}
        />
      </HandleMarks>
      {#if typed !== ''}
        <button
          type="button"
          class={['song-search-clear', hasTooltip(true)]}
          aria-label={t('library:clear_search')}
          onclick={() => (typed = '')}
        >
          <IconXmark />
          <Tooltip style="right:0;white-space:nowrap">{t('library:clear_search')}</Tooltip>
        </button>
      {/if}
    </div>
    <button
      type="button"
      bind:this={button}
      class={['song-search-filters', 'glass', { 'song-search-filters-open': open }]}
      aria-expanded={open}
      aria-controls={controls}
      onclick={() => (open = !open)}
    >
      <IconFilter aria-hidden="true" />
      <span class="song-search-filters-word">{t('library:filters')}</span>
      {#if chosen > 0}
        <span class="song-search-filters-count">{counts.format(chosen)}</span>
      {/if}
    </button>
  </div>
  {@render panel()}
</div>

<style>
  .song-search-top {
    position: relative;
    z-index: 6;
  }

  .song-search-row {
    display: flex;
    gap: 0.75rem;
    min-width: 0;
  }

  .song-search,
  .song-search-filters {
    box-sizing: border-box;
    height: 3.25rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 16%, transparent);
    border-radius: 0.75rem;
  }

  .song-search {
    display: flex;
    flex: 1 1 13.75rem;
    align-items: center;
    gap: 0.75rem;
    min-width: 0;
    padding: 0 0.375rem 0 1rem;
  }

  .song-search-on {
    border-color: var(--icon-color);
  }

  .song-search:focus-within {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .song-search-glass {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.375rem;
    height: 1.375rem;
    color: var(--icon-color);
    font-size: 1.375rem;
  }

  .song-search-glass :global(.song-search-spinner) {
    animation: song-search-spin 1.2s linear infinite;
  }

  @keyframes song-search-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .song-search input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: none;
    outline: none;
    background-color: transparent;
    color: inherit;
    font-size: 1.125rem;
    font-weight: 600;
    text-overflow: ellipsis;
  }

  .song-search input::placeholder {
    color: inherit;
    opacity: 0.8;
  }

  .song-search input::-webkit-search-cancel-button {
    display: none;
  }

  .song-search-clear {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: none;
    border-radius: 0.5rem;
    background-color: transparent;
    color: inherit;
    font-size: 1.25rem;
    cursor: pointer;
  }

  .song-search-filters {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.625rem;
    padding: 0 1.125rem;
    color: inherit;
    font-size: 1.0625rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }

  .song-search-filters :global(svg) {
    flex-shrink: 0;
    font-size: 1.25rem;
  }

  .song-search-filters-open {
    border-color: var(--icon-color);
  }

  .song-search-filters-count {
    min-width: 1.375rem;
    padding: 0 0.375rem;
    border-radius: 999px;
    background-color: var(--icon-color);
    color: var(--icon-color-text);
    font-size: 0.8125rem;
    font-weight: 800;
    font-variant-numeric: lining-nums tabular-nums;
    line-height: 1.375rem;
    text-align: center;
  }

  .song-search-filters:focus-visible,
  .song-search-clear:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .song-search-clear:hover {
      filter: brightness(1.1);
    }

    .song-search-filters:hover {
      background-color: var(--glass-hover);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .song-search-glass :global(.song-search-spinner) {
      animation: none;
    }
  }

  @media only screen and (max-width: 920px) {
    .song-search-row {
      gap: 0.625rem;
    }

    .song-search input {
      font-size: 1rem;
    }

    .song-search-filters {
      position: relative;
      justify-content: center;
      width: 3.25rem;
      padding: 0;
    }

    .song-search-filters :global(svg) {
      font-size: 1.375rem;
    }

    .song-search-filters-word {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .song-search-filters-count {
      position: absolute;
      top: -0.375rem;
      right: -0.375rem;
    }
  }
</style>
