/**
 * THE VSRG COMPOSER CANVAS'S SEE-THROUGH LOOK, drawn into its colours where there is nothing to see
 * through to.
 *
 * Over a theme's background image the canvas is drawn at `opacity: 0.9` (VsrgComposerCanvas), so
 * that the image shows faintly through the chart. Where the page has no image, what is under the
 * canvas is one flat colour, the page's (`--html-background`, the theme's background made opaque),
 * and opacity costs the browser a blended pass over the whole canvas on every frame for a picture
 * that can be had for nothing: blending is linear, so a canvas drawn with every colour already
 * mixed 90 to 10 with that flat colour, and shown opaque, is the same picture. That is what
 * `canvasPaint` makes: the mix applied to every colour the canvas draws (the renderer's palette,
 * the track colours, the text), or nothing where there is an image to see through to.
 */

/** How much of what is under the canvas shows through it where it is see-through. */
export const CANVAS_SEE_THROUGH = 0.1;

/** A colour as the canvas draws it: an `0xRRGGBB` number in, the number to draw out. */
export type CanvasPaint = (rgb: number) => number;

const asIs: CanvasPaint = (rgb) => rgb;

/**
 * What the canvas draws each colour as: as it is when the page has a background image (the
 * canvas is see-through then), else mixed with `behind` (`0xRRGGBB`, the flat colour under the
 * canvas) as `opacity: 0.9` would mix it, each channel rounded as the browser rounds the blend.
 */
export function canvasPaint(hasBackgroundImage: boolean, behind: number): CanvasPaint {
  if (hasBackgroundImage) return asIs;
  const keep = 1 - CANVAS_SEE_THROUGH;
  const r = ((behind >> 16) & 0xff) * CANVAS_SEE_THROUGH;
  const g = ((behind >> 8) & 0xff) * CANVAS_SEE_THROUGH;
  const b = (behind & 0xff) * CANVAS_SEE_THROUGH;
  return (rgb) =>
    (Math.round(((rgb >> 16) & 0xff) * keep + r) << 16) |
    (Math.round(((rgb >> 8) & 0xff) * keep + g) << 8) |
    Math.round((rgb & 0xff) * keep + b);
}

/** `0xRRGGBB` as `#rrggbb`. */
export function rgbHex(rgb: number): string {
  return `#${rgb.toString(16).padStart(6, '0')}`;
}
