<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { PITCHES } from '$core/sharedConfig';
  import type { Pitch } from '$lib/games/types';

  // PITCHES stopped being game-data with ADR-0003: it is shared music theory
  // (was byte-identical in both GameDefinitions), so it now lives in
  // $core/sharedConfig — a legitimate shared-constant import for UI code.
  let {
    selected,
    onChange,
    style = '',
    children,
    class: cls = '',
    disabled = false,
  }: {
    selected: Pitch;
    onChange: (pitch: Pitch) => void;
    style?: string;
    children?: Snippet;
    class?: ClassValue;
    disabled?: boolean;
  } = $props();

  function handleChange(e: Event & { currentTarget: EventTarget & HTMLSelectElement }) {
    onChange(e.currentTarget.value as Pitch);
    e.currentTarget.blur();
  }

  // The look, the theme-coloured chevron included, is App.css's `.app-select`.
</script>

<select
  class={['app-select', cls]}
  style="width:100%;{style}"
  onchange={handleChange}
  value={selected}
  {disabled}
>
  {@render children?.()}
  {#each PITCHES as pitch (pitch)}
    <option>{pitch}</option>
  {/each}
</select>

<style>
  /* `children` may inject caller-supplied options through the snippet, which scoped CSS cannot
       see, hence `:global()`. */
  .app-select :global(option:checked) {
    color: var(--accent);
  }
</style>
