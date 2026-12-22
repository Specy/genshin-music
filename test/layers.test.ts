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

/** The z-index the first rule for `selector` in `css` declares. */
function zIndexOf(css: string, selector: string): string | undefined {
    const at = css.indexOf(`${selector} {`)
    if (at === -1) throw new Error(`no rule for ${selector}`)
    return /z-index:\s*([^;]+);/.exec(css.slice(at, css.indexOf('}', at)))?.[1]
}

function component(file: string): string {
    return withoutComments(readFileSync(`src/lib/components/${file}.svelte`, 'utf8'))
}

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

    it('are what the shell draws at', () => {
        expect(zIndexOf(component('shell/AppInit'), '.rotate-screen')).toBe('var(--layer-turn-device)')
        expect(zIndexOf(APP_CSS, 'body:has(.rotate-screen) .menu-wrapper')).toBe('var(--layer-turn-menu)')
        expect(zIndexOf(component('utility/BodyDropper'), '.drop-overlay')).toBe('var(--layer-drop)')
        expect(zIndexOf(component('shell/StorageGate'), '.storage-notice')).toBe('var(--layer-notice)')
        expect(zIndexOf(component('shell/Logger'), '.pill')).toBe('var(--layer-notice)')
        expect(zIndexOf(component('shell/Logger'), '.logger-wrapper')).toBe('var(--layer-toast)')
        expect(zIndexOf(component('shell/DialogFrame'), '.prompt-overlay')).toBe('calc(var(--layer-dialog) + var(--place))')
        expect(zIndexOf(component('shell/NavigationProgress'), '.navigation-progress')).toBe('var(--layer-loading)')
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
