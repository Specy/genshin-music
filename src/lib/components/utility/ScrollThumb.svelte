<script lang="ts">
  // THE APP'S SCROLL THUMB, for a list that hides the browser's scrollbar (scrollbar-width: none):
  // a select's options (AppSelect) and a "…" menu's rows (FloatingDropdown), so that the two scroll
  // alike (user, 2026-12-09). Drawn over the list's right edge, taking none of its width: where the
  // browser's took width (Windows, Linux), a list that scrolled lost 10px of its words to it. There
  // only while the list scrolls. A pointer convenience: the wheel, a finger and the keys scroll it
  // too. Its rail is the box of what it is placed in (the list's box, which it lies over), and only
  // the thumb takes presses. The list's owner calls update() as it scrolls or changes size.
  let {
    scroller,
    rail = $bindable(),
  }: {
    /** The list it scrolls. */
    scroller: HTMLElement | undefined;
    /** Its rail, for its owner to fade in and out with the list. */
    rail?: HTMLDivElement;
  } = $props();

  /** The thumb's room from the list's top and bottom, and its least height, in pixels. */
  const MARGIN = 4;
  const LEAST = 24;

  let scrollable = $state(false);
  let height = $state(0);
  let offset = $state(0);
  let held = $state(false);

  /** Measures the list again: whether it scrolls, and the thumb's size and place. */
  export function update(): void {
    if (!scroller) return;
    const view = scroller.clientHeight;
    const total = scroller.scrollHeight;
    scrollable = total > view + 1;
    if (!scrollable) return;
    const track = view - 2 * MARGIN;
    height = Math.max(LEAST, Math.round((track * view) / total));
    offset = MARGIN + Math.round(((track - height) * scroller.scrollTop) / (total - view));
  }

  /** Dragging the thumb scrolls the list, as a scrollbar's does. */
  function grab(event: PointerEvent) {
    if (!scroller) return;
    event.preventDefault();
    const thumb = event.currentTarget as HTMLElement;
    thumb.setPointerCapture(event.pointerId);
    held = true;
    const list = scroller;
    const startY = event.clientY;
    const startScroll = list.scrollTop;
    const travel = list.clientHeight - 2 * MARGIN - height;
    const ratio = travel > 0 ? (list.scrollHeight - list.clientHeight) / travel : 0;
    const drag = (move: PointerEvent) => {
      list.scrollTop = startScroll + (move.clientY - startY) * ratio;
    };
    const release = () => {
      held = false;
      thumb.removeEventListener('pointermove', drag);
      thumb.removeEventListener('pointerup', release);
      thumb.removeEventListener('pointercancel', release);
    };
    thumb.addEventListener('pointermove', drag);
    thumb.addEventListener('pointerup', release);
    thumb.addEventListener('pointercancel', release);
  }
</script>

<div bind:this={rail} class="scroll-thumb-rail" aria-hidden="true">
  {#if scrollable}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class={['scroll-thumb', held && 'held']}
      style:height="{height}px"
      style:transform="translateY({offset}px)"
      onpointerdown={grab}
    ></div>
  {/if}
</div>

<style>
  .scroll-thumb-rail {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  /* Plain to see, in the right edge's padding of the rows it lies over. */
  .scroll-thumb {
    position: absolute;
    top: 0;
    right: 2px;
    width: 5px;
    border-radius: 3px;
    background-color: color-mix(in oklab, var(--primary-text) 42%, transparent);
    pointer-events: auto;
    touch-action: none;
    transition: background-color 0.12s;
  }

  .scroll-thumb.held {
    background-color: color-mix(in oklab, var(--primary-text) 65%, transparent);
  }

  @media (hover: hover) {
    .scroll-thumb:hover {
      background-color: color-mix(in oklab, var(--primary-text) 65%, transparent);
    }
  }
</style>
