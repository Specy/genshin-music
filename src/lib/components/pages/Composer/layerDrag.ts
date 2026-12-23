// THE LAYER PANEL'S DRAG-TO-REORDER, as arithmetic: no DOM, no Svelte, no song.
//
// A row of the layer list is picked up (mouse: pressed and moved a few px; touch: held still for a
// moment, so a swipe still scrolls the list), carried, and dropped into the GAP between two rows.
// InstrumentControls.svelte measures the rows and the list and hands the numbers in; everything it
// then decides - which gap the pointer is over, which index that gap moves the layer to, whether
// the gap is one that moves it at all, and how fast the list scrolls by itself while the pointer
// pushes against its top or bottom edge - is answered here, where a plain vitest can reach it.
//
// SAME DISCIPLINE AS columnRuler.ts beside it: the caller measures and passes px in.

/** How long a touch has to rest on a row before it lifts. A swipe that starts sooner scrolls. */
export const LAYER_DRAG_HOLD_MS = 350;

/**
 * How far a finger may drift during the hold and still lift the row. Past it the touch is a
 * scroll, which the browser has already started, so the hold is abandoned.
 */
export const LAYER_DRAG_TOUCH_SLOP_PX = 8;

/**
 * How far a mouse has to travel with the button down before the row lifts. Below it the press is
 * a click and selects the layer, as it always has. Raised from 5px (user request 2026-12-08) so a
 * click that wanders a little while pressing never picks the row up.
 */
export const LAYER_DRAG_MOUSE_START_PX = 14;

/**
 * THE EDGE BANDS where a carried row scrolls the list by itself: this deep inside the list's top
 * and bottom edges, and past them. A list of 20+ layers is several screens tall, so without this a
 * row could only travel as far as the visible part of the list.
 */
export const LAYER_DRAG_EDGE_BAND_PX = 40;

/**
 * How far a lifted row has to travel before the edge bands scroll the list. A row lifted where it
 * already lies inside a band - the first or last visible row - would otherwise set the list
 * running the moment it is picked up, before the hand has said which way it is going.
 */
export const LAYER_DRAG_EDGE_ARM_PX = 12;

/**
 * THE SLOWEST AND FASTEST THE LIST SCROLLS while a row is held in an edge band, in px per second.
 * The slow end is about three rows a second, so a finger resting just inside the band can still
 * stop on the row it wants; pushed all the way, the list crosses twenty layers in about a second.
 */
export const LAYER_DRAG_EDGE_MIN_PX_PER_SECOND = 160;
export const LAYER_DRAG_EDGE_MAX_PX_PER_SECOND = 900;

/** One row's vertical extent, in the same coordinate space as the pointer's y. */
export interface LayerRowBox {
  top: number;
  bottom: number;
}

/**
 * THE GAP THE POINTER IS OVER, from 0 (above the first row) to `rows.length` (below the last). A
 * pointer over the top half of a row is over the gap above it, over the bottom half the gap below
 * it - the rows are not one height (the selected row and soloed rows are taller), so each row's
 * own midpoint decides, never an average row height.
 *
 * Rows are expected in list order; a non-finite y (a pointer read before layout) answers null.
 */
export function layerDropSlot(rows: readonly LayerRowBox[], y: number): number | null {
  if (!Number.isFinite(y)) return null;
  for (let index = 0; index < rows.length; index++) {
    const { top, bottom } = rows[index];
    if (y < (top + bottom) / 2) return index;
  }
  return rows.length;
}

/**
 * THE INDEX THE CARRIED LAYER ENDS AT when dropped into `slot`. The layer leaves its own place
 * first, so every gap below it is one index lower than it reads: dropping into the gap under the
 * row at 5 puts a layer from above it AT 5, and one from below it at 6.
 */
export function layerDropTarget(from: number, slot: number): number {
  return slot > from ? slot - 1 : slot;
}

/**
 * Whether dropping into `slot` changes anything. The gaps directly above and below the carried row
 * both put it back where it was, so the panel draws no line there and a drop there records nothing.
 */
export function layerDropMoves(from: number, slot: number): boolean {
  return layerDropTarget(from, slot) !== from;
}

/**
 * HOW FAST THE LIST SCROLLS BY ITSELF while a carried row is at `y`, in px per second: negative
 * toward the top of the list, positive toward the bottom, 0 when the pointer is in neither band.
 *
 * The speed ramps from the slow end at a band's inner edge to the fast end at the list's own edge,
 * and stays at full speed past it: a finger that overshoots the list is pushing hardest, never one
 * that stopped pushing. A list too short to hold two bands gives the TOP band the overlap, so the
 * answer is a decision rather than whichever comparison came first. Degenerate input answers 0.
 */
export function layerDragEdgeSpeed(input: {
  y: number;
  listTop: number;
  listBottom: number;
  band?: number;
}): number {
  const { y, listTop, listBottom } = input;
  const band = input.band ?? LAYER_DRAG_EDGE_BAND_PX;
  if (!Number.isFinite(y) || !Number.isFinite(listTop) || !Number.isFinite(listBottom)) return 0;
  if (!(band > 0) || !(listBottom > listTop)) return 0;
  const topInner = listTop + band;
  if (y <= topInner) {
    const depth = y <= listTop ? 1 : (topInner - y) / band;
    return -edgeSpeed(depth);
  }
  const bottomInner = listBottom - band;
  if (y >= bottomInner) {
    const depth = y >= listBottom ? 1 : (y - bottomInner) / band;
    return edgeSpeed(depth);
  }
  return 0;
}

/** The linear ramp, on a depth clamped into [0, 1]. */
function edgeSpeed(depth: number): number {
  const min = LAYER_DRAG_EDGE_MIN_PX_PER_SECOND;
  const max = LAYER_DRAG_EDGE_MAX_PX_PER_SECOND;
  return min + (max - min) * Math.max(0, Math.min(1, depth));
}

/**
 * WHERE THE SELECTION GOES when the layer at `from` is moved to `to`, so the same TRACK stays
 * selected: the moved layer if it was the selected one, otherwise the selected layer shifted by one
 * when the move carried a layer across it, and untouched when the move happened entirely above or
 * below it.
 */
export function selectionAfterLayerMove(selected: number, from: number, to: number): number {
  if (selected === from) return to;
  if (from < selected && to >= selected) return selected - 1;
  if (from > selected && to <= selected) return selected + 1;
  return selected;
}
