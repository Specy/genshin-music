<script lang="ts">
  /**
   * The rail's edge on the panel's side, drawn as one SVG under the rail's items: the line along the
   * edge and the open panel's tab round its item, the line curving round the tab (railEdge.ts says
   * why one drawing). Every tab is drawn, folded into the edge; the open one grows out of it with the
   * panel's timing (`.side-menu`), and switching panels the old one folds back as the new one grows.
   * Until it has measured the rail, the rail's own inset shadow is its edge (App.css `.menu`).
   */
  import { on } from 'svelte/events';
  import { getMenuContext, isTabOpen } from './menuContext';
  import { railEdge, type RailEdgeDrawing } from './railEdge';

  const menu = getMenuContext();
  let drawing: RailEdgeDrawing | null = $state.raw(null);

  /** Measures the rail (the drawing's parent) and draws again when anything that places the edge or
   *  an item changes: the rail's or an item's size, the items themselves, the rail sliding in or out
   *  (its place on the device grid), or the display's scale. */
  function follow(svg: SVGSVGElement) {
    const rail = svg.parentElement;
    if (rail === null) return;
    const draw = () => {
      const style = getComputedStyle(rail);
      const row = style.flexDirection.startsWith('row');
      const box = rail.getBoundingClientRect();
      // Along the rail from its padding box's scrolled start to the end of its last item and its
      // padding: the drawing itself is left out, so it never holds the rail open at its own length.
      let end = 0;
      for (const child of rail.children) {
        if (child === svg) continue;
        const at = child.getBoundingClientRect();
        end = Math.max(
          end,
          row
            ? at.right - box.left - rail.clientLeft + rail.scrollLeft
            : at.bottom - box.top - rail.clientTop + rail.scrollTop
        );
      }
      const padding = Number.parseFloat(row ? style.paddingRight : style.paddingBottom);
      const tabs: { id: string; box: DOMRect }[] = [];
      for (const item of rail.querySelectorAll<HTMLElement>('[data-menu-tab]')) {
        const id = item.dataset.menuTab;
        if (id !== undefined) tabs.push({ id, box: item.getBoundingClientRect() });
      }
      drawing = railEdge({
        frame: svg.getBoundingClientRect(),
        length: Math.max(
          row ? rail.clientWidth : rail.clientHeight,
          end + (Number.isFinite(padding) ? padding : 0)
        ),
        row,
        ratio: window.devicePixelRatio,
        tabs,
      });
    };
    // Observing an element reports its size once, so each (re)observe draws.
    const sizes = new ResizeObserver(draw);
    const observe = () => {
      sizes.disconnect();
      sizes.observe(rail);
      for (const child of rail.children) if (child !== svg) sizes.observe(child);
    };
    const items = new MutationObserver(observe);
    observe();
    items.observe(rail, { childList: true });
    const stopSliding = on(rail, 'transitionend', (event) => {
      if (event.target === rail) draw();
    });
    // A query for the current scale only changes once the scale has: then follow the new one.
    let stopScale = () => {};
    const followScale = () => {
      // `?.` as the App's other queries have it: the test DOM has no matchMedia.
      const scale = globalThis.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`);
      if (scale === undefined) return;
      stopScale = on(scale, 'change', () => {
        stopScale();
        draw();
        followScale();
      });
    };
    followScale();
    return () => {
      sizes.disconnect();
      items.disconnect();
      stopSliding();
      stopScale();
    };
  }
</script>

<svg
  class={['rail-edge', { 'rail-edge-row': drawing?.row, 'rail-edge-drawn': drawing !== null }]}
  style:width={drawing?.row ? `${drawing.length}px` : null}
  style:height={drawing !== null && !drawing.row ? `${drawing.length}px` : null}
  aria-hidden="true"
  focusable="false"
  {@attach follow}
>
  {#if drawing !== null}
    <rect
      class="rail-edge-line"
      x={drawing.edge.x}
      y={drawing.edge.y}
      width={drawing.edge.width}
      height={drawing.edge.height}
    />
    {#each drawing.tabs as tab (tab.id)}
      <g
        class={['rail-edge-tab', { 'rail-edge-tab-open': isTabOpen(menu, tab.id) }]}
        style:transform-origin={drawing.origin}
      >
        <path class="rail-edge-line" d={tab.outline} />
        <path class="rail-edge-fill" d={tab.fill} />
      </g>
    {/each}
  {/if}
</svg>

<style>
  /* Over the rail's padding box, from its scrolled start, so it scrolls with the items; under them
     (z-index -1 in the rail, a stacking context), so the open item's glyph stands on its tab. Its
     length along the rail is set as it measures (follow()). */
  .rail-edge {
    position: absolute;
    top: 0;
    left: 0;
    z-index: -1;
    width: 100%;
    height: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .rail-edge-row {
    width: 0;
    height: 100%;
  }

  .rail-edge-line {
    fill: var(--secondary);
  }

  /* The colour the panel is seen as (App.css `.menu`'s `--menu-tab-fill`). */
  .rail-edge-fill {
    fill: var(--menu-tab-fill);
  }

  /* Folded into the edge, growing out of it at the panel's pace (`.side-menu`). */
  .rail-edge-tab {
    transform-box: view-box;
    transform: scaleX(0);
    opacity: 0;
    transition:
      transform 240ms cubic-bezier(0.3, 0.6, 0.3, 1),
      opacity 240ms cubic-bezier(0.3, 0.6, 0.3, 1);
  }

  .rail-edge-row .rail-edge-tab {
    transform: scaleY(0);
  }

  .rail-edge-tab-open,
  .rail-edge-row .rail-edge-tab-open {
    transform: none;
    opacity: 1;
  }

  @media (prefers-reduced-motion: reduce) {
    .rail-edge-tab,
    .rail-edge-row .rail-edge-tab {
      transform: none;
      transition: opacity 240ms cubic-bezier(0.3, 0.6, 0.3, 1);
    }
  }
</style>
