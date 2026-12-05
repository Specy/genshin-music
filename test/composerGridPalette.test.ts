import {describe, expect, it} from 'vite-plus/test'
import Color from 'color'
import {game} from '$game'
import {defaultThemes} from '$core/theme/ThemeProvider.svelte'
import {
    GRID_BAR_LINE_STEP,
    GRID_DARK_BEAT_STEP,
    GRID_INERT_ROW_STEP,
    GRID_LIGHT_BEAT_STEP,
    GRID_LINE_MIN_STEP,
    GRID_LINE_STEP,
    composerGridPalette,
    oklabColour,
    seenLightness,
} from '$lib/components/pages/Composer/composerGridPalette'

type C = ReturnType<typeof Color>
//rgb rounding moves a colour's seen lightness by a fraction of a step
const ROUNDING = 0.5
const chroma = (c: C) => Math.hypot(...oklabColour(c))
//the WCAG range a line lands in on the built-in themes: grooves capped by their room (Blue and
//Rainy Lullaby's darker beats, about 1.21), and lifted lines on the near-black ones
const LINE_WCAG_MIN = 1.2
const LINE_WCAG_MAX = 1.8

//every built-in theme's primary, and a light one no built-in theme has yet
const primaries = [
    ...defaultThemes.map(t => ({name: t.other.name, primary: t.data.primary.value})),
    {name: 'light', primary: '#e6e2d8'},
]
//the columns each theme draws: its two beats and the game's fixed tempo-changer colours
const columns = primaries.flatMap(({name, primary}) => {
    const grid = composerGridPalette(new Color(primary))
    return [
        {name: `${name} light beat`, grid, color: grid.light, ownColour: false},
        {name: `${name} dark beat`, grid, color: grid.dark, ownColour: false},
        ...game.composer.tempoChangers.map(t => ({name: `${name} tempo ${t.text}`, grid, color: new Color(t.color), ownColour: true})),
    ]
})

describe('composer grid palette', () => {
    it.each(primaries)('$name: the beats sit the same seen steps around the canvas', ({primary}) => {
        const canvas = new Color(primary)
        const grid = composerGridPalette(canvas)
        //measured in the direction this theme's lighter beat goes: up on a dark theme, down on a light
        const away = Math.sign(seenLightness(grid.light) - seenLightness(canvas))
        const from = (c: C) => (seenLightness(c) - seenLightness(canvas)) * away
        expect(Math.abs(from(grid.light) - GRID_LIGHT_BEAT_STEP)).toBeLessThan(ROUNDING)
        expect(Math.abs(from(grid.dark) - GRID_DARK_BEAT_STEP)).toBeLessThan(ROUNDING)
        //no saturation boost: about the canvas' own colour, not a third more
        expect(chroma(grid.light)).toBeLessThan(chroma(canvas) * 1.1 + 0.5)
    })

    it.each(columns)('$name: lines and rows are their full seen step', ({grid, color, ownColour}) => {
        const step = (mark: C) => Math.abs(seenLightness(mark) - seenLightness(color))
        //a sinking line goes as deep as the column has room for, never less than the minimum
        expect(step(grid.line(color))).toBeGreaterThan(GRID_LINE_MIN_STEP - ROUNDING)
        expect(step(grid.line(color))).toBeLessThan(GRID_LINE_STEP + ROUNDING)
        expect(step(grid.line(color, true))).toBeGreaterThan(step(grid.line(color)) - ROUNDING)
        expect(step(grid.line(color, true))).toBeLessThan(GRID_BAR_LINE_STEP + ROUNDING)
        //the hatch sinks as deep as the column has room for, never deeper than its line
        expect(step(grid.inertRow(color, ownColour))).toBeGreaterThan(GRID_LINE_MIN_STEP - ROUNDING)
        expect(step(grid.inertRow(color, ownColour))).toBeLessThan(GRID_INERT_ROW_STEP + ROUNDING)
        expect(step(grid.inertRow(color, ownColour))).toBeLessThan(step(grid.line(color)) + ROUNDING)
    })

    //the built-in themes, all dark: near white, WCAG's heavier glare reads the same seen step as less
    it.each(columns.filter(c => !c.name.includes('tempo') && !c.name.startsWith('light ')))(
        '$name: about the same WCAG contrast on every theme',
        ({grid, color}) => {
            //the point of the seen scale: the near-black themes no longer fall behind
            expect(grid.line(color).contrast(color)).toBeGreaterThan(LINE_WCAG_MIN)
            expect(grid.line(color).contrast(color)).toBeLessThan(LINE_WCAG_MAX)
            expect(grid.inertRow(color).contrast(color)).toBeGreaterThan(1.1)
        }
    )

    it.each(primaries)('$name: both beats step their rows the same way, and tempo columns sink', ({primary}) => {
        //the flaw a per-column choice had: one beat's columns got black rows, the other's grey
        const grid = composerGridPalette(new Color(primary))
        const side = (c: C, own = false) => Math.sign(seenLightness(grid.inertRow(c, own)) - seenLightness(c))
        expect(side(grid.light)).toBe(side(grid.dark))
        //a tempo column has room below it on every theme, and a lifted row on it read as a wash
        for (const t of game.composer.tempoChangers) expect(side(new Color(t.color), true)).toBe(-1)
    })

    it.each(columns)('$name: a row keeps the column hue, greyed', ({grid, color, ownColour}) => {
        const [a, b] = oklabColour(color)
        const [rowA, rowB] = oklabColour(grid.inertRow(color, ownColour))
        expect(Math.hypot(rowA, rowB)).toBeLessThan(Math.hypot(a, b) + 0.5)
        if (Math.hypot(a, b) > 3) expect(rowA * a + rowB * b).toBeGreaterThan(0)
    })

    it('lines and rows go darker where there is room, lighter only on a near-black theme', () => {
        const below = (grid: ReturnType<typeof composerGridPalette>, c: C) =>
            seenLightness(grid.line(c)) < seenLightness(c) && seenLightness(grid.inertRow(c)) < seenLightness(c)
        const midnight = composerGridPalette(new Color('#222b40'))
        const classic = composerGridPalette(new Color('#495466'))
        const light = composerGridPalette(new Color('#e6e2d8'))
        const snowy = composerGridPalette(new Color('#141414'))
        for (const grid of [midnight, classic, light]) {
            expect(below(grid, grid.light)).toBe(true)
            expect(below(grid, grid.dark)).toBe(true)
        }
        expect(seenLightness(snowy.line(snowy.dark))).toBeGreaterThan(seenLightness(snowy.dark))
        expect(seenLightness(snowy.line(snowy.light))).toBeGreaterThan(seenLightness(snowy.light))
        //the beats alone follow the theme: up from a dark canvas, down from a light one
        expect(seenLightness(light.light)).toBeLessThan(seenLightness(new Color('#e6e2d8')))
    })
})
