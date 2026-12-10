<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Song Library's filters chosen in `view`, shown while their panel is closed, under a
   * SongSearchBar: a chip for each group that has any (chosenChipsOf), which takes the group away,
   * and "Clear", which takes them all away and leaves the search. The focus goes to the chip after
   * the one taken away, or before it, or to `fallback` (the Filters button) once none is left. On one
   * line, which scrolls sideways rather than grow; held upright, where height is not what runs out,
   * the chips wrap. A host moves it closer to what is above with --chosen-filters-pull.
   */
  import { tick } from 'svelte';
  import Chip from '../../inputs/Chip.svelte';
  import { chosenChipsOf } from './LibraryFilters.svelte';
  import { withoutFilters, type LibraryView } from '$lib/music/library/view';
  import { t } from '$i18n/binding.svelte';

  let {
    view,
    onChange,
    fallback = null,
  }: {
    view: LibraryView;
    onChange: (next: LibraryView) => void;
    /** Where the focus goes once no chip is left to take it. */
    fallback?: HTMLElement | null;
  } = $props();

  const chips = $derived(chosenChipsOf(view));
  let line = $state<HTMLDivElement | null>(null);

  async function remove(index: number, next: LibraryView) {
    onChange(next);
    await tick();
    const left = line?.querySelectorAll<HTMLElement>('.chosen-filters-chips .chip');
    (left?.item(index) ?? left?.item(index - 1) ?? fallback)?.focus();
  }

  async function clear() {
    onChange(withoutFilters(view));
    await tick();
    fallback?.focus();
  }
</script>

{#if chips.length > 0}
  <div class="chosen-filters" bind:this={line}>
    <div class="chosen-filters-chips">
      {#each chips as chip, index (chip.id)}
        <Chip
          removable
          ariaLabel={t('library:remove_filter', { filter: chip.text })}
          onclick={() => void remove(index, chip.next)}
        >
          {chip.text}
        </Chip>
      {/each}
    </div>
    <button type="button" class="chosen-filters-clear" onclick={() => void clear()}>
      {t('library:clear')}
    </button>
  </div>
{/if}

<style>
  .chosen-filters {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    margin-top: var(--chosen-filters-pull, 0);
  }

  .chosen-filters-chips {
    display: flex;
    flex: 1;
    gap: 0.5rem;
    min-width: 0;
    padding: 0.125rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .chosen-filters-chips :global(.chip) {
    max-width: 16rem;
  }

  .chosen-filters-clear {
    flex-shrink: 0;
    min-height: 2.75rem;
    padding: 0 0.625rem;
    border: none;
    border-radius: 0.5rem;
    background-color: transparent;
    color: var(--background-text);
    font-size: 0.96875rem;
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  .chosen-filters-clear:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .chosen-filters-clear:hover {
      filter: brightness(1.1);
    }
  }

  @media screen and (orientation: portrait) {
    .chosen-filters-chips {
      flex-wrap: wrap;
      overflow-x: visible;
    }
  }
</style>
