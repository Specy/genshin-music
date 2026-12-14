import type { ColorInstance } from 'color';
import type { Theme } from '$core/theme/ThemeProvider.svelte';

/**
 * THE PLAY COLUMN'S COLOUR, in ONE place for the two things that paint it: ThemeVars publishes it
 * as `--vsrg-playfield`, the background of the column's wrapper (VsrgPlayerCanvas) and the colour
 * the overlays on it are read against, and VsrgPlayerRenderer clears its canvas to it. Both take
 * its CSS string (`toString()`), so the canvas and the wrapper under it are the same colour to the
 * last digit the string has. Opaque whatever the theme's background is, so that the canvas over it
 * can be opaque too.
 */
export function vsrgPlayfield(theme: Theme): ColorInstance {
  return theme.layer('background', 0.18, 0.06).alpha(1);
}
