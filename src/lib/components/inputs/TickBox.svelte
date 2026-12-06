<script lang="ts">
  /**
   * A checkbox drawn by the App, in the theme's colours: an outlined square, filled with the accent
   * colour and a tick once checked, or a dash when `indeterminate` (some of what it stands for is
   * ticked). The browser's own checkbox lies over it, invisible, so that the press, the keyboard and
   * what a screen reader says stay the browser's. What it shows is what it is given: it keeps no
   * state of its own.
   */
  import type { ClassValue } from 'svelte/elements';
  import IconCheck from '~icons/fa6-solid/check';
  import IconMinus from '~icons/fa6-solid/minus';

  let {
    checked,
    indeterminate = false,
    disabled = false,
    ariaLabel,
    onchange,
    class: cls = '',
    inputClass = '',
  }: {
    checked: boolean;
    indeterminate?: boolean;
    disabled?: boolean;
    ariaLabel: string;
    onchange: () => void;
    class?: ClassValue;
    inputClass?: ClassValue;
  } = $props();

  // The browser ticks its own box as it is pressed: set back to what this one is given, once the
  // press has been answered, so that the two never differ.
  function changed(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    onchange();
    input.checked = checked;
    input.indeterminate = indeterminate;
  }
</script>

<span
  class={[
    'tick-box',
    (checked || indeterminate) && 'tick-box-on',
    disabled && 'tick-box-disabled',
    cls,
  ]}
>
  <input
    type="checkbox"
    class={inputClass}
    {checked}
    {disabled}
    aria-label={ariaLabel}
    onchange={changed}
    {@attach (el) => {
      el.indeterminate = indeterminate;
    }}
  />
  <span class="tick-box-mark" aria-hidden="true">
    {#if indeterminate}
      <IconMinus />
    {:else if checked}
      <IconCheck />
    {/if}
  </span>
</span>

<style>
  .tick-box {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    border: solid 0.125rem color-mix(in srgb, currentColor 55%, transparent);
    border-radius: 0.3rem;
    transition:
      background-color 0.15s,
      border-color 0.15s;
  }

  .tick-box-on {
    border-color: var(--accent);
    background-color: var(--accent);
    color: var(--accent-text);
  }

  .tick-box-disabled {
    opacity: 0.5;
  }

  /* The browser's box, over the drawn one and a little past it, invisible. */
  .tick-box input {
    position: absolute;
    inset: -0.25rem;
    width: calc(100% + 0.5rem);
    height: calc(100% + 0.5rem);
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .tick-box input:disabled {
    cursor: not-allowed;
  }

  .tick-box:has(input:focus-visible) {
    outline: solid 0.125rem var(--accent);
    outline-offset: 0.125rem;
  }

  .tick-box-mark {
    display: flex;
    font-size: 0.75rem;
    pointer-events: none;
  }
</style>
