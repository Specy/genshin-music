/**
 * The rail's edge as one drawing (RailEdge.svelte): the line along the rail's edge on the panel's
 * side, and each panel's tab, the panel's colour run out from that edge round its item with the line
 * curving round it. Worked out here from measured boxes, so the shapes can be checked without a page.
 *
 * Every straight edge of the line is put on a whole device pixel and the line is as wide as a 2px
 * border comes out (whole device pixels), so it is crisp at any display scale. Shapes that end at
 * the rail's edge run past it and are cut by the drawing's own edge, which the browser places on the
 * same pixel as the rail's, so nothing stops short of the edge whatever the rounding. A tab built from
 * CSS background tiles could not promise either: each tile is rounded on its own, and at a 1.5x or
 * 2.25x display the rail's edge line showed a device pixel wide beside the tab (2026-12-09).
 */

/** A box in the viewport's CSS pixels, as getBoundingClientRect gives it. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface RailEdgeInput {
  /** The drawing's own box: the rail's padding box, its start at the rail's scrolled start. */
  frame: Box;
  /** How far the drawing runs along the rail: the rail's content, or its box if that is longer. */
  length: number;
  /** The portrait bar, whose edge is its top; otherwise the column, whose edge is its right. */
  row: boolean;
  /** CSS pixels to device pixels (devicePixelRatio). */
  ratio: number;
  /** The space between the rail's items along it (its CSS gap). A tab runs half of it past its item
   *  at each end, to the middle of the gaps either side, and half of it past the item's far side
   *  (user, 2026-12-10). */
  gap: number;
  /** The rail's items that open a panel. An item not laid out (an empty box) gets no tab. */
  tabs: readonly { id: string; box: Box }[];
}

export interface RailEdgeDrawing {
  row: boolean;
  length: number;
  /** The line along the whole edge, a rectangle in the drawing's units. */
  edge: { x: number; y: number; width: number; height: number };
  /** Where a tab grows out of the edge from: a CSS transform-origin in the drawing's units. */
  origin: string;
  /** Each tab's line (round it, joining the edge's) and its fill (inside the line), as path data. */
  tabs: { id: string; outline: string; fill: string }[];
}

/** The curves from the rail's edge into a tab's sides, on the rail's side of the line. */
const JOIN = 6;
/** The tab's corners on its closed side: the items' own (`.menu-item`'s 0.5rem). */
const CORNER = 8;
/** The line's width in CSS pixels, before it is rounded to device pixels. */
const LINE = 2;
/** How far a shape that ends at the rail's edge runs past it. */
const PAST = 2;

/** A number as path data: four decimals are well under a device pixel. */
const n = (value: number) => Math.round(value * 1e4) / 1e4;

export function railEdge({ frame, length, row, ratio, gap, tabs }: RailEdgeInput): RailEdgeDrawing {
  const snap = (value: number) => Math.round(value * ratio) / ratio;
  const reach = gap / 2;
  // Rounded down as a border's width is, so the line matches the rail's other border.
  const line = Math.max(1, Math.floor(LINE * ratio)) / ratio;
  // The edge in the drawing's units, on the device pixel the rail's own edge is drawn on.
  const edge = row ? snap(frame.top) - frame.top : snap(frame.right) - frame.left;
  // A point `along` the edge from the drawing's start and `depth` in from the edge, as path data.
  const at = (along: number, depth: number) =>
    row ? `${n(along)} ${n(edge + depth)}` : `${n(edge - depth)} ${n(along)}`;
  const drawn = tabs.flatMap(({ id, box }) => {
    if (box.right <= box.left || box.bottom <= box.top) return [];
    // Along the rail, from the middle of the gap before the item to the middle of the one after.
    const start = row ? snap(box.left - reach) - frame.left : snap(box.top - reach) - frame.top;
    const end = row ? snap(box.right + reach) - frame.left : snap(box.bottom + reach) - frame.top;
    // In from the edge to half a gap past the item's far side: the tab's closed side.
    const depth = row
      ? snap(box.bottom + reach) - frame.top - edge
      : edge - (snap(box.left - reach) - frame.left);
    // The line's two sides: the joins' curves and the corners' share their centres, so the line
    // keeps its width round them.
    const outline = [
      `M ${at(start - JOIN, -PAST)}`,
      `L ${at(start - JOIN, line)}`,
      `A ${JOIN} ${JOIN} 0 0 1 ${at(start, line + JOIN)}`,
      `L ${at(start, depth - CORNER)}`,
      `A ${CORNER} ${CORNER} 0 0 0 ${at(start + CORNER, depth)}`,
      `L ${at(end - CORNER, depth)}`,
      `A ${CORNER} ${CORNER} 0 0 0 ${at(end, depth - CORNER)}`,
      `L ${at(end, line + JOIN)}`,
      `A ${JOIN} ${JOIN} 0 0 1 ${at(end + JOIN, line)}`,
      `L ${at(end + JOIN, -PAST)} Z`,
    ].join(' ');
    const join = n(JOIN + line);
    const corner = n(CORNER - line);
    const fill = [
      `M ${at(start - JOIN, -PAST)}`,
      `L ${at(start - JOIN, 0)}`,
      `A ${join} ${join} 0 0 1 ${at(start + line, line + JOIN)}`,
      `L ${at(start + line, depth - CORNER)}`,
      `A ${corner} ${corner} 0 0 0 ${at(start + CORNER, depth - line)}`,
      `L ${at(end - CORNER, depth - line)}`,
      `A ${corner} ${corner} 0 0 0 ${at(end - line, depth - CORNER)}`,
      `L ${at(end - line, line + JOIN)}`,
      `A ${join} ${join} 0 0 1 ${at(end + JOIN, 0)}`,
      `L ${at(end + JOIN, -PAST)} Z`,
    ].join(' ');
    return [{ id, outline, fill }];
  });
  return {
    row,
    length,
    edge: row
      ? { x: 0, y: n(edge - PAST), width: n(length), height: n(PAST + line) }
      : { x: n(edge - line), y: 0, width: n(line + PAST), height: n(length) },
    origin: row ? `0px ${n(edge)}px` : `${n(edge)}px 0px`,
    tabs: drawn,
  };
}
