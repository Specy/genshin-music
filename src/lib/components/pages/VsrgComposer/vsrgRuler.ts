// THE VSRG COMPOSER'S TIME RULER, as plain arithmetic beside its scroll and zoom (./vsrgScroll.ts,
// ./vsrgZoom.ts): no pixi and no DOM, so plain tests reach it. The renderer draws the band; this
// says how thick it is, which snap lines carry a label, and what each label reads.
//
// The axis is time in ms, not the Composer's columns: only the type size and the label spacing are
// taken from its Column Ruler (../Composer/columnRuler.ts), by import.
import { COLUMN_RULER_LABEL_FONT_PX, MIN_LABEL_SPACING_PX } from '$cmp/pages/Composer/columnRuler';

export { COLUMN_RULER_LABEL_FONT_PX as RULER_LABEL_FONT_PX };

/** The band's height in the horizontal layout, between the top strip and the lanes: the Composer's. */
export const RULER_BAND_PX = 20;

/**
 * The gutter's width down the left edge in the vertical layout: 3rem at the default 16px root,
 * which holds `0:00.0` in the ruler's monospace face (six characters, about 40px at
 * RULER_LABEL_FONT_PX) beside its tick. A time of ten minutes or more with tenths is one character
 * wider than the gutter has room for.
 */
export const RULER_GUTTER_PX = 48;

/**
 * The closest two labels stand along the time axis in the vertical layout, in px. There they stack
 * one over the other, so what has to fit between two lines is a label's height and not its width:
 * twice the type size is its line box (~13px) and as much clear air again, nearly.
 */
export const RULER_VERTICAL_LABEL_SPACING_PX = 2 * COLUMN_RULER_LABEL_FONT_PX;

/** How thick the band is across the time axis, in px, in each layout. */
export function rulerBandSize(isHorizontal: boolean): number {
  return isHorizontal ? RULER_BAND_PX : RULER_GUTTER_PX;
}

/** The closest two labels may stand along the time axis, in px, in each layout. */
export function rulerMinLabelSpacing(isHorizontal: boolean): number {
  return isHorizontal ? MIN_LABEL_SPACING_PX : RULER_VERTICAL_LABEL_SPACING_PX;
}

/**
 * EVERY HOW MANY ENTRIES OF `snapPoints` A LABEL STANDS, at a snap interval of `snapIntervalPx`
 * with `snapPoint` entries to a beat: every snap line when they are `minSpacingPx` apart
 * themselves, otherwise the fewest of 1, 2, 4, 8... beats that are. A label then stands on every
 * entry whose index is a multiple of the answer, which is a beat's line whenever the answer is not 1.
 *
 * A snap interval that is not a positive number (a canvas not measured yet, a tempo of 0) answers a
 * beat rather than looping.
 */
export function rulerLabelStep(
  snapIntervalPx: number,
  snapPoint: number,
  minSpacingPx: number
): number {
  const perBeat = Math.max(1, Math.round(snapPoint) || 1);
  if (!(snapIntervalPx > 0) || !Number.isFinite(snapIntervalPx)) return perBeat;
  if (snapIntervalPx >= minSpacingPx) return 1;
  const beatPx = snapIntervalPx * perBeat;
  let beats = 1;
  while (beats * beatPx < minSpacingPx) beats *= 2;
  return beats * perBeat;
}

/**
 * Whether labels `stepMs` apart print tenths (`0:04.5`): closer than a second, where whole seconds
 * would print the same reading twice. A hair of float error is forgiven, so that two beats at 120
 * bpm, worked out as 2 x 500 ms, read whole seconds.
 */
export function rulerLabelsShowTenths(stepMs: number): boolean {
  return stepMs < 1000 - 1e-6;
}

function twoDigits(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

/**
 * A label's text: its line's time as `m:ss`, or `m:ss.d` with `tenths`, rounded to what it prints
 * (as the app's formatMs rounds seconds).
 */
export function rulerLabelText(ms: number, tenths: boolean): string {
  const time = Math.max(0, ms);
  if (tenths) {
    const total = Math.round(time / 100);
    return `${Math.floor(total / 600)}:${twoDigits(Math.floor(total / 10) % 60)}.${total % 10}`;
  }
  const seconds = Math.round(time / 1000);
  return `${Math.floor(seconds / 60)}:${twoDigits(seconds % 60)}`;
}

/**
 * How many labels one paint may draw on a time axis `lengthPx` long, whatever the zoom, so that the
 * pool is sized once per canvas and not on every zoom step. They are at least `minSpacingPx` apart,
 * and the window reaches at most one label spacing past the axis's start (a snap interval when every
 * snap line is labelled, `minSpacingPx` at most otherwise): ceil(length / spacing) + 2, and one to
 * spare.
 */
export function rulerLabelRoom(lengthPx: number, minSpacingPx: number): number {
  if (!(minSpacingPx > 0) || !(lengthPx > 0)) return 4;
  return Math.ceil(lengthPx / minSpacingPx) + 3;
}
