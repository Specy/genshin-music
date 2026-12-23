import {mount, unmount, flushSync} from 'svelte'
import {afterEach, describe, expect, it} from 'vite-plus/test'
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'

// The set of profile pictures (src/lib/components/music/ProfilePicture.svelte): the Contract's
// eighteen codes in its order, each drawn and named in every language. The editor offering them,
// and a profile showing one of those added to the set: profilePages.test.ts.

import ProfilePicture, {pictureName} from '../src/lib/components/music/ProfilePicture.svelte'
import {PROFILE_PICTURES} from '../src/lib/music/contract'
import {i18n_en} from '../src/lib/i18n/locales/en'

const LOCALES = join(__dirname, '..', 'static', 'locales')

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target?.remove()
})

function drawingOf(picture: (typeof PROFILE_PICTURES)[number] | null, name: string | null = 'Ana') {
    if (mounted !== null) unmount(mounted)
    target?.remove()
    target = document.createElement('div')
    document.body.append(target)
    mounted = mount(ProfilePicture, {target, props: {picture, name, size: '1.25rem'}})
    flushSync()
    return target.querySelector('.profile-picture')
}

describe('the set of profile pictures', () => {
    it('is the Contract\'s eighteen, in its order: the first twelve, then those added at its end', () => {
        expect(PROFILE_PICTURES).toEqual([
            'lyre', 'harp', 'flute', 'horn', 'drum', 'bell', 'piano', 'violin', 'star', 'moon', 'sun', 'cloud',
            'lantern', 'bird', 'candle', 'compass', 'lute', 'boat',
        ])
    })

    it('draws each inline, in the colour of its circle\'s text, each its own drawing', () => {
        const drawings = PROFILE_PICTURES.map(picture => {
            const circle = drawingOf(picture)
            expect(circle?.getAttribute('aria-hidden')).toBe('true')
            const svg = circle?.querySelector('svg.profile-drawing')
            expect(svg?.getAttribute('viewBox')).toBe('0 0 96 96')
            // Drawn in currentColor, never in a colour of its own, and never as an <img>.
            expect(circle?.querySelector('img')).toBeNull()
            const fills = [...(svg?.querySelectorAll('[fill]') ?? [])].map(shape => shape.getAttribute('fill'))
            expect(fills.length).toBeGreaterThan(0)
            expect(new Set(fills)).toEqual(new Set(['currentColor']))
            expect(svg?.querySelector('[stroke], [id]')).toBeNull()
            return svg?.innerHTML ?? ''
        })
        expect(new Set(drawings).size).toBe(PROFILE_PICTURES.length)
    })

    it('with none chosen, shows the first letter of the name, else a person', () => {
        expect(drawingOf(null, 'élise')?.textContent?.trim()).toBe('É')
        expect(drawingOf(null, null)?.querySelector('svg.profile-drawing')).toBeNull()
        expect(drawingOf(null, null)?.querySelector('svg')).not.toBeNull()
    })

    it('names each by what it shows, in every language, each name its own', () => {
        const english = i18n_en.profile.picture_name
        expect(Object.keys(english)).toEqual([...PROFILE_PICTURES])
        expect(PROFILE_PICTURES.map(pictureName)).toEqual(PROFILE_PICTURES.map(code => english[code]))
        expect(pictureName('boat')).toBe('Paper boat')
        const languages = readdirSync(LOCALES).filter(name => name.endsWith('.json'))
        expect(languages).toHaveLength(12)
        for (const language of languages) {
            const locale: unknown = JSON.parse(readFileSync(join(LOCALES, language), 'utf8'))
            const names = PROFILE_PICTURES.map(code => namedIn(locale, code))
            expect(names.every(name => typeof name === 'string' && name.trim() !== ''), language).toBe(true)
            expect(new Set(names).size, language).toBe(PROFILE_PICTURES.length)
            // The old names by a picture's place in the set are gone.
            expect(JSON.stringify(locale), language).not.toContain('picture_number')
        }
    })
})

/** profile.picture_name[code] of a locale file, read without trusting its shape. */
function namedIn(locale: unknown, code: string): unknown {
    let at: unknown = locale
    for (const key of ['profile', 'picture_name', code]) {
        if (typeof at !== 'object' || at === null) return undefined
        at = Object.entries(at).find(([name]) => name === key)?.[1]
    }
    return at
}
