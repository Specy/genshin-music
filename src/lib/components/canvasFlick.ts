// THE FLICK AND THE COAST, shared by the canvases that scroll by hand (the Composer's
// ComposerRenderer and the VSRG Composer's vsrgScroll.ts), so that a throw feels the same in both
// editors. A release reads its speed off the pointer's last moments; a fast enough one Coasts,
// slowing by an exponential decay to a landing fixed at the release.

/**
 * THE FLICK'S MEMORY, in ms: a release's velocity is read from the pointer samples in this
 * trailing window and from nothing older. Reading the speed AT the release rather than over the
 * gesture is what makes drag-pause-release measure ~0 - a stilled pointer's samples age out of the
 * window, so the release finds no fresh pair to read a speed from and settles as an ordinary drag.
 * The window also bounds the samples array: every push prunes to it, so a 1000Hz mouse holds ~100
 * entries and a long gesture buys no more.
 */
export const FLICK_WINDOW_MS = 100;

/**
 * The speed at which a drag's release becomes a FLICK, in SCREEN px/ms - at or above this the
 * release Coasts, below it the drag settles as it would without one. Stated at the hand and not on
 * the content, for the reason a drag's slop is: what counts as a throw does not change when the
 * canvas is zoomed under it. Velocity-only, with no distance requirement - the window above
 * already guarantees the speed is CURRENT.
 */
export const FLICK_MIN_SPEED_PX_PER_MS = 0.4;

/**
 * The cap on what a release can claim, in the same units. The Coast's travel is
 * speed / COAST_DECAY_PER_MS, so without a cap one spuriously fast sample pair (touch drivers
 * interpolate) buys an arbitrarily long throw; at the cap the travel is 3 / 0.0035 ≈ 857px, about
 * half a wide canvas, which is as far as a flick should ever carry.
 */
export const FLICK_MAX_SPEED_PX_PER_MS = 3;

/**
 * λ of the Coast's exponential decay, per ms: position(t) = to − (to − from) * e^(−λ * elapsed),
 * which departs at λ * (to − from) per ms - and `to` is CHOSEN as the release position plus v/λ
 * (rounded, clamped), so the Coast leaves at the release's own speed and the handoff from the
 * finger has no jerk in it. The same λ fixes the feel: ~63% of the remaining distance is gone
 * every 1/λ ≈ 286ms.
 */
export const COAST_DECAY_PER_MS = 0.0035;

/**
 * The remainder at which a Coast counts as ARRIVED, in px. An exponential never reaches its
 * target, so the duration is fixed at birth as the time the remainder takes to decay to this -
 * ln(distancePx / this) / λ - and the position is `to` exactly from then on, the same arrival
 * pattern an ease uses. Half a pixel is invisible at any zoom, and it doubles as the
 * degenerate-Coast test: a landing this close to the release position is not a motion at all.
 */
export const COAST_ARRIVAL_PX = 0.5;
