import {createRawSnippet, flushSync, mount, unmount} from 'svelte'
import {afterEach, describe, expect, it} from 'vite-plus/test'
import Color from 'color'
import ThemeVars from '../src/lib/components/theme/ThemeVars.svelte'
import {glassBlurs} from '../src/lib/components/utility/anchoredLayers'
import {ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'

// The App's glass blurs under every theme (App.css's GLASS TOKENS): ThemeVars leaves the glass's
// switch, `--glass-filter`, unset whatever the theme, so every `var(--glass-filter, blur(...))`
// takes its blur, and a menu drawn as glass is glass. The status pill's glass (`--floating-glass`)
// is the floored primary at 94%, so a see-through theme's pill stays as readable as its menus.

const original = {id: ThemeProvider.getId(), primary: ThemeProvider.getValue('primary')}
let mounted: ReturnType<typeof mount> | null = null
let target: HTMLDivElement

/** The theme's variables, as ThemeVars publishes them on its root. */
function showThemeVars(): HTMLElement {
    target = document.createElement('div')
    document.body.append(target)
    const children = createRawSnippet(() => ({render: () => '<span>page</span>'}))
    mounted = mount(ThemeVars, {target, props: {children}})
    flushSync()
    const root = target.querySelector<HTMLElement>('.theme-vars-root')
    if (root === null) throw new Error('ThemeVars drew no root')
    return root
}

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    ThemeProvider.state.id = original.id
    ThemeProvider.set('primary', original.primary)
})

describe('the glass under a theme that is not the default', () => {
    it('blurs: ThemeVars leaves its switch unset, and a menu drawn as glass is glass', () => {
        ThemeProvider.state.id = 'a-theme-of-ones-own'
        const root = showThemeVars()
        expect(root.style.getPropertyValue('--glass-filter')).toBe('')
        expect(glassBlurs(root)).toBe(true)
    })

    it('draws the status pill on the floored primary at 94%, blurred, on a see-through theme', () => {
        ThemeProvider.state.id = 'a-theme-of-ones-own'
        ThemeProvider.set('primary', 'rgba(40, 60, 80, 0.72)')
        const root = showThemeVars()
        expect(Color(root.style.getPropertyValue('--floating-glass')).alpha()).toBeCloseTo(0.92 * 0.94, 3)
        expect(root.style.getPropertyValue('--floating-glass-blur')).toContain('blur(')
    })
})

describe('the glass under the default theme', () => {
    it('blurs, and the status pill is the opaque primary at 94%, as before', () => {
        ThemeProvider.state.id = null
        const root = showThemeVars()
        expect(root.style.getPropertyValue('--glass-filter')).toBe('')
        expect(Color(ThemeProvider.getValue('primary')).alpha()).toBe(1)
        expect(Color(root.style.getPropertyValue('--floating-glass')).alpha()).toBeCloseTo(0.94, 3)
    })
})
