<svelte:options css="injected" />

<script lang="ts">
  /**
   * One fact of a Published Song, read-only: a small filled tile in the inner tiles' colour, square
   * cornered, for its kind, Complexity, length and instruments (a song's page, Publish); `accent`
   * in the secondary colour, for the other game's mark. `outlined` is the other shape, a round
   * pill ringed in the secondary colour with its icon in gold, for a category; given `href` it is
   * a link there, whose target reaches past the small pill to a finger's height. Words that may
   * not fit go in a `.fact-pill-text` span, which ends them in "…" (the pill is a flex box, whose
   * bare text cannot), the whole of them given as `title`.
   */
  import type { Snippet } from 'svelte';
  import AppLink from '../../AppLink.svelte';

  let {
    children,
    accent = false,
    outlined = false,
    href,
    title,
  }: {
    children: Snippet;
    accent?: boolean;
    /** A category's round, outlined pill. */
    outlined?: boolean;
    /** Makes the pill a link. */
    href?: string;
    /** The whole of words cut short in a `.fact-pill-text`, shown on hover. */
    title?: string;
  } = $props();
</script>

{#snippet pill()}
  <span
    class={[
      'fact-pill',
      {
        'fact-pill-accent': accent,
        'fact-pill-outlined': outlined,
        'fact-pill-link': href !== undefined,
      },
    ]}
    {title}>{@render children()}</span
  >
{/snippet}

{#if href !== undefined}
  <AppLink class="fact-pill-anchor" {href}>{@render pill()}</AppLink>
{:else}
  {@render pill()}
{/if}

<style>
  .fact-pill {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.4375rem;
    box-sizing: border-box;
    max-width: 100%;
    min-height: 2rem;
    padding: 0.1rem 0.75rem;
    border-radius: 0.5rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-size: 0.9375rem;
    font-weight: 600;
    font-variant-numeric: lining-nums tabular-nums;
    line-height: 1.2;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The words of a pill that may be cut short (the instruments): one line, ending in "…", the
     same as the library's rows and the Publish page's song picker cut theirs. */
  .fact-pill :global(.fact-pill-text) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fact-pill :global(svg) {
    flex-shrink: 0;
  }

  .fact-pill-accent {
    background-color: var(--secondary);
    color: var(--secondary-text);
  }

  .fact-pill-outlined {
    gap: 0.3125rem;
    min-height: 1.75rem;
    padding: 0 0.625rem;
    border: 1px solid var(--secondary);
    border-radius: 999px;
    background-color: color-mix(in srgb, var(--inner-tile) 85%, transparent);
    font-size: 0.84375rem;
    font-weight: 700;
  }

  .fact-pill-outlined :global(svg) {
    flex-shrink: 0;
    color: var(--icon-color);
  }

  /* A link's pill is small; its target is a finger's height, reaching over the space round it. */
  .fact-pill-link {
    position: relative;
    overflow: visible;
  }

  .fact-pill-link::before {
    content: '';
    position: absolute;
    inset: -0.5rem -0.125rem;
  }

  :global(.fact-pill-anchor) {
    display: inline-flex;
    max-width: 100%;
    border-radius: 999px;
    color: inherit;
    text-decoration: none;
  }

  :global(.fact-pill-anchor:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    :global(.fact-pill-anchor:hover) > .fact-pill {
      filter: brightness(1.14);
    }
  }
</style>
