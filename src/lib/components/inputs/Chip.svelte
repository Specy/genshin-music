<script lang="ts">
  /**
   * A chip (the interface study, 3.4 and 3.17): a small rounded toggle in the primary colour, in
   * the accent while on, the pill shape of MultipleOptionSlider. With `removable` it is a choice
   * already made, shown with a cross, that a press takes away.
   */
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import IconXmark from '~icons/fa6-solid/xmark';

  let {
    on = false,
    removable = false,
    disabled = false,
    onclick,
    ariaLabel,
    title,
    children,
    class: cls = '',
  }: {
    on?: boolean;
    removable?: boolean;
    disabled?: boolean;
    onclick?: (event: MouseEvent) => void;
    ariaLabel?: string;
    /** Said under the pointer, as why a chip cannot be pressed. */
    title?: string;
    children: Snippet;
    class?: ClassValue;
  } = $props();
</script>

<button
  type="button"
  class={['chip', { 'chip-on': on, 'chip-removable': removable }, cls]}
  aria-pressed={removable ? undefined : on}
  aria-label={ariaLabel}
  {title}
  {disabled}
  {onclick}
>
  <span class="chip-text">{@render children()}</span>
  {#if removable}
    <IconXmark class="chip-cross" aria-hidden="true" />
  {/if}
</button>

<style>
  .chip {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.35rem;
    max-width: 100%;
    min-height: 1.9rem;
    padding: 0.2rem 0.75rem;
    border: solid 0.1rem var(--primary-layer-20);
    border-radius: 3rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.9rem;
    line-height: 1.2;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s,
      filter 0.15s;
  }

  .chip-text {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip-on {
    border-color: var(--accent);
    background-color: var(--accent);
    color: var(--accent-text);
  }

  .chip-removable {
    padding-right: 0.55rem;
    border-color: var(--accent);
  }

  .chip :global(.chip-cross) {
    flex-shrink: 0;
    font-size: 0.8rem;
    opacity: 0.85;
  }

  .chip:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .chip:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .chip:not(:disabled):hover {
      filter: brightness(1.1);
    }
  }
</style>
