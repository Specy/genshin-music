<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { getMenuContext } from './menuContext';
  import { closesOnBack } from '../shell/closesOnBack.svelte';

  let {
    children,
    class: cls = '',
    style = '',
  }: {
    children?: Snippet;
    class?: ClassValue;
    style?: string;
  } = $props();

  const ctx = getMenuContext();
  const isOpen = $derived(ctx.open && ctx.visible);

  // Back closes the menu's panel the person opened. Followed by `open` alone: a menu hidden for a
  // while (the Composer playing) keeps its entry, and comes back open.
  closesOnBack(
    () => ctx.open,
    () => ctx.setOpen(false)
  );
</script>

<div class={['side-menu', isOpen && 'side-menu-open', cls]} {style}>
  {@render children?.()}
</div>
