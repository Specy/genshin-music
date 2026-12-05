<script lang="ts">
  import type { Snippet } from 'svelte';

  // No `className` prop: old declared one but never used it - dropped
  // rather than porting a dead, unused prop.
  let {
    onchange,
    value,
    children,
    style = '',
    disabled = false,
  }: {
    onchange: (e: Event & { currentTarget: EventTarget & HTMLSelectElement }) => void;
    value: string | number | string[] | undefined;
    children?: Snippet;
    style?: string;
    disabled?: boolean;
  } = $props();

  function handleChange(e: Event & { currentTarget: EventTarget & HTMLSelectElement }) {
    onchange(e);
    e.currentTarget.blur();
  }
</script>

<select onchange={handleChange} {value} {disabled} class="app-select" {style}>
  {@render children?.()}
</select>

<style>
  /* The look is App.css's `.app-select`, shared with every other select in the App. */
  /* :global() because the <option> elements come from the caller via
       {@render children()}, not from this component's own template - Svelte's
       scoped-CSS pruning can't see them and would otherwise drop this rule as
       an "unused selector". */
  .app-select :global(option:checked) {
    color: var(--accent);
  }
</style>
