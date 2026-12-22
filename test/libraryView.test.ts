import {describe, expect, it} from 'vite-plus/test'
import {
    EMPTY_VIEW,
    emptyListKey,
    filtersChosen,
    libraryAddress,
    narrowed,
    queryOf,
    readLibraryAddress,
    readSearch,
    searchedWords,
    searchTooShort,
    toggled,
    toggledInstrument,
    viewKey,
    withoutFilters,
} from '../src/lib/music/library/view'
import {
    COMPLEXITY_LEVELS,
    LIBRARY_INSTRUMENTS_MAX,
    LIBRARY_PAGE_DEFAULT,
    LIBRARY_SEARCH_MAX,
    PUBLISHED_KINDS,
} from '../src/lib/music/contract'

// The Song Library's view in its address (the interface study's A3): read with the Contract's own
// limits, so that what does not fit them is dropped and never sent, and written back so that a
// shared address and Back give the same songs.

const read = (query: string) => readLibraryAddress(new URLSearchParams(query))

describe('the address of the Song Library', () => {
    it('reads nothing as everything, the best first', () => {
        expect(read('')).toEqual(EMPTY_VIEW)
        expect(libraryAddress(EMPTY_VIEW).toString()).toBe('')
    })

    it('reads every filter, the order and the search it holds', () => {
        expect(read('q=+moon+river+&sort=newest&games=all&kind=composed&complexity=2&complexity=4&length=over-5-min&instrument=Lyre&instrument=Piano&category=anime&playable=1')).toEqual({
            search: 'moon river',
            order: 'newest',
            allGames: true,
            kinds: ['composed'],
            complexity: [2, 4],
            lengths: ['over-5-min'],
            instruments: ['Lyre', 'Piano'],
            categories: ['anime'],
            playable: true,
            madeFrom: '',
        })
        // "Playable" is on with 1 alone, and is written back so.
        expect(read('playable=yes').playable).toBe(false)
        expect(read('').playable).toBe(false)
        expect(libraryAddress({...EMPTY_VIEW, playable: true}).toString()).toBe('playable=1')
    })

    it('drops what the Contract does not know or would refuse', () => {
        const long = 'a'.repeat(LIBRARY_SEARCH_MAX + 1)
        const tooMany = Array.from({length: LIBRARY_INSTRUMENTS_MAX + 3}, (_, index) => `instrument=I${index}`).join('&')
        const view = read(`q=${long}&sort=popular&games=some&kind=chart&kind=composed&complexity=0&complexity=6&complexity=two&complexity=3&length=forever&category=nope&category=jazz&instrument=&instrument=${'x'.repeat(51)}&${tooMany}`)
        expect(view.search).toBe('')
        expect(view.order).toBe('best')
        expect(view.allGames).toBe(false)
        expect(view.kinds).toEqual(['composed'])
        expect(view.complexity).toEqual([3])
        expect(view.lengths).toEqual([])
        expect(view.categories).toEqual(['jazz'])
        expect(view.instruments).toHaveLength(LIBRARY_INSTRUMENTS_MAX)
        expect(view.instruments[0]).toBe('I0')
        // A search over two lines, or with a character no typed text holds, is made one the
        // Contract takes: a break or a tab between words read as a space, the others taken out.
        expect(readSearch('one\ntwo')).toBe('one two')
        expect(readSearch('one\ttwo\u{200B}')).toBe('one two')
        expect(readSearch('\u{200B}\u{202E}')).toBe('')
        expect(readSearch('a'.repeat(LIBRARY_SEARCH_MAX))).toHaveLength(LIBRARY_SEARCH_MAX)
    })

    it('keeps each value once, in the Contract\'s order', () => {
        expect(read('kind=composed&kind=recorded&kind=composed').kinds).toEqual(['recorded', 'composed'])
        expect(read('complexity=5&complexity=1&complexity=5').complexity).toEqual([1, 5])
        expect(read('instrument=Lyre&instrument=Zither&instrument=Lyre').instruments).toEqual(['Lyre', 'Zither'])
    })

    it('writes back what it reads, so that a shared address gives the same songs', () => {
        const view = read('category=anime&q=moon&kind=composed&games=all&sort=newest&complexity=3&length=1-to-3-min&instrument=Lyre')
        expect(read(libraryAddress(view).toString())).toEqual(view)
        expect(viewKey(read(libraryAddress(view).toString()))).toBe(viewKey(view))
        // The order of the address's parts does not make another view.
        expect(viewKey(read('kind=composed&q=moon'))).toBe(viewKey(read('q=moon&kind=composed')))
    })
})

describe('a search too short to send', () => {
    // The service leaves out words of fewer than three characters, except Chinese, Japanese and
    // Korean ones (reading/rules.ts, searchWords): the App asks for more instead of sending one the
    // service would read as no search at all.
    it('asks for more while no word has three characters, and not for a Chinese, Japanese or Korean one', () => {
        expect(searchTooShort('ab')).toBe(true)
        expect(searchTooShort('a to')).toBe(true)
        expect(searchTooShort('abc')).toBe(false)
        expect(searchTooShort('a song')).toBe(false)
        expect(searchTooShort('夜')).toBe(false)
        expect(searchTooShort('かな')).toBe(false)
        expect(searchTooShort('아리')).toBe(false)
        expect(searchTooShort('ㄅㄆ')).toBe(false)
        expect(searchTooShort('')).toBe(false)
        expect(searchTooShort('   ')).toBe(false)
    })

    it('cuts and counts words as the service does, after its normalising', () => {
        // A handle word ("@ab", a full-width @ too) is searched at any length, for that author's
        // songs alone; an @ before nothing a handle holds is taken off.
        expect(searchTooShort('＠ab')).toBe(false)
        expect(searchTooShort('@@')).toBe(true)
        expect(searchTooShort('@!')).toBe(true)
        // NFKC writes these accents as a space and a mark: two short words.
        expect(searchTooShort('ab¨')).toBe(true)
        // Counted after NFC, as the service counts: two letters, not three.
        expect(searchTooShort('آب')).toBe(true)
        expect(searchedWords('Tetris @K7wn2qx9ra ab')).toEqual(['tetris', '@k7wn2qx9ra'])
        expect(searchedWords('@@specy @lyre-song')).toEqual(['@specy', 'lyre-song'])
    })

    it('reads the text without the characters no typed text may hold, as readSearch does', () => {
        expect(searchTooShort('ab\u00AD')).toBe(true)
        expect(searchTooShort('ab\u200B')).toBe(true)
        expect(readSearch('ab\u200B')).toBe('')
    })

    it('sends no short search, from the box or from the address', () => {
        expect(readSearch('ab')).toBe('')
        expect(readSearch('  zelda ')).toBe('zelda')
        expect(read('q=ab').search).toBe('')
    })
})

describe('the query a view sends', () => {
    it('leaves out every filter with nothing chosen, and pages by 30', () => {
        expect(queryOf(EMPTY_VIEW, 'genshin')).toEqual({game: 'genshin', order: 'best', limit: LIBRARY_PAGE_DEFAULT})
        expect(LIBRARY_PAGE_DEFAULT).toBe(30)
    })

    it('sends each filter as the Contract names it, and the cursor of the page before', () => {
        const view = read('q=moon&sort=newest&games=all&kind=recorded&complexity=1&length=under-1-min&instrument=Piano&category=pop&playable=1')
        expect(queryOf(view, 'sky', 'cursor-1')).toEqual({
            game: 'sky',
            order: 'newest',
            limit: LIBRARY_PAGE_DEFAULT,
            cursor: 'cursor-1',
            otherGames: true,
            search: 'moon',
            kinds: ['recorded'],
            complexity: [1],
            lengths: ['under-1-min'],
            instruments: ['Piano'],
            categories: ['pop'],
            fitsOneKeyboard: true,
        })
    })
})

describe('choosing filters', () => {
    it('counts the filters chosen and clears them, keeping the search and the order', () => {
        const view = read('q=moon&sort=newest&games=all&kind=recorded&complexity=1&complexity=2&playable=1')
        expect(filtersChosen(view)).toBe(5)
        expect(narrowed(view)).toBe(true)
        expect(withoutFilters(view)).toEqual({...EMPTY_VIEW, search: 'moon', order: 'newest'})
        expect(narrowed({...EMPTY_VIEW, order: 'newest'})).toBe(false)
        expect(narrowed({...EMPTY_VIEW, search: 'moon'})).toBe(true)
    })

    it('says why a list is empty: this App has none, none are there at all, or none match', () => {
        expect(emptyListKey({...EMPTY_VIEW, order: 'newest'})).toBe('library:empty_for_app')
        expect(emptyListKey({...EMPTY_VIEW, allGames: true})).toBe('library:empty')
        expect(emptyListKey({...EMPTY_VIEW, allGames: true, playable: true})).toBe('library:no_results')
        expect(emptyListKey({...EMPTY_VIEW, search: 'moon'})).toBe('library:no_results')
    })

    it('toggles a value in and out, in the Contract\'s order', () => {
        expect(toggled([], 'composed', PUBLISHED_KINDS)).toEqual(['composed'])
        expect(toggled(['composed'], 'recorded', PUBLISHED_KINDS)).toEqual(['recorded', 'composed'])
        expect(toggled(['recorded', 'composed'], 'recorded', PUBLISHED_KINDS)).toEqual(['composed'])
        expect(toggled([4], 2, COMPLEXITY_LEVELS)).toEqual([2, 4])
    })

    it('never chooses more instruments than a query may name', () => {
        const full = Array.from({length: LIBRARY_INSTRUMENTS_MAX}, (_, index) => `I${index}`)
        expect(toggledInstrument(full, 'One more')).toEqual(full)
        expect(toggledInstrument(full, 'I3')).toHaveLength(LIBRARY_INSTRUMENTS_MAX - 1)
        expect(toggledInstrument(['Lyre'], 'Zither')).toEqual(['Lyre', 'Zither'])
    })

    it('keeps the songs made from one song (a song\'s "Show all") in the address, as a filter of its own', () => {
        const view = read('games=all&madeFrom=song00000000000001')
        expect(view.madeFrom).toBe('song00000000000001')
        expect(filtersChosen(view)).toBe(2)
        expect(libraryAddress(view).toString()).toBe('games=all&madeFrom=song00000000000001')
        expect(queryOf(view, 'sky')).toMatchObject({otherGames: true, madeFrom: 'song00000000000001'})
        expect(withoutFilters(view).madeFrom).toBe('')
        expect(read('madeFrom=..%2Fsecret').madeFrom).toBe('')
    })
})
