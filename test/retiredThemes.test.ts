import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The presets the App no longer offers (retiredThemes in src/lib/core/theme/defaultThemes.ts): kept
// by a person who had chosen one, and offered to nobody else.

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/theme'), state: {}, status: 200}}))
vi.mock('../src/lib/components/pages/Player/Player.svelte', () => ({default: () => {}}))
vi.mock('../src/lib/components/pages/Composer/Composer.svelte', () => ({default: () => {}}))

import ThemePage from '../src/routes/theme/+page.svelte'
import {baseThemes, retiredThemes} from '../src/lib/core/theme/defaultThemes'
import {defaultThemes, ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'
import {themeStore} from '../src/lib/stores/ThemeStore.svelte'

const RETIRED = ['Pink', 'Blue']
let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

/** The names on the page's cards of presets. */
function offered(): string[] {
    mounted = mount(ThemePage, {target})
    flushSync()
    const [presets] = target.querySelectorAll('.theme-preview-wrapper')
    return [...presets.querySelectorAll('.theme-preview')].map((card) => card.textContent?.trim() ?? '')
}

beforeEach(() => {
    window.matchMedia = (query: string) => Object.assign(new EventTarget(),
        {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    localStorage.clear()
    ThemeProvider.loadFromTheme(defaultThemes[0])
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(async () => {
    if (mounted !== null) await unmount(mounted)
    mounted = null
    target.remove()
    ThemeProvider.loadFromTheme(defaultThemes[0])
})

describe('a preset the App no longer offers', () => {
    it.each(RETIRED)('%s is still the theme of the person who had chosen it', async (id) => {
        themeStore.setCurrentThemeId(id)
        await ThemeProvider.load()
        expect(ThemeProvider.getId()).toBe(id)
        const colours = retiredThemes.find((theme) => theme.id === id)?.data
        expect(colours).toBeDefined()
        expect(ThemeProvider.getValue('primary')).toBe(colours?.primary.value.toLowerCase())
        expect(ThemeProvider.getValue('primary')).not.toBe(defaultThemes[0].data.primary.value.toLowerCase())
        expect(ThemeProvider.isEditable()).toBe(false)
    })

    it('is on the Themes page of that person, beside the others', () => {
        themeStore.setCurrentThemeId('Pink')
        const names = offered()
        expect(names).toHaveLength(defaultThemes.length + 1)
        expect(names.filter((name) => RETIRED.includes(name))).toEqual(['Pink'])
    })

    it('is offered to nobody else', () => {
        expect(baseThemes.filter((theme) => RETIRED.includes(theme.id ?? ''))).toEqual([])
        themeStore.setCurrentThemeId('Dusk')
        const names = offered()
        expect(names).toHaveLength(defaultThemes.length)
        expect(names.filter((name) => RETIRED.includes(name))).toEqual([])
    })
})
