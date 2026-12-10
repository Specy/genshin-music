import {flushSync, mount, unmount, createRawSnippet} from 'svelte'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {afterEach, describe, expect, it} from 'vite-plus/test'
import {
    keptImage,
    paintThemeCopy,
    removeThemeCopy,
    THEME_COPY_COLOR_ID,
    THEME_COPY_IMAGE_MAX,
    THEME_COPY_STYLE_ID,
    themeCopy,
    themeCopyKey,
} from '../src/lib/components/theme/themeCopy'
import ThemeVars from '../src/lib/components/theme/ThemeVars.svelte'
import {composerGridPalette} from '../src/lib/components/pages/Composer/composerGridPalette'
import {ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'
import {APP_NAME} from '../src/lib/core/legacyConfig'

// The theme painted before the App's code runs (src/lib/components/theme/themeCopy.ts): the copy
// ThemeVars keeps each time a theme is applied, the script at the top of app.html that paints it,
// and its removal once the App applies the theme itself.

afterEach(() => {
    localStorage.clear()
    removeThemeCopy(document)
    ThemeProvider.loaded = false
})

/** app.html's first-paint script, with the key the server puts in. */
function appHtmlScript(key: string): string {
    const html = readFileSync(join(__dirname, '..', 'src', 'app.html'), 'utf8')
    const found = /<script>([\s\S]*?)<\/script>/.exec(html)
    if (found === null) throw new Error('app.html has no first-paint script')
    return found[1].replace('%app.theme_key%', key)
}

describe('the copy of a theme', () => {
    it('is finished CSS that outranks the page\'s own theme: the :root block and .theme-vars-root\'s variables', () => {
        const copy = themeCopy([['--background', 'rgb(1, 2, 3)']], [['--accent', '#fff'], ['--primary-text', '#000']], 'rgb(9, 9, 9)', null)
        expect(copy).toEqual({
            v: 1,
            css: ':root{--background:rgb(1, 2, 3) !important}.theme-vars-root{--accent:#fff !important;--primary-text:#000 !important}',
            color: 'rgb(9, 9, 9)',
        })
    })

    it('puts the reading pages\' image under its veil in place of their pattern, when its address is short', () => {
        const css = themeCopy([], [], '#000', {address: '/_app/immutable/assets/liyue.webp', veil: 'rgba(0, 0, 0, 0.9)'}).css
        expect(css).toContain('.reading-background{display:none !important}')
        expect(css).toContain('url("/_app/immutable/assets/liyue.webp")')
        expect(keptImage('/a.webp')).toBe('/a.webp')
        expect(keptImage('')).toBeNull()
        expect(keptImage('data:image/png;base64,AAAA')).toBeNull()
        expect(keptImage('/' + 'a'.repeat(THEME_COPY_IMAGE_MAX))).toBeNull()
    })
})

describe('the first paint', () => {
    it('paints the copy kept for this App, a <style> and a theme-color before the page\'s own', () => {
        localStorage.setItem(themeCopyKey('Sky'), JSON.stringify(themeCopy([['--background', 'red']], [], 'blue', null)))
        expect(paintThemeCopy(localStorage, document, themeCopyKey('Genshin'))).toBe(false)
        expect(paintThemeCopy(localStorage, document, themeCopyKey('Sky'))).toBe(true)
        expect(document.getElementById(THEME_COPY_STYLE_ID)?.textContent).toBe(':root{--background:red !important}.theme-vars-root{}')
        expect(document.getElementById(THEME_COPY_COLOR_ID)?.getAttribute('content')).toBe('blue')
        removeThemeCopy(document)
        expect(document.getElementById(THEME_COPY_STYLE_ID)).toBeNull()
        expect(document.getElementById(THEME_COPY_COLOR_ID)).toBeNull()
    })

    it('reads no copy of another form, and nothing breaks with none or a broken one', () => {
        localStorage.setItem('k', JSON.stringify({v: 2, css: 'x', color: 'y'}))
        expect(paintThemeCopy(localStorage, document, 'k')).toBe(false)
        localStorage.setItem('k', '{not json')
        expect(paintThemeCopy(localStorage, document, 'k')).toBe(false)
        expect(paintThemeCopy(localStorage, document, 'none')).toBe(false)
    })

    it('is what app.html\'s inline script does', () => {
        const key = themeCopyKey(APP_NAME)
        const run = () => new Function(appHtmlScript(key))()
        run()
        expect(document.getElementById(THEME_COPY_STYLE_ID)).toBeNull()
        const copy = themeCopy([['--background', 'red']], [['--accent', 'green']], 'blue', null)
        localStorage.setItem(key, JSON.stringify(copy))
        run()
        expect(document.getElementById(THEME_COPY_STYLE_ID)?.textContent).toBe(copy.css)
        expect(document.getElementById(THEME_COPY_COLOR_ID)?.getAttribute('content')).toBe('blue')
        removeThemeCopy(document)
        localStorage.setItem(key, '{not json')
        expect(run).not.toThrow()
    })
})

describe('ThemeVars', () => {
    it('keeps the copy once the saved theme is applied, and takes the first paint\'s away', () => {
        paintThemeCopy({getItem: () => JSON.stringify(themeCopy([], [], 'blue', null))}, document, 'any')
        const target = document.createElement('div')
        document.body.append(target)
        const children = createRawSnippet(() => ({render: () => '<span>page</span>'}))
        const mounted = mount(ThemeVars, {target, props: {children}})
        flushSync()
        // Until the theme is loaded, the copy of the last one stays and nothing is kept.
        expect(document.getElementById(THEME_COPY_STYLE_ID)).not.toBeNull()
        expect(localStorage.getItem(themeCopyKey(APP_NAME))).toBeNull()
        ThemeProvider.loaded = true
        flushSync()
        expect(document.getElementById(THEME_COPY_STYLE_ID)).toBeNull()
        expect(document.getElementById(THEME_COPY_COLOR_ID)).toBeNull()
        const kept = JSON.parse(localStorage.getItem(themeCopyKey(APP_NAME)) ?? 'null')
        expect(kept.v).toBe(1)
        expect(kept.css).toContain(`--primary:${ThemeProvider.get('primary').toString()} !important`)
        expect(kept.css).toContain('.theme-vars-root{--clicked-note:')
        const grid = composerGridPalette(ThemeProvider.get('primary'))
        expect(kept.css).toContain(`--composer-preview-beat-dark:${grid.dark.hex()} !important`)
        expect(kept.css).toContain(`--composer-preview-hatch-light:${grid.inertRow(grid.light).hex()} !important`)
        expect(kept.color).toBe(ThemeProvider.get('primary').toString())
        unmount(mounted)
        target.remove()
    })
})
