import {describe, expect, it} from 'vite-plus/test'
import {cutToLength, withoutRefusedCharacters} from '../src/lib/music/textFit'
import {firstForm, formProblems, problemText, type PublishForm} from '../src/lib/music/library/publish.svelte'
import {PUBLISHED_TITLE_MAX} from '../src/lib/music/contract'

// What the App does to the texts it sends (src/lib/music/textFit.ts, and the publish form's checks):
// a text the service would refuse is refused first under its field, in words that say what to
// change; one the App sends on its own is made one the service takes.

const FAMILY = '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}'
const NOTE = '\u{1F3B5}'

describe('a text made one the service takes', () => {
    it('loses the characters no typed text holds, a break or a tab between words becoming a space', () => {
        expect(withoutRefusedCharacters('Tab\there', false)).toBe('Tab here')
        expect(withoutRefusedCharacters('Two\nlines', false)).toBe('Two lines')
        expect(withoutRefusedCharacters('Two\nlines', true)).toBe('Two\nlines')
        expect(withoutRefusedCharacters('Zero\u{200B}width\u{202E}', false)).toBe('Zerowidth')
        expect(withoutRefusedCharacters(`Half ${NOTE}`.slice(0, -1), false)).toBe('Half ')
        expect(withoutRefusedCharacters(`Family ${FAMILY}`, false)).toBe(`Family ${FAMILY}`)
        expect(withoutRefusedCharacters('A\u{200D}B', false)).toBe('AB')
        expect(withoutRefusedCharacters(`${NOTE}\u{200D}\u{200D}${NOTE}`, false)).toBe(`${NOTE}\u{200D}${NOTE}`)
        expect(withoutRefusedCharacters('\u{200B}\u{202E}', false)).toBe('')
    })

    it('is cut by whole characters, never through one', () => {
        expect(cutToLength('x'.repeat(99) + NOTE, 100)).toBe('x'.repeat(99))
        expect(cutToLength('x'.repeat(95) + FAMILY, 100)).toBe('x'.repeat(95))
        expect(cutToLength('short', 100)).toBe('short')
        expect(cutToLength('e\u{301}'.repeat(3), 5)).toBe('e\u{301}e\u{301}')
    })
})

describe('the publish form', () => {
    const form = (typed: Partial<PublishForm>): PublishForm => ({title: 'A song', artist: '', description: '', categories: [], remixOf: null, ...typed})

    it('suggests a title from the song\'s name the service takes, cut by whole characters', () => {
        expect(firstForm({name: 'x'.repeat(99) + NOTE + 'more'}, null).title).toBe('x'.repeat(99))
        expect(firstForm({name: '  My\tsong\u{200B}  '}, null).title).toBe('My song')
        const long = firstForm({name: NOTE.repeat(60)}, null).title
        expect(long.length).toBeLessThanOrEqual(PUBLISHED_TITLE_MAX)
        expect(formProblems(form({title: long}))).toEqual([])
    })

    it('refuses first, under its field, what the Contract\'s rules of text refuse, saying what to change', () => {
        expect(formProblems(form({title: 'Free gems discord.gg/x'}))).toEqual([{field: 'title', kind: 'address'}])
        expect(formProblems(form({title: 'Tab\there'}))).toEqual([{field: 'title', kind: 'character'}])
        expect(formProblems(form({title: `Half ${NOTE}`.slice(0, -1)}))).toEqual([{field: 'title', kind: 'character'}])
        expect(formProblems(form({artist: 'me@mail.com'}))).toEqual([{field: 'artist', kind: 'address'}])
        expect(formProblems(form({description: 'See [this](https://x.com)'}))).toEqual([{field: 'description', kind: 'outside'}])
        expect(formProblems(form({description: 'Line one\nLine two, Mr. Smith, v2.0'}))).toEqual([])
        expect(formProblems(form({title: '  ', artist: 'x'.repeat(101)}))).toEqual([
            {field: 'title', kind: 'empty'},
            {field: 'artist', kind: 'too-long'},
        ])
        expect(problemText({field: 'title', kind: 'address'})).toBe("Web and email addresses can't be used here. Remove the address.")
        expect(problemText({field: 'title', kind: 'character'})).toBe("This has a character that can't be shown, such as a tab or an invisible character. Remove it, or type the text again.")
        expect(problemText({field: 'description', kind: 'outside'})).toBe("A description can't hold links, pictures, tags or web addresses. Remove them.")
    })
})
