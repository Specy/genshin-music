<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import AppButton from '../inputs/AppButton.svelte';

  let {
    children,
    onclick,
    style = '',
    disabled = false,
    class: cls,
  }: {
    children: Snippet;
    onclick?: () => void;
    style?: string;
    disabled?: boolean;
    class?: ClassValue;
  } = $props();
</script>

<AppButton
  ariaLabel="Floating Dropdown Button"
  class={['row', 'row-centered', cls]}
  style="padding:0.4rem;min-width:unset;{style}"
  {onclick}
  {disabled}
>
  {@render children()}
</AppButton>
