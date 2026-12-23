import type {ColorInstance} from 'color'
import {TRACK_COLOR_COUNT} from '$core/Songs/trackColor'
import {ThemeProvider} from './ThemeProvider.svelte'
import {
    composerBeatColumns,
    fromOklab,
    isLightCanvas,
    oklabToLinearRgb,
    seenLightness,
    toOklab,
    type Lab,
} from './colourScales'

/**
 * THE TRACK PALETTE (CONTEXT.md, ADR-0031): the colours the Track Colours 1 to TRACK_COLOR_COUNT
 * stand for in the theme in use. No theme stores them and nobody picks them: they are worked out
 * here from three of the theme's colours, on the scales the composer grid already uses
 * (colourScales: OKLab, with lightness and chroma on 0 to 100, and seen lightness).
 *
 * THE RULE, as the owner chose it from real swatches:
 *  - colour 1 is the theme's `composer_secondary_layer` itself, the same RGB. Every song written
 *    before Track Colours is drawn in it, so it may not move by a single level;
 *  - the other five go round the WHOLE colour wheel from colour 1's hue, in one lightness and one
 *    strength taken from the theme's own layer colours, so a pastel theme gets pastels and a vivid
 *    theme vivid colours;
 *  - the hues next to the current track's colour (`composer_main_layer`, the filled block) are left
 *    out, and the six spread evenly over what is left of the wheel;
 *  - the low numbers are the furthest apart: 1, 2 and 3 a third of the wheel that is left from each
 *    other, and 4, 5 and 6 in the gaps between them, so whoever colours two or three tracks gets the
 *    best separation the palette has;
 *  - each of the five stands a least seen-lightness distance off both beat columns, since its marks
 *    are 2 to 3 px strokes and small dots drawn over them.
 *
 * Every number below is a first guess the owner tunes by eye on every built-in theme.
 */

/**
 * The band of OKLab lightness the five worked-out colours are pulled into on a DARK canvas: the
 * secondary layer's own lightness when it falls inside, else the nearer end. Raising the minimum
 * lifts the darkest theme's colours off the canvas (and washes them toward pastel); lowering the
 * maximum keeps a near-white secondary layer from giving five near-whites, which have no room for
 * colour.
 */
const DARK_CANVAS_LIGHTNESS_MIN = 70
const DARK_CANVAS_LIGHTNESS_MAX = 84
/**
 * The same band on a LIGHT canvas, where the marks are darker than the canvas. The minimum is what a
 * near-black secondary layer (Forest Pine's #163327, Deep Burgundy's #260d15) is lifted to: dark
 * enough to read on the cream, light enough to show its hue at all.
 */
const LIGHT_CANVAS_LIGHTNESS_MIN = 46
const LIGHT_CANVAS_LIGHTNESS_MAX = 58
/**
 * The band of OKLab chroma (strength) the five are drawn at: the stronger of the theme's two layer
 * colours, held inside it. The minimum keeps a pastel or greyish theme's five tellable apart on a
 * thin stroke: at the first guess of 8.5, Midnight Gold's, Sakura Night's and Ember's colour 1 sat
 * under 7 OKLab steps from their nearest neighbour, at 10 they are about 8. The maximum keeps a
 * vivid theme's from going neon.
 */
const CHROMA_MIN = 10
const CHROMA_MAX = 15
/**
 * The OKLab chroma below which a colour counts as having no hue: its angle is noise, so it gives
 * neither the wheel's starting hue nor a hue to stay away from.
 */
const HUELESS_CHROMA = 3
/**
 * Where the wheel starts when neither layer colour has a hue (a theme of greys): a blue, in OKLab
 * degrees. No built-in theme lands here.
 */
const FALLBACK_HUE = 250
/**
 * How near, in OKLab hue degrees on either side, a palette colour may come to the current track's
 * colour. The wider it is, the less of the wheel is left and the closer the six sit to each other:
 * at 30 the six are 50 degrees apart.
 */
export const TRACK_PALETTE_MAIN_HUE_GAP = 30
/**
 * The least seen-lightness distance (colourScales' scale, 0 to 100) each worked-out colour stands
 * off both beat columns. The band above gives most built-in themes more; it is the floor for a
 * canvas nearer the middle, where the band alone would put the marks too near the canvas' own
 * lightness (Classic's and Liyue's are lifted to it). Raising it pushes such a theme's colours
 * toward white or black.
 */
export const TRACK_PALETTE_MIN_SEEN_DISTANCE = 22
/**
 * The canvas is drawn at the primary's alpha over the theme's background image (ComposerRenderer's
 * `backgroundOpacity`), which scales every difference on it by about that alpha, so a see-through
 * canvas asks for the distance above divided by its alpha. This is the least alpha that division
 * believes, so that a nearly invisible canvas does not ask for the impossible.
 */
const CANVAS_ALPHA_FLOOR = 0.5
/**
 * Which of the six evenly spaced places on the wheel each number takes, counted from colour 1's.
 * 1, 2 and 3 take every other place (a third of the wheel apart), 4 the place opposite colour 1,
 * then 5 and 6 the two places beside it.
 */
const PLACE_OF_NUMBER = [0, 2, 4, 3, 1, 5]

/**
 * How many points the ring of colours round the whole wheel is measured at, for spacing the six
 * evenly (see EVENLY in deriveTrackPalette): one every 2 degrees. More costs time on every theme
 * change and moves no colour by a visible amount.
 */
const RING_SAMPLES = 180

/** How far past 0 or 1 a linear sRGB channel may be and still count as inside: float noise only. */
const GAMUT_SLACK = 1e-5

export interface TrackPaletteInput {
    /** The theme's `composer_secondary_layer`: Track Colour 1 itself. */
    secondaryLayer: ColorInstance
    /**
     * The theme's `composer_main_layer`: the current track's block, which no palette colour may be
     * mistaken for.
     */
    mainLayer: ColorInstance
    /** The composer canvas the marks are drawn on (the theme's `primary`). */
    canvas: ColorInstance
}

interface Lch {
    lightness: number
    chroma: number
    /** Degrees, 0 to 360. */
    hue: number
}

function toLch(color: ColorInstance): Lch {
    const [lightness, a, b] = toOklab(color.alpha(1))
    return {lightness, chroma: Math.hypot(a, b), hue: wrap(Math.atan2(b, a) * (180 / Math.PI), 360)}
}

function wrap(value: number, length: number): number {
    return ((value % length) + length) % length
}

function lab(lightness: number, chroma: number, hue: number): Lab {
    const angle = hue * (Math.PI / 180)
    return [lightness, chroma * Math.cos(angle), chroma * Math.sin(angle)]
}

function inGamut(color: Lab): boolean {
    return oklabToLinearRgb(color).every((v) => v >= -GAMUT_SLACK && v <= 1 + GAMUT_SLACK)
}

/**
 * The chroma of the colour at this lightness and hue, brought down from `chroma` until it fits in
 * sRGB. Clipping a channel instead would turn the hue (a too-strong blue clips toward violet), and
 * two of the six could land on one colour.
 */
function fittedChroma(lightness: number, chroma: number, hue: number): number {
    if (inGamut(lab(lightness, chroma, hue))) return chroma
    let low = 0
    let high = chroma
    for (let i = 0; i < 20; i++) {
        const middle = (low + high) / 2
        if (inGamut(lab(lightness, middle, hue))) low = middle
        else high = middle
    }
    return low
}

/** The colour at this lightness and hue, fitted in sRGB: fromOklab's clamp only catches float noise. */
function fitted(lightness: number, chroma: number, hue: number): ColorInstance {
    return fromOklab(lab(lightness, fittedChroma(lightness, chroma, hue), hue))
}

/**
 * The Track Palette of a theme. Index 0 is Track Colour 1. Always TRACK_COLOR_COUNT long, and the
 * same input always gives the same colours.
 */
export function deriveTrackPalette(input: TrackPaletteInput): ColorInstance[] {
    //Colour 1 keeps the secondary layer's RGB exactly. Its alpha goes, as the canvas draws the layer
    //colours opaque (they are handed to it as rgbNumber()).
    const first = input.secondaryLayer.alpha(1)
    const secondary = toLch(first)
    const main = toLch(input.mainLayer)
    //A see-through primary is the canvas as the grid works it out: opaque, its alpha applied to the
    //whole canvas over the background image (see CANVAS_ALPHA_FLOOR).
    const canvas = input.canvas.alpha(1)
    const light = isLightCanvas(canvas)
    const beats = composerBeatColumns(canvas)
    const seenFloor =
        TRACK_PALETTE_MIN_SEEN_DISTANCE / Math.max(CANVAS_ALPHA_FLOOR, Math.min(1, input.canvas.alpha()))

    //ONE LIGHTNESS AND ONE STRENGTH for all five, from the theme's layer colours. A near-black
    //secondary layer on a light theme is lifted to the band's floor, where a hue can show.
    const lightness = light
        ? clamp(secondary.lightness, LIGHT_CANVAS_LIGHTNESS_MIN, LIGHT_CANVAS_LIGHTNESS_MAX)
        : clamp(secondary.lightness, DARK_CANVAS_LIGHTNESS_MIN, DARK_CANVAS_LIGHTNESS_MAX)
    const chroma = clamp(Math.max(secondary.chroma, main.chroma), CHROMA_MIN, CHROMA_MAX)

    //THE WHEEL THAT IS LEFT. A hueless main layer (a grey or a near-white block) has no hue to stay
    //away from, so the whole wheel is left; otherwise the arc of TRACK_PALETTE_MAIN_HUE_GAP either
    //side of its hue is cut out and the two ends of what remains meet, so the six are spread evenly
    //over the rest. A place that falls on that meeting point is the gap's own distance from the
    //block's hue, which is what the gap allows.
    const mainHasHue = main.chroma >= HUELESS_CHROMA
    const gap = mainHasHue ? TRACK_PALETTE_MAIN_HUE_GAP : 0
    //the wheel's start: colour 1's hue, even when colour 1 is near-black (Forest Pine's #163327 is
    //dark but still green, chroma about 4, and its five start from that green). A hueless colour 1
    //(a grey, or a near-black with no colour to speak of, such as Espresso Ink's #1e130b) starts
    //from the block's hue instead, which puts the cut-out arc on colour 1's place and the five
    //evenly either side of it; with neither, a fixed hue. A colour 1 whose own hue is inside the
    //cut-out arc keeps it (colour 1 never moves), and its place is where the arc's ends meet.
    const start =
        secondary.chroma >= HUELESS_CHROMA ? secondary.hue : mainHasHue ? main.hue : FALLBACK_HUE
    const origin = mainHasHue ? main.hue + gap : start
    const left = 360 - 2 * gap

    //EVENLY means equal steps of colour difference round the ring of colours this palette can draw,
    //not equal hue angles. Where sRGB cannot hold the chroma (teals and blues at a light theme's
    //lightness, greens and yellows on a white canvas) that ring runs closer to grey, a degree of hue
    //there is a smaller difference, and equal angles put two of the six too close to tell apart on a
    //thin stroke. A step is measured as the hue angle times the chroma it is drawn at: the length of
    //the ring's way round. Its full length (OKLab distance) was tried and is worse: where the gamut's
    //edge is jagged the ring's in-and-out counts as length, and two places on either side of a jag
    //came out under 7 apart.
    const samples = Math.max(2, Math.round((RING_SAMPLES * left) / 360))
    const step = left / samples
    const radians = (step * Math.PI) / 180
    const lengths = [0]
    let previous = fittedChroma(lightness, chroma, origin)
    for (let i = 1; i <= samples; i++) {
        const drawn = fittedChroma(lightness, chroma, origin + i * step)
        lengths.push(lengths[i - 1] + ((previous + drawn) / 2) * radians)
        previous = drawn
    }
    const total = lengths[samples]
    //how far round the ring a hue sits: a hue inside the cut-out arc (a colour 1 close to the
    //block's hue) sits where its two ends meet
    const lengthOfHue = (hue: number) => {
        const offset = wrap(hue - origin, 360)
        if (offset >= left) return 0
        const i = Math.min(samples - 1, Math.floor(offset / step))
        return lengths[i] + ((offset - i * step) / step) * (lengths[i + 1] - lengths[i])
    }
    const hueOfLength = (length: number) => {
        let i = 0
        while (i < samples - 1 && lengths[i + 1] < length) i++
        const span = lengths[i + 1] - lengths[i]
        return origin + (i + (span > 0 ? (length - lengths[i]) / span : 0)) * step
    }
    const startLength = lengthOfHue(start)
    //(a ring of no length cannot happen, as every lightness in the bands holds some chroma at every
    //hue, but then the places fall back to equal angles rather than to one hue)
    const hueOfPlace = (place: number) =>
        total > 0
            ? wrap(hueOfLength(wrap(startLength + (place * total) / TRACK_COLOR_COUNT, total)), 360)
            : wrap(start + (place * left) / TRACK_COLOR_COUNT, 360)

    const palette = [first]
    for (let number = 2; number <= TRACK_COLOR_COUNT; number++) {
        const place = PLACE_OF_NUMBER[number - 1] ?? number - 1
        palette.push(readable(lightness, chroma, hueOfPlace(place), beats, light, seenFloor))
    }
    return palette
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value))
}

/**
 * The colour at this hue, at `lightness` when it already stands `floor` off both beat columns, else
 * moved along its lightness away from the canvas (up on a dark one, down on a light one) just far
 * enough. Only where that side runs out before the floor is reached does it try the other side, and
 * where neither reaches it, it takes whichever end stands furthest off.
 */
function readable(
    lightness: number,
    chroma: number,
    hue: number,
    beats: {light: ColorInstance; dark: ColorInstance},
    light: boolean,
    floor: number
): ColorInstance {
    const standOff = (color: ColorInstance) => {
        const seen = seenLightness(color)
        return Math.min(
            Math.abs(seen - seenLightness(beats.light)),
            Math.abs(seen - seenLightness(beats.dark))
        )
    }
    const at = (value: number) => fitted(value, chroma, hue)
    const here = at(lightness)
    if (standOff(here) >= floor) return here
    const search = (end: number): ColorInstance | null => {
        if (standOff(at(end)) < floor) return null
        let near = lightness
        let far = end
        for (let i = 0; i < 20; i++) {
            const middle = (near + far) / 2
            if (standOff(at(middle)) >= floor) far = middle
            else near = middle
        }
        return at(far)
    }
    const away = light ? 0 : 100
    const toward = light ? 100 : 0
    const found = search(away) ?? search(toward)
    if (found) return found
    return standOff(at(away)) >= standOff(at(toward)) ? at(away) : at(toward)
}

let lastKey = ''
let lastPalette: ColorInstance[] = []

/**
 * The palette of the theme in use, read from ThemeProvider. Worked out again only when one of the
 * three colours it comes from has changed, since the canvas and the DOM may ask for it often. Reads
 * the theme every time, so a Svelte $derived that calls it follows theme changes.
 */
export function currentTrackPalette(): ColorInstance[] {
    const secondaryLayer = ThemeProvider.get('composer_secondary_layer')
    const mainLayer = ThemeProvider.get('composer_main_layer')
    const canvas = ThemeProvider.get('primary')
    const key = `${secondaryLayer.string()}|${mainLayer.string()}|${canvas.string()}`
    if (key !== lastKey) {
        lastPalette = deriveTrackPalette({secondaryLayer, mainLayer, canvas})
        lastKey = key
    }
    return [...lastPalette]
}
