<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { JoinedShape, ShapeShade } from './joinedShape';

  // A button and its open panel drawn as one shape (./joinedShape.ts): its glass, the panel's
  // shadow, its outline, and over them a copy of the button's face where the button is. Placed in
  // the panel's top layer, reaching out of the panel's box over the button; it takes no presses,
  // which go to the button under it. Its colours are its panel's: `--shape-bg` and `--shape-blur`
  // (its surface), `--shape-edge` (its outline) and `--shape-shadow` (the panel's box-shadow).
  let {
    shape,
    face,
    faceFrom = '',
    shade = null,
  }: {
    shape: JoinedShape;
    /** The button's face as it is while open (its icon or words), filling the button's box. */
    face?: Snippet;
    /** The colour the button's face had before it opened: the copy's fades from it. */
    faceFrom?: string;
    /** What the header it is cut off under (its `cut`) draws below its edge, drawn over it there. */
    shade?: ShapeShade | null;
  } = $props();

  let faceBox = $state<HTMLDivElement>();

  // CUT OFF above a line (the shape's `cut`: a sticky header its button has scrolled under), each
  // of its parts on its own: anything clipped round the glass would cut its blur off from the page,
  // and a mask on it is not drawn where it blurs, so the glass's box starts at the line (glassTop);
  // its edge and its face are clipped; the shadow's clip leaves it out already. Sideways and below,
  // the clips reach well past the parts.
  const clipFrom = (top: number) =>
    shape.cut === null ? undefined : `inset(${Math.max(0, shape.cut - top)}px -64px -64px -64px)`;

  // The face's colour changes softly as it opens, as the button's own does where it is drawn.
  $effect(() => {
    const drawn = faceBox?.firstElementChild;
    if (!(drawn instanceof HTMLElement) || !faceFrom || typeof drawn.animate !== 'function') return;
    const to = getComputedStyle(drawn).color;
    if (to !== faceFrom) {
      drawn.animate([{ color: faceFrom }, { color: to }], { duration: 130, easing: 'ease' });
    }
  });
</script>

<div
  class="joined-shape"
  aria-hidden="true"
  style:left="{shape.box.left}px"
  style:top="{shape.box.top}px"
  style:width="{shape.box.width}px"
  style:height="{shape.box.height}px"
>
  <div
    class="joined-shape-glass"
    style:top="{shape.glassTop}px"
    style:clip-path="path('{shape.clip}')"
  ></div>
  <div
    class="joined-shape-shadow"
    style:left="{shape.panel.left}px"
    style:top="{shape.panel.top}px"
    style:width="{shape.panel.width}px"
    style:height="{shape.panel.height}px"
    style:border-radius={shape.panel.radius}
    style:clip-path="path(evenodd, '{shape.panel.clip}')"
  ></div>
  <svg
    class="joined-shape-edge"
    width={shape.box.width}
    height={shape.box.height}
    viewBox="0 0 {shape.box.width} {shape.box.height}"
    style:clip-path={clipFrom(0)}
  >
    <path d={shape.edge} style:stroke-width="{shape.strokeWidth}px" />
  </svg>
  {#if face}
    <div
      bind:this={faceBox}
      class="joined-shape-face"
      inert
      style:left="{shape.face.left}px"
      style:top="{shape.face.top}px"
      style:width="{shape.face.width}px"
      style:height="{shape.face.height}px"
      style:clip-path={clipFrom(shape.face.top)}
    >
      {@render face()}
    </div>
  {/if}
  {#if shade !== null && shape.cut !== null}
    <!-- Over everything of its panel, its rows too, where it is cut off: the header's fade, from the
         cut down, inside the shape (the glass's box and clip). -->
    <div
      class="joined-shape-shade"
      style:top="{shape.glassTop}px"
      style:clip-path="path('{shape.clip}')"
      style:background-image={shade.image}
      style:background-size="100% {shade.height}px"
      style:opacity={shade.opacity}
    ></div>
  {/if}
</div>

<style>
  .joined-shape {
    position: absolute;
    pointer-events: none;
  }

  /* Its surface, reaching GLASS_REACH past the shape each side and clipped back to it. Nothing it is
     inside fades, moves or is clipped: any of those would cut its blur off from the page. */
  .joined-shape-glass {
    position: absolute;
    inset: -24px;
    background-color: var(--shape-bg);
    -webkit-backdrop-filter: var(--shape-blur);
    backdrop-filter: var(--shape-blur);
  }

  /* The panel's shadow, the box-shadow it had of its own: drawn only outside the panel's box, and
     clipped off the rest of the shape (its panel's clip), on which it fell where the panel is above
     its button. The neck and the button cast none of their own. */
  .joined-shape-shadow {
    position: absolute;
    box-shadow: var(--shape-shadow);
  }

  .joined-shape-edge {
    position: absolute;
    left: 0;
    top: 0;
    overflow: visible;
  }

  .joined-shape-edge path {
    fill: none;
    stroke: var(--shape-edge);
  }

  /* Above the panel's rows (which are positioned, and later in it), and a list's held headings. */
  .joined-shape-shade {
    position: absolute;
    inset: -24px;
    z-index: 2;
    background-repeat: no-repeat;
    pointer-events: none;
  }

  .joined-shape-face {
    position: absolute;
    display: flex;
  }
</style>
