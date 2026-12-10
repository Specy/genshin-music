<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { blurEvent } from '$core/utils/Utilities';
  import { getMenuContext, isTabOpen } from './menuContext';

  let {
    class: cls = '',
    style = '',
    onclick,
    children,
    ariaLabel,
    id,
  }: {
    class?: ClassValue;
    style?: string;
    onclick?: () => void;
    children?: Snippet;
    ariaLabel: string;
    id: string;
  } = $props();

  const ctx = getMenuContext();
  const isActive = $derived(isTabOpen(ctx, id));

  /** How long the tab takes to fold back into the rail's edge (RailEdge's `.rail-edge-tab`). */
  const TAB_FOLD_MS = 240;
  /** How long the plate then takes to come back (App.css `.menu-item`'s transition). */
  const PLATE_MS = 300;
  /**
   * The tab is folding back under the item: its panel closed, or another tab was chosen. Until it
   * has folded, the plate stays off (App.css `.menu-item-folding`), so it does not come back over
   * the shrinking tab; the glyph's colour goes back meanwhile (user, 2026-12-10). Set before the DOM
   * is updated ($effect.pre), so the class comes in the same update that takes `menu-item-active`
   * off: a class set a frame late would find the plate's transition already running.
   */
  let folding = $state(false);
  let wasActive = false;
  $effect.pre(() => {
    const active = isActive;
    const closed = wasActive && !active;
    wasActive = active;
    folding = closed;
    if (!closed) return;
    const done = setTimeout(() => (folding = false), TAB_FOLD_MS + PLATE_MS);
    return () => clearTimeout(done);
  });

  function handleClick(e: MouseEvent) {
    blurEvent(e);
    onclick?.();
    // `isActive` MUST be sampled before setCurrent(id) runs: it's a live
    // $derived over ctx.current, so reading it AFTER setCurrent(id) would
    // always yield true for the item just clicked, making
    // setOpen(!isActive) close the menu on every click instead of
    // switching tabs.
    const wasActive = isActive;
    ctx.setCurrent(id);
    ctx.setOpen(!wasActive);
  }
</script>

<!-- `data-menu-tab`: the rail's edge drawing (RailEdge) finds the items it draws a tab round by it. -->
<button
  class={['menu-item', isActive && 'menu-item-active', folding && 'menu-item-folding', cls]}
  data-menu-tab={id}
  {style}
  aria-label={ariaLabel}
  onclick={handleClick}
>
  {@render children?.()}
</button>
