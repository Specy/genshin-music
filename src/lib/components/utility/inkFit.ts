/**
 * A glyph's INK as [width, height], in fractions of its viewBox's HEIGHT: what is actually drawn,
 * not the viewBox, which pads each glyph differently (measured with getBBox). Font Awesome centres
 * the ink in the viewBox, so centring the svg centres the ink.
 */
export type Ink = readonly [number, number];

/**
 * HOW TALL TO DRAW A GLYPH'S VIEWBOX, as a multiple of one length `side`, so that glyphs drawn
 * side by side read as one size (user, 2026-12-08): every glyph's ink takes the AREA of a `side`
 * square - an X and a gear then weigh about the same, where equal heights make the X tiny and
 * equal widths make a house huge - and none is longer than `longest` times `side` on its long
 * side, so a tall question mark or a wide book does not outgrow the rest.
 *
 * Used by the rails (RailIcon.svelte) and the songs' place marks (PlaceIcon/PlaceMark.svelte).
 */
export function inkScale(ink: Ink, longest = Infinity): number {
  const [width, height] = ink;
  return Math.min(1 / Math.sqrt(width * height), longest / Math.max(width, height));
}
