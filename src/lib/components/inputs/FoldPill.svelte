<svelte:options css="injected" />

<script lang="ts">
  /**
   * The pill that unfolds a folded panel and folds it again: the Song Library's "Show the whole
   * sheet" (SongSheet) and the theme editor's "Show all colors and backgrounds". Drawn small, to
   * leave the panel its room; the page sets it on the panel's foot, half out of it, over the
   * panel's fade. Its height is `--fold-pill-height` (2rem), which the page also reads to keep
   * room under the panel for the pill's lower half.
   */
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';

  let {
    expanded,
    onclick,
    class: cls = '',
    children,
  }: {
    expanded: boolean;
    onclick: () => void;
    class?: ClassValue;
    children: Snippet;
  } = $props();
</script>

<button class={['fold-pill', cls]} aria-expanded={expanded} {onclick}>
  {@render children()}
</button>

<style>
  /* Pressed a finger's height, past its edges. */
  .fold-pill {
    position: relative;
    height: var(--fold-pill-height, 2rem);
    padding: 0 1rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 28%, transparent);
    border-radius: 999px;
    background-color: var(--floating-bar);
    box-shadow: 0 0.5rem 1rem -0.375rem rgba(0, 0, 0, 0.75);
    color: var(--primary-text);
    font: inherit;
    font-size: 0.875rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
    pointer-events: auto;
  }

  .fold-pill::after {
    content: '';
    position: absolute;
    inset: -0.375rem 0;
  }

  .fold-pill:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .fold-pill:hover {
      filter: brightness(1.15);
    }
  }
</style>
