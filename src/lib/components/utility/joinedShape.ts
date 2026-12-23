/**
 * THE JOINED SHAPE (user, 2026-12-09): a button and the list or menu open from it drawn as ONE
 * surface, with one outline round the lot: the button's far half, its sides carried on to the
 * panel's edge and curving out into it (the neck), and the panel. AppSelect's round selects and
 * its lists wider than their select (the Player's and the Sheet Visualizer's speed), the menus of
 * FloatingDropdown that span their button, the Songs panel's Filters (SongFilterMenu) and the Song
 * Library's Filters (LibraryFilters: the library, one's own Published Songs, an author's page)
 * draw it (JoinedShape.svelte), over the button.
 *
 * Drawn as two parts, its button was hidden under its neck: the neck covered the panel's border
 * and whatever the button sat in (a song row's lower edge), and could only be opaque, in the
 * colour the panel was taken to be seen as, so it never quite matched a see-through panel. As one
 * shape there is nothing under it to hide: the panel's border has a gap where the neck meets it,
 * and the whole shape is one glass, the button's place included. The button itself is not drawn
 * while the shape is (its callers make it see-through, still taking its presses); a copy of its
 * icon or words is drawn on the shape instead, where it is.
 *
 * The room beside the button on each side keeps the panel's corner there round, MIN_CORNER at
 * least where the room allows it; the rest goes to the neck's curve, as wide as FLARE, so that the
 * two meet smoothly; and what is left after that rounds the corner more, as round as the panel's
 * other corners at most. A side of the panel that lines up with the button's runs straight on into
 * it.
 *
 * It opens and closes by growing out of its button and back into it (`progress`): from the
 * button's width with no height, at the panel's edge on the button's side, to the whole panel.
 * The button's half never moves.
 */

/** How far the neck curves out into the panel's edge on each side, at most, in pixels. */
const FLARE = 10;
/** The least the panel's corner beside the neck rounds, in rem, where there is room for it: at
 *  0.2rem, beside a button near the panel's side (a song row's "…"), it and the neck's curve were
 *  two little steps (user, 2026-12-10). */
const MIN_CORNER_REM = 0.4;
/** How far the glass reaches past the shape each side, in pixels, clipped back to it: a blur reads
 *  only what is under its own box, and reaching past the shape its edges are blurred from what
 *  really lies around them. */
export const GLASS_REACH = 24;
/** How far the panel's shadow may reach past its box, in pixels (JoinedShape's `--shape-shadow`s
 *  reach 40px below it): what its clip leaves room for. */
const SHADOW_REACH = 64;

interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface JoinedShapeInput {
  /** The button, in the window's pixels, as its element's box gives it. */
  button: Edges;
  /** The radius of the button's corners on its far side, px (half its height for a circle): one
   *  for both, or each (a button at the end of a field, square where the field goes on). */
  buttonRadius: number | { left: number; right: number };
  /** The panel's border box, open all the way, in the window's pixels. */
  panel: Edges;
  /** The panel opens above the button. */
  up: boolean;
  /** The panel's border's width, and the radius its corners have away from the neck, px. */
  border: number;
  radius: number;
  /** How far the neck may curve out into the panel's edge, px, where less than FLARE: to the gap
   *  between the button's container and the panel, so that the curve keeps off the container. */
  flare?: number;
  /** Where the shape is cut off, in the window's pixels: nothing of it is drawn above this line
   *  (a sticky header the button has scrolled under, which it goes on under). None: all of it. */
  cut?: number;
}

/** What a sticky header draws below its bottom edge (its `::after`: a song folder's header fades
 *  the songs going under it into its colour): a background image `height` px tall, at `opacity`.
 *  A menu or a list going under the header draws it over itself too (at the shape's cut), being in
 *  the top layer, over the header and its fade, which would otherwise not fall on it. */
export interface ShapeShade {
  image: string;
  height: number;
  opacity: number;
}

/** A box, in pixels from the corner of what it is placed in. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface JoinedShape {
  /** Where everything below is drawn: from the panel's padding box (where its absolutely placed
   *  children start), on whole pixels of the window and of the screen. */
  box: Box;
  /** The glass's clip, from its own box: the shape's box grown GLASS_REACH each side, from its top
   *  (glassTop) down. */
  clip: string;
  /** Where the glass's box starts, from the shape's box: GLASS_REACH above it, or the cut. */
  glassTop: number;
  /** The outline along the middle of the border, from the shape's box, as thick as strokeWidth. */
  edge: string;
  strokeWidth: number;
  /** The panel as far as it is open, from the shape's box, and its corners (CSS border-radius):
   *  what casts the shadow; and the shadow's clip, from the panel's own box (evenodd): all round
   *  it but the shape. */
  panel: Box & { radius: string; clip: string };
  /** The button, from the shape's box: where the copy of its face goes. */
  face: Box;
  /** The radius of the panel's two corners on the button's side, px. */
  cornerLeft: number;
  cornerRight: number;
  /** How much of the panel's box is not yet open on each side, px: what its rows are clipped to. */
  hidden: Edges;
  /** Where it is cut off (the input's `cut`), from the shape's box: nothing above it is drawn. Null
   *  where nothing of it is. */
  cut: number | null;
}

/** A corner of the outline, and the radius it is rounded with. */
interface Corner {
  x: number;
  y: number;
  r: number;
}

/** A number written into a path, short. */
const n = (value: number) => String(Math.round(value * 100) / 100);

/**
 * The shape joining a button to its open panel, or null where there is none: where the panel does
 * not span the button, or its edge is inside the button. `progress` is how far open it is drawn,
 * from 0 (the button, its sides carried on to the panel's edge) to 1 (all of the panel).
 */
export function joinShape(input: JoinedShapeInput, progress = 1): JoinedShape | null {
  const { up } = input;
  // The button's box as the browser draws it, on whole screen pixels: its edge is drawn there, and
  // the shape's sides carry that line on, not one a fraction of a pixel beside it. And a border as
  // the browser draws it: whole screen pixels, rounded down, one at least. At a scale that is not
  // whole (125%, 250%), a 1px border is drawn thinner than 1px.
  const scale = (typeof window === 'undefined' ? 1 : window.devicePixelRatio) || 1;
  const snap = (value: number) => Math.round(value * scale) / scale;
  const drawn = (width: number) =>
    width > 0 ? Math.max(1, Math.floor(width * scale + 0.001)) / scale : 0;
  const border = drawn(input.border);
  const button = {
    left: snap(input.button.left),
    right: snap(input.button.right),
    top: snap(input.button.top),
    bottom: snap(input.button.bottom),
  };
  const rw = (button.right - button.left) / 2;
  const rh = (button.bottom - button.top) / 2;
  const centre = button.left + rw;
  const middle = button.top + rh;
  // Drawn as if the panel were below: x from the button's centre, y from its middle towards the
  // panel; turned over where it is above.
  const reach = up ? middle - input.panel.bottom : input.panel.top - middle;
  const fullLeft = input.panel.left - centre;
  const fullRight = input.panel.right - centre;
  if (reach < rh - 0.5 || fullLeft > -rw + 0.5 || fullRight < rw - 0.5) return null;
  const p = Math.min(1, Math.max(0, progress));
  const lerp = (from: number, to: number) => from + (to - from) * p;
  const left = lerp(-rw, Math.min(fullLeft, -rw));
  const right = lerp(rw, Math.max(fullRight, rw));
  const height = lerp(2 * border, input.panel.bottom - input.panel.top);

  const radius = input.radius;
  const minCorner = Math.min(lengthPx(`${MIN_CORNER_REM}rem`), radius);
  const most = Math.min(FLARE, input.flare ?? FLARE);
  const flare = (beside: number) =>
    Math.max(0, Math.min(most, reach, beside - Math.min(minCorner, Math.max(0, beside))));
  const corner = (beside: number, curve: number) => Math.max(0, Math.min(radius, beside - curve));
  const besideLeft = -rw - left;
  const besideRight = right - rw;
  const flareLeft = flare(besideLeft);
  const flareRight = flare(besideRight);
  const cornerLeft = corner(besideLeft, flareLeft);
  const cornerRight = corner(besideRight, flareRight);
  const far = Math.max(0, Math.min(radius, height / 2, (right - left) / 2));
  const given = input.buttonRadius;
  const fit = (radius: number) => Math.max(0, Math.min(radius, rw, rh));
  const roundLeft = fit(typeof given === 'number' ? given : given.left);
  const roundRight = fit(typeof given === 'number' ? given : given.right);
  const L = reach;
  // Clockwise as drawn below the button: over its far side, down its right side and out along the
  // panel's edge, round the panel, and back along its edge and up the button's left side. The two
  // corners where the button's sides meet the panel's edge turn inwards: their radius is the curve.
  const frame: Corner[] = [
    { x: -rw, y: -rh, r: roundLeft },
    { x: rw, y: -rh, r: roundRight },
    { x: rw, y: L, r: flareRight },
    { x: right, y: L, r: cornerRight },
    { x: right, y: L + height, r: far },
    { x: left, y: L + height, r: far },
    { x: left, y: L, r: cornerLeft },
    { x: -rw, y: L, r: flareLeft },
  ];
  // In the window. Turned over (above), it runs the other way round: put back to clockwise.
  const corners = frame.map((c) => ({
    x: centre + c.x,
    y: up ? middle - c.y : middle + c.y,
    r: c.r,
  }));
  if (up) corners.reverse();

  // Its box on whole pixels of the window and of the screen too (every 2px of the window at 250%,
  // say): a box drawn a fraction off one is moved onto one, which put the shape half a pixel off the
  // button it meets. With a pixel of room each side for the smoothing of its edge.
  const unit = wholeOnBoth(scale);
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const boxLeft = Math.floor((Math.min(...xs) - 1) / unit) * unit;
  const boxTop = Math.floor((Math.min(...ys) - 1) / unit) * unit;
  const boxRight = Math.ceil((Math.max(...xs) + 1) / unit) * unit;
  const boxBottom = Math.ceil((Math.max(...ys) + 1) / unit) * unit;
  // The panel's padding box, which its absolutely placed children are placed from: inside its
  // border as laid out, its whole width, though drawn thinner at a scale that is not whole.
  const originX = input.panel.left + input.border;
  const originY = input.panel.top + input.border;
  // Cut off (input.cut), from the shape's box; the glass's box starts there, its top edge the cut:
  // a mask on the glass is not drawn where it blurs.
  const cut = input.cut === undefined || input.cut <= boxTop ? null : input.cut - boxTop;
  const glassTop = cut ?? -GLASS_REACH;

  // The panel as far as it is open, in the window.
  const openTop = up ? middle - L - height : middle + L;
  const panel = {
    left: centre + left,
    right: centre + right,
    top: openTop,
    bottom: openTop + height,
  };
  const [tl, tr, br, bl] = up
    ? [far, far, cornerRight, cornerLeft]
    : [cornerLeft, cornerRight, far, far];
  const px = (value: number) => `${n(value)}px`;
  return {
    box: {
      left: boxLeft - originX,
      top: boxTop - originY,
      width: boxRight - boxLeft,
      height: boxBottom - boxTop,
    },
    // Along the middle of the border: the outline's stroke covers the glass's smoothed edge.
    clip: outline(corners, border / 2, GLASS_REACH - boxLeft, -glassTop - boxTop),
    glassTop,
    edge: outline(corners, border / 2, -boxLeft, -boxTop),
    strokeWidth: border,
    panel: {
      left: panel.left - boxLeft,
      top: panel.top - boxTop,
      width: panel.right - panel.left,
      height: panel.bottom - panel.top,
      radius: [tl, tr, br, bl].map(px).join(' '),
      // The shadow falls only outside the shape: it falls downwards, and under a panel above its
      // button it fell on the neck and the button, a part of the shape darker from a straight line.
      clip: `${around(panel.right - panel.left, panel.bottom - panel.top, SHADOW_REACH, input.cut === undefined ? undefined : input.cut - panel.top)} ${outline(corners, 0, -panel.left, -panel.top)}`,
    },
    face: {
      left: input.button.left - boxLeft,
      top: input.button.top - boxTop,
      width: input.button.right - input.button.left,
      height: input.button.bottom - input.button.top,
    },
    cornerLeft,
    cornerRight,
    hidden: {
      left: panel.left - input.panel.left,
      top: panel.top - input.panel.top,
      right: input.panel.right - panel.right,
      bottom: input.panel.bottom - panel.bottom,
    },
    cut,
  };
}

/** A rectangle `reach` past a box `width` by `height` all round, as a path from the box's corner;
 *  its top no higher than `from` where given. */
function around(width: number, height: number, reach: number, from?: number): string {
  const top = Math.max(-reach, from ?? -reach);
  const [x0, y0, x1, y1] = [-reach, top, width + reach, height + reach].map(n);
  return `M ${x0} ${y0} H ${x1} V ${y1} H ${x0} Z`;
}

/**
 * The path of an outline of straight sides at right angles, its corners rounded, `inset` in from
 * them all round (its corners' radii less where they turn out, more where they turn in), moved by
 * (dx, dy). The corners run clockwise on the screen.
 */
function outline(given: Corner[], inset: number, dx: number, dy: number): string {
  const corners = straightened(given);
  const count = corners.length;
  const direction = (from: Corner, to: Corner) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  };
  const moved = corners.map((c, i) => {
    const into = direction(corners[(i + count - 1) % count], c);
    const out = direction(c, corners[(i + 1) % count]);
    // Turning right (clockwise): a corner that turns out. The inside is on the right of the way
    // round: a side running (x, y) has it at (-y, x).
    const convex = into.x * out.y - into.y * out.x > 0;
    return {
      x: c.x + inset * (-into.y - out.y),
      y: c.y + inset * (into.x + out.x),
      r: convex ? Math.max(0, c.r - inset) : c.r + inset,
      convex,
      into,
      out,
    };
  });
  // No two corners' curves take more than the side between them: both made smaller where they do.
  const fit = moved.map(() => 1);
  moved.forEach((c, i) => {
    const next = moved[(i + 1) % count];
    const side = Math.hypot(next.x - c.x, next.y - c.y);
    const wanted = c.r + next.r;
    if (wanted > side) {
      const share = wanted > 0 ? side / wanted : 1;
      fit[i] = Math.min(fit[i], share);
      fit[(i + 1) % count] = Math.min(fit[(i + 1) % count], share);
    }
  });
  const at = (x: number, y: number) => `${n(x + dx)} ${n(y + dy)}`;
  const parts = moved.map((c, i) => {
    const r = c.r * fit[i];
    const start = at(c.x - c.into.x * r, c.y - c.into.y * r);
    const lead = `${i === 0 ? 'M' : 'L'} ${start}`;
    if (r < 0.01) return lead;
    const end = at(c.x + c.out.x * r, c.y + c.out.y * r);
    return `${lead} A ${n(r)} ${n(r)} 0 0 ${c.convex ? 1 : 0} ${end}`;
  });
  return `${parts.join(' ')} Z`;
}

/** The corners where two fall in one place made one, and a corner the outline runs straight on
 *  through left out: a panel side in line with the button's, or the panel not yet open. */
function straightened(given: Corner[]): Corner[] {
  const corners = given.slice();
  for (let changed = true; changed && corners.length > 3;) {
    changed = false;
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      const next = corners[(i + 1) % corners.length];
      if (Math.abs(c.x - next.x) < 0.01 && Math.abs(c.y - next.y) < 0.01) {
        corners.splice(i, 1);
        changed = true;
        break;
      }
      const prev = corners[(i + corners.length - 1) % corners.length];
      const cross = (c.x - prev.x) * (next.y - c.y) - (c.y - prev.y) * (next.x - c.x);
      const ahead = (c.x - prev.x) * (next.x - c.x) + (c.y - prev.y) * (next.y - c.y);
      if (Math.abs(cross) < 0.0001 && ahead > 0) {
        corners.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return corners;
}

/** An easing as CSS's cubic-bezier() gives it, for the shape's opening and closing. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, s: number) =>
    3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let low = 0;
    let high = 1;
    let s = x;
    for (let i = 0; i < 24; i++) {
      s = (low + high) / 2;
      if (at(x1, x2, s) < x) low = s;
      else high = s;
    }
    return at(y1, y2, s);
  };
}

/**
 * Runs the shape from `from` to `to` over `duration` ms on the window's frames: `step` with how far
 * open it is (eased) and how far through the time (linear), drawn at once for the first frame;
 * `done` at the end. Returns what stops it.
 */
export function runShape(
  from: number,
  to: number,
  duration: number,
  ease: (t: number) => number,
  step: (progress: number, time: number) => void,
  done: () => void
): () => void {
  // Timed on the page's clock alone, on every frame too: a frame's own time is the browser's frame
  // clock, which need not be the page's (jsdom's is not), and measured against it the shape never
  // got to its end there. Nothing to run (0ms), it ends on the first frame.
  const start = performance.now();
  let frame = 0;
  const tick = () => {
    const time =
      duration > 0 ? Math.min(1, Math.max(0, (performance.now() - start) / duration)) : 1;
    step(from + (to - from) * ease(time), time);
    if (time >= 1) {
      frame = 0;
      done();
      return;
    }
    frame = requestAnimationFrame(tick);
  };
  step(from, 0);
  frame = requestAnimationFrame(tick);
  return () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
  };
}

/** How long the shape takes to grow out of its button, and back into it, in ms. */
export const SHAPE_OPENING_MS = 170;
export const SHAPE_CLOSING_MS = 140;
/** Its growing slows as it ends; its shrinking speeds up as it goes back into the button. */
export const shapeOpens = cubicBezier(0.2, 0.8, 0.2, 1);
export const shapeCloses = cubicBezier(0.4, 0, 1, 1);

/** How much of the panel's rows are seen at `progress`: none until the shape is a third open, all
 *  once it is open, so they come in as it grows and go first as it shrinks. */
export function rowsSeen(progress: number): number {
  return Math.min(1, Math.max(0, (progress - 0.35) / 0.65));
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
