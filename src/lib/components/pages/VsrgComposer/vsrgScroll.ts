// THE VSRG COMPOSER'S SCROLL MOTION, as plain arithmetic: no pixi and no DOM, so plain tests reach
// it. The renderer owns one Motion and reads it on its frames (VsrgComposerRenderer.onFrame).
//
// The scroll position here is a free time in ms (the time standing at the play bar), tied to no
// selection, so this is the Composer's motion with fewer kinds; the flick's numbers are the
// Composer's own ($cmp/canvasFlick), so both editors throw alike.
import {
  COAST_ARRIVAL_PX,
  COAST_DECAY_PER_MS,
  FLICK_MAX_SPEED_PX_PER_MS,
  FLICK_MIN_SPEED_PX_PER_MS,
  FLICK_WINDOW_MS,
} from '$cmp/canvasFlick';

/** How long an ease to a chosen time takes (a breakpoint, a snap settle, a snap-mode wheel step). */
export const SCROLL_EASE_MS = 140;

/**
 * How far, in screen px, a pointer travels from its press before the press is a drag rather than a
 * tap: a press that wobbles less than this still places its note. The Composer's number.
 */
export const DRAG_SLOP_PX = 3;

/** DOM_DELTA_LINE has no pixel definition; this is its conventional CSS-pixel approximation. */
const WHEEL_LINE_PX = 16;

/**
 * What the scroll is doing. `coasting` and `easing` are read off the clock on each frame
 * (motionPositionAt); `dragging` is written by the pointer that owns it, and `resting` is still.
 * Times are ms of song; `startMs` is on the performance.now() timeline, as a frame's time is.
 */
export type Motion =
  | { kind: 'resting' }
  | { kind: 'dragging'; pointerId: number }
  | { kind: 'coasting'; from: number; to: number; startMs: number; durationMs: number }
  | { kind: 'easing'; from: number; to: number; startMs: number; durationMs: number };

export type MovingMotion = Extract<Motion, { kind: 'coasting' | 'easing' }>;

/**
 * One pointer sample: its place along the time axis in screen px, measured the way later times are
 * drawn (rightwards in the horizontal layout, upwards in the vertical one), and the event's time.
 */
export type ScrollSample = { px: number; t: number };

/** Whether the motion moves by itself, i.e. keeps the frame loop running. */
export function isMoving(motion: Motion): motion is MovingMotion {
  return motion.kind === 'coasting' || motion.kind === 'easing';
}

/** Drops the samples older than FLICK_WINDOW_MS before `nowMs`, in place. */
export function pruneSamples(samples: ScrollSample[], nowMs: number): void {
  const windowStart = nowMs - FLICK_WINDOW_MS;
  let stale = 0;
  while (stale < samples.length && samples[stale].t < windowStart) stale++;
  if (stale > 0) samples.splice(0, stale);
}

/**
 * Where a moving motion puts the scroll at `nowMs`, or null when it does not move by itself.
 *
 * The elapsed time is clamped at 0: a motion stamped by an event handler can start later than the
 * frame that reads it (a frame begins before the events it delivers), and the Coast's exponential
 * would overshoot past `from` at a negative time. Both kinds return `to` exactly once their
 * duration has passed.
 */
export function motionPositionAt(motion: Motion, nowMs: number): number | null {
  if (motion.kind === 'resting' || motion.kind === 'dragging') return null;
  const elapsed = Math.max(0, nowMs - motion.startMs);
  if (elapsed >= motion.durationMs) return motion.to;
  if (motion.kind === 'coasting') {
    return motion.to - (motion.to - motion.from) * Math.exp(-COAST_DECAY_PER_MS * elapsed);
  }
  // easeOutCubic, as the Composer's ease: leaves at speed and lands softly
  const t = elapsed / motion.durationMs;
  return motion.from + (motion.to - motion.from) * (1 - (1 - t) ** 3);
}

/** An ease from where the scroll is to `to`, starting at `startMs`. */
export function easeMotion(from: number, to: number, startMs: number): MovingMotion {
  return { kind: 'easing', from, to, startMs, durationMs: SCROLL_EASE_MS };
}

/**
 * When a Coast over `distancePx` counts as arrived: the instant its remainder decays to
 * COAST_ARRIVAL_PX. Positive whenever the distance is above that, which coastFromRelease checks.
 */
export function coastDurationMs(distancePx: number): number {
  return Math.log(Math.abs(distancePx) / COAST_ARRIVAL_PX) / COAST_DECAY_PER_MS;
}

/**
 * THE FLICK DECISION: the Coast a release earns, or null for "settle as a drag does".
 *
 * The speed is one straight line through the samples still inside FLICK_WINDOW_MS at the release,
 * in screen px/ms, capped at FLICK_MAX_SPEED_PX_PER_MS before the zoom enters: fewer than two
 * fresh samples, no time between them, or a speed under FLICK_MIN_SPEED_PX_PER_MS is no throw.
 * Dragging towards later times' side brings earlier times to the play bar, so the song moves
 * against the pointer. The landing is the release plus v/λ in ms of song (through `scale`, px per
 * ms), clamped to [0, songDurationMs] and, given `snap`, put on a snap point. A landing within
 * COAST_ARRIVAL_PX of the release, or (snapped) on the point the settle would take anyway, is null.
 */
export function coastFromRelease(
  release: { position: number; samples: readonly ScrollSample[]; atMs: number },
  scale: number,
  songDurationMs: number,
  snap?: (ms: number) => number
): Extract<Motion, { kind: 'coasting' }> | null {
  if (!(scale > 0)) return null;
  const windowStart = release.atMs - FLICK_WINDOW_MS;
  let first: ScrollSample | null = null;
  let last: ScrollSample | null = null;
  for (const sample of release.samples) {
    if (sample.t < windowStart) continue;
    first ??= sample;
    last = sample;
  }
  if (first === null || last === null || first === last) return null;
  const dtMs = last.t - first.t;
  if (dtMs <= 0) return null;
  const speedPx = (last.px - first.px) / dtMs;
  if (Math.abs(speedPx) < FLICK_MIN_SPEED_PX_PER_MS) return null;
  const cappedPx = Math.min(Math.abs(speedPx), FLICK_MAX_SPEED_PX_PER_MS);
  const travelMs = (-Math.sign(speedPx) * cappedPx) / COAST_DECAY_PER_MS / scale;
  const from = release.position;
  let to = clampMs(from + travelMs, songDurationMs);
  if (snap) {
    to = clampMs(snap(to), songDurationMs);
    if (to === clampMs(snap(clampMs(from, songDurationMs)), songDurationMs)) return null;
  }
  const distancePx = Math.abs(to - from) * scale;
  if (distancePx <= COAST_ARRIVAL_PX) return null;
  return {
    kind: 'coasting',
    from,
    to,
    startMs: release.atMs,
    durationMs: coastDurationMs(distancePx),
  };
}

function clampMs(ms: number, songDurationMs: number): number {
  return Math.min(Math.max(ms, 0), Math.max(0, songDurationMs));
}

/**
 * The snap point nearest `ms` in an ascending grid, or `ms` itself when there is none. Before the
 * first point it is the first, past the last it is the last; halfway between two it is the later.
 */
export function nearestSnapPoint(snapPoints: readonly number[], ms: number): number {
  if (snapPoints.length === 0) return ms;
  let low = 0;
  let high = snapPoints.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (snapPoints[middle] < ms) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return snapPoints[0];
  if (low === snapPoints.length) return snapPoints[snapPoints.length - 1];
  const previous = snapPoints[low - 1];
  const next = snapPoints[low];
  return ms - previous < next - ms ? previous : next;
}

/**
 * The snap point one step from `ms` in `direction` (1 later, -1 earlier): the first point past it,
 * or the last point before it, so a time between two points steps onto its neighbour. Null when
 * there is none that way.
 */
export function stepSnapPoint(
  snapPoints: readonly number[],
  ms: number,
  direction: 1 | -1
): number | null {
  // a target reached by arithmetic may sit a rounding error off its point
  const epsilon = 1e-6;
  if (direction > 0) {
    for (let i = 0; i < snapPoints.length; i++)
      if (snapPoints[i] > ms + epsilon) return snapPoints[i];
    return null;
  }
  for (let i = snapPoints.length - 1; i >= 0; i--)
    if (snapPoints[i] < ms - epsilon) return snapPoints[i];
  return null;
}

/**
 * A wheel event's travel along the time axis, in screen px: lines are WHEEL_LINE_PX each, pages a
 * canvas length (`pageLengthPx`). In the horizontal layout whichever of deltaX and deltaY is the
 * larger carries it, so a trackpad's sideways swipe scrolls it; in the vertical layout deltaY.
 */
export function wheelPx(
  event: { deltaX: number; deltaY: number; deltaMode: number },
  pageLengthPx: number,
  horizontal: boolean
): number {
  const delta =
    horizontal && Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  // DOM_DELTA_LINE and DOM_DELTA_PAGE, written out so this module needs no DOM
  if (event.deltaMode === 1) return delta * WHEEL_LINE_PX;
  if (event.deltaMode === 2) return delta * pageLengthPx;
  return delta;
}
