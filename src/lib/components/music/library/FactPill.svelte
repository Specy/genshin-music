<svelte:options css="injected" />

<script lang="ts">
  /**
   * One fact of a Published Song on its page (the interface study, 3.5 and 3.17): a small, quiet
   * pill of one shape for each, read-only: kind, Complexity, length, instruments and the other
   * game's mark. Square-cornered and filled, with no outline, so that it is not taken for the
   * categories' outlined links beside it.
   */
  import type { Snippet } from 'svelte';

  let { children, accent = false }: { children: Snippet; accent?: boolean } = $props();
</script>

<span class={['fact-pill', { 'fact-pill-accent': accent }]}>{@render children()}</span>

<style>
  .fact-pill {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.35rem;
    max-width: 100%;
    min-height: 1.5rem;
    padding: 0.1rem 0.55rem;
    border-radius: 0.3rem;
    background-color: var(--primary-darken-10);
    color: var(--primary-text);
    font-size: 0.82rem;
    line-height: 1.2;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fact-pill-accent {
    background-color: var(--secondary);
    color: var(--secondary-text);
  }
</style>
