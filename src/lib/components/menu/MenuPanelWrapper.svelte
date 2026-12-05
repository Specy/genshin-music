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
  // while (the Composer playing) keeps its entry, and comes back open. A menu that starts open with
  // its page (VSRG Player, Zen Keyboard, Sheet Visualizer) gets no entry for it, so the first Back
  // leaves the page.
  closesOnBack(
    () => ctx.open,
    () => ctx.setOpen(false),
    { openWithPage: true }
  );
</script>

<div class={['side-menu', isOpen && 'side-menu-open', cls]} {style}>
  {@render children?.()}
</div>
