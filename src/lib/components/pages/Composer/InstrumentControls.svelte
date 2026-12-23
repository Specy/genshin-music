<script lang="ts">
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { Pitch } from '$lib/games/types';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { InstrumentData } from '$core/Songs/SongClasses';
  import { drawnTrackColor } from '$core/Songs/trackColor';
  import { t, tInstrument } from '$i18n/binding.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import { instrumentIcon, instrumentIconStyle } from '$cmp/inputs/InstrumentSelect.svelte';
  import InstrumentSettingsPopup from './InstrumentSettingsPopup.svelte';
  import {
    LAYER_DRAG_EDGE_ARM_PX,
    LAYER_DRAG_HOLD_MS,
    LAYER_DRAG_MOUSE_START_PX,
    LAYER_DRAG_TOUCH_SLOP_PX,
    layerDragEdgeSpeed,
    layerDropMoves,
    layerDropSlot,
    layerDropTarget,
    type LayerRowBox,
  } from './layerDrag';

  let {
    instruments,
    selected,
    usedLayers,
    highlightedLayers = [],
    onLayerSelect,
    onInstrumentChange,
    onInstrumentDelete,
    onInstrumentAdd,
    onMoveLayer,
    onMerge,
    onEditGroupStart,
    onEditGroupEnd,
    onSettingsOpenChange,
    songPitch,
    songReverb,
    songLocked = false,
  }: {
    instruments: InstrumentData[];
    /** The song's Basepoint, which the settings popup names on its "use song pitch" option. */
    songPitch: Pitch;
    /** The song's reverb, which the settings popup names on its "use song reverb" option. */
    songReverb: boolean;
    selected: number;
    usedLayers: ReadonlySet<number>;
    /**
     * Layers framed as linked to something outside the list: those whose track has its settings
     * open in the MIDI importer. A frame only: nothing is selected.
     */
    highlightedLayers?: readonly number[];
    onLayerSelect: (index: number) => void;
    onInstrumentChange: (instrument: InstrumentData, index: number) => void;
    onInstrumentDelete: (index: number) => void;
    onInstrumentAdd: () => void;
    /**
     * Move the layer at `from` to `to`: a row carried to another place in the list (`drag`), or
     * the settings popup's up/down arrows (`button`). The composer keeps the selection on the
     * same track.
     */
    onMoveLayer: (from: number, to: number, via: 'drag' | 'button') => void;
    onMerge: (direction: 1 | -1) => void;
    /**
     * Forwarded straight to the settings popup, whose continuous inputs (the volume drag, the
     * alias field) emit one `onInstrumentChange` per tick — see its own group bookkeeping.
     */
    onEditGroupStart?: () => void;
    onEditGroupEnd?: () => void;
    songLocked?: boolean;
    /**
     * Whether the layer settings popup is up, which is the same thing as whether it is taking
     * outside clicks as dismissals — its clickOutside is `active: true` for as long as it is
     * mounted, so being open IS the predicate. Reported for the composer's edit guard, the way
     * ComposerMenu reports its own (see Composer.svelte's `overlayDismissesClicks`).
     */
    onSettingsOpenChange?: (open: boolean) => void;
  } = $props();

  /**
   * Where a layer row shows its instrument's icon. `behind` is the default (user decision
   * 2026-12-10); `marks` is kept as the other look:
   * - `behind`: large and dimmed behind the name, on every row, the selected one too (except on
   *   narrow screens, where the selected row has no room for it).
   * - `marks`: 16px in the line of marks along the row's top, the name moved under it; not on the
   *   selected row, whose instrument is already the one picked.
   */
  const LAYER_ICON_PLACEMENT = 'behind' as 'marks' | 'behind';

  let isEditing = $state(false);

  //REPORTED FROM THE STATE ITSELF and not from the writes that move it: the popup is opened by the
  //row's settings button and closed from four places (the close button, click-outside, and the
  //delete/merge paths that dismiss it once the layer they were showing is gone), so notifying at
  //each write is a list the next new call site silently drops off.
  $effect(() => {
    onSettingsOpenChange?.(isEditing);
  });

  // Drives the dim cue below: while it holds, every row that is NOT soloed is silent, so the
  // panel says so. It is the same predicate isTrackAudible derives from — read here rather than
  // imported because the cue is about the solo SET, not about any one track's audibility (a
  // muted track is already marked by its own icon).
  const hasSolo = $derived(instruments.some((ins) => ins.solo));

  /**
   * The colour of a row's Note icon mark: its track's drawn Track Colour, colour 1 included, so
   * the list is the key to the canvas's colours (ADR-0031). The mark alone takes it; the rest of
   * the row keeps its passive grey. The fallback is for a first-paint theme copy saved before the
   * palette.
   */
  function trackMarkColor(color: number): string {
    return `var(--track-color-${drawnTrackColor(color)}, var(--composer-secondary-layer))`;
  }

  function setNotEditing() {
    isEditing = false;
  }

  /**
   * Set for the one update that a dropped row causes. The rows are keyed by name and index, so a
   * move that changes the selected layer's index hands the selected flag to another row element
   * (updated in place or remounted), and that element scrolls itself into view. After a drop that
   * is a jump AWAY from where the row was just put down, toward a selected row the drag may have
   * scrolled far out of sight. The settings' up/down arrows keep the scroll: the row they move is
   * the selected one.
   */
  let keepScrollOnce = false;

  // Scrolls the row into view when it becomes selected, including on first mount if it's
  // already selected.
  function scrollIntoViewOnSelect(node: HTMLElement, isSelected: boolean) {
    function run(selected: boolean) {
      if (selected && !keepScrollOnce) node.scrollIntoView({ behavior: 'auto', block: 'nearest' });
    }
    run(isSelected);
    return {
      update: run,
    };
  }

  // The same for a row as it becomes framed: a frame on a row scrolled out of sight says nothing.
  // The drop's keepScrollOnce is not this one's business - a drop moves no frame.
  function scrollIntoViewOnHighlight(node: HTMLElement, isHighlighted: boolean) {
    function run(highlighted: boolean) {
      if (highlighted) node.scrollIntoView({ behavior: 'auto', block: 'nearest' });
    }
    run(isHighlighted);
    return {
      update: run,
    };
  }

  // ---- DRAG TO REORDER ------------------------------------------------------------------------
  // A row lifts when a mouse presses it and moves a few px, or when a finger rests on it for a
  // moment - so a swipe still scrolls the list and a tap still selects. The lifted row follows the
  // pointer, a line marks the gap it would drop into, and nothing else in the list moves (rows in
  // this panel never animate, see the style block). Near the list's top or bottom edge the list
  // scrolls by itself. The arithmetic of all of it is layerDrag.ts's; this is the DOM side.

  /** A press that may yet become a drag. Nothing renders from it, so it is not state. */
  interface PendingPress {
    index: number;
    pointerId: number;
    isMouse: boolean;
    startX: number;
    startY: number;
    lastY: number;
    timer: ReturnType<typeof setTimeout> | null;
  }

  /**
   * The row being carried. Raw state, replaced whole on every move: `roster` is compared by
   * identity against the `instruments` prop, and a deep proxy would never equal it.
   */
  interface CarriedRow {
    from: number;
    pointerId: number;
    /** The pointer's y where the press began, and where it is now (client px). */
    startY: number;
    pointerY: number;
    /** The list's scroll when the row lifted: the row rides the list's own scrolling. */
    startScrollTop: number;
    /** How far the row is drawn from its own place, in px (see measureCarry for its bounds). */
    offset: number;
    /** Whether the pointer has travelled far enough since the lift for the edges to scroll. */
    edgesArmed: boolean;
    liftY: number;
    /** The gap a drop would land in, and where its line is drawn; null where a drop moves nothing. */
    slot: number | null;
    lineTop: number | null;
    roster: readonly InstrumentData[];
  }

  let carried = $state.raw<CarriedRow | null>(null);
  let pendingPress: PendingPress | null = null;
  let list: HTMLElement | null = null;
  let creepFrame = 0;
  let creepLast = 0;
  let creepCarry = 0;

  /**
   * THE CARRY AS THE LIST DRAWS IT. A roster that changes under a carried row - an undo shortcut,
   * a MIDI shortcut - or the song being locked makes the index it was lifted from name another
   * layer, so from then on the row is drawn back in place, the edges stop scrolling, and the
   * release drops nothing (drop() checks the same two things).
   */
  const activeCarry = $derived(
    carried && carried.roster === instruments && !songLocked ? carried : null
  );

  const liftedOffset = $derived(activeCarry?.offset ?? 0);

  function rowsOf(node: HTMLElement): HTMLElement[] {
    return Array.from(node.querySelectorAll<HTMLElement>(':scope > .instrument-button'));
  }

  /**
   * Re-reads where the gap under the pointer is, and where the carried row is drawn. Rows are
   * measured by their LAYOUT box (offsetTop, relative to the list), which the lifted row's
   * transform does not move, and the pointer is brought into the same space through the list's
   * scroll.
   *
   * THE CARRIED ROW IS HELD INSIDE THE VISIBLE PART OF THE LIST. A transformed box still counts
   * toward its scroll container's scrollable height, so a row drawn past the last one would
   * lengthen the list it is carried in: the edge creep then scrolls into the room the row itself
   * made, further every frame, and the list snaps back when the row drops.
   */
  function measureCarry() {
    if (!carried || !list) return;
    const rows: LayerRowBox[] = rowsOf(list).map((row) => ({
      top: row.offsetTop,
      bottom: row.offsetTop + row.offsetHeight,
    }));
    const own = rows[carried.from];
    if (!own) return;
    const scrollTop = list.scrollTop;
    const box = list.getBoundingClientRect();
    const y = carried.pointerY - box.top - list.clientTop + scrollTop;
    const slot = layerDropSlot(rows, y);
    const moves = slot !== null && rows.length > 0 && layerDropMoves(carried.from, slot);
    const wanted =
      own.top + carried.pointerY - carried.startY + (scrollTop - carried.startScrollTop);
    const highest = scrollTop;
    const lowest = Math.max(highest, scrollTop + list.clientHeight - (own.bottom - own.top));
    carried = {
      ...carried,
      offset: Math.min(Math.max(wanted, highest), lowest) - own.top,
      slot: moves ? slot : null,
      lineTop: moves ? (slot < rows.length ? rows[slot].top : rows[rows.length - 1].bottom) : null,
    };
  }

  function clearPendingPress() {
    if (pendingPress?.timer) clearTimeout(pendingPress.timer);
    pendingPress = null;
  }

  function lift(press: PendingPress, pointerY: number) {
    clearPendingPress();
    if (!list || songLocked || instruments.length < 2) return;
    carried = {
      from: press.index,
      pointerId: press.pointerId,
      startY: press.startY,
      pointerY,
      startScrollTop: list.scrollTop,
      offset: 0,
      edgesArmed: false,
      liftY: pointerY,
      slot: null,
      lineTop: null,
      roster: instruments,
    };
    measureCarry();
    creepLast = performance.now();
    creepCarry = 0;
    creepFrame = requestAnimationFrame(creep);
  }

  function endCarry() {
    carried = null;
    if (creepFrame) cancelAnimationFrame(creepFrame);
    creepFrame = 0;
  }

  function drop() {
    const done = carried;
    endCarry();
    // the press that ends a carry is never also a click on the row it was released over
    swallowNextClick();
    if (!done || done.slot === null) return;
    if (songLocked || done.roster !== instruments) return;
    keepScrollOnce = true;
    onMoveLayer(done.from, layerDropTarget(done.from, done.slot), 'drag');
    tick().then(() => (keepScrollOnce = false));
  }

  /**
   * Eats the click a release can still produce (a mouse released over the row it pressed, a
   * finger that lifted a row and let go without moving), so a drag never also selects. Window,
   * capture phase: ahead of Svelte's delegated handlers. A click that never comes is let go of.
   */
  function swallowNextClick() {
    const swallow = (event: MouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      release();
    };
    const timer = setTimeout(() => release(), 400);
    function release() {
      clearTimeout(timer);
      window.removeEventListener('click', swallow, true);
    }
    window.addEventListener('click', swallow, true);
  }

  /** The edge creep, one frame at a time while a row is carried. */
  function creep(now: number) {
    creepFrame = 0;
    if (!carried || !list) return;
    if (!activeCarry) {
      //stale (see activeCarry): the row is already drawn back, so the list stops where it is
      creepCarry = 0;
      creepFrame = requestAnimationFrame(creep);
      return;
    }
    const elapsed = Math.min(64, now - creepLast);
    creepLast = now;
    if (carried.edgesArmed) {
      const box = list.getBoundingClientRect();
      const speed = layerDragEdgeSpeed({
        y: carried.pointerY,
        listTop: box.top,
        listBottom: box.bottom,
      });
      //whole pixels only, the remainder carried to the next frame: a fractional scrollTop is
      //rounded differently per device pixel ratio, and a slow creep would stall on some of them
      creepCarry += (speed * elapsed) / 1000;
      const step = Math.trunc(creepCarry);
      if (step !== 0) {
        creepCarry -= step;
        const before = list.scrollTop;
        list.scrollTop += step;
        if (list.scrollTop === before) creepCarry = 0;
        else measureCarry();
      }
    } else {
      creepCarry = 0;
    }
    creepFrame = requestAnimationFrame(creep);
  }

  /**
   * The list's listeners, as real ones: the press on the row itself, plus a NON-PASSIVE touchmove,
   * which is the only thing that can stop the list scrolling under a finger that has lifted a row.
   * It has to exist before the touch starts - a listener added mid-gesture is not asked - so it
   * stays on the list and only acts while a row is carried. Move, release and Escape are on the
   * window, so a carry follows the pointer outside the list.
   */
  const layerDragGestures: Attachment<HTMLElement> = (node) => {
    list = node;

    function onPointerDown(event: PointerEvent) {
      if (!event.isPrimary || pendingPress || carried || songLocked) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (instruments.length < 2) return;
      const row = (event.target as Element | null)?.closest('.instrument-button');
      if (!(row instanceof HTMLElement) || row.parentElement !== node) return;
      const index = rowsOf(node).indexOf(row);
      if (index < 0) return;
      const isMouse = event.pointerType === 'mouse';
      const press: PendingPress = {
        index,
        pointerId: event.pointerId,
        isMouse,
        startX: event.clientX,
        startY: event.clientY,
        lastY: event.clientY,
        timer: null,
      };
      if (!isMouse) press.timer = setTimeout(() => lift(press, press.lastY), LAYER_DRAG_HOLD_MS);
      pendingPress = press;
    }

    function onPointerMove(event: PointerEvent) {
      if (carried && event.pointerId === carried.pointerId) {
        carried = {
          ...carried,
          pointerY: event.clientY,
          edgesArmed:
            carried.edgesArmed || Math.abs(event.clientY - carried.liftY) >= LAYER_DRAG_EDGE_ARM_PX,
        };
        measureCarry();
        return;
      }
      const press = pendingPress;
      if (!press || event.pointerId !== press.pointerId) return;
      press.lastY = event.clientY;
      const travel = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
      if (press.isMouse) {
        if (travel >= LAYER_DRAG_MOUSE_START_PX) lift(press, event.clientY);
      } else if (travel > LAYER_DRAG_TOUCH_SLOP_PX) {
        //the finger is scrolling the list, which the browser has already taken over
        clearPendingPress();
      }
    }

    function onPointerUp(event: PointerEvent) {
      if (carried && event.pointerId === carried.pointerId) drop();
      else if (pendingPress && event.pointerId === pendingPress.pointerId) clearPendingPress();
    }

    function onPointerCancel(event: PointerEvent) {
      if (carried && event.pointerId === carried.pointerId) endCarry();
      if (pendingPress && event.pointerId === pendingPress.pointerId) clearPendingPress();
    }

    function onTouchMove(event: TouchEvent) {
      if (carried && event.cancelable) event.preventDefault();
    }

    function onContextMenu(event: Event) {
      //a long press is how a finger lifts a row, and the same press is what opens a context menu
      if (pendingPress || carried) event.preventDefault();
    }

    function onKeyDown(event: KeyboardEvent) {
      if (!carried || event.key !== 'Escape') return;
      //Escape puts the row back and does nothing else: the composer's own Escape (closing the
      //topmost layer) would otherwise run on the same press
      event.preventDefault();
      event.stopImmediatePropagation();
      endCarry();
    }

    function onScroll() {
      //a wheel turned during a mouse carry scrolls the list under it
      if (carried) measureCarry();
    }

    node.addEventListener('pointerdown', onPointerDown);
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    node.addEventListener('contextmenu', onContextMenu);
    node.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('contextmenu', onContextMenu);
      node.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      clearPendingPress();
      endCarry();
      list = null;
    };
  };
</script>

{#if isEditing}
  <InstrumentSettingsPopup
    instrument={instruments[selected]}
    currentLayer={selected}
    {instruments}
    {songPitch}
    {songReverb}
    onChange={(ins) => onInstrumentChange(ins, selected)}
    onDelete={() => {
      onInstrumentDelete(selected);
      setNotEditing();
    }}
    onChangePosition={(direction) => onMoveLayer(selected, selected + direction, 'button')}
    onMerge={(direction) => {
      onMerge(direction);
      //the panel is showing a layer that may no longer exist (a merge removes one), and its own
      //`instrument` prop is read by index - the same close the delete path does, for the same reason
      setNotEditing();
    }}
    {onEditGroupStart}
    {onEditGroupEnd}
    onClose={setNotEditing}
    disabled={songLocked}
  />
{/if}
<div
  class="column instruments-button-wrapper"
  class:layer-icons-marks={LAYER_ICON_PLACEMENT === 'marks'}
  class:layer-icons-behind={LAYER_ICON_PLACEMENT === 'behind'}
  {@attach layerDragGestures}
>
  {#each instruments as ins, i (ins.name + i)}
    {@const isSelected = i === selected}
    {@const isUsedBySelectedColumn = !isSelected && usedLayers.has(i)}
    {@const isLifted = activeCarry?.from === i}
    {@const isHighlighted = highlightedLayers.includes(i)}
    {@const passiveIconBase = ThemeProvider.getText('primary')}
    {@const passiveIcon = passiveIconBase.isDark()
      ? passiveIconBase.lighten(0.2)
      : passiveIconBase.darken(0.15)}
    {@const LayerIcon = instrumentIcon(ins.name)}
    {@const noteMarkColor = trackMarkColor(ins.color)}
    <div
      class={[
        'instrument-button',
        'flex-centered',
        isUsedBySelectedColumn && 'instrument-button-used',
        // Height only, and never on the selected row: that row shows the bar unconditionally, so
        // its own taller height already accounts for one.
        !isSelected && ins.solo && 'instrument-button-with-solo',
        isSelected && 'instrument-button-selected',
        hasSolo && !ins.solo && 'instrument-button-outside-solo',
        isLifted && 'instrument-button-lifted',
        isHighlighted && 'instrument-button-framed',
      ]}
      style:transform={isLifted ? `translateY(${liftedOffset}px)` : undefined}
      use:scrollIntoViewOnSelect={isSelected}
      use:scrollIntoViewOnHighlight={isHighlighted}
    >
      {#if !isSelected}
        <div class="layer-marks layer-marks-state">
          {#if !ins.visible}
            <svg
              stroke="currentColor"
              fill="currentColor"
              stroke-width="0"
              viewBox="0 0 640 512"
              height="14"
              width="14"
              xmlns="http://www.w3.org/2000/svg"
              style="color:{passiveIcon.hex()}"
              ><path
                d="M320 400c-75.85 0-137.25-58.71-142.9-133.11L72.2 185.82c-13.79 17.3-26.48 35.59-36.72 55.59a32.35 32.35 0 0 0 0 29.19C89.71 376.41 197.07 448 320 448c26.91 0 52.87-4 77.89-10.46L346 397.39a144.13 144.13 0 0 1-26 2.61zm313.82 58.1l-110.55-85.44a331.25 331.25 0 0 0 81.25-102.07 32.35 32.35 0 0 0 0-29.19C550.29 135.59 442.93 64 320 64a308.15 308.15 0 0 0-147.32 37.7L45.46 3.37A16 16 0 0 0 23 6.18L3.37 31.45A16 16 0 0 0 6.18 53.9l588.36 454.73a16 16 0 0 0 22.46-2.81l19.64-25.27a16 16 0 0 0-2.82-22.45zm-183.72-142l-39.3-30.38A94.75 94.75 0 0 0 416 256a94.76 94.76 0 0 0-121.31-92.21A47.65 47.65 0 0 1 304 192a46.64 46.64 0 0 1-1.54 10l-73.61-56.89A142.31 142.31 0 0 1 320 112a143.92 143.92 0 0 1 144 144c0 21.63-5.29 41.79-13.9 60.11z"
              /></svg
            >
          {/if}
          {#if ins.muted}
            <svg
              stroke="currentColor"
              fill="currentColor"
              stroke-width="0"
              viewBox="0 0 512 512"
              height="14"
              width="14"
              xmlns="http://www.w3.org/2000/svg"
              style="color:{passiveIcon.hex()}"
              ><path
                d="M215.03 71.05L126.06 160H24c-13.26 0-24 10.74-24 24v144c0 13.25 10.74 24 24 24h102.06l88.97 88.95c15.03 15.03 40.97 4.47 40.97-16.97V88.02c0-21.46-25.96-31.98-40.97-16.97zM461.64 256l45.64-45.64c6.3-6.3 6.3-16.52 0-22.82l-22.82-22.82c-6.3-6.3-16.52-6.3-22.82 0L416 210.36l-45.64-45.64c-6.3-6.3-16.52-6.3-22.82 0l-22.82 22.82c-6.3 6.3-6.3 16.52 0 22.82L370.36 256l-45.63 45.63c-6.3 6.3-6.3 16.52 0 22.82l22.82 22.82c6.3 6.3 16.52 6.3 22.82 0L416 301.64l45.64 45.64c6.3 6.3 16.52 6.3 22.82 0l22.82-22.82c6.3-6.3 6.3-16.52 0-22.82L461.64 256z"
              /></svg
            >
          {/if}
        </div>
      {/if}
      {#if !isSelected}
        <div class="layer-marks layer-marks-note">
          {#if ins.icon === 'circle'}
            <svg
              stroke="currentColor"
              fill="currentColor"
              stroke-width="0"
              viewBox="0 0 512 512"
              height="8"
              width="8"
              xmlns="http://www.w3.org/2000/svg"
              style="color:{noteMarkColor};display:block"
              ><path
                d="M256 8C119 8 8 119 8 256s111 248 248 248 248-111 248-248S393 8 256 8z"
              /></svg
            >
          {/if}
          {#if ins.icon === 'border'}
            <!-- QUIRK: the inline stroke-width:2px deliberately overrides this icon's own stroke-width="0" to outline the glyph over its fill. Old did the same; removing either one changes how it renders. -->
            <svg
              stroke="currentColor"
              fill="currentColor"
              stroke-width="0"
              viewBox="0 0 24 24"
              height="12"
              width="12"
              xmlns="http://www.w3.org/2000/svg"
              style="color:{noteMarkColor};display:block;margin-right:-2px;margin-top:-2px;stroke-width:2px"
              ><path
                d="M17 2H7C4.243 2 2 4.243 2 7v10c0 2.757 2.243 5 5 5h10c2.757 0 5-2.243 5-5V7c0-2.757-2.243-5-5-5zm3 15c0 1.654-1.346 3-3 3H7c-1.654 0-3-1.346-3-3V7c0-1.654 1.346-3 3-3h10c1.654 0 3 1.346 3 3v10z"
              /></svg
            >
          {/if}
          {#if ins.icon === 'line'}
            <svg
              stroke="currentColor"
              fill="currentColor"
              stroke-width="0"
              viewBox="0 0 448 512"
              height="8"
              width="8"
              xmlns="http://www.w3.org/2000/svg"
              style="color:{noteMarkColor};display:block"
              ><path
                d="M416 208H32c-17.67 0-32 14.33-32 32v32c0 17.67 14.33 32 32 32h384c17.67 0 32-14.33 32-32v-32c0-17.67-14.33-32-32-32z"
              /></svg
            >
          {/if}
        </div>
      {/if}
      {#if LAYER_ICON_PLACEMENT === 'marks' && !isSelected}
        <span
          class="layer-marks layer-instrument-icon"
          style:color={passiveIcon.hex()}
          aria-hidden="true"
        >
          <LayerIcon style={instrumentIconStyle(ins.name, 'mark')} />
        </span>
      {/if}

      <AppButton
        onclick={() => onLayerSelect(i)}
        style="background-color:transparent;width:100%"
        class="flex-grow flex-centered instrument-name-button"
      >
        {#if LAYER_ICON_PLACEMENT === 'behind'}
          <span class="layer-icon-behind" aria-hidden="true">
            <LayerIcon style={instrumentIconStyle(ins.name, 'behind')} />
          </span>
        {/if}
        <span class="text-ellipsis layer-name" style="width:6rem">
          {ins.alias || tInstrument(ins.name)}
        </span>
      </AppButton>

      <!-- The bar is the always-visible way OUT of a solo: an unselected row that is soloed shows
           it alone, under the name and without the gear/eye pair, so un-soloing a track never
           costs a selection change. Everything else on the row stays selection-only. -->
      {#if isSelected || ins.solo}
        <div class="instrument-settings">
          {#if isSelected}
            <AppButton
              onclick={() => (isEditing = !isEditing)}
              ariaLabel="Settings"
              toggled={isEditing}
              class="flex-centered"
            >
              <svg
                stroke="currentColor"
                fill="currentColor"
                stroke-width="0"
                viewBox="0 0 512 512"
                height="15"
                width="15"
                xmlns="http://www.w3.org/2000/svg"
                ><path
                  d="M487.4 315.7l-42.6-24.6c4.3-23.2 4.3-47 0-70.2l42.6-24.6c4.9-2.8 7.1-8.6 5.5-14-11.1-35.6-30-67.8-54.7-94.6-3.8-4.1-10-5.1-14.8-2.3L380.8 110c-17.9-15.4-38.5-27.3-60.8-35.1V25.8c0-5.6-3.9-10.5-9.4-11.7-36.7-8.2-74.3-7.8-109.2 0-5.5 1.2-9.4 6.1-9.4 11.7V75c-22.2 7.9-42.8 19.8-60.8 35.1L88.7 85.5c-4.9-2.8-11-1.9-14.8 2.3-24.7 26.7-43.6 58.9-54.7 94.6-1.7 5.4.6 11.2 5.5 14L67.3 221c-4.3 23.2-4.3 47 0 70.2l-42.6 24.6c-4.9 2.8-7.1 8.6-5.5 14 11.1 35.6 30 67.8 54.7 94.6 3.8 4.1 10 5.1 14.8 2.3l42.6-24.6c17.9 15.4 38.5 27.3 60.8 35.1v49.2c0 5.6 3.9 10.5 9.4 11.7 36.7 8.2 74.3 7.8 109.2 0 5.5-1.2 9.4-6.1 9.4-11.7v-49.2c22.2-7.9 42.8-19.8 60.8-35.1l42.6 24.6c4.9 2.8 11 1.9 14.8-2.3 24.7-26.7 43.6-58.9 54.7-94.6 1.5-5.5-.7-11.3-5.6-14.1zM256 336c-44.1 0-80-35.9-80-80s35.9-80 80-80 80 35.9 80 80-35.9 80-80 80z"
                /></svg
              >
            </AppButton>
            <AppButton
              onclick={() => onInstrumentChange(ins.clone().set({ visible: !ins.visible }), i)}
              disabled={songLocked}
              ariaLabel={ins.visible ? 'Hide' : 'Show'}
              toggled={!ins.visible}
              class="flex-centered"
            >
              {#if ins.visible}
                <svg
                  stroke="currentColor"
                  fill="currentColor"
                  stroke-width="0"
                  viewBox="0 0 576 512"
                  height="16"
                  width="16"
                  xmlns="http://www.w3.org/2000/svg"
                  ><path
                    d="M572.52 241.4C518.29 135.59 410.93 64 288 64S57.68 135.64 3.48 241.41a32.35 32.35 0 0 0 0 29.19C57.71 376.41 165.07 448 288 448s230.32-71.64 284.52-177.41a32.35 32.35 0 0 0 0-29.19zM288 400a144 144 0 1 1 144-144 143.93 143.93 0 0 1-144 144zm0-240a95.31 95.31 0 0 0-25.31 3.79 47.85 47.85 0 0 1-66.9 66.9A95.78 95.78 0 1 0 288 160z"
                  /></svg
                >
              {:else}
                <svg
                  stroke="currentColor"
                  fill="currentColor"
                  stroke-width="0"
                  viewBox="0 0 640 512"
                  height="16"
                  width="16"
                  xmlns="http://www.w3.org/2000/svg"
                  ><path
                    d="M320 400c-75.85 0-137.25-58.71-142.9-133.11L72.2 185.82c-13.79 17.3-26.48 35.59-36.72 55.59a32.35 32.35 0 0 0 0 29.19C89.71 376.41 197.07 448 320 448c26.91 0 52.87-4 77.89-10.46L346 397.39a144.13 144.13 0 0 1-26 2.61zm313.82 58.1l-110.55-85.44a331.25 331.25 0 0 0 81.25-102.07 32.35 32.35 0 0 0 0-29.19C550.29 135.59 442.93 64 320 64a308.15 308.15 0 0 0-147.32 37.7L45.46 3.37A16 16 0 0 0 23 6.18L3.37 31.45A16 16 0 0 0 6.18 53.9l588.36 454.73a16 16 0 0 0 22.46-2.81l19.64-25.27a16 16 0 0 0-2.82-22.45zm-183.72-142l-39.3-30.38A94.75 94.75 0 0 0 416 256a94.76 94.76 0 0 0-121.31-92.21A47.65 47.65 0 0 1 304 192a46.64 46.64 0 0 1-1.54 10l-73.61-56.89A142.31 142.31 0 0 1 320 112a143.92 143.92 0 0 1 144 144c0 21.63-5.29 41.79-13.9 60.11z"
                  /></svg
                >
              {/if}
            </AppButton>
          {/if}
          <!-- Rides the same funnel the eye does (editInstrument -> setInstrument + autosave +
               the ADR-0006 resync), and describes only THIS entry: solo never writes a field on
               another track, the set is derived from the flags at play time. -->
          <AppButton
            onclick={() => onInstrumentChange(ins.clone().set({ solo: !ins.solo }), i)}
            disabled={songLocked}
            toggled={ins.solo}
            class="flex-centered instrument-solo-button"
          >
            {t('instrument_settings:solo')}
          </AppButton>
        </div>
      {/if}
    </div>
  {/each}
  {#if activeCarry && activeCarry.lineTop !== null}
    <!-- centred on the gap, but never above the list's top: the first gap is the list's own edge,
         and the half of a centred line above it would be clipped away -->
    <div
      class="layer-drop-line"
      style:top="{Math.max(0, activeCarry.lineTop - 1.5)}px"
      aria-hidden="true"
    ></div>
  {/if}
  <div style="min-height:1rem"></div>
  <AppButton
    disabled={songLocked}
    onclick={(e) => {
      onInstrumentAdd();
      setTimeout(() => {
        (e.currentTarget as HTMLElement)?.scrollIntoView();
      }, 50);
    }}
    ariaLabel={t('common:add_new_instrument')}
    class="new-instrument-button flex-centered"
  >
    <svg
      stroke="currentColor"
      fill="currentColor"
      stroke-width="0"
      viewBox="0 0 448 512"
      height="16"
      width="16"
      xmlns="http://www.w3.org/2000/svg"
      style="color:var(--icon-color)"
      ><path
        d="M416 208H272V64c0-17.67-14.33-32-32-32h-32c-17.67 0-32 14.33-32 32v144H32c-17.67 0-32 14.33-32 32v32c0 17.67 14.33 32 32 32h144v144c0 17.67 14.33 32 32 32h32c17.67 0 32-14.33 32-32V304h144c17.67 0 32-14.33 32-32v-32c0-17.67-14.33-32-32-32z"
      /></svg
    >
  </AppButton>
</div>

<style>
  /* THE THREE `AppButton`s OF A ROW WEAR THEIR CLASS ON A CHILD COMPONENT'S ROOT — the name button,
     the "add layer" button and the solo bar are all `class` props handed to AppButton, so Svelte
     cannot see them on any element of this file and would prune a plain selector. Scoped through
     the wrapper this panel does own, which is also what keeps them beating `.app-button`'s own
     padding and background in App.css whatever order the two stylesheets end up in. */
  .instruments-button-wrapper :global(.instrument-name-button) {
    position: relative;
    padding: 0;
    font-size: 0.8rem;
    /* The list clips what is outside its rows: App.css's focus ring goes inside this one. */
    outline-offset: -2px;
  }
  /* With the icon in the marks line (LAYER_ICON_PLACEMENT `marks`), the name sits under that line,
     centred in what is left of the row. The selected row has no marks line, so its name keeps the
     middle of the space above its buttons. */
  .layer-icons-marks
    .instrument-button:not(.instrument-button-selected)
    :global(.instrument-name-button) {
    padding-top: 1.15rem;
  }

  /* LAYER_ICON_PLACEMENT `behind`: the icon large and dimmed, centred behind the name in the space
     the name has (the whole row, or above the selected row's buttons). */
  .layer-icon-behind {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    display: flex;
    opacity: 0.1;
    pointer-events: none;
  }
  .layer-name {
    position: relative;
  }
  /* A halo in the row's own colour lifts the name off the icon behind it. */
  .layer-icons-behind .layer-name {
    text-shadow:
      0 0 3px var(--primary-darken-10),
      0 0 6px var(--primary-darken-10);
  }
  .layer-icons-behind .instrument-button-selected .layer-name {
    text-shadow:
      0 0 3px var(--composer-main-layer),
      0 0 6px var(--composer-main-layer);
  }

  /* The line of marks along a row's top, its marks centred on one line 1rem tall: the hidden and
     muted marks at its left, the instrument's icon in its middle, the note-shape mark at its right.
     0.15rem from the top keeps the state and note marks where they stood before the icon came. */
  .layer-marks {
    position: absolute;
    top: 0.15rem;
    height: 1rem;
    display: flex;
    align-items: center;
  }
  .layer-marks-state {
    left: 0.3rem;
    gap: 0.2rem;
  }
  .layer-marks-note {
    right: 0.4rem;
  }
  /* In the marks' own passive colour (set inline), so it reads as one of them. */
  .layer-instrument-icon {
    left: 50%;
    transform: translateX(-50%);
    pointer-events: none;
  }

  /* THE OUTSIDE IS THE APP'S BUTTON LOOK (App.css's tokens), the rows inside keep their own. The
     bevel's two lines are borders rather than the inset shadow: this list scrolls, and its rows'
     backgrounds would cover an inset shadow drawn under them. */
  .instruments-button-wrapper {
    /* The rows' offsetTop and the drop line are both measured from this box (drag to reorder),
       and the line scrolls with the rows because it is positioned inside the scrolling content. */
    position: relative;
    overflow-y: auto;
    overflow-x: hidden;
    background-color: var(--primary-darken-10);
    border-radius: var(--control-radius);
    border-top: 1px solid var(--bevel-light);
    border-bottom: 1px solid var(--bevel-dark);
    margin-top: 0.2rem;
    z-index: 2;
    /* AT LEAST AS TALL AS THE CANVAS BESIDE IT, in the normal composer only (user request
       2026-12-08), measured from the top of the column: `--canvas-row-height` is set on
       `.composer-left-control` by Composer.svelte, and 5.4rem is what stands above this box in that
       column - the play button's 3rem, the undo/redo row's 0.2rem margin and 2rem height, and this
       box's own 0.2rem margin-top. The "add layer" button's `margin-top: auto` below then holds it
       at the foot.
       `min(…, 100%)` caps it at the column, whose height is definite (`100vh - 5rem` on /composer,
       App.css's preview rule there), so a canvas taller than the column cannot push the list down
       over the song info. Unset (the Pro View, which Composer.svelte leaves out), the fallback
       leaves the box its own height. */
    min-height: calc(min(var(--canvas-row-height, 0px), 100%) - 5.4rem);
  }

  .instruments-button-wrapper :global(.new-instrument-button) {
    padding: 0.4rem;
    background-color: transparent;
    margin-top: auto;
    align-items: center;
  }

  /* Pointer-only (see App.css's `.app-button:hover`): adding a layer keeps this button mounted at
     the foot of the list, so on touch the darkened plate would stay behind after every tap. */
  @media (hover: hover) {
    .instruments-button-wrapper :global(.new-instrument-button:hover) {
      background-color: var(--primary-darken-10);
    }
  }

  .instruments-button-wrapper::-webkit-scrollbar-thumb {
    background: var(--secondary);
  }

  /* NOTHING IN A LAYER ROW ANIMATES (user decision 2026-08-22). `.instrument-button-used` — the
     highlight saying "this layer plays in the column under the cursor" — is toggled on every row on
     every column change, which during playback is many times a second: a transition would leave each
     row mid-fade between two states that have already moved on, and would put a compositing job on
     the main thread per row per column for a cue that is only readable when it changes INSTANTLY.
     Stated explicitly rather than left to the default, because these rows are `.app-button`s in the
     markup and that base rule DOES carry a transition — see the rule at the end of this block. */
  .instrument-button {
    height: 3rem;
    min-height: 3rem;
    position: relative;
    flex-direction: column;
    border-radius: 0.3rem;
    border-bottom: solid 2px var(--secondary);
    border-radius: 0;
    transition: none;
    /* A finger resting on a row is how it lifts, and the same rest selects text or opens the
       callout menu; neither is anything a layer row has to offer. */
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  /* THE CARRIED ROW: over the rows it passes, clearly see-through (user request 2026-12-08, from
     0.85) so the rows under it stay readable, and on a plate of its own - an unselected row is
     otherwise transparent and its text would print over theirs. It moves by the inline transform
     alone, and with no transition, like everything else in a row. */
  .instrument-button-lifted {
    z-index: 3;
    opacity: 0.55;
    box-shadow: 0 0.4rem 1rem rgb(0 0 0 / 0.35);
    cursor: grabbing;
  }

  .instrument-button-lifted:not(.instrument-button-selected) {
    background-color: var(--primary);
  }

  /* The gap a drop would land in. Placed by the drag on the top edge of the row below the gap. */
  .layer-drop-line {
    position: absolute;
    left: 0.2rem;
    right: 0.2rem;
    height: 3px;
    border-radius: 2px;
    background-color: var(--accent);
    z-index: 4;
    pointer-events: none;
  }

  .instrument-button-used {
    background-color: rgba(var(--composer-secondary-layer-rgb), 0.2);
  }

  /* A LAYER WHOSE TRACK HAS ITS SETTINGS OPEN IN THE MIDI IMPORTER, framed in the colour of the
     line the importer draws around that open row (TrackInfo's `.midi-track-open`), so the two read
     as one thing. The frame is the row's own lines: above, the separator of the row before it (the
     first row has none, and draws its own), below, the row's own separator, and the two sides
     added here at the separators' width. Shadows, not borders: they take no room, so framing a row
     moves nothing in it, and a top border would double the separator above into a thick line. */
  .instrument-button-framed {
    box-shadow:
      inset 2px 0 0 var(--secondary),
      inset -2px 0 0 var(--secondary);
  }

  .instrument-button-framed:first-child {
    box-shadow:
      inset 2px 0 0 var(--secondary),
      inset -2px 0 0 var(--secondary),
      inset 0 2px 0 var(--secondary);
  }

  /* An unselected row that carries the solo bar, and only that row: the selected one below is
     taller anyway because it always shows the bar. Declared first so the selected height wins
     when a row is both. */
  .instrument-button-with-solo {
    height: 4.6rem;
    min-height: 4.6rem;
  }

  .instrument-button-selected {
    height: 6rem;
    min-height: 6rem;
    background-color: var(--composer-main-layer);
    color: var(--composer-main-layer-text);
  }

  /* The dim cue for a track outside the solo set — the selected row included, since it is just as
     silent as the rest and the panel stays honest about that. Opacity on the whole row, so the
     mute/hidden icons dim WITH it rather than disappearing. */
  .instrument-button-outside-solo {
    opacity: 0.55;
  }

  .instrument-button-selected :global(.app-button) {
    color: var(--composer-main-layer-text);
  }

  /* THE SAME "NOTHING FADES" RULE, one level down: the name button and the settings buttons inside a
     row are `.app-button`s in their own right and inherit none of the row's `transition: none`, they
     carry the base rule's own. Playback toggles `.instrument-button-used` on this row on every column,
     so anything in it that fades is either mid-fade against a state that has already changed again or
     a per-column paint for no visible gain — and the two terms this rule used to keep alive bought
     nothing anyway: the name button's own background is transparent, so its `background-color` never
     visibly fired, and `filter` is unset below. `!important` like the two `unset`s beside it, so this
     holds against a state rule of .app-button's own however specific it is. */
  .instrument-button :global(.app-button) {
    transition: none !important;
    transform: unset !important;
    filter: unset !important;
  }

  .instrument-settings {
    font-size: 0.8rem;
    display: grid;
    width: 100%;
    grid-template-columns: 1fr 1fr;
    gap: 0.2rem;
    padding: 0.2rem;
  }

  /* One resting surface for the gear, the eye and the solo bar alike, in the secondary pair —
     which carries its own text colour, so nothing here depends on what the row underneath
     inherits. DECLARED AFTER `.instrument-button-selected .app-button`: equal specificity, so
     source order is what keeps the secondary text colour on the selected row too.
     `.app-button.active` then paints all three the accent pair when their state is on.
     The fixed height is what makes the gear and the eye the same box despite their 15px/16px
     icons — `height: fit-content` sized each to its own glyph. */
  .instrument-settings :global(.app-button) {
    padding: 0.1rem;
    height: 1.2rem;
    background-color: var(--secondary);
    color: var(--secondary-text);
    min-width: unset;
    flex: 1;
  }

  /* The bar is a row of its own under the gear|eye pair, and the only child on an unselected
     soloed row — 1 / -1 spans the grid in both cases. */
  .instruments-button-wrapper :global(.instrument-solo-button) {
    grid-column: 1 / -1;
    font-size: 0.75rem;
  }

  /* THE COMPOSER'S MOBILE BREAKPOINT, the same query App.css states it with - this panel's own half
     of that block. */
  @media only screen and (max-width: 1000px) {
    .instrument-button {
      height: 2.6rem;
      min-height: 2.6rem;
    }

    .instrument-button-with-solo {
      height: 3.8rem;
      min-height: 3.8rem;
    }

    .instrument-button-selected {
      height: 4.5rem;
      min-height: 4.5rem;
    }

    /* `align-items: flex-end` used to sit here too, and it never once applied: the button's own
       markup above carries Utility.scss's `.flex-centered`, which sets `align-items: center` at
       the same one-class specificity and from a stylesheet imported after App.css. Prefixing this
       rule with the wrapper (which is what keeps its padding beating `.app-button`'s) would have
       out-specified `.flex-centered` and finally let it through - bottom-aligning the layer label
       for the first time since it was written. Deleted rather than moved: the component's own
       markup asks for centred, so centred is the intent (user decision 2026-08-25). */
    .instruments-button-wrapper :global(.instrument-name-button) {
      padding-bottom: 0rem;
    }
    /* Shorter rows here (2.6rem): the icon behind the name shrinks to stay clear of their edges.
       The selected row leaves its name only 1.5rem above its buttons, where any icon behind it
       would meet the row's top edge, so it has none here. */
    .layer-icon-behind {
      transform: translate(-50%, -50%) scale(0.8);
    }
    .instrument-button-selected .layer-icon-behind {
      display: none;
    }

    .instruments-button-wrapper :global(.new-instrument-button) {
      padding: 0;
      padding-bottom: 0.3rem;
    }
  }
</style>
