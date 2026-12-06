<svelte:options css="injected" />

<script lang="ts">
  /**
   * The heading of a section of songs on the Song Library's pages, with "See all ›" on its right
   * when the page gives it somewhere to go (a link) or something to do (a button), and room there
   * for something else of the page's (`aside`). The page's sizes for an h2: smaller inside a panel
   * (`inPanel`) and on a phone, smaller again on a phone held sideways.
   */
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import IconChevronRight from '~icons/lucide/chevron-right';
  import AppLink from '../../AppLink.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    title,
    id,
    level = 2,
    inPanel = false,
    seeAll,
    seeAllLabel,
    aside,
    class: cls = '',
  }: {
    title: string;
    /** The heading's ID, for the list under it to be labelled by; one is made when left out. */
    id?: string;
    level?: 2 | 3;
    /** The smaller size of a heading inside a panel. */
    inPanel?: boolean;
    /** Where "See all" goes, or what it does; no "See all" when left out. */
    seeAll?: { href: string } | { onclick: () => void };
    /** Its words, when not "See all". */
    seeAllLabel?: string;
    /** Something else of the page's on the right, such as a button. */
    aside?: Snippet;
    class?: ClassValue;
  } = $props();

  const uid = $props.id();
  const headingId = $derived(id ?? `${uid}-heading`);
  const label = $derived(seeAllLabel ?? t('library:see_all'));
</script>

<div class={['section-heading', { 'section-heading-panel': inPanel }, cls]}>
  <svelte:element this={`h${level}`} id={headingId} class="section-heading-title">
    {title}
  </svelte:element>
  {#if aside !== undefined || seeAll !== undefined}
    <div class="section-heading-aside">
      {@render aside?.()}
      {#if seeAll !== undefined && 'href' in seeAll}
        <AppLink class="section-heading-more" href={seeAll.href} aria-describedby={headingId}>
          {label}<IconChevronRight aria-hidden="true" />
        </AppLink>
      {:else if seeAll !== undefined}
        <button
          type="button"
          class="section-heading-more"
          aria-describedby={headingId}
          onclick={seeAll.onclick}
        >
          {label}<IconChevronRight aria-hidden="true" />
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .section-heading {
    --section-heading-size: 1.625rem;
    --section-heading-more: 0.96875rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-width: 0;
  }

  .section-heading-panel {
    --section-heading-size: 1.375rem;
  }

  @media only screen and (max-width: 920px) and (orientation: portrait) {
    .section-heading:not(.section-heading-panel) {
      --section-heading-size: 1.25rem;
      --section-heading-more: 0.90625rem;
    }
  }

  @media only screen and (max-width: 920px) and (orientation: landscape) {
    .section-heading:not(.section-heading-panel) {
      --section-heading-size: 1.0625rem;
      --section-heading-more: 0.84375rem;
    }
  }

  .section-heading-title {
    min-width: 0;
    margin: 0;
    font-size: var(--section-heading-size);
    font-weight: 700;
    line-height: 1.2;
  }

  .section-heading-aside {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.5rem;
  }

  /* As small as the words, but a finger's height: the target reaches past the text. */
  .section-heading-aside :global(.section-heading-more) {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 2.75rem;
    margin: -0.5rem 0;
    padding: 0 0.25rem;
    border: none;
    border-radius: 0.375rem;
    background: none;
    color: var(--icon-color);
    font: inherit;
    font-size: var(--section-heading-more);
    font-weight: 700;
    text-decoration: none;
    white-space: nowrap;
    cursor: pointer;
  }

  .section-heading-aside :global(.section-heading-more:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .section-heading-aside :global(.section-heading-more:hover) {
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
  }
</style>
