import Color, {type ColorInstance} from 'color'

/**
 * THE SCALES THE THEME'S WORKED-OUT COLOURS ARE MEASURED ON: OKLab, and the seen lightness the
 * composer grid's quiet colours step by (composerGridPalette, whose header records the scales that
 * were tried before this one and why they failed). Also the grid's two beat columns, because the
 * Track Palette ($core/theme/trackPalette) has to stand off them and core may not reach into
 * components.
 *
 * Moved here from composerGridPalette.ts as they were, character for character: its output is
 * pinned by test/composerGridPalette.test.ts, and a changed rounding anywhere below would move
 * every theme's grid.
 */

/** The light added for screen glare, as a share of white (WCAG uses 0.05). */
const GLARE = 0.02

/**
 * The two beat columns, from the empty canvas, in seen lightness (0 to 100): the pair the Classic
 * theme has always drawn (HSL lighten 0.1 and darken 0.03 of its primary, measured on this scale),
 * now given to every theme. The darker beat sits just the other side of the canvas.
 */
export const GRID_LIGHT_BEAT_STEP = 2.6
export const GRID_DARK_BEAT_STEP = -0.8

/**
 * How much of the canvas' colour each beat keeps: Classic's, its lighter beat 8% more colourful (the
 * nearly-black branch the darker themes took made it a third more, which read as "bright").
 */
const LIGHT_BEAT_CHROMA = 1.08
const DARK_BEAT_CHROMA = 1
/** OKLab lightness above which a canvas counts as light, and its beats step down from it. */
const LIGHT_THEME_LIGHTNESS = 62

export type Direction = 1 | -1
export const LIGHTER: Direction = 1
export const DARKER: Direction = -1
export type Lab = [lightness: number, a: number, b: number]

//OKLab (Björn Ottosson's matrices), lightness on 0 to 100. Written out here because the `color`
//package's typings do not declare its own oklab() conversion.
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)

export function toOklab(color: ColorInstance): Lab {
    const [r, g, b] = color
        .rgb()
        .array()
        .map((v) => toLinear(v / 255))
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return [
        100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
        100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s),
        100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s),
    ]
}

/** An OKLab colour's linear sRGB channels, 0 to 1 inside the gamut and past it outside. */
export function oklabToLinearRgb([lightness, a, b]: Lab): [r: number, g: number, b: number] {
    const L = lightness / 100
    const l = (L + (0.3963377774 * a) / 100 + (0.2158037573 * b) / 100) ** 3
    const m = (L - (0.1055613458 * a) / 100 - (0.0638541728 * b) / 100) ** 3
    const s = (L - (0.0894841775 * a) / 100 - (1.291485548 * b) / 100) ** 3
    return [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ]
}

/** An OKLab colour as sRGB, a channel outside the gamut clipped to it. */
export function fromOklab(lab: Lab): ColorInstance {
    const channel = (v: number) => Math.round(Math.min(1, Math.max(0, toGamma(v))) * 255)
    const [r, g, b] = oklabToLinearRgb(lab)
    return Color.rgb(channel(r), channel(g), channel(b))
}

/** A colour's OKLab lightness, 0 to 100. */
export function oklabLightness(color: ColorInstance): number {
    return toOklab(color)[0]
}

/** A colour's OKLab a and b, the colour without its lightness. */
export function oklabColour(color: ColorInstance): [a: number, b: number] {
    const [, a, b] = toOklab(color)
    return [a, b]
}

/** How light a colour looks on a screen with a little glare on it, 0 to 100. */
export function seenLightness(color: ColorInstance): number {
    const [r, g, b] = color
        .rgb()
        .array()
        .map((v) => toLinear(v / 255))
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return 100 * Math.cbrt((luminance + GLARE) / (1 + GLARE))
}

/**
 * `base` moved along its OKLab lightness in `side` (its colour scaled by `chroma`) until its seen
 * lightness has changed by `step`, or null when that side has not got the room.
 */
export function stepSeen(
    base: ColorInstance,
    step: number,
    chroma: number,
    side: Direction
): ColorInstance | null {
    const [lightness, a, b] = toOklab(base)
    const seen = seenLightness(base)
    const at = (move: number) =>
        fromOklab([Math.min(100, Math.max(0, lightness + move * side)), a * chroma, b * chroma])
    const reached = (color: ColorInstance) => Math.abs(seenLightness(color) - seen) >= step
    const room = side > 0 ? 100 - lightness : lightness
    if (!reached(at(room))) return null
    let low = 0
    let high = room
    for (let i = 0; i < 24; i++) {
        const middle = (low + high) / 2
        if (reached(at(middle))) high = middle
        else low = middle
    }
    return at(high)
}

/** How much seen lightness `base` has left in `side`, its colour scaled by `chroma`. */
export function seenRoom(base: ColorInstance, chroma: number, side: Direction): number {
    const [, a, b] = toOklab(base)
    const end = fromOklab([side > 0 ? 100 : 0, a * chroma, b * chroma])
    return Math.abs(seenLightness(end) - seenLightness(base)) - 0.05
}

/** `stepSeen`, falling back to the other side and then to the furthest it can go: never null. */
export function stepSeenOrFlip(
    base: ColorInstance,
    step: number,
    chroma: number,
    side: Direction
): ColorInstance {
    return (
        stepSeen(base, step, chroma, side) ??
        stepSeen(base, step, chroma, -side as Direction) ??
        fromOklab([side > 0 ? 100 : 0, 0, 0])
    )
}

/** Whether a canvas counts as light: its beats step down from it, and what is drawn on it is dark. */
export function isLightCanvas(primary: ColorInstance): boolean {
    return oklabLightness(primary.alpha(1)) >= LIGHT_THEME_LIGHTNESS
}

/**
 * The composer's two beat columns for a theme whose empty canvas is `primary`. The beats alone go
 * the theme's way: up from the canvas on a dark theme, down on a light one.
 */
export function composerBeatColumns(primary: ColorInstance): {light: ColorInstance; dark: ColorInstance} {
    const canvas = primary.alpha(1)
    const away: Direction = oklabLightness(canvas) < LIGHT_THEME_LIGHTNESS ? 1 : -1
    const beat = (step: number, chroma: number) =>
        stepSeenOrFlip(canvas, Math.abs(step), chroma, step >= 0 ? away : (-away as Direction))
    return {
        light: beat(GRID_LIGHT_BEAT_STEP, LIGHT_BEAT_CHROMA),
        dark: beat(GRID_DARK_BEAT_STEP, DARK_BEAT_CHROMA),
    }
}
