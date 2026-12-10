import {describe, expect, it} from 'vite-plus/test'
import {BaseTheme, ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'
import {_themeService} from '../src/lib/core/Services/ThemeService'
import {
    currentThemeImage,
    Desert_Theme,
    Legacy_Bg_Theme,
    Liyue_Theme,
    motionSafeThemeImage,
    Rainy_Theme,
    Snow_Theme,
    Snow_Theme_Still,
} from '../src/lib/core/theme/themeImages'
import {themePreviewImage} from '../src/lib/core/theme/themePreviews'
import Liyue_Preview from '$lib/assets/images/themes/previews/Liyue_Theme.webp?no-inline'
import Rainy_Preview from '$lib/assets/images/themes/previews/Rainy_Theme.webp?no-inline'
import Desert_Preview from '$lib/assets/images/themes/previews/Desert_Theme.webp?no-inline'
import Legacy_Bg_Preview from '$lib/assets/images/themes/previews/Legacy_Bg_Theme.webp?no-inline'
import Snow_Preview from '$lib/assets/images/themes/previews/Snow_Theme.webp?no-inline'

// The default themes' backgrounds (src/lib/core/theme/themeImages.ts, themePreviews.ts): a theme
// copied from a default one stores its background's built, hashed address, and the jpg/png files
// those addresses name were replaced by WebP re-encodes. A stored address of one of them is read as
// today's file; anything else is left as it is.

/** A person's own images and the other addresses a theme may hold, none of them a default background's. */
const notDefaults = [
    '',
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'https://example.com/rain.png',
    // The same name, but not in a folder the App served its images from.
    'https://example.com/Liyue_Theme.jpg',
    'https://example.com/images/Snow_Theme.gif',
    // Another file in the App's folder, whose name only starts like a default's.
    '/_app/immutable/assets/Liyue_Theme_Night.B3x-9Qz1.jpg',
    // Not one of the replaced formats.
    '/_app/immutable/assets/Liyue_Theme.B3x-9Qz1.gif',
    // A query after the file name: not an address the bundler ever gave.
    '/_app/immutable/assets/Rainy_Theme.Dk_2aZ1x.png?v=2',
    // In a folder below the dev server's.
    '/src/lib/assets/images/themes/previews/Liyue_Theme.jpg',
]

describe('a replaced background\'s address', () => {
    it.each([
        ['/genshinMusic/_app/immutable/assets/Liyue_Theme.B3x-_9Qz.jpg', Liyue_Theme],
        ['/_app/immutable/assets/Rainy_Theme.Dk_2-aZ1.png', Rainy_Theme],
        ['/skyMusic/_app/immutable/assets/Desert_Theme.C1a2b3c4.jpg', Desert_Theme],
        ['/_app/immutable/assets/Legacy_Bg_Theme.x-y_z.png', Legacy_Bg_Theme],
        ['https://specy.github.io/genshinMusic/_app/immutable/assets/Liyue_Theme.-_-_.jpg', Liyue_Theme],
        ['./_app/immutable/assets/Desert_Theme.a1.jpg', Desert_Theme],
    ])('built, %s, is today\'s file, with any base path before it and a hash of letters, digits, - and _', (stale, current) => {
        expect(currentThemeImage(stale)).toBe(current)
    })

    it.each([
        ['/src/lib/assets/images/themes/Liyue_Theme.jpg', Liyue_Theme],
        ['/src/lib/assets/images/themes/Rainy_Theme.png', Rainy_Theme],
        ['/genshinMusic/src/lib/assets/images/themes/Legacy_Bg_Theme.png', Legacy_Bg_Theme],
    ])('from the dev server, %s, is today\'s file', (stale, current) => {
        expect(currentThemeImage(stale)).toBe(current)
    })

    it.each([
        ['/genshinMusic/_next/static/media/Desert_Theme.5b2c8f1a.jpg', Desert_Theme],
        ['/_next/static/media/Rainy_Theme.3f4e5d6c.png', Rainy_Theme],
        ['/_next/static/media/Legacy_Bg_Theme.9a_b-c.png', Legacy_Bg_Theme],
    ])('from the old Next.js build, %s, is today\'s file', (stale, current) => {
        expect(currentThemeImage(stale)).toBe(current)
    })

    it('today\'s files are left as they are', () => {
        for (const current of [Liyue_Theme, Rainy_Theme, Desert_Theme, Legacy_Bg_Theme, Snow_Theme]) {
            expect(currentThemeImage(current)).toBe(current)
        }
    })

    it.each(notDefaults)('anything else, %j, is left as it is', (url) => {
        expect(currentThemeImage(url)).toBe(url)
    })

    it('none of today\'s backgrounds is inlined: each is a file of its own', () => {
        for (const current of [Liyue_Theme, Rainy_Theme, Desert_Theme, Legacy_Bg_Theme, Snow_Theme, Snow_Theme_Still]) {
            expect(current.startsWith('data:')).toBe(false)
        }
    })
})

describe('the Snow background under reduced motion', () => {
    const staleSnow = [
        '/genshinMusic/_app/immutable/assets/Snow_Theme.Q-r_8sT1.gif',
        '/_next/static/media/Snow_Theme.0a1b2c3d.gif',
        '/src/lib/assets/images/themes/Snow_Theme.gif',
    ]

    it('is the still when the OS asks for less motion, for today\'s GIF and an older build\'s', () => {
        expect(motionSafeThemeImage(Snow_Theme, true)).toBe(Snow_Theme_Still)
        for (const url of staleSnow) expect(motionSafeThemeImage(url, true)).toBe(Snow_Theme_Still)
    })

    it('is the GIF, as it is, when the OS does not', () => {
        expect(motionSafeThemeImage(Snow_Theme, false)).toBe(Snow_Theme)
        for (const url of staleSnow) expect(motionSafeThemeImage(url, false)).toBe(url)
    })

    it('leaves every other image as it is, also under reduced motion', () => {
        for (const url of [Liyue_Theme, Rainy_Theme, Desert_Theme, Legacy_Bg_Theme, ...notDefaults]) {
            expect(motionSafeThemeImage(url, true)).toBe(url)
        }
    })
})

describe('a background\'s preview', () => {
    it('of each default background is its own small file, from today\'s address', () => {
        expect(themePreviewImage(Liyue_Theme)).toBe(Liyue_Preview)
        expect(themePreviewImage(Rainy_Theme)).toBe(Rainy_Preview)
        expect(themePreviewImage(Desert_Theme)).toBe(Desert_Preview)
        expect(themePreviewImage(Legacy_Bg_Theme)).toBe(Legacy_Bg_Preview)
        // The animated Snow background's preview is a still.
        expect(themePreviewImage(Snow_Theme)).toBe(Snow_Preview)
        const previews = [Liyue_Preview, Rainy_Preview, Desert_Preview, Legacy_Bg_Preview, Snow_Preview]
        expect(new Set(previews).size).toBe(previews.length)
        for (const preview of previews) {
            expect(preview.startsWith('data:')).toBe(false)
            expect([Liyue_Theme, Rainy_Theme, Desert_Theme, Legacy_Bg_Theme, Snow_Theme, Snow_Theme_Still]).not.toContain(preview)
        }
    })

    it('is found from an older build\'s address too', () => {
        expect(themePreviewImage('/genshinMusic/_app/immutable/assets/Liyue_Theme.B3x-_9Qz.jpg')).toBe(Liyue_Preview)
        expect(themePreviewImage('/_next/static/media/Rainy_Theme.3f4e5d6c.png')).toBe(Rainy_Preview)
        expect(themePreviewImage('/genshinMusic/_app/immutable/assets/Snow_Theme.Q-r_8sT1.gif')).toBe(Snow_Preview)
    })

    it.each(notDefaults)('of anything else, %j, is the image itself', (url) => {
        expect(themePreviewImage(url)).toBe(url)
    })
})

describe('a stored theme with a replaced background\'s address', () => {
    const stale = {
        main: '/genshinMusic/_app/immutable/assets/Rainy_Theme.Dk_2-aZ1.png',
        composer: '/_next/static/media/Desert_Theme.5b2c8f1a.jpg',
    }

    it('is read with today\'s files when it is sanitized (an import, or the list of themes)', () => {
        const copied = new BaseTheme('Copied Rainy').serialize()
        copied.other.backgroundImageMain = stale.main
        copied.other.backgroundImageComposer = 'https://example.com/rain.png'
        const sanitized = ThemeProvider.sanitize(JSON.parse(JSON.stringify(copied)))
        expect(sanitized.other.backgroundImageMain).toBe(Rainy_Theme)
        expect(sanitized.other.backgroundImageComposer).toBe('https://example.com/rain.png')
    })

    it('is read with today\'s files when it is read by its ID, as the saved theme is at startup', async () => {
        const copied = new BaseTheme('Copied Desert').serialize()
        copied.other.backgroundImageMain = stale.main
        copied.other.backgroundImageComposer = stale.composer
        const id = await _themeService.addTheme(copied)
        try {
            const read = await _themeService.getTheme(id)
            expect(read?.other.backgroundImageMain).toBe(Rainy_Theme)
            expect(read?.other.backgroundImageComposer).toBe(Desert_Theme)
        } finally {
            await _themeService.removeThemeById(id)
        }
    })
})
