<script lang="ts">
  /**
   * THE PLAYHEAD OF A FOLLOWED SHEET (SheetFollow.playheadIn moves it): a thin line in the accent
   * the heard frame is marked in, seen as if under the frames (the owner's pick, 2026-12-09). Its
   * two ends, standing out of the frames above and below (`--sheet-playhead-reach`), always show;
   * its middle, the frame's height, is its own element, which the follow hides while the line
   * crosses a frame with notes, so it shows in the gaps between them and through a rest's bare
   * frame, over a tempo's band too (the owner, 2026-12-09). Drawn over the frames for that, never
   * under them: see sheetFollow.svelte.ts. A pixel wider than the heard frame's border.
   *
   * The host draws it in the positioned box its frames are laid out in, after them, so that it is
   * not counted among them and comes over them: the line is put at that box's top left and moved
   * from there. Hidden until it is moved, and on paper.
   */
  let { element = $bindable() }: { element?: HTMLDivElement } = $props();
</script>

<div class="sheet-playhead" aria-hidden="true" bind:this={element}>
  <div class="sheet-playhead-middle"></div>
</div>

<style>
  .sheet-playhead {
    --sheet-playhead-width: calc(0.18rem + 1px);
    --sheet-playhead-reach: 0.45rem;
    position: absolute;
    top: 0;
    left: calc(var(--sheet-playhead-width) / -2);
    width: var(--sheet-playhead-width);
    background-image:
      linear-gradient(var(--accent), var(--accent)), linear-gradient(var(--accent), var(--accent));
    background-position:
      top left,
      bottom left;
    background-size: 100% var(--sheet-playhead-reach);
    background-repeat: no-repeat;
    border-radius: var(--sheet-playhead-width);
    pointer-events: none;
    visibility: hidden;
  }

  .sheet-playhead-middle {
    position: absolute;
    inset: var(--sheet-playhead-reach) 0;
    background-color: var(--accent);
  }

  @media print {
    .sheet-playhead {
      display: none;
    }
  }
</style>
