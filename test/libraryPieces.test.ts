import {createRawSnippet, flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The small shared pieces of the Song Library's and the account's pages, mounted alone: the
// Complexity's diamonds and what a screen reader hears of them, a fact's pill, a chip, a section's
// heading with "See all", a page's header, a panel and the bar of a form's actions. What each says
// and does, not how it looks.

vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))

import ComplexityBreakdown from '../src/lib/components/music/library/ComplexityBreakdown.svelte'
import ComplexityMark from '../src/lib/components/music/library/ComplexityMark.svelte'
import FactPill from '../src/lib/components/music/library/FactPill.svelte'
import Chip from '../src/lib/components/inputs/Chip.svelte'
import SectionHeading from '../src/lib/components/music/library/SectionHeading.svelte'
import PageHeader from '../src/lib/components/music/library/PageHeader.svelte'
import PanelCard from '../src/lib/components/layout/PanelCard.svelte'
import StickyActionBar from '../src/lib/components/music/library/StickyActionBar.svelte'
import {miniPlayerParts} from '../src/lib/components/music/miniPlayerParts.svelte'
import {COMPLEXITY_LEVELS} from '../src/lib/music/contract'
import {accessibleName} from './accessibleName'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount>[] = []

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted.push(mount(component, {target, props}))
    flushSync()
}

/** A snippet of one element, as a page passes its own content in. */
const snippet = (html: string) => createRawSnippet(() => ({render: () => html}))
const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const one = <E extends Element = HTMLElement>(selector: string): E => {
    const found = target.querySelector<E>(selector)
    if (found === null) throw new Error(`no ${selector} in: ${target.innerHTML}`)
    return found
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    for (const part of mounted) unmount(part)
    mounted = []
    target.remove()
})

describe('the Complexity\'s mark', () => {
    it.each(COMPLEXITY_LEVELS)('draws five diamonds, the first %i of them filled', level => {
        show(ComplexityMark, {level})
        const diamonds = [...target.querySelectorAll('.complexity-diamond')]
        expect(diamonds).toHaveLength(5)
        expect(diamonds.map(diamond => diamond.classList.contains('complexity-diamond-on'))).toEqual(COMPLEXITY_LEVELS.map(at => at <= level))
        expect(one('.complexity-mark').classList.contains(`complexity-${level}`)).toBe(true)
    })

    it('says "Complexity: …" to a screen reader as one picture, with the words in its tooltip and none written', () => {
        show(ComplexityMark, {level: 2})
        const mark = one('.complexity-mark')
        expect(mark.getAttribute('role')).toBe('img')
        expect(mark.getAttribute('aria-label')).toBe('Complexity: Easy')
        expect(mark.classList.contains('has-tooltip')).toBe(true)
        expect(text(mark.querySelector('.tooltip'))).toBe('Complexity: Easy')
        expect(mark.querySelector('.complexity-word')).toBeNull()
    })

    it('labelled, writes the level\'s word beside the diamonds, still says "Complexity: …", and has no tooltip saying it again', () => {
        show(ComplexityMark, {level: 5, labelled: true})
        const mark = one('.complexity-mark')
        expect(text(mark.querySelector('.complexity-word'))).toBe('Very hard')
        expect(mark.getAttribute('role')).toBe('img')
        expect(accessibleName(mark)).toBe('Complexity: Very hard')
        expect(mark.querySelector('.tooltip')).toBeNull()
        expect(mark.classList.contains('has-tooltip')).toBe(false)
    })

    it('labelled with `wordFirst`, as a song card\'s strip has it, writes the word before the diamonds and says the same', () => {
        show(ComplexityMark, {level: 4, labelled: true, wordFirst: true})
        const mark = one('.complexity-mark')
        const parts = (of: Element) => [...of.children].map(part => ['complexity-word', 'complexity-diamonds'].find(name => part.classList.contains(name)))
        expect(parts(mark)).toEqual(['complexity-word', 'complexity-diamonds'])
        expect(text(mark.querySelector('.complexity-word'))).toBe('Hard')
        expect(accessibleName(mark)).toBe('Complexity: Hard')
        expect(mark.querySelector('.tooltip')).toBeNull()
        const again = (props: Parameters<typeof ComplexityMark>[1]) => {
            for (const part of mounted) unmount(part)
            mounted = []
            show(ComplexityMark, props)
        }
        // Without it, the word comes after them; and `wordFirst` alone writes no word.
        again({level: 4, labelled: true})
        expect(parts(one('.complexity-mark'))).toEqual(['complexity-diamonds', 'complexity-word'])
        again({level: 4, wordFirst: true})
        expect(one('.complexity-mark').querySelector('.complexity-word')).toBeNull()
    })

    it('with its tooltip off and labelled, as a filter\'s chip has it, is read as its word alone', () => {
        show(ComplexityMark, {level: 1, tooltip: false, labelled: true})
        const mark = one('.complexity-mark')
        expect(mark.getAttribute('role')).toBeNull()
        expect(mark.getAttribute('aria-label')).toBeNull()
        expect(mark.getAttribute('aria-hidden')).toBeNull()
        expect(mark.querySelector('.complexity-diamonds')?.getAttribute('aria-hidden')).toBe('true')
        expect(accessibleName(mark)).toBe('Very easy')
    })

    it('with its tooltip off and no word, is silent: the words around it say the Complexity', () => {
        show(ComplexityMark, {level: 3, tooltip: false})
        const mark = one('.complexity-mark')
        expect(mark.getAttribute('aria-hidden')).toBe('true')
        expect(mark.getAttribute('role')).toBeNull()
        expect(mark.querySelector('.tooltip')).toBeNull()
    })
})

describe('the Complexity breakdown', () => {
    it('shows hand style, a light summary with no drivers, and distinguishes None (0 diamonds) from Very easy', () => {
        show(ComplexityBreakdown, {
            breakdown: {
                pillars: {pace: 0.8, chords: 0, jumps: 0, hands: 0, rhythm: 0.4},
                drivers: [],
                handStyle: 'one-hand',
                fingers: 1,
                layout: 'genshin-3x7',
                beyondHuman: false,
                beyondHumanReasons: [],
            },
        })
        const section = one('.complexity-breakdown')
        const heading = one('.complexity-heading')
        expect(heading.id).toBeTruthy()
        expect(section.getAttribute('aria-labelledby')).toBe(heading.id)
        expect(text(heading)).toBe('Complexity breakdown')
        expect(text(one('.complexity-badges'))).toBe('One hand 1 Finger per hand')
        expect(target.querySelector('.complexity-beyond')).toBeNull()
        expect(target.querySelector('.complexity-reasons')).toBeNull()
        expect(text(one('.complexity-summary'))).toBe('Easy to play by hand.')
        const items = [...target.querySelectorAll('.complexity-pillar')]
        expect(items).toHaveLength(5)
        // Visible pillar names and level words (no aria-label overriding hidden children).
        expect(items.every(item => item.getAttribute('aria-label') === null)).toBe(true)
        expect(items.map(item => text(item))).toEqual([
            'Pace & bursts Very easy',
            'Chords & holds None',
            'Movement & jumps None',
            'Two-hand coordination None',
            'Rhythm & patterns Very easy',
        ])
        // Zero-demand pillars render five empty diamonds and zero filled diamonds.
        expect(items[1]?.querySelectorAll('.complexity-empty-diamond')).toHaveLength(5)
        expect(items[1]?.querySelectorAll('.complexity-diamond-on')).toHaveLength(0)
        expect(items[0]?.querySelectorAll('.complexity-diamond-on')).toHaveLength(1)
    })

    it('highlights drivers, formats the summary for multiple drivers, and lists beyondHuman reasons', () => {
        show(ComplexityBreakdown, {
            breakdown: {
                pillars: {pace: 6.2, chords: 8.5, jumps: 1.0, hands: 5.4, rhythm: 2.1},
                drivers: ['chords', 'pace', 'hands'],
                handStyle: 'two-hands',
                fingers: 3,
                layout: 'genshin-3x7',
                beyondHuman: true,
                beyondHumanReasons: ['too-many-keys', 'unreachable-span'],
            },
        })
        expect(text(one('.complexity-badges'))).toContain('Two hands')
        expect(text(one('.complexity-badges'))).toContain('3 Fingers per hand')
        expect(text(one('.complexity-beyond'))).toBe('Beyond typical hand limits')
        expect([...target.querySelectorAll('.complexity-reason')].map(el => text(el))).toEqual([
            'More than 8 buttons at once',
            'Wider than two hands can reach',
        ])
        expect(text(one('.complexity-summary'))).toBe(
            'Main challenges are Chords & holds, Pace & bursts and Two-hand coordination.'
        )
        const drivers = [...target.querySelectorAll('.complexity-pillar-driver')].map(el =>
            text(el.querySelector('.complexity-pillar-name'))
        )
        expect(drivers).toEqual(['Pace & bursts', 'Chords & holds', 'Two-hand coordination'])
    })

    it('never calls a beyondHuman song light and comfortable when drivers are empty', () => {
        show(ComplexityBreakdown, {
            breakdown: {
                pillars: {pace: 0.5, chords: 1.2, jumps: 0, hands: 0.4, rhythm: 0},
                drivers: [],
                handStyle: 'two-hands',
                fingers: 2,
                layout: 'straight-piano',
                beyondHuman: true,
                beyondHumanReasons: ['unreachable-span'],
            },
        })
        expect(text(one('.complexity-summary'))).toBe(
            'Some parts go beyond what most players can reach or play by hand.'
        )
    })
})

describe('a fact\'s pill', () => {
    it('is a pill of its words, filled, and no link', () => {
        show(FactPill, {children: snippet('<span>Composed</span>')})
        const pill = one('.fact-pill')
        expect(text(pill)).toBe('Composed')
        expect(pill.classList.contains('fact-pill-outlined')).toBe(false)
        expect(target.querySelector('a')).toBeNull()
    })

    it('in the secondary colour with `accent`, and ringed for a category with `outlined`', () => {
        show(FactPill, {accent: true, children: snippet('<span>Sky</span>')})
        show(FactPill, {outlined: true, children: snippet('<span>Anime</span>')})
        const [accent, outlined] = target.querySelectorAll('.fact-pill')
        expect(accent.classList.contains('fact-pill-accent')).toBe(true)
        expect(outlined.classList.contains('fact-pill-outlined')).toBe(true)
        expect(outlined.classList.contains('fact-pill-accent')).toBe(false)
    })

    it('given `href`, is a link there holding the pill, named by its words', () => {
        show(FactPill, {outlined: true, href: '/library?category=anime', children: snippet('<span>Anime</span>')})
        const link = one<HTMLAnchorElement>('a.fact-pill-anchor')
        expect(link.getAttribute('href')).toBe('/library?category=anime')
        expect(link.querySelector('.fact-pill.fact-pill-link')).not.toBeNull()
        expect(accessibleName(link)).toBe('Anime')
    })
})

describe('a chip', () => {
    it('is a button that says whether it is pressed, and calls the page when pressed', () => {
        const onclick = vi.fn()
        show(Chip, {on: false, onclick, children: snippet('<span>Lyre</span>')})
        show(Chip, {on: true, children: snippet('<span>Zither</span>')})
        const [off, on] = target.querySelectorAll<HTMLButtonElement>('button.chip')
        expect(off.getAttribute('aria-pressed')).toBe('false')
        expect(on.getAttribute('aria-pressed')).toBe('true')
        expect(on.classList.contains('chip-on')).toBe(true)
        expect(accessibleName(off)).toBe('Lyre')
        off.click()
        expect(onclick).toHaveBeenCalledTimes(1)
    })

    it('removable, is a choice made: not a toggle, with a cross the screen reader does not hear, and the name the page gives', () => {
        show(Chip, {removable: true, ariaLabel: 'Remove Lyre', children: snippet('<span>Lyre</span>')})
        const chip = one<HTMLButtonElement>('button.chip')
        expect(chip.hasAttribute('aria-pressed')).toBe(false)
        expect(chip.querySelector('.chip-cross')?.getAttribute('aria-hidden')).toBe('true')
        expect(accessibleName(chip)).toBe('Remove Lyre')
    })

    it('disabled, cannot be pressed and says why under the pointer', () => {
        const onclick = vi.fn()
        show(Chip, {disabled: true, title: 'Choose up to 20 instruments.', onclick, children: snippet('<span>Lyre</span>')})
        const chip = one<HTMLButtonElement>('button.chip')
        expect(chip.disabled).toBe(true)
        expect(chip.title).toBe('Choose up to 20 instruments.')
        chip.click()
        expect(onclick).not.toHaveBeenCalled()
    })
})

describe('a section\'s heading', () => {
    it('is an h2 of its title by default, an h3 when asked, with no "See all" unless given somewhere to go', () => {
        show(SectionHeading, {title: 'Newest'})
        show(SectionHeading, {title: 'Remixes', level: 3})
        expect(text(one('h2.section-heading-title'))).toBe('Newest')
        expect(text(one('h3.section-heading-title'))).toBe('Remixes')
        expect(target.querySelector('.section-heading-more')).toBeNull()
        expect(target.querySelector('.section-heading-aside')).toBeNull()
    })

    it('"See all" as a link goes where it is given, and is described by the heading, which has an ID of its own', () => {
        show(SectionHeading, {title: 'Newest', seeAll: {href: '/library?sort=newest'}})
        const heading = one('h2')
        const more = one<HTMLAnchorElement>('a.section-heading-more')
        expect(heading.id).not.toBe('')
        expect(more.getAttribute('href')).toBe('/library?sort=newest')
        expect(accessibleName(more)).toBe('See all')
        expect(more.getAttribute('aria-describedby')).toBe(heading.id)
    })

    it('"See all" as a button does what it is given, in the words given, described by the heading\'s given ID', () => {
        const onclick = vi.fn()
        show(SectionHeading, {title: 'Remixes', id: 'remixes-heading', seeAll: {onclick}, seeAllLabel: 'Show all remixes'})
        const more = one<HTMLButtonElement>('button.section-heading-more')
        expect(one('h2').id).toBe('remixes-heading')
        expect(more.getAttribute('aria-describedby')).toBe('remixes-heading')
        expect(accessibleName(more)).toBe('Show all remixes')
        more.click()
        expect(onclick).toHaveBeenCalledTimes(1)
    })

    it('two headings made in one page have IDs of their own, so each "See all" is described by its own', () => {
        show(SectionHeading, {title: 'Newest', seeAll: {href: '/library?sort=newest'}})
        show(SectionHeading, {title: 'Most downloaded', seeAll: {href: '/library?sort=downloads'}})
        const [first, second] = target.querySelectorAll('h2')
        expect(first.id).not.toBe(second.id)
        const described = [...target.querySelectorAll('.section-heading-more')].map(more => more.getAttribute('aria-describedby'))
        expect(described).toEqual([first.id, second.id])
    })

    it('holds the page\'s own content on its right', () => {
        show(SectionHeading, {title: 'Songs', aside: snippet('<button type="button" class="filters">Filters</button>')})
        expect(one('.section-heading-aside').querySelector('button.filters')).not.toBeNull()
        expect(target.querySelector('.section-heading-more')).toBeNull()
    })
})

describe('a page\'s header', () => {
    it('leads back with a link named for the page it goes to, the arrow unheard', () => {
        show(PageHeader, {back: {href: '/library', label: 'Song Library'}})
        const back = one<HTMLAnchorElement>('a.page-header-back')
        expect(back.getAttribute('href')).toBe('/library')
        expect(accessibleName(back)).toBe('Song Library')
        expect(back.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
        // A song's page gives only the way back: no heading of the header's own.
        expect(target.querySelector('h1, h2')).toBeNull()
    })

    it('titles the page with an h2, as the route draws the document\'s h1, and an h1 where it no longer does', () => {
        show(PageHeader, {title: 'Your published songs', titleId: 'own-title'})
        show(PageHeader, {title: 'Edit profile', level: 1})
        expect(text(one('h2.page-header-title'))).toBe('Your published songs')
        expect(one('h2').id).toBe('own-title')
        expect(text(one('h1.page-header-title'))).toBe('Edit profile')
    })

    it('writes the page\'s line under the title', () => {
        show(PageHeader, {title: 'Publish', description: snippet('<p>Share a song of yours.</p>')})
        expect(text(one('.page-header-description'))).toBe('Share a song of yours.')
    })

    it('imports nothing of the music parts: the routes draw it with the switch\'s start not ended', () => {
        const source = readFileSync(join(__dirname, '..', 'src', 'lib', 'components', 'music', 'library', 'PageHeader.svelte'), 'utf8')
        const imports = [...source.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map(found => found[1])
        expect(imports.length).toBeGreaterThan(0)
        // Svelte's own, an icon, and the App's link, which imports only SvelteKit's paths.
        for (const from of imports) expect(from === '../../AppLink.svelte' || /^(svelte(\/|$)|~icons\/)/.test(from), from).toBe(true)
    })
})

describe('a panel', () => {
    it('is a section named by its title, its body under it', () => {
        show(PanelCard, {title: 'Your published songs', children: snippet('<p class="body">Nothing yet.</p>')})
        const section = one('section.panel-card')
        const heading = one('h2.panel-card-title')
        expect(section.getAttribute('aria-labelledby')).toBe(heading.id)
        expect(accessibleName(heading)).toBe('Your published songs')
        expect(section.querySelector('.panel-card-body .body')).not.toBeNull()
    })

    it('says its count after the title, and its step\'s number in a badge the screen reader does not hear twice', () => {
        show(PanelCard, {title: 'Instruments', badge: 2, count: '0 of 6', level: 3, titleId: 'step-two', children: snippet('<p></p>')})
        const heading = one('h3#step-two')
        expect(one('section').getAttribute('aria-labelledby')).toBe('step-two')
        expect(text(heading.querySelector('.panel-card-badge'))).toBe('2')
        expect(heading.querySelector('.panel-card-badge')?.getAttribute('aria-hidden')).toBe('true')
        expect(text(heading.querySelector('.panel-card-count'))).toBe('0 of 6')
        expect(accessibleName(heading)).toBe('Instruments 0 of 6')
    })

    it('holds the page\'s controls on the right of its title', () => {
        show(PanelCard, {title: 'Songs', actions: snippet('<button type="button">Publish</button>'), children: snippet('<p></p>')})
        expect(text(one('.panel-card-head .panel-card-actions'))).toBe('Publish')
    })

    it('divided and blurred by default; without the line, or the blur, when asked', () => {
        show(PanelCard, {title: 'One', children: snippet('<p></p>')})
        show(PanelCard, {title: 'Two', divided: false, blur: false, children: snippet('<p></p>')})
        const [first, second] = target.querySelectorAll('section.panel-card')
        expect(first.classList.contains('panel-card-divided')).toBe(true)
        expect(first.classList.contains('glass')).toBe(true)
        expect(second.classList.contains('panel-card-divided')).toBe(false)
        expect(second.classList.contains('glass-plain')).toBe(true)
        expect(second.classList.contains('glass')).toBe(false)
    })
})

describe('the bar of a form\'s actions', () => {
    it('is a group named by the page, with its status and its buttons, the main action last', () => {
        show(StickyActionBar, {
            label: 'Publish "Moonlit Path"',
            status: snippet('<span>Moonlit Path</span>'),
            children: snippet('<div><button type="button">Cancel</button><button type="button">Publish</button></div>'),
        })
        const bar = one('.action-bar')
        expect(bar.getAttribute('role')).toBe('group')
        expect(bar.getAttribute('aria-label')).toBe('Publish "Moonlit Path"')
        expect(bar.classList.contains('docked-bar')).toBe(true)
        expect(text(bar.querySelector('.action-bar-status'))).toBe('Moonlit Path')
        expect([...bar.querySelectorAll('.action-bar-actions button')].map(button => text(button))).toEqual(['Cancel', 'Publish'])
    })

    it('with no status, has only its buttons', () => {
        show(StickyActionBar, {label: 'Save profile', children: snippet('<button type="button">Save</button>')})
        expect(target.querySelector('.action-bar-status')).toBeNull()
        expect(text(one('.action-bar-actions'))).toBe('Save')
    })

    it('stays on the window\'s edge and tells the mini player where it is, its top corners square while the player stands on it', () => {
        show(StickyActionBar, {label: 'Publish', children: snippet('<button type="button">Publish</button>')})
        const bar = one('.action-bar')
        // Measured where it is (the test DOM measures every box as nothing).
        expect(miniPlayerParts.dock).toEqual({left: 0, width: 0, height: 0})
        expect(bar.classList.contains('action-bar-under-player')).toBe(false)
        try {
            miniPlayerParts.height = 52
            flushSync()
            expect(bar.classList.contains('action-bar-under-player')).toBe(true)
        } finally {
            miniPlayerParts.height = 0
            flushSync()
        }
        expect(bar.classList.contains('action-bar-under-player')).toBe(false)
        // Gone, it is no longer where the player stands.
        for (const component of mounted.splice(0)) unmount(component)
        flushSync()
        expect(miniPlayerParts.dock).toBeNull()
    })
})
