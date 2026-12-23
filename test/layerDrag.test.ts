/**
 * THE LAYER PANEL'S DRAG-TO-REORDER, its arithmetic (layerDrag.ts): which gap a carried row is
 * over, where a drop there puts the layer, which gaps move nothing, how fast the list scrolls by
 * itself at its edges, and where the selection follows a move to.
 */
import { describe, expect, it } from 'vite-plus/test';
import {
  LAYER_DRAG_EDGE_MAX_PX_PER_SECOND,
  LAYER_DRAG_EDGE_MIN_PX_PER_SECOND,
  layerDragEdgeSpeed,
  layerDropMoves,
  layerDropSlot,
  layerDropTarget,
  selectionAfterLayerMove,
} from '$cmp/pages/Composer/layerDrag';

/** Rows of the heights the panel draws: normal 48px, the selected one 96px, a soloed one 74px. */
const ROWS = [
  { top: 0, bottom: 48 },
  { top: 48, bottom: 144 },
  { top: 144, bottom: 218 },
  { top: 218, bottom: 266 },
];

describe('the gap a carried row is over', () => {
  it('is decided by each row’s own midpoint, whatever its height', () => {
    expect(layerDropSlot(ROWS, -20)).toBe(0);
    expect(layerDropSlot(ROWS, 23)).toBe(0);
    expect(layerDropSlot(ROWS, 24)).toBe(1);
    //the tall selected row: its midpoint is 96, not 48 + 24
    expect(layerDropSlot(ROWS, 90)).toBe(1);
    expect(layerDropSlot(ROWS, 100)).toBe(2);
    expect(layerDropSlot(ROWS, 250)).toBe(4);
    expect(layerDropSlot(ROWS, 9000)).toBe(4);
  });

  it('answers nothing for a pointer read before layout', () => {
    expect(layerDropSlot(ROWS, Number.NaN)).toBeNull();
  });

  it('an empty list has one gap', () => {
    expect(layerDropSlot([], 10)).toBe(0);
  });
});

describe('where a drop puts the layer', () => {
  it('a gap below the carried row is one index lower than it reads', () => {
    //from 1, dropped under the row at 3 (gap 4): it ends last, at 3
    expect(layerDropTarget(1, 4)).toBe(3);
    expect(layerDropTarget(1, 3)).toBe(2);
  });

  it('a gap above it is the index it reads', () => {
    expect(layerDropTarget(3, 0)).toBe(0);
    expect(layerDropTarget(3, 1)).toBe(1);
  });

  it('the gaps on either side of the carried row move nothing', () => {
    expect(layerDropMoves(2, 2)).toBe(false);
    expect(layerDropMoves(2, 3)).toBe(false);
    expect(layerDropMoves(2, 1)).toBe(true);
    expect(layerDropMoves(2, 4)).toBe(true);
  });
});

describe('the list scrolls by itself at its edges', () => {
  const list = { listTop: 100, listBottom: 500, band: 40 };

  it('not at all in the middle', () => {
    expect(layerDragEdgeSpeed({ ...list, y: 300 })).toBe(0);
    expect(layerDragEdgeSpeed({ ...list, y: 141 })).toBe(0);
  });

  it('upward in the top band, from slow at its inner edge to fast at the list’s edge', () => {
    expect(layerDragEdgeSpeed({ ...list, y: 140 })).toBe(-LAYER_DRAG_EDGE_MIN_PX_PER_SECOND);
    expect(layerDragEdgeSpeed({ ...list, y: 100 })).toBe(-LAYER_DRAG_EDGE_MAX_PX_PER_SECOND);
    const halfway = layerDragEdgeSpeed({ ...list, y: 120 });
    expect(halfway).toBeLessThan(-LAYER_DRAG_EDGE_MIN_PX_PER_SECOND);
    expect(halfway).toBeGreaterThan(-LAYER_DRAG_EDGE_MAX_PX_PER_SECOND);
  });

  it('downward in the bottom band', () => {
    expect(layerDragEdgeSpeed({ ...list, y: 460 })).toBe(LAYER_DRAG_EDGE_MIN_PX_PER_SECOND);
    expect(layerDragEdgeSpeed({ ...list, y: 500 })).toBe(LAYER_DRAG_EDGE_MAX_PX_PER_SECOND);
  });

  it('at full speed past the list, never stopping because the finger went too far', () => {
    expect(layerDragEdgeSpeed({ ...list, y: 20 })).toBe(-LAYER_DRAG_EDGE_MAX_PX_PER_SECOND);
    expect(layerDragEdgeSpeed({ ...list, y: 900 })).toBe(LAYER_DRAG_EDGE_MAX_PX_PER_SECOND);
  });

  it('a list too short for two bands gives the overlap to the top one', () => {
    expect(layerDragEdgeSpeed({ listTop: 0, listBottom: 60, band: 40, y: 30 })).toBeLessThan(0);
  });

  it('degenerate input scrolls nothing', () => {
    expect(layerDragEdgeSpeed({ ...list, y: Number.NaN })).toBe(0);
    expect(layerDragEdgeSpeed({ ...list, y: 120, band: 0 })).toBe(0);
    expect(layerDragEdgeSpeed({ listTop: 100, listBottom: 100, y: 100 })).toBe(0);
  });
});

describe('the selection stays on the same track', () => {
  it('follows the layer when the selected layer is the one moved', () => {
    expect(selectionAfterLayerMove(2, 2, 7)).toBe(7);
    expect(selectionAfterLayerMove(2, 2, 0)).toBe(0);
  });

  it('shifts by one when a layer is carried across it', () => {
    //from above to below: the selected layer moves up a place
    expect(selectionAfterLayerMove(3, 1, 5)).toBe(2);
    expect(selectionAfterLayerMove(3, 1, 3)).toBe(2);
    //from below to above: it moves down a place
    expect(selectionAfterLayerMove(3, 6, 0)).toBe(4);
    expect(selectionAfterLayerMove(3, 6, 3)).toBe(4);
  });

  it('stays put when the move happens entirely on one side of it', () => {
    expect(selectionAfterLayerMove(3, 0, 2)).toBe(3);
    expect(selectionAfterLayerMove(3, 4, 8)).toBe(3);
    expect(selectionAfterLayerMove(3, 8, 4)).toBe(3);
  });

  it('agrees with the model’s own reorder for every move of a five-layer list', () => {
    for (let from = 0; from < 5; from++) {
      for (let to = 0; to < 5; to++) {
        const order = [0, 1, 2, 3, 4];
        const [moved] = order.splice(from, 1);
        order.splice(to, 0, moved);
        for (let selected = 0; selected < 5; selected++) {
          expect(order[selectionAfterLayerMove(selected, from, to)]).toBe(selected);
        }
      }
    }
  });
});
