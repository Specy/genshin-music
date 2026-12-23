<script lang="ts" generics="T extends string">
  import type { Snippet } from 'svelte';
  import { getMenuContext } from './menuContext';

  let {
    title,
    children,
    id,
  }: {
    title?: string;
    children?: Snippet;
    id: T;
  } = $props();

  const ctx = getMenuContext<T>();
  const isVisible = $derived(ctx.current === id);

  let panel: HTMLDivElement | undefined = $state();

  // A tab chosen in a menu that stands open slides in from the left as it shows. One the menu
  // opens on does not: the menu's own opening (the grow in App.css, `.side-menu`) shows it, and a
  // CSS animation here would take its fade over. So the slide runs from here, on a switch alone.
  let shownBefore = false;
  let menuOpenBefore = false;
  $effect(() => {
    const shown = isVisible;
    const menuOpen = ctx.open && ctx.visible;
    if (shown && !shownBefore && menuOpenBefore) slideIn();
    shownBefore = shown;
    menuOpenBefore = menuOpen;
  });

  // The slide alone: its fade is App.css's (`.side-menu-open > *`), which every tab shown in the
  // menu gets. Literal px keyframes, which the compositor runs as written (a var() it would not).
  function slideIn() {
    if (!panel?.animate) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    panel.animate([{ transform: 'translateX(-8px)' }, { transform: 'none' }], {
      duration: 300,
      easing: 'ease',
    });
  }
</script>

<div bind:this={panel} class={['menu-panel', isVisible && 'menu-panel-visible']}>
  {#if title}
    <div class="menu-title">{title}</div>
  {/if}
  <div class="panel-content-wrapper">
    {@render children?.()}
  </div>
</div>
