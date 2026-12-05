import Color, { type ColorInstance } from 'color';

/**
 * THE COMPOSER GRID'S QUIET COLOURS - the two beat columns, the lines between columns and the rows
 * that take no note - worked out from the theme's primary, so they read the same on every theme.
 *
 * EVERY STEP IS MEASURED IN SEEN LIGHTNESS (seenLightness below), and only the lightness moves: the
 * hue stays, so a line over a tempo column is a tone of that column, never a grey. Two scales were
 * tried before this one and each failed on some themes:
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

/** The light added for screen glare, as a share of white (WCAG uses 0.05). */
const GLARE = 0.02;

/**
 * The two beat columns, from the empty canvas, in seen lightness (0 to 100): the pair the Classic
 * theme has always drawn (HSL lighten 0.1 and darken 0.03 of its primary, measured on this scale),
 * now given to every theme. The darker beat sits just the other side of the canvas.
 */
export const GRID_LIGHT_BEAT_STEP = 2.6;
export const GRID_DARK_BEAT_STEP = -0.8;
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
 * How much of the colour under it each kept: the beats Classic's (its lighter beat 8% more colourful;
 * the nearly-black branch the darker themes took made it a third more, which read as "bright"), a
 * line a tone of its column, an unavailable row mostly grey with the column's hue.
 */
const LIGHT_BEAT_CHROMA = 1.08;
const DARK_BEAT_CHROMA = 1;
const LINE_CHROMA = 0.8;
const INERT_ROW_CHROMA = 0.5;
/** OKLab lightness above which a canvas counts as light, and its beats step down from it. */
const LIGHT_THEME_LIGHTNESS = 62;

type Direction = 1 | -1;
const LIGHTER: Direction = 1;
const DARKER: Direction = -1;
type Lab = [lightness: number, a: number, b: number];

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

//OKLab (Björn Ottosson's matrices), lightness on 0 to 100. Written out here because the `color`
//package's typings do not declare its own oklab() conversion.
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function toOklab(color: ColorInstance): Lab {
  const [r, g, b] = color
    .rgb()
    .array()
    .map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
    100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s),
    100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s),
  ];
}

function fromOklab([lightness, a, b]: Lab): ColorInstance {
  const L = lightness / 100;
  const l = (L + (0.3963377774 * a) / 100 + (0.2158037573 * b) / 100) ** 3;
  const m = (L - (0.1055613458 * a) / 100 - (0.0638541728 * b) / 100) ** 3;
  const s = (L - (0.0894841775 * a) / 100 - (1.291485548 * b) / 100) ** 3;
  const channel = (v: number) => Math.round(Math.min(1, Math.max(0, toGamma(v))) * 255);
  return Color.rgb(
    channel(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    channel(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    channel(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  );
}

/** A colour's OKLab lightness, 0 to 100. */
export function oklabLightness(color: ColorInstance): number {
  return toOklab(color)[0];
}

/** A colour's OKLab a and b, the colour without its lightness. */
export function oklabColour(color: ColorInstance): [a: number, b: number] {
  const [, a, b] = toOklab(color);
  return [a, b];
}

/** How light a colour looks on a screen with a little glare on it, 0 to 100. */
export function seenLightness(color: ColorInstance): number {
  const [r, g, b] = color
    .rgb()
    .array()
    .map((v) => toLinear(v / 255));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 100 * Math.cbrt((luminance + GLARE) / (1 + GLARE));
}

/**
 * `base` moved along its OKLab lightness in `side` (its colour scaled by `chroma`) until its seen
 * lightness has changed by `step`, or null when that side has not got the room.
 */
function stepSeen(
  base: ColorInstance,
  step: number,
  chroma: number,
  side: Direction
): ColorInstance | null {
  const [lightness, a, b] = toOklab(base);
  const seen = seenLightness(base);
  const at = (move: number) =>
    fromOklab([Math.min(100, Math.max(0, lightness + move * side)), a * chroma, b * chroma]);
  const reached = (color: ColorInstance) => Math.abs(seenLightness(color) - seen) >= step;
  const room = side > 0 ? 100 - lightness : lightness;
  if (!reached(at(room))) return null;
  let low = 0;
  let high = room;
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (reached(at(middle))) high = middle;
    else low = middle;
  }
  return at(high);
}

/** How much seen lightness `base` has left in `side`, its colour scaled by `chroma`. */
function seenRoom(base: ColorInstance, chroma: number, side: Direction): number {
  const [, a, b] = toOklab(base);
  const end = fromOklab([side > 0 ? 100 : 0, a * chroma, b * chroma]);
  return Math.abs(seenLightness(end) - seenLightness(base)) - 0.05;
}

/** `stepSeen`, falling back to the other side and then to the furthest it can go: never null. */
function stepSeenOrFlip(
  base: ColorInstance,
  step: number,
  chroma: number,
  side: Direction
): ColorInstance {
  return (
    stepSeen(base, step, chroma, side) ??
    stepSeen(base, step, chroma, -side as Direction) ??
    fromOklab([side > 0 ? 100 : 0, 0, 0])
  );
}

/** The grid's colours for a theme whose empty canvas is `primary`. */
export function composerGridPalette(primary: ColorInstance): ComposerGridPalette {
  const canvas = primary.alpha(1);
  const away: Direction = oklabLightness(canvas) < LIGHT_THEME_LIGHTNESS ? 1 : -1;
  const beat = (step: number, chroma: number) =>
    stepSeenOrFlip(canvas, Math.abs(step), chroma, step >= 0 ? away : (-away as Direction));
  const light = beat(GRID_LIGHT_BEAT_STEP, LIGHT_BEAT_CHROMA);
  const dark = beat(GRID_DARK_BEAT_STEP, DARK_BEAT_CHROMA);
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
