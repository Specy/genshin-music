// THE ZOOM GESTURES, shared by the canvases that zoom by hand (the Composer's Pro View and the VSRG
// Composer), so that a wheel notch and a pinch zoom alike in both editors. Plain arithmetic: each
// answers a multiplier, and the caller multiplies its own zoom by it and clamps the product to its
// own range.

/**
 * HOW FAST A WHEEL ZOOMS, per pixel of delta: the exponent in the multiplier below.
 *
 * EXPONENTIAL and not linear, because zoom is a ratio: one notch has to feel the same at 0.5x as at
 * 3x, and adding a constant would make the first half of the range crawl and the second half jump.
 * The rate is set from the two hardware cadences this has to serve at once — a mouse notch is
 * ~100px of delta and asks for ~1.28x (about seven notches from one end of the range to the other),
 * while a trackpad pinch arrives as a stream of 1-10px deltas and moves ~1.003-1.03x each, which is
 * what makes it feel continuous.
 */
export const PRO_ZOOM_WHEEL_RATE = 0.0025;

/**
 * THE MULTIPLIER ONE WHEEL EVENT ASKS FOR — `exp(−delta × rate)`, so up (a negative delta, the
 * "zoom in" direction on every platform) magnifies and down shrinks.
 *
 * It is a multiplier and not a zoom, deliberately: this function knows nothing about where the zoom
 * IS, so the caller multiplies its own current zoom by it and clamps the product to its own range.
 * A non-finite delta answers 1 rather than poisoning that product.
 */
export function wheelZoomFactor(deltaPx: number): number {
  if (!Number.isFinite(deltaPx)) return 1;
  return Math.exp(-deltaPx * PRO_ZOOM_WHEEL_RATE);
}

/** Two pointers' positions, as the pinch below measures them, in whatever space the caller uses. */
export interface PinchPoint {
  x: number;
  y: number;
}

/**
 * A TWO-FINGER PINCH, MEASURED: how far apart the fingers are and where the gesture is centred.
 *
 * `distance` is the full 2D distance and not one axis's component alone, which is what makes a
 * pinch held at any angle work; the centre is the focal point the zoom is anchored at (what is under
 * the middle of the two fingers stays under it), given in both axes so that each canvas reads the
 * one its zoom runs along.
 */
export function pinchSpan(
  a: PinchPoint,
  b: PinchPoint
): { distance: number; centerX: number; centerY: number } {
  return {
    distance: Math.hypot(b.x - a.x, b.y - a.y),
    centerX: (a.x + b.x) / 2,
    centerY: (a.y + b.y) / 2,
  };
}

/**
 * THE MULTIPLIER A PINCH ASKS FOR: how much the fingers' separation has grown since it was last
 * measured. Fingers twice as far apart mean content twice as large.
 *
 * Read against the PREVIOUS measurement rather than the gesture's start, so the caller applies it
 * incrementally: the zoom that comes back is already clamped by the range, and an incremental
 * measure means reversing a pinch that hit an end starts moving again at once instead of having to
 * undo the excess it never applied.
 *
 * A degenerate span — two fingers landing on the same point, or a zero previous distance — answers
 * 1: there is no ratio between nothing and something.
 */
export function pinchZoomFactor(previousDistance: number, distance: number): number {
  if (!(previousDistance > 0) || !(distance > 0)) return 1;
  return distance / previousDistance;
}
