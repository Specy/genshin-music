<script lang="ts">
  import type { Snippet } from 'svelte';
  import IconButton from './inputs/IconButton.svelte';
  import { t } from '$i18n/binding.svelte';

  // This is a separate, small, non-generic component (rather than living in
  // SongMenu.svelte) because a generics-attributed component combined with
  // a style block trips a svelte-check tooling bug once a comment in that
  // file also spells out a literal script or style tag name in brackets -
  // see SongMenu.svelte's own top comment. Keep this file's comments free
  // of bracketed tag names too (worded around it on purpose right here).
  let {
    value,
    onInput,
    backgroundColor,
    textColor,
    filters,
  }: {
    value: string;
    onInput: (value: string) => void;
    backgroundColor: string;
    textColor: string;
    //the Songs panel's Filters button, at the end of the field after its clear button, so that the
    //list shows what matches the text and the filters at once
    filters?: Snippet;
  } = $props();
</script>

{#snippet searchIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 512 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M505 442.7L405.3 343c-4.5-4.5-10.6-7-17-7H372c27.6-35.3 44-79.7 44-128C416 93.1 322.9 0 208 0S0 93.1 0 208s93.1 208 208 208c48.3 0 92.7-16.4 128-44v16.3c0 6.4 2.5 12.5 7 17l99.7 99.7c9.4 9.4 24.6 9.4 33.9 0l28.3-28.3c9.4-9.4 9.4-24.6.1-34zM208 336c-70.7 0-128-57.2-128-128 0-70.7 57.2-128 128-128 70.7 0 128 57.2 128 128 0 70.7-57.2 128-128 128z"
    /></svg
  >
{/snippet}

{#snippet timesIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 352 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M242.72 256l100.07-100.07c12.28-12.28 12.28-32.19 0-44.48l-22.24-22.24c-12.28-12.28-32.19-12.28-44.48 0L176 189.28 75.93 89.21c-12.28-12.28-32.19-12.28-44.48 0L9.21 111.45c-12.28 12.28-12.28 32.19 0 44.48L109.28 256 9.21 356.07c-12.28 12.28-12.28 32.19 0 44.48l22.24 22.24c12.28 12.28 32.2 12.28 44.48 0L176 322.72l100.07 100.07c12.28 12.28 32.2 12.28 44.48 0l22.24-22.24c12.28-12.28 12.28-32.19 0-44.48L242.72 256z"
    /></svg
  >
{/snippet}

<div
  class={['search', value !== '' && 'search-active']}
  style="background-color:{backgroundColor};color:{textColor}"
>
  <input
    type="text"
    placeholder={t('common:search')}
    {value}
    oninput={(e) => onInput(e.currentTarget.value)}
    style="color:{textColor}"
  />
  <IconButton
    size="1.5rem"
    ariaLabel={value === '' ? 'Search' : 'Clear search'}
    variant="transparent"
    style="color:inherit"
    onclick={() => onInput('')}
  >
    {#if value === ''}
      {@render searchIcon()}
    {:else}
      {@render timesIcon()}
    {/if}
  </IconButton>
  {@render filters?.()}
</div>

<style>
  /* Scoped here, not global App.css: unlike the folder/song-row classes,
       this component's CSS was never pulled into the global stylesheet.

     The panel's well (SongMenu passes --menu-well), as tall as the buttons beside it, taking the
     row's free width. With text in it, an accent ring says the list is filtered by it. The Filters
     button, when there is one, ends it flush behind a divider in the well's deeper tone. */
  .search {
    flex: 1 1 9rem;
    min-width: 0;
    box-sizing: border-box;
    height: 1.875rem;
    border-radius: var(--control-radius);
    display: flex;
    flex-direction: row;
    gap: 0.25rem;
    align-items: center;
    padding-right: 0.25rem;
    outline: solid 2px transparent;
    outline-offset: -2px;
    /* edged in the colour of the line that parts it from its Filters button */
    border: 1px solid var(--menu-well-line);
  }

  .search-active {
    outline-color: var(--accent);
  }

  .search:has(:global(.song-filters-at)) {
    padding-right: 0;
  }

  .search :global(.song-filters-at) {
    border-left-color: var(--menu-well-line);
  }

  .search :global(.song-filters-button) {
    min-width: 1.875rem;
    padding: 0 0.5rem;
    /* the field's corners, inside its 1px border */
    border-radius: 0 calc(var(--control-radius) - 1px) calc(var(--control-radius) - 1px) 0;
  }

  .search input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 0 0 0.625rem;
    border: none;
    background-color: transparent;
    outline: none;
  }
</style>
