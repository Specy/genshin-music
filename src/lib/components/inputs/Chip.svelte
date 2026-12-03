<script lang="ts">
  /**
   * A chip (the interface study, 3.4 and 3.17): a small round toggle on the inner tiles' colour,
   * filled in gold while on, as the Song Library's filters, the Author page and Publish choose
   * with it. With `removable` it is a choice already made, ringed in gold and shown with a cross,
   * that a press takes away.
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
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.5rem;
    box-sizing: border-box;
    max-width: 100%;
    min-height: 2.5rem;
    padding: 0.2rem 0.875rem;
    border: solid 1px color-mix(in srgb, var(--primary-text) 22%, transparent);
    border-radius: 999px;
    background-color: color-mix(in srgb, var(--inner-tile) 90%, transparent);
    color: var(--primary-text);
    font-size: 0.9375rem;
    font-weight: 700;
    line-height: 1.2;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s,
      filter 0.15s;
  }

  /* 2.5rem drawn, a finger's 2.75rem to press: the target reaches over the gap round it. */
  .chip::before {
    content: '';
    position: absolute;
    inset: -0.125rem 0;
  }

  .chip-text {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip-on {
    border-color: var(--icon-color);
    background-color: var(--icon-color);
    color: var(--icon-color-text);
  }

  .chip-removable {
    padding-right: 0.625rem;
    border-color: var(--icon-color);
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
    outline: solid 2px var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .chip:not(:disabled):hover {
      filter: brightness(1.14);
    }
  }
</style>
