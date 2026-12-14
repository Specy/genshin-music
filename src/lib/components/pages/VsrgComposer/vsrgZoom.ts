// THE VSRG COMPOSER'S ZOOM, as plain arithmetic beside its scroll (./vsrgScroll.ts): no pixi and no
// DOM, so plain tests reach it. The zoom is `scaling`, the slider's number: px per 100 ms of song.

/** The zoom's range, the page's slider's: 0.1 to 1.2 px per ms. */
export const MIN_SCALING = 10;
export const MAX_SCALING = 120;

/** How long a zoom gesture must rest before Scroll snap settles the canvas onto a snap point. */
export const ZOOM_SETTLE_MS = 100;

/**
 * How long the zoom rests before the hit objects are baked again at it, in ms. Longer than a
 * frame gap of a pinch or a slider drag, so a gesture under way rebuilds nothing.
 */
export const ZOOM_REBAKE_MS = 150;

/** `scaling` held to [MIN_SCALING, MAX_SCALING]; a value that is not a number is the lowest zoom. */
export function clampScaling(scaling: number): number {
  if (!(scaling >= MIN_SCALING)) return MIN_SCALING;
  return scaling > MAX_SCALING ? MAX_SCALING : scaling;
}

/**
 * THE SCROLL POSITION THAT KEEPS A TIME UNDER THE POINTER through a zoom, clamped to the song.
 *
 * Offsets are px along the time axis from the play bar, positive towards later times (right in the
 * horizontal layout, up in the vertical one). The time at `fromPx` under the old `scale` (px per
 * ms) is put at `toPx` under `newScale`: the same offset for a wheel, the pinch's new midpoint for a
 * pinch, whose fingers moving together then pan. Both offsets 0 anchors at the play bar, where the
 * timestamp does not move.
 */
export function zoomAnchoredTimestamp(
  timestamp: number,
  fromPx: number,
  scale: number,
  toPx: number,
  newScale: number,
  songDurationMs: number
): number {
  if (!(scale > 0) || !(newScale > 0)) return timestamp;
  const anchorTime = timestamp + fromPx / scale;
  const next = anchorTime - toPx / newScale;
  return Math.min(Math.max(next, 0), Math.max(0, songDurationMs));
}
