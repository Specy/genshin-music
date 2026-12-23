import {flushSync, mount, unmount} from 'svelte'
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// An author's profile, apart from its pages (src/lib/music/profile.ts; the interface study, 3.11 and
// 3.16): the address of each link's site in the shape the Contract gives its names, what the App
// checks before sending, the change it sends, which field each refusal is about, the marks the
// description's buttons insert; and the description's own marks in the Markdown component, and that
// nothing else renders.

import {
    changeOf,
    formOf,
    formProblems,
    handleOf,
    isLinkName,
    linkAddress,
    LINK_SITES,
    problemText,
    refusalProblems,
    canAddLink,
    unusedService,
    withMark,
    type ProfileForm,
} from '../src/lib/music/profile'
import {authorPageOf, authorPagePath, readProfileIdParam} from '../src/lib/music/library/addresses'
import {LINK_NAME_PATTERNS, LINK_SERVICES, PROFILE_LINKS_MAX, type OwnProfile} from '../src/lib/music/contract'
import Markdown from '../src/lib/components/utility/Markdown.svelte'
import {parseMarkdown} from '../src/lib/components/utility/markdown'

const OWN: OwnProfile = {
    id: 'profile-ana-00000001',
    handle: 'ana_plays',
    name: null,
    accountName: 'Ana',
    picture: 'lyre',
    description: 'I play.',
    links: [{service: 'youtube', name: 'ana'}],
    public: true,
    hiddenFor: null,
    handleChangeAfter: null,
}

const formWith = (more: Partial<ProfileForm>): ProfileForm => ({...formOf(OWN), ...more})

/** A name of each site's shape, and names that are not. */
const SHAPES = {
    youtube: {good: ['mira.lune-music', 'a..b'], bad: ['ab', 'with space', 'a/b', '...']},
    bilibili: {good: ['123456'], bad: ['0123', 'abc', '12345678901234567']},
    discord: {good: ['abc-DEF9'], bad: ['a', 'abc_def']},
    x: {good: ['Mira_Lune'], bad: ['a.b', 'sixteen_letters_']},
    tiktok: {good: ['mira.lune_'], bad: ['m', 'mira-lune', '..']},
    twitch: {good: ['mira_lune'], bad: ['abc', 'mira.lune']},
    weibo: {good: ['12345'], bad: ['1234', '01234']},
    niconico: {good: ['1'], bad: ['0', '1234567890123']},
    pixiv: {good: ['1234567'], bad: ['abc']},
    instagram: {good: ['mira.lune_', '.mira'], bad: ['mira-lune', 'a'.repeat(31), '.', '..', '...']},
    soundcloud: {good: ['mira-lune_1'], bad: ['Mira', 'ab']},
} as const satisfies Record<(typeof LINK_SERVICES)[number], {good: readonly string[]; bad: readonly string[]}>

describe('the links', () => {
    it.each(LINK_SERVICES)('%s: builds its address from a name of the Contract\'s shape, and none from any other', service => {
        for (const name of SHAPES[service].good) {
            expect(LINK_NAME_PATTERNS[service].test(name)).toBe(true)
            expect(linkAddress({service, name})).toBe(`https://${LINK_SITES[service].prefix}${name}`)
            expect(formProblems(formWith({links: [{key: 0, service, name}]}))).toEqual([])
        }
        for (const name of SHAPES[service].bad) {
            expect(linkAddress({service, name})).toBeNull()
            expect(formProblems(formWith({links: [{key: 0, service, name}]}))).toEqual([{field: 'link', index: 0, kind: 'shape'}])
        }
    })

    it('takes no name that is only dots, which the address would read as the site\'s front page, as the Contract\'s shape says', () => {
        for (const service of ['youtube', 'tiktok', 'instagram'] as const) {
            for (const name of ['.', '..', '...']) {
                expect(LINK_NAME_PATTERNS[service].test(name), `${service} ${name}`).toBe(false)
                expect(isLinkName(service, name)).toBe(false)
                expect(linkAddress({service, name})).toBeNull()
                expect(formProblems(formWith({links: [{key: 0, service, name}]}))).toEqual([{field: 'link', index: 0, kind: 'shape'}])
            }
        }
        expect(new URL('https://instagram.com/..').pathname).toBe('/')
        expect(isLinkName('instagram', 'mira.lune')).toBe(true)
        expect(isLinkName('youtube', '...mira')).toBe(true)
    })

    it('builds each address on its own site, over https', () => {
        expect(linkAddress({service: 'youtube', name: 'mira'})).toBe('https://youtube.com/@mira')
        expect(linkAddress({service: 'bilibili', name: '123'})).toBe('https://space.bilibili.com/123')
        expect(linkAddress({service: 'discord', name: 'code'})).toBe('https://discord.gg/code')
        expect(linkAddress({service: 'weibo', name: '12345'})).toBe('https://weibo.com/u/12345')
        expect(linkAddress({service: 'niconico', name: '12'})).toBe('https://nicovideo.jp/user/12')
        expect(linkAddress({service: 'pixiv', name: '12'})).toBe('https://pixiv.net/users/12')
    })

    it('takes a name typed with an @ or spaces as the name, and says when one is empty', () => {
        const form = formWith({links: [{key: 0, service: 'x', name: ' @mira '}, {key: 1, service: 'twitch', name: '  '}]})
        expect(formProblems(form)).toEqual([{field: 'link', index: 1, kind: 'empty'}])
        expect(changeOf(OWN, {...form, links: form.links.slice(0, 1)}).links).toEqual([{service: 'x', name: 'mira'}])
    })

    it('adds links up to the Contract\'s most, each site once', () => {
        let form = formWith({links: []})
        for (let added = 0; added < PROFILE_LINKS_MAX; added++) {
            expect(canAddLink(form)).toBe(true)
            const service = unusedService(form)
            if (service === null) throw new Error('no site left')
            form = {...form, links: [...form.links, {key: added, service, name: 'x'}]}
        }
        expect(new Set(form.links.map(link => link.service)).size).toBe(PROFILE_LINKS_MAX)
        expect(canAddLink(form)).toBe(false)
    })
})

describe('the change sent', () => {
    it('sends only what differs, an emptied name as null, and no handle while it is left empty', () => {
        expect(changeOf(OWN, formOf(OWN))).toEqual({})
        expect(changeOf(OWN, formWith({name: '  Ana K. '}))).toEqual({name: 'Ana K.'})
        expect(changeOf({...OWN, name: 'Ana K.'}, formWith({name: ''}))).toEqual({name: null})
        expect(changeOf({...OWN, handle: null}, formWith({handle: ''}))).toEqual({})
        expect(changeOf(OWN, formWith({handle: ' @Ana_New '}))).toEqual({handle: 'ana_new'})
        expect(changeOf(OWN, formWith({picture: null}))).toEqual({picture: null})
        expect(changeOf(OWN, formWith({description: ''}))).toEqual({description: null})
        expect(changeOf(OWN, formWith({links: []}))).toEqual({links: []})
    })

    it('checks the handle\'s rules, a name\'s and a description\'s length, and what a description cannot hold', () => {
        expect(handleOf(' @Mira ')).toBe('mira')
        expect(formProblems(formWith({handle: '9lives'}))).toEqual([{field: 'handle', kind: 'rules'}])
        expect(formProblems(formWith({handle: 'ab'}))).toEqual([{field: 'handle', kind: 'rules'}])
        expect(formProblems(formWith({name: 'n'.repeat(41)}))).toEqual([{field: 'name', kind: 'too-long'}])
        expect(formProblems(formWith({description: 'd'.repeat(1001)}))).toEqual([{field: 'description', kind: 'too-long'}])
        for (const outside of ['see [me](https://x.com)', '![a](b.png)', '<b>hi</b>', 'https://x', 'www.site', 'find me at site.com', '[a]: /x', 'mail me@x.co', 'discord dot gg slash x', '1.2.3.4'])
            expect(formProblems(formWith({description: outside})), outside).toEqual([{field: 'description', kind: 'outside'}])
        for (const inside of ['**Bold**, *italic*.', '## Songs\n\n- one\n- two\n\n> a quote', 'Mr. Smith plays 1.5 songs', '曲を弾きます。'])
            expect(formProblems(formWith({description: inside})), inside).toEqual([])
    })

    it('refuses first, under its field, what the Contract\'s rules of text refuse, saying what to change', () => {
        for (const [name, word] of [['Specy (Official Team)', 'specy'], ['ADMlN', 'admin'], ['ModTeam', 'mod'], ['s p e c y', 'specy'], ['Sky Music fan', 'skymusic']] as const)
            expect(formProblems(formWith({name})), name).toEqual([{field: 'name', kind: 'claims', word}])
        for (const name of ['Dev Patel', 'Mr.Children', 'Ana \u{1F468}\u{200D}\u{1F469}'])
            expect(formProblems(formWith({name})), name).toEqual([])
        for (const name of ['Ana\tLima', 'Ana\u{200B}', 'Ana\u{202E}', 'Ana \u{1F3B5}'.slice(0, -1)])
            expect(formProblems(formWith({name})), name).toEqual([{field: 'name', kind: 'character'}])
        expect(formProblems(formWith({name: 'Ana www.ana.com'}))).toEqual([{field: 'name', kind: 'address'}])
        for (const [handle, says] of [
            ['admln', 'Handles can\'t include "admin" or similar spellings.'],
            ['mod_team', 'Handles can\'t include "mod" or similar spellings.'],
            ['specyfan', 'Handles can\'t include "specy" or similar spellings.'],
            ['officially', 'Handles can\'t start with "official" or similar spellings.'],
            ['library', 'Handles can\'t be just "library" or a similar spelling. Add more characters.'],
        ] as const)
            expect(formProblems(formWith({handle})).map(problem => problemText(problem)), handle).toEqual([says])
        expect(formProblems(formWith({handle: 'library_fan'}))).toEqual([])
        expect(formProblems(formWith({description: 'Hi\u{202E}there'}))).toEqual([{field: 'description', kind: 'character'}])
        expect(formProblems(formWith({description: 'Line one\nLine two'}))).toEqual([])
        expect(problemText({field: 'name', kind: 'claims', word: 'admin'})).toBe('Names can\'t include "admin" or similar spellings.')
        expect(problemText({field: 'name', kind: 'character'})).toContain('Remove any tabs or invisible characters')
        expect(problemText({field: 'name', kind: 'address'})).toBe("Remove any web or email addresses.")
        expect(problemText({field: 'description', kind: 'character'})).toContain('Remove any tabs')
    })

    it('puts each refusal of the service under its field, with its own words', () => {
        const changeAfter = new Date('2026-12-12T00:00:00Z')
        expect(refusalProblems({code: 'TEXT_REFUSED', fields: ['description', 'name']})).toEqual([
            {field: 'description', kind: 'refused'},
            {field: 'name', kind: 'refused'},
        ])
        expect(refusalProblems({code: 'TEXT_CHECK_UNAVAILABLE'})).toEqual([{field: 'save', kind: 'check-unavailable'}])
        expect(refusalProblems({code: 'HANDLE_TAKEN'})).toEqual([{field: 'handle', kind: 'taken'}])
        expect(refusalProblems({code: 'HANDLE_RESERVED'})).toEqual([{field: 'handle', kind: 'reserved', why: null}])
        expect(refusalProblems({code: 'HANDLE_CHANGED_RECENTLY', changeAfter})).toEqual([{field: 'handle', kind: 'changed-recently', changeAfter}])
        expect(refusalProblems({code: 'NO_ANSWER'})).toBeNull()
        expect(refusalProblems({code: 'RATE_LIMITED', retryAfterSeconds: 5})).toBeNull()

        expect(problemText({field: 'handle', kind: 'taken'})).toBe('This handle is taken.')
        expect(problemText({field: 'handle', kind: 'reserved', why: null})).toBe('This handle is not available.')
        expect(problemText({field: 'handle', kind: 'rules'})).toBe('Use 3 to 20 characters: lowercase letters (a–z), digits and underscores. Start with a letter.')
        expect(problemText({field: 'handle', kind: 'changed-recently', changeAfter}, 'en')).toBe('You can change your handle again on December 12, 2026.')
        expect(problemText({field: 'name', kind: 'refused'})).toBe("This profile text couldn't be published. Change it and try again.")
        expect(problemText({field: 'save', kind: 'check-unavailable'})).toBe('Couldn\'t check your profile text. Try again later.')
        expect(problemText({field: 'link', index: 0, kind: 'shape'})).toContain('Enter only the part after the address')
    })
})

describe('the description\'s buttons', () => {
    it('put emphasis around the selection, and a heading, a list or a quote at the start of each line it touches', () => {
        expect(withMark('one two', 4, 7, 'bold')).toEqual({text: 'one **two**', start: 6, end: 9})
        expect(withMark('one', 3, 3, 'italic')).toEqual({text: 'one**', start: 4, end: 4})
        expect(withMark('a\nb\nc', 2, 5, 'list')).toEqual({text: 'a\n- b\n- c', start: 4, end: 9})
        expect(withMark('title', 2, 2, 'heading')).toEqual({text: '## title', start: 5, end: 5})
        expect(withMark('said', 0, 4, 'quote')).toEqual({text: '> said', start: 2, end: 6})
    })
})

describe('the address of a profile', () => {
    it('is the one the library\'s row links to, and only an ID the service could know is read from it', () => {
        expect(authorPageOf({id: 'profile-ana-00000001', handle: 'ana_plays'})).toBe('/library/author/profile-ana-00000001/ana-plays')
        expect(authorPagePath('profile-ana-00000001')).toBe('/library/author/profile-ana-00000001')
        expect(readProfileIdParam('profile-ana-00000001')).toBe('profile-ana-00000001')
        for (const wrong of [null, undefined, '', 'short', 'has space in it here', 'a'.repeat(65), '../../../account'])
            expect(readProfileIdParam(wrong)).toBeNull()
    })
})

describe('a description\'s marks', () => {
    let target: HTMLDivElement | undefined
    let component: ReturnType<typeof mount> | undefined
    afterEach(() => {
        if (component) unmount(component)
        target?.remove()
        component = undefined
        target = undefined
    })

    function render(source: string): HTMLDivElement {
        target = document.createElement('div')
        document.body.append(target)
        component = mount(Markdown, {target, props: {source, marks: 'description'}})
        flushSync()
        return target
    }

    it('shows emphasis, headings under the page\'s own, lists and quotes', () => {
        const root = render('# About\n\n## Songs\n\nI play **lyre** and *harp*.\n\n- slow\n- sad\n\n1. first\n\n> Music is the silence.')
        expect(root.querySelector('h2')).toBeNull()
        expect(root.querySelector('h3')?.textContent).toBe('About')
        expect(root.querySelector('h4')?.textContent).toBe('Songs')
        expect(root.querySelector('p strong')?.textContent).toBe('lyre')
        expect(root.querySelector('p em')?.textContent).toBe('harp')
        expect([...root.querySelectorAll('ul > li')].map(li => li.textContent)).toEqual(['slow', 'sad'])
        expect(root.querySelectorAll('ol > li')).toHaveLength(1)
        expect(root.querySelector('blockquote')?.textContent?.trim()).toBe('Music is the silence.')
    })

    it('renders nothing else: a link, an image, code, raw HTML and a table come through as the characters written', () => {
        const source = '[site](https://specy.app) ![pic](/a.png) `code` <b>bold</b> <img src=x onerror=alert(1)>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n    indented code\n\n---'
        const root = render(source)
        expect(root.querySelector('a, img, code, pre, b, table, hr, script')).toBeNull()
        expect(root.textContent).toContain('[site](https://specy.app)')
        expect(root.textContent).toContain('![pic](/a.png)')
        expect(root.textContent).toContain('`code`')
        expect(root.textContent).toContain('<b>bold</b>')
        expect(root.textContent).toContain('<img src=x onerror=alert(1)>')
    })

    it('never throws at the person reading: quotes nested past what the parser holds come as their characters', () => {
        const deep = '>'.repeat(20_000) + ' x'
        vi.spyOn(console, 'error').mockImplementation(() => {})
        expect(parseMarkdown(deep, 'description')).toEqual([{kind: 'paragraph', children: [{kind: 'text', text: deep}]}])
        // The most a description holds, as deep as it goes: quotes down to the eighth, and the rest
        // as the characters written. Lists nest no deeper.
        const root = render('>'.repeat(998) + ' x')
        expect(root.querySelectorAll('blockquote')).toHaveLength(8)
        expect(root.querySelector('blockquote blockquote blockquote blockquote blockquote blockquote blockquote blockquote')?.textContent).toBe('>'.repeat(990) + ' x')
        const lists = render(Array.from({length: 300}, (_, level) => `${'  '.repeat(level)}- ${level}`).join('\n'))
        expect(lists.querySelectorAll('ul')).toHaveLength(8)
        vi.restoreAllMocks()
    })

    it('leaves the App\'s own texts as they were: links kept, and a quote as its text', () => {
        expect(parseMarkdown('[a](/composer)\n\n> said')).toEqual([
            {kind: 'paragraph', children: [{kind: 'link', href: '/composer', external: false, children: [{kind: 'text', text: 'a'}]}]},
            {kind: 'paragraph', children: [{kind: 'text', text: '> said'}]},
        ])
    })
})
