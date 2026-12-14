import {describe, expect, it} from 'vite-plus/test'
import Color from 'color'
import {defaultThemes, ThemeProvider} from '$core/theme/ThemeProvider.svelte'
import {TRACK_COLOR_COUNT} from '$core/Songs/trackColor'
import {composerBeatColumns, oklabColour, seenLightness, toOklab} from '$core/theme/colourScales'
import {
    TRACK_PALETTE_MAIN_HUE_GAP,
    TRACK_PALETTE_MIN_SEEN_DISTANCE,
    currentTrackPalette,
    deriveTrackPalette,
    type TrackPaletteInput,
} from '$core/theme/trackPalette'

type C = ReturnType<typeof Color>
//rgb rounding moves a colour's seen lightness by a fraction of a step, and its hue by a degree or so
const ROUNDING = 0.5
const HUE_ROUNDING = 2
//the least OKLab distance (lightness, a and b on 0 to 100) between any two of a theme's six: the
//closest pair of the built-in themes is about 7.6, a pastel theme's colour 1 and its neighbour
const MIN_PAIR_DISTANCE = 7
//how much further apart the closest of colours 1, 2 and 3 are than the closest pair of all six, on
//the built-in themes (about 1.7 at the least). A grey colour 1 sits in the middle of the wheel, as
//near to every colour as to any, so made-up themes are only asked for "further apart" at all.
const LOW_NUMBERS_SPREAD = 1.5
//a colour with less OKLab chroma than this has no hue worth staying away from
const HUELESS = 3

const distance = (x: C, y: C) => {
    const [l1, a1, b1] = toOklab(x)
    const [l2, a2, b2] = toOklab(y)
    return Math.hypot(l1 - l2, a1 - a2, b1 - b2)
}
const chroma = (c: C) => Math.hypot(...oklabColour(c))
const hue = (c: C) => {
    const [a, b] = oklabColour(c)
    return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360
}
const hueApart = (x: number, y: number) => {
    const d = Math.abs(x - y) % 360
    return Math.min(d, 360 - d)
}
const pairs = (palette: C[]) =>
    palette.flatMap((x, i) => palette.slice(i + 1).map((y, j) => ({x, y, at: `${i + 1}-${i + j + 2}`})))
const closest = (palette: C[]) => Math.min(...pairs(palette).map(({x, y}) => distance(x, y)))
//the seen distance a theme's canvas asks of its marks: more where the canvas is see-through
const seenFloor = (canvas: C) => TRACK_PALETTE_MIN_SEEN_DISTANCE / Math.max(0.5, Math.min(1, canvas.alpha()))
const standOff = (color: C, canvas: C) => {
    const beats = composerBeatColumns(canvas)
    return Math.min(
        Math.abs(seenLightness(color) - seenLightness(beats.light)),
        Math.abs(seenLightness(color) - seenLightness(beats.dark))
    )
}

const themes = defaultThemes.map((t) => ({
    name: t.other.name,
    input: {
        secondaryLayer: new Color(t.data.composer_secondary_layer.value),
        mainLayer: new Color(t.data.composer_main_layer.value),
        canvas: new Color(t.data.primary.value),
    } satisfies TrackPaletteInput,
}))
const input = (secondary: string, main: string, canvas: string): TrackPaletteInput => ({
    secondaryLayer: new Color(secondary),
    mainLayer: new Color(main),
    canvas: new Color(canvas),
})
//the cases the rule names, beside the built-in themes
const samples = [
    {name: 'pure black colour 1 on cream', input: input('#000000', '#6ab84d', '#eee7d8')},
    {name: 'grey colour 1, grey block', input: input('#888888', '#dddddd', '#30343a')},
    {name: 'near-white block on a dark canvas', input: input('#7fb0d9', '#f4f4f4', '#222b40')},
    {name: 'colour 1 beside the block hue', input: input('#e07a55', '#e8a060', '#3a4352')},
    {name: 'vivid layers on near-black', input: input('#00ff80', '#ff2040', '#101018')},
    {name: 'see-through canvas', input: input('#de6b45', '#d3bd8e', 'rgba(23, 23, 23, 0.72)')},
    {name: 'canvas near the middle', input: input('#7fb0d9', '#e8cf96', '#8a8a8a')},
    {name: 'white canvas, blue block', input: input('#101010', '#3070ff', '#ffffff')},
]
const all = [...themes, ...samples]

describe('track palette', () => {
    it.each(themes)('$name: colour 1 is the secondary layer colour itself', ({input}) => {
        const palette = deriveTrackPalette(input)
        expect(palette[0].rgb().array()).toEqual(input.secondaryLayer.rgb().array().slice(0, 3))
        expect(palette[0].hex()).toBe(input.secondaryLayer.hex())
    })

    it.each(all)('$name: six colours, every pair clearly apart', ({input}) => {
        const palette = deriveTrackPalette(input)
        expect(palette).toHaveLength(TRACK_COLOR_COUNT)
        for (const {x, y, at} of pairs(palette)) {
            expect(distance(x, y), `${at}: ${x.hex()} ${y.hex()}`).toBeGreaterThan(MIN_PAIR_DISTANCE)
        }
    })

    it.each(all)('$name: every worked-out colour stands off both beat columns', ({input}) => {
        const palette = deriveTrackPalette(input)
        const floor = seenFloor(input.canvas)
        for (const color of palette.slice(1)) {
            expect(standOff(color, input.canvas), color.hex()).toBeGreaterThan(floor - ROUNDING)
        }
    })

    it.each(all)('$name: no worked-out colour sits beside the current track hue', ({input}) => {
        if (chroma(input.mainLayer) < HUELESS) return
        const block = hue(input.mainLayer)
        for (const color of deriveTrackPalette(input).slice(1)) {
            expect(hueApart(hue(color), block), color.hex()).toBeGreaterThan(
                TRACK_PALETTE_MAIN_HUE_GAP - HUE_ROUNDING
            )
        }
    })

    it.each(all)('$name: 1, 2 and 3 are the furthest apart', ({input}) => {
        const palette = deriveTrackPalette(input)
        const low = closest(palette.slice(0, 3))
        const builtIn = themes.some((t) => t.input === input)
        expect(low).toBeGreaterThan(closest(palette) * (builtIn ? LOW_NUMBERS_SPREAD : 1))
        //and 4, 5 and 6 each sit nearer some colour than 1, 2 and 3 sit to each other
        for (const color of palette.slice(3)) {
            const nearest = Math.min(...palette.filter((c) => c !== color).map((c) => distance(c, color)))
            expect(nearest).toBeLessThan(low)
        }
    })

    it.each(all)('$name: the same input gives the same colours', ({input}) => {
        const once = deriveTrackPalette(input).map((c) => c.hex())
        const again = deriveTrackPalette({
            secondaryLayer: new Color(input.secondaryLayer.string()),
            mainLayer: new Color(input.mainLayer.string()),
            canvas: new Color(input.canvas.string()),
        }).map((c) => c.hex())
        expect(again).toEqual(once)
    })

    it('a near-black colour 1 stays itself, and the five still have colour', () => {
        for (const name of ['Forest Pine', 'Deep Burgundy', 'Espresso Ink']) {
            const theme = themes.find((t) => t.name === name)
            expect(theme, name).toBeDefined()
            const palette = deriveTrackPalette(theme!.input)
            expect(palette[0].hex()).toBe(theme!.input.secondaryLayer.hex())
            for (const color of palette.slice(1)) {
                expect(chroma(color), `${name} ${color.hex()}`).toBeGreaterThan(7)
                //lifted off the near-black toward the canvas, where a hue can show
                expect(seenLightness(color)).toBeGreaterThan(seenLightness(palette[0]) + 10)
            }
        }
    })

    it('a colourless block leaves the whole wheel: the five go round it', () => {
        const palette = deriveTrackPalette(input('#7fb0d9', '#f4f4f4', '#222b40'))
        const hues = palette.map(hue).sort((a, b) => a - b)
        const gaps = hues.map((h, i) => (i === hues.length - 1 ? hues[0] + 360 : hues[i + 1]) - h)
        //six hues, none of the gaps between them more than a third of the wheel
        expect(Math.max(...gaps)).toBeLessThan(120)
    })

    it('alpha: colour 1 keeps the RGB, and a see-through canvas asks for more stand-off', () => {
        const opaque = deriveTrackPalette(input('#de6b45', '#d3bd8e', '#171717'))
        const seeThrough = deriveTrackPalette(
            input('rgba(222, 107, 69, 0.5)', 'rgba(211, 189, 142, 0.4)', 'rgba(23, 23, 23, 0.72)')
        )
        expect(seeThrough[0].hex()).toBe('#DE6B45')
        expect(seeThrough[0].alpha()).toBe(1)
        //the layers' own alpha changes nothing else, and every colour comes out opaque
        for (const color of seeThrough) expect(color.alpha()).toBe(1)
        const canvas = new Color('rgba(23, 23, 23, 0.72)')
        for (const color of seeThrough.slice(1)) {
            expect(standOff(color, canvas)).toBeGreaterThan(seenFloor(canvas) - ROUNDING)
        }
        expect(opaque[0].hex()).toBe(seeThrough[0].hex())
    })

    it('out of sRGB, chroma gives way and the hues keep their order round the wheel', () => {
        //a vivid pair: several of the five cannot hold full strength at this lightness
        const theInput = input('#00ff80', '#ff2040', '#101018')
        const palette = deriveTrackPalette(theInput)
        //places, counted from colour 1's, of numbers 1 to 6
        const places = [0, 2, 4, 3, 1, 5]
        const start = hue(palette[0])
        const byPlace = places.map((place, number) => ({
            place,
            offset: (hue(palette[number]) - start + 360) % 360,
        }))
        byPlace.sort((a, b) => a.place - b.place)
        for (let i = 1; i < byPlace.length; i++) {
            expect(byPlace[i].offset).toBeGreaterThan(byPlace[i - 1].offset)
        }
    })

    it('currentTrackPalette is the palette of the theme in use', () => {
        const expected = deriveTrackPalette({
            secondaryLayer: ThemeProvider.get('composer_secondary_layer'),
            mainLayer: ThemeProvider.get('composer_main_layer'),
            canvas: ThemeProvider.get('primary'),
        }).map((c) => c.hex())
        expect(currentTrackPalette().map((c) => c.hex())).toEqual(expected)
        //a copy each time: a caller changing its array changes nobody else's
        const first = currentTrackPalette()
        first.pop()
        expect(currentTrackPalette()).toHaveLength(TRACK_COLOR_COUNT)
    })
})
