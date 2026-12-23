<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { getMenuContext } from './menuContext';
  import { closesOnBack, type SurfaceName } from '../shell/closesOnBack.svelte';
  import { tabChosen } from '$lib/telemetry/surfaces';

  let {
    children,
    class: cls = '',
    style = '',
    surface,
  }: {
    children?: Snippet;
    class?: ClassValue;
    style?: string;
    /**
     * The menu's name in the counts of what opens over the pages (closesOnBack), read once, such as
     * `player.menu`; each panel shown in it is counted as its tab (`player.menu.songs`).
     */
    surface: SurfaceName;
  } = $props();

  const ctx = getMenuContext();
  const isOpen = $derived(ctx.open && ctx.visible);

  // Back closes the menu's panel the person opened. Followed by `open` alone: a menu hidden for a
  // while (the Composer playing) keeps its entry, and comes back open. A menu that starts open with
  // its page (VSRG Player, Zen Keyboard, Sheet Visualizer) gets no entry for it, so the first Back
  // leaves the page. Escape closes it too, one that started open included, but not while it is
  // hidden: the key then goes to what is under it, or to the page.
  const name = untrack(() => surface);
  closesOnBack(
    name,
    () => ctx.open,
    () => ctx.setOpen(false),
    { openWithPage: true, hidden: () => !ctx.visible }
  );

  // The panel the menu shows is counted as the tab chosen in it: once as the menu opens on it, and
  // again each time the person switches to another while it is open. The panel of a menu that
  // starts open with its page is the page's, as the opening is (openWithPage): not counted.
  let tabCounted: string | null = null;
  let tabStarting = true;
  $effect(() => {
    const open = ctx.open;
    const tab = ctx.current;
    untrack(() => {
      const first = tabStarting;
      tabStarting = false;
      if (!open) {
        tabCounted = null;
        return;
      }
      if (tab === '' || tab === tabCounted) return;
      tabCounted = tab;
      if (!first) tabChosen(name, tab);
    });
  });
</script>

<div class={['side-menu', isOpen && 'side-menu-open', cls]} {style}>
  {@render children?.()}
</div>
