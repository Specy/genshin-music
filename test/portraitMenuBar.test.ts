import {readFileSync} from 'node:fs'
import Color from 'color'
import {createRawSnippet, flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'

// The portrait bottom bar's floor of opacity: ThemeVars publishes `--menu-bar-background`, the
// theme's primary with its alpha raised to at least 0.8, and App.css's PORTRAIT SHELL paints the
// bar with it (the owner: at least 80% opaque whatever the theme). The landscape rail is left on
// the theme's own primary.

import ThemeVars from '../src/lib/components/theme/ThemeVars.svelte'
import {ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
/** The theme's primary as it was before the test, put back after it. */
let primary: string

function barColour() {
    const root = target.querySelector<HTMLElement>('.theme-vars-root')
    if (root === null) throw new Error(`no .theme-vars-root in: ${target.innerHTML}`)
    return Color(root.style.getPropertyValue('--menu-bar-background').trim())
}

beforeEach(() => {
    primary = ThemeProvider.getValue('primary')
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    ThemeProvider.set('primary', primary)
})

describe('the portrait bar\'s colour', () => {
    it.each([
        ['an opaque primary is the bar as it is', 'rgb(73, 104, 104)', 1],
        ['a primary at 72% is raised to 80%', 'rgba(73, 104, 104, 0.72)', 0.8],
        ['a primary at 85% stays at 85%', 'rgba(73, 104, 104, 0.85)', 0.85],
        ['a fully see-through primary is raised to 80%', 'rgba(73, 104, 104, 0)', 0.8],
    ])('%s', (_, value, alpha) => {
        ThemeProvider.set('primary', value)
        mounted = mount(ThemeVars, {target, props: {children: createRawSnippet(() => ({render: () => '<p></p>'}))}})
        flushSync()
        const bar = barColour()
        expect(bar.alpha()).toBeCloseTo(alpha, 5)
        // Only the alpha: the colour is the theme's.
        expect(bar.rgb().array().slice(0, 3)).toEqual([73, 104, 104])
    })

    it('follows the theme when its primary changes', () => {
        ThemeProvider.set('primary', 'rgb(10, 20, 30)')
        mounted = mount(ThemeVars, {target, props: {children: createRawSnippet(() => ({render: () => '<p></p>'}))}})
        flushSync()
        expect(barColour().alpha()).toBe(1)
        ThemeProvider.set('primary', 'rgba(10, 20, 30, 0.5)')
        flushSync()
        expect(barColour().alpha()).toBeCloseTo(0.8, 5)
        expect(barColour().rgb().array().slice(0, 3)).toEqual([10, 20, 30])
    })
})

/** App.css as rules: each with its selector and the at-rules it sits in, comments removed. */
function rules(css: string) {
    const found: {selector: string, within: string[], body: string}[] = []
    const within: string[] = []
    let at = 0
    let start = 0
    while (at < css.length) {
        const char = css[at]
        if (char === '{') {
            const prelude = css.slice(start, at).trim()
            if (prelude.startsWith('@')) {
                within.push(prelude)
                start = at + 1
            } else {
                const end = css.indexOf('}', at)
                found.push({selector: prelude, within: [...within], body: css.slice(at + 1, end)})
                at = end
                start = end + 1
            }
        } else if (char === '}') {
            within.pop()
            start = at + 1
        }
        at++
    }
    return found
}

function declaration(body: string, property: string) {
    const all = [...body.matchAll(new RegExp(`(?:^|[;{\\s])${property}\\s*:\\s*([^;]+)`, 'g'))]
    return all.at(-1)?.[1].trim()
}

describe('App.css\'s bar and rail', () => {
    const appCss = readFileSync('src/lib/css/App.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const menuRules = rules(appCss).filter(rule => rule.selector === '.menu')
    const portrait = (rule: {within: string[]}) => rule.within.some(prelude => /orientation:\s*portrait/.test(prelude))

    it('the portrait bar is painted with the floored colour', () => {
        const bar = menuRules.filter(portrait)
        expect(bar.length).toBeGreaterThan(0)
        expect(declaration(bar.at(-1)!.body, 'background-color')).toBe('var(--menu-bar-background)')
    })

    it('the landscape rail keeps the theme\'s primary, and nothing outside portrait reads the bar\'s colour', () => {
        const rail = menuRules.find(rule => rule.within.length === 0)
        expect(rail).toBeDefined()
        expect(declaration(rail!.body, 'background-color')).toBe('var(--primary)')
        for (const rule of menuRules.filter(rule => !portrait(rule))) expect(rule.body).not.toContain('--menu-bar-background')
    })
})
