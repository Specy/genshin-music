/**
 * THE LAYERS OVER A PAGE (App.css's list of that name), read from the stylesheets as text: jsdom
 * stacks nothing, so nothing mounted could show the order.
 *
 * What it guards: on a phone held upright the Player, the Composer, the VSRG Composer and the Zen
 * Keyboard are covered by the screen that asks to turn the device, and the songs menu stays usable
 * over it. Whatever the App says or asks from there has to be over that screen too, or it opens
 * blurred and out of reach of a tap.
 */
import {describe, expect, it} from 'vite-plus/test'
import {readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const APP_CSS = withoutComments(readFileSync('src/lib/css/App.css', 'utf8'))
/** A page's own z-indexes stay at this or under, so that every layer is over every page. */
const PAGES_TOP = 100

/** The layers as App.css lists them. */
const layers = new Map(
    [...APP_CSS.matchAll(/(--layer-[a-z-]+):\s*(\d+);/g)].map(([, name, value]) => [name, Number(value)])
)

describe('the layers over a page', () => {
    it('stand in one order, with the screen that asks to turn the device under all the rest', () => {
        expect([...layers.keys()]).toEqual([
            '--layer-turn-device',
            '--layer-turn-menu',
            '--layer-drop',
            '--layer-notice',
            '--layer-toast',
            '--layer-dialog',
            '--layer-loading',
        ])
        const values = [...layers.values()]
        expect(values).toEqual([...values].sort((a, b) => a - b))
        expect(new Set(values).size).toBe(values.length)
        expect(values[0]).toBeGreaterThan(PAGES_TOP)
    })

    it('are over everything a page draws', () => {
        const over = readdirSync('src', {recursive: true, encoding: 'utf8'})
            .filter(path => /\.(svelte|css|scss)$/.test(path))
            .map(path => join('src', path))
            .flatMap(file =>
                [...withoutComments(readFileSync(file, 'utf8')).matchAll(/z-index:\s*(-?\d+)/g)]
                    .filter(([, value]) => Number(value) > PAGES_TOP)
                    .map(([rule]) => `${file}: ${rule}`)
            )
        expect(over).toEqual([])
    })
})
