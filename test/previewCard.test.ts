import {describe, expect, it} from 'vite-plus/test'
import {
    authorCard,
    CARD_HASH_PATTERN,
    cardFacts,
    cardHash,
    previewPath,
    readCardHash,
    readPreviewKind,
    shareCard,
    songCard,
} from '../src/lib/music/library/previewCard'
import type {AuthorPage, LibrarySongPage, ShareLinkPage} from '../src/lib/music/contract'

// What a link preview's picture shows and the address it is fetched at
// (src/lib/music/library/previewCard.ts): the page names the address, the endpoint answers only the
// one whose hash is the card's now.

const author = {id: 'profile-ana-00000001', handle: 'ana_plays', displayName: 'Ana', picture: 'lyre'} as const
const at = new Date('2026-11-02T10:00:00Z')
const page: LibrarySongPage = {
    song: {
        id: 'song00000000000001',
        version: 1,
        title: 'Moonlit Path',
        artist: 'The Night Orchestra',
        author,
        facts: {game: 'genshin', kind: 'composed', instruments: ['Lyre', 'Zither', 'Lyre', 'Horn', 'Drum'], lengthMs: 154_900, noteCount: 120, bpm: 220, complexity: 3, keyboardFit: 1},
        downloads: 41,
        reviews: {count: 4, overall: 4.5, accuracy: null, playability: null},
        publishedAt: at,
        updatedAt: at,
        description: 'Slow.',
        categories: ['game'],
    },
    reviewSpread: null,
    editedFrom: null,
    remixes: {songs: [], count: 0},
}
const profile: AuthorPage['author'] = {...author, songs: 2, downloads: 3, description: '**Slow** songs\n\n> and sad ones', links: []}
const link: ShareLinkPage = {id: 'AAAAAAAAAAAAAAAAAAAAAA', game: 'sky', title: 'Paper Boats', version: 3, author: {id: author.id, handle: author.handle}}

const withSong = (change: Partial<LibrarySongPage['song']>): LibrarySongPage => ({...page, song: {...page.song, ...change}})
const withFacts = (change: Partial<LibrarySongPage['song']['facts']>) => withSong({facts: {...page.song.facts, ...change}})

describe('a song\'s card', () => {
    it('holds what its picture shows: the title, the artist, who published it, two instruments and how many more, its length in whole seconds, its Complexity', () => {
        expect(songCard(page)).toEqual({
            kind: 'song',
            title: 'Moonlit Path',
            artist: 'The Night Orchestra',
            author: {name: 'Ana', handle: 'ana_plays', picture: 'lyre'},
            instruments: ['Lyre', 'Zither'],
            moreInstruments: 2,
            lengthS: 154,
            complexity: 3,
        })
    })

    it('names a hidden profile by its handle alone', () => {
        const hidden = songCard(withSong({author: {...author, displayName: null, picture: null}}))
        expect(hidden.author).toEqual({name: null, handle: 'ana_plays', picture: null})
    })
})

describe('the facts a picture shows of a song', () => {
    it('are two of its instruments, each once, how many more it has, its length in whole seconds and its Complexity', () => {
        expect(cardFacts({instruments: ['Lyre', 'Lyre'], lengthMs: 999, complexity: 1})).toEqual({instruments: ['Lyre'], moreInstruments: 0, lengthS: 0, complexity: 1})
        expect(cardFacts({instruments: [], lengthMs: -5, complexity: 5})).toEqual({instruments: [], moreInstruments: 0, lengthS: 0, complexity: 5})
        expect(cardFacts(page.song.facts)).toEqual({instruments: ['Lyre', 'Zither'], moreInstruments: 2, lengthS: 154, complexity: 3})
    })
})

describe('an author\'s card', () => {
    it('holds the profile and its description as one plain line', () => {
        expect(authorCard({author: profile})).toEqual({
            kind: 'author',
            author: {name: 'Ana', handle: 'ana_plays', picture: 'lyre'},
            description: 'Slow songs and sad ones',
        })
        expect(authorCard({author: {...profile, description: null}}).description).toBe('')
    })
})

describe('a Share Link\'s card', () => {
    it('holds the title the service let through and the sharer\'s handle, either of which may not be there yet, and the song\'s version', () => {
        expect(shareCard(link)).toEqual({kind: 'share', title: 'Paper Boats', handle: 'ana_plays', version: 3})
        expect(shareCard({...link, title: null, author: null})).toEqual({kind: 'share', title: null, handle: null, version: 3})
    })
})

describe('a card\'s hash', () => {
    it('is eleven characters an address takes, the same for the same card whatever order its fields are in', () => {
        const card = songCard(page)
        const hash = cardHash(card)
        expect(hash).toMatch(CARD_HASH_PATTERN)
        expect(cardHash(songCard(page))).toBe(hash)
        const {kind, title, ...rest} = card
        expect(cardHash({...rest, title, kind})).toBe(hash)
    })

    it('changes with each thing the picture shows', () => {
        const hash = cardHash(songCard(page))
        const changed = [
            withSong({title: 'Moonlit Paths'}),
            withSong({artist: null}),
            withSong({author: {...author, displayName: 'Anna'}}),
            withSong({author: {...author, handle: 'ana_played'}}),
            withSong({author: {...author, picture: 'harp'}}),
            withFacts({instruments: ['Zither', 'Lyre', 'Horn', 'Drum']}),
            withFacts({instruments: ['Lyre', 'Zither', 'Horn']}),
            withFacts({lengthMs: 155_000}),
            withFacts({complexity: 4}),
        ]
        const hashes = changed.map((one) => cardHash(songCard(one)))
        for (const one of hashes) expect(one).not.toBe(hash)
        expect(new Set(hashes).size).toBe(hashes.length)
    })

    it('stays the same when something the picture does not show changes: Downloads, Reviews, the description, a length within the same second', () => {
        const hash = cardHash(songCard(page))
        const same = [
            withSong({downloads: 9000}),
            withSong({reviews: {count: 90, overall: 1.5, accuracy: 2, playability: 3}}),
            withSong({description: 'Fast.', categories: ['anime']}),
            withSong({version: 7, updatedAt: new Date('2026-12-01T10:00:00Z')}),
            withFacts({lengthMs: 154_001, noteCount: 5, bpm: 90}),
        ]
        for (const one of same) expect(cardHash(songCard(one))).toBe(hash)
        const ofAuthor = cardHash(authorCard({author: profile}))
        expect(cardHash(authorCard({author: {...profile, songs: 40, downloads: 4000, links: [{service: 'youtube', value: 'ana'}]}}))).toBe(ofAuthor)
    })

    it('differs between the three pictures of the same person', () => {
        const hashes = [cardHash(authorCard({author: profile})), cardHash(shareCard(link)), cardHash(songCard(page))]
        expect(new Set(hashes).size).toBe(3)
    })

    it('tells a title that arrived from none, for a Share Link whose title the check had not let through yet', () => {
        expect(cardHash(shareCard({...link, title: null}))).not.toBe(cardHash(shareCard(link)))
        expect(cardHash(shareCard({...link, author: null}))).not.toBe(cardHash(shareCard(link)))
    })

    it('of a Share Link changes with the song\'s version, which stands for what its picture shows of the song\'s notes', () => {
        expect(cardHash(shareCard({...link, version: 4}))).not.toBe(cardHash(shareCard(link)))
    })
})

describe('a picture\'s address', () => {
    it('is under the library, by the kind, the ID and the card\'s hash', () => {
        const card = songCard(page)
        expect(previewPath(card, page.song.id)).toBe(`/library/preview/song/song00000000000001/${cardHash(card)}.jpg`)
        expect(previewPath(authorCard({author: profile}), author.id)).toMatch(/^\/library\/preview\/author\/profile-ana-00000001\/[0-9a-z]{11}\.jpg$/)
        expect(previewPath(shareCard(link), link.id)).toMatch(/^\/library\/preview\/share\/AAAAAAAAAAAAAAAAAAAAAA\/[0-9a-z]{11}\.jpg$/)
    })

    it('is read back by its parts, and anything of another form is none', () => {
        expect(readPreviewKind('song')).toBe('song')
        expect(readPreviewKind('author')).toBe('author')
        expect(readPreviewKind('share')).toBe('share')
        expect(readPreviewKind('songs')).toBeNull()
        expect(readPreviewKind(undefined)).toBeNull()
        const hash = cardHash(songCard(page))
        expect(readCardHash(`${hash}.jpg`)).toBe(hash)
        expect(readCardHash(hash)).toBe(hash)
        expect(readCardHash(`${hash}.png`)).toBeNull()
        expect(readCardHash('ABCDEFGHIJK.jpg')).toBeNull()
        expect(readCardHash('../secret.jpg')).toBeNull()
        expect(readCardHash('')).toBeNull()
        expect(readCardHash(null)).toBeNull()
    })
})
