/**
 * THE NECK: the shape that joins a select to the list joined to it where the list is wider (an
 * AppSelect's, the Player's speed), so that the two read as one. The select's sides curve out into
 * the list's edge. It is drawn as an SVG in the list's own box (the list is in the top layer, over
 * the select), covering the select's half on the list's side, its edge's last pixel included, in
 * the list's colour. (A button whose panel floats under it, a round select's or a menu's toggle,
 * is drawn as one shape with it instead: ./joinedShape.ts.)
 *
 * The room beside the button on each side keeps the panel's corner there round, MIN_CORNER at
 * least where the room allows it; the rest goes to the neck's curve, as wide as FLARE, so that the
 * two meet smoothly; and what is left after that rounds the corner more, as round as the panel's
 * other corners at most. So a side with little room curves out less and still meets the panel's
 * side in a small round corner (the Player's speed), and a side that lines up with the panel's own
 * runs straight on into it. There is no neck where the panel does not span the button.
 */

/** How far a neck curves out into the panel's edge on each side, at most, in pixels. */
const FLARE = 10;
/** The least the panel's corner beside the neck rounds, in rem, where there is room for it. */
const MIN_CORNER_REM = 0.2;
/** How far the neck reaches into the panel past its border, in pixels: it covers the border. */
const INTO_PANEL = 1;
/** How far it reaches into the button's edge, in pixels: over the seam where the two meet. */
const INTO_BUTTON = 1;

export interface NeckInput {
  /** The button, in the window's pixels. */
  button: DOMRect;
  /** The radius of the button's corners on the panel's side, px. */
  buttonRadius: number;
  /** The panel's border box across, and its outer edge on the button's side, in the window's
   *  pixels: its top where it is below the button, its bottom where it is above. */
  panelLeft: number;
  panelRight: number;
  panelEdgeY: number;
  up: boolean;
  /** The panel's border's width, and the radius its corners have away from the neck, px. */
  panelBorder: number;
  panelRadius: number;
}

/** A neck as its panel draws it (an `<svg>` absolutely placed in the panel's padding box). */
export interface Neck {
  left: number;
  /** `top` from the panel's padding box where the panel is below its button, `bottom` above.
   *  Above, its paths are turned over inside it (`up`: a group scaled by -1 down, which the
   *  viewBox allows for), never the SVG itself. */
  offset: number;
  width: number;
  height: number;
  up: boolean;
  viewBox: string;
  /** The surface, in the panel's colour. */
  fill: string;
  /** The radius of the panel's two corners on the button's side, px. */
  cornerLeft: number;
  cornerRight: number;
}

/** A number written into a path, short. */
const n = (value: number) => String(Math.round(value * 100) / 100);

/**
 * The neck between a button and its open panel, or null where there is none. Drawn as if the panel
 * were below: from the button's middle (y 0) to the inside of the panel's border, x from the
 * button's middle; the caller turns it over where the panel is above (`up`).
 */
export function shapeNeck(input: NeckInput): Neck | null {
  const { up } = input;
  // The button's box as the browser draws it, on whole screen pixels: its edge is drawn there, and
  // the neck's sides have to carry that line on, not one a fraction of a pixel beside it.
  const scale = (typeof window === 'undefined' ? 1 : window.devicePixelRatio) || 1;
  const snap = (value: number) => Math.round(value * scale) / scale;
  // A border as the browser draws it: whole screen pixels, rounded down, one at least. At a scale
  // that is not whole (125%, 250%), a 1px border is drawn thinner than 1px, and a line of 1px
  // carrying it on stood out beside it.
  const drawn = (width: number) =>
    width > 0 ? Math.max(1, Math.floor(width * scale + 0.001)) / scale : 0;
  const border = drawn(input.panelBorder);
  const button = {
    left: snap(input.button.left),
    right: snap(input.button.right),
    top: snap(input.button.top),
    bottom: snap(input.button.bottom),
  };
  const rw = (button.right - button.left) / 2;
  const rh = (button.bottom - button.top) / 2;
  const middle = button.top + rh;
  // From the button's middle to the panel's outer edge, and the room beside the button each side.
  const reach = up ? middle - input.panelEdgeY : input.panelEdgeY - middle;
  const besideLeft = button.left - input.panelLeft;
  const besideRight = input.panelRight - button.right;
  if (reach < rh - 0.5 || besideLeft < -0.5 || besideRight < -0.5) return null;
  // The room beside the neck: the panel's corner's least first, then the curve, which also stays
  // inside the neck's length, then the corner again (see the top of this file).
  const minCorner = Math.min(lengthPx(`${MIN_CORNER_REM}rem`), input.panelRadius);
  const flare = (beside: number) =>
    Math.max(0, Math.min(FLARE, reach, beside - Math.min(minCorner, Math.max(0, beside))));
  const corner = (beside: number, curve: number) =>
    Math.max(0, Math.min(input.panelRadius, beside - curve));
  const flareLeft = flare(besideLeft);
  const flareRight = flare(besideRight);
  const cornerLeft = corner(besideLeft, flareLeft);
  const cornerRight = corner(besideRight, flareRight);
  if (Math.max(flareLeft, flareRight, cornerLeft, cornerRight) < 0.5) return null;

  // Left uncovered: all of the button's half on the panel's side but its edge's last pixel, which
  // the neck paints over with the panel's colour: the button and the panel are each put on the
  // screen's pixels on their own, and at some zooms a hairline of the page showed between.
  const ix = Math.max(0, rw);
  const iy = Math.max(0, rh - INTO_BUTTON);
  const ir = Math.max(0, Math.min(input.buttonRadius, ix, iy));
  const L = reach;
  // Down to a pixel inside the panel's border: drawn only to the border's inner edge, the border
  // showed under the neck as a thin line wherever the two did not meet on the same pixel.
  const bottom = L + border + INTO_PANEL;
  const fill = [
    `M ${n(-rw)} 0 L ${n(-rw)} ${n(L - flareLeft)}`,
    `A ${n(flareLeft)} ${n(flareLeft)} 0 0 1 ${n(-rw - flareLeft)} ${n(L)}`,
    `L ${n(-rw - flareLeft)} ${n(bottom)} L ${n(rw + flareRight)} ${n(bottom)}`,
    `L ${n(rw + flareRight)} ${n(L)}`,
    `A ${n(flareRight)} ${n(flareRight)} 0 0 1 ${n(rw)} ${n(L - flareRight)} L ${n(rw)} 0 Z`,
    `M ${n(-ix)} 0 L ${n(-ix)} ${n(iy - ir)}`,
    `A ${n(ir)} ${n(ir)} 0 0 0 ${n(-ix + ir)} ${n(iy)} L ${n(ix - ir)} ${n(iy)}`,
    `A ${n(ir)} ${n(ir)} 0 0 0 ${n(ix)} ${n(iy - ir)} L ${n(ix)} 0 Z`,
  ].join(' ');

  // The SVG's own box on whole pixels of the window, and of the screen too (every 2px of the window
  // at 250%, say): an SVG drawn a fraction off one is moved onto one, which put the neck half a
  // pixel off the button it meets. What it draws is placed inside that box where it falls (the
  // viewBox), with a pixel of room each side for the smoothing of its sides. In the window's
  // pixels, from the button's middle.
  const unit = wholeOnBoth(scale);
  const down = (value: number) => Math.floor(value / unit) * unit;
  const upTo = (value: number) => Math.ceil(value / unit) * unit;
  const centre = button.left + rw;
  const extent = up ? [middle - bottom, middle] : [middle, middle + bottom];
  const boxLeft = down(button.left - flareLeft - 1);
  const boxRight = upTo(button.right + flareRight + 1);
  const boxTop = down(extent[0]);
  const boxBottom = upTo(extent[1]);
  return {
    left: boxLeft - (input.panelLeft + border),
    offset: up ? input.panelEdgeY - border - boxBottom : boxTop - (input.panelEdgeY + border),
    width: boxRight - boxLeft,
    height: boxBottom - boxTop,
    up,
    // Turned over where it is above (y to -y), so from the button's middle either way.
    viewBox: `${n(boxLeft - centre)} ${n(boxTop - middle)} ${boxRight - boxLeft} ${boxBottom - boxTop}`,
    fill,
    cornerLeft,
    cornerRight,
  };
}

/** The fewest pixels of the window that are also whole pixels of the screen at `scale`. */
export function wholeOnBoth(scale: number): number {
  for (let pixels = 1; pixels <= 20; pixels++) {
    if (Math.abs(pixels * scale - Math.round(pixels * scale)) < 0.001) return pixels;
  }
  return 1;
}

/** A length the browser computed (`12px`), or one written in rem or percent of `of`, in pixels. */
export function lengthPx(value: string, of = 0): number {
  const number = parseFloat(value);
  if (!Number.isFinite(number)) return 0;
  if (value.trim().endsWith('%')) return (number / 100) * of;
  if (value.trim().endsWith('rem')) {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return number * rem;
  }
  return number;
}
