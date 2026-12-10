import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import ThemePreview from '../src/lib/components/pages/theme/ThemePreview.svelte'
import {baseThemes} from '../src/lib/core/theme/defaultThemes'
import {Liyue_Theme} from '../src/lib/core/theme/themeImages'
import {themePreviewImage} from '../src/lib/core/theme/themePreviews'
import type {SerializedTheme} from '../src/lib/core/theme/ThemeProvider.svelte'

// A theme's card on the theme page (src/lib/components/pages/theme/ThemePreview.svelte): its
// background is the small preview of the theme's image, loaded once the card is near the screen,
// not the full image every card used to load as it was drawn.

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | undefined

function theme(found: SerializedTheme | undefined): SerializedTheme {
    if (found === undefined) throw new Error('no such default theme')
    return found
}

function show(shown: SerializedTheme) {
    mounted = mount(ThemePreview, {target, props: {theme: shown, current: false}})
    flushSync()
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    if (mounted !== undefined) unmount(mounted)
    mounted = undefined
    target.remove()
})

describe('a theme\'s card', () => {
    it('draws the preview of the theme\'s image, lazily, as decoration', () => {
        show(theme(baseThemes.find(t => t.other.backgroundImageMain === Liyue_Theme)))
        const images = target.querySelectorAll('img')
        expect(images).toHaveLength(1)
        const image = images[0]
        expect(image.classList.contains('theme-preview-bg')).toBe(true)
        expect(image.getAttribute('src')).toBe(themePreviewImage(Liyue_Theme))
        expect(image.getAttribute('src')).not.toBe(Liyue_Theme)
        expect(image.getAttribute('loading')).toBe('lazy')
        expect(image.getAttribute('decoding')).toBe('async')
        expect(image.getAttribute('alt')).toBe('')
    })

    it('draws a person\'s own image as it is', () => {
        const own = structuredClone(theme(baseThemes[0]))
        own.other.backgroundImageMain = ''
        own.other.backgroundImageComposer = 'https://example.com/rain.png'
        show(own)
        expect(target.querySelector('img.theme-preview-bg')?.getAttribute('src')).toBe('https://example.com/rain.png')
    })

    it('draws no image for a theme without one', () => {
        show(theme(baseThemes.find(t => t.other.backgroundImageMain === '' && t.other.backgroundImageComposer === '')))
        expect(target.querySelector('.theme-preview')).not.toBeNull()
        expect(target.querySelector('img')).toBeNull()
    })
})
