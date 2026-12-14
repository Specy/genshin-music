import type { ColorInstance } from 'color';
import {
  DARKER,
  LIGHTER,
  composerBeatColumns,
  seenLightness,
  seenRoom,
  stepSeenOrFlip,
} from '$core/theme/colourScales';

//The scales and the beat columns live in core, where the Track Palette measures against them too;
//re-exported so that what imported them from here still finds them.
export {
  GRID_DARK_BEAT_STEP,
  GRID_LIGHT_BEAT_STEP,
  oklabColour,
  oklabLightness,
  seenLightness,
} from '$core/theme/colourScales';

/**
 * THE COMPOSER GRID'S QUIET COLOURS - the two beat columns, the lines between columns and the rows
 * that take no note - worked out from the theme's primary, so they read the same on every theme.
 *
 * EVERY STEP IS MEASURED IN SEEN LIGHTNESS ($core/theme/colourScales), and only the lightness
 * moves: the hue stays, so a line over a tempo column is a tone of that column, never a grey. Two
 * scales were tried before this one and each failed on some themes:
 *  - a WCAG contrast ratio asks for a huge step near black, which turned a near-black theme's rows
 *    into pitch-black bands;
 *  - OKLab lightness treats every step as equal, but a real screen has glare and room light on it
 *    that flatten its darkest tones, so the same OKLab step looked weaker on the near-black themes
 *    (Snowy Night, Sky Music, Hacker, Pink) than on the rest.
 * Seen lightness is the cube-root lightness both of those are built on, with a little glare added
 * to the light - far less than WCAG's, enough to even the near-black themes out.
 *
 * LINES AND UNAVAILABLE ROWS GO DARKER than the column under them - lines as grooves, the way the
 * Classic theme's fixed #333333 always drew them (lighter lines over every column read as a haze),
 * rows as the black keys of a DAW - on a light theme as much as on a dark one. Only a theme so dark
 * there is no seen room below its columns steps them lighter, and THAT IS DECIDED ONCE PER THEME,
 * never per column: deciding it per column gave one beat's columns black rows and the other's grey.
 * A column with a colour OF ITS OWN (a tempo changer) still sinks wherever it has the room: it is
 * no near-twin of a beat column, and a lifted row on it read as the old pastel wash.
 *
 * The beats alone go the theme's way: up from the canvas on a dark theme, down on a light one.
 */

/** A line between two columns, from the column it is drawn on. */
export const GRID_LINE_STEP = 6.4;
/**
 * The least a sinking line may step: where a column has less seen room than a whole line step below
 * it (Midnight Gold's darker beat has about 4.7), the line goes as deep as there is room for, and a
 * theme whose darker beat has less than this lifts its lines instead.
 */
export const GRID_LINE_MIN_STEP = 4;
/** The line after every fourth column, where a bar ends. */
export const GRID_BAR_LINE_STEP = 8.8;
/**
 * The hatch lines on a row inside the Editable Zone that maps to no button. A 1px diagonal every
 * GRID_HATCH_SPACING px covers a fraction of the row, so this step is bigger than a band's would be
 * and the row still reads fainter than a line.
 */
export const GRID_INERT_ROW_STEP = 5;

/**
 * How much of the colour under it each kept (the beats' own are in colourScales): a line a tone of
 * its column, an unavailable row mostly grey with the column's hue.
 */
const LINE_CHROMA = 0.8;
const INERT_ROW_CHROMA = 0.5;

export interface ComposerGridPalette {
  /** The two beat columns' backgrounds. */
  light: ColorInstance;
  dark: ColorInstance;
  /** The line at the right edge of a column drawn on `background`; `bar` for a bar's last column. */
  line(background: ColorInstance, bar?: boolean): ColorInstance;
  /**
   * An unavailable row's hatch lines over `background`: the column's own colour, sunk (or lifted)
   * and greyed.
   * `ownColour` for a column whose colour is not the theme's (a tempo changer), which sinks when it can.
   */
  inertRow(background: ColorInstance, ownColour?: boolean): ColorInstance;
}

/** The grid's colours for a theme whose empty canvas is `primary`. */
export function composerGridPalette(primary: ColorInstance): ComposerGridPalette {
  const { light, dark } = composerBeatColumns(primary);
  //the darker of the two (on a light theme that is the one the beats call `light`)
  const darkest = seenLightness(light) < seenLightness(dark) ? light : dark;
  //sinks by `step`, or as deep as the column has room for, when the theme's darkest beat has at
  //least `least` of room below it; otherwise (a near-black theme) lifts by the whole step - decided
  //for the theme, so both beats always agree. `own` (a tempo column) decides by its own room alone.
  const sinkOrLift = (least: number, chroma: number) => {
    const themeSinks = seenRoom(darkest, chroma, DARKER) >= least;
    return (background: ColorInstance, step: number, own = false) => {
      const room = seenRoom(background, chroma, DARKER);
      if ((!themeSinks && !own) || room < least) {
        return stepSeenOrFlip(background, step, chroma, LIGHTER);
      }
      return stepSeenOrFlip(background, Math.min(step, room), chroma, DARKER);
    };
  };
  //LINES ARE GROOVES: darker than their column, the way the Classic theme's fixed #333333 always
  //drew them - light lines over every column read as a haze.
  const lineStep = sinkOrLift(GRID_LINE_MIN_STEP, LINE_CHROMA);
  //...and the hatch on unavailable rows follows them down, never deeper than they go
  const hatchStep = sinkOrLift(GRID_LINE_MIN_STEP, INERT_ROW_CHROMA);
  return {
    light,
    dark,
    line: (background, bar = false) =>
      lineStep(background, bar ? GRID_BAR_LINE_STEP : GRID_LINE_STEP),
    inertRow: (background, ownColour = false) =>
      hatchStep(background, GRID_INERT_ROW_STEP, ownColour),
  };
}
