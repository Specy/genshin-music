import {describe, expect, it} from 'vite-plus/test'
import {authorLd, canonicalUrl, DESCRIPTION_MAX, libraryLd, shortDescription, songLd} from '../src/lib/music/library/structuredData'
import {CANONICAL_ORIGIN, jsonLdScriptTag} from '../src/lib/seo'
import type {AuthorPage, LibrarySongPage} from '../src/lib/music/contract'

// What the Song Library's pages tell search engines and link previews
// (src/lib/music/library/structuredData.ts), in their <svelte:head>.

const author = {id: 'profile-ana-00000001', handle: 'ana_plays', displayName: 'Ana', picture: null}
const at = new Date('2026-11-02T10:00:00Z')
const song = {
    id: 'song00000000000001',
    version: 1,
    title: 'Moonlit Path',
    artist: null,
    author,
    facts: {game: 'genshin', kind: 'composed', instruments: ['Lyre'], lengthMs: 60_000, noteCount: 120, bpm: 220, complexity: 3},
    downloads: 41,
    reviews: {count: 4, overall: 4.5, accuracy: null, playability: null},
    publishedAt: at,
    updatedAt: new Date('2026-11-20T10:00:00Z'),
} as const
const page: LibrarySongPage = {song: {...song, description: 'Slow.', categories: ['game']}, reviewSpread: null, editedFrom: null, remixes: {songs: [], count: 0}}

describe('a description', () => {
    it('is one line, its marks dropped, cut after a whole word with an ellipsis past what a result shows', () => {
        expect(shortDescription(null)).toBe('')
        expect(shortDescription('**Slow**  and\n\n> sad')).toBe('Slow and sad')
        const long = shortDescription('word '.repeat(60))
        expect(Array.from(long).length).toBeLessThanOrEqual(DESCRIPTION_MAX)
        expect(long.endsWith('word…')).toBe(true)
    })
})

describe('the structured data', () => {
    it('credits the named artist or source and lists the uploader as a contributor', () => {
        const linked = songLd({...page, song: {...page.song, artist: 'The Night Orchestra'}}, '')
        expect(linked).toMatchObject({
            '@type': 'MusicComposition',
            creditText: 'The Night Orchestra',
            contributor: {'@type': 'Person', name: 'Ana', alternateName: '@ana_plays'},
        })
        expect(linked).not.toHaveProperty('composer')
        expect(linked).not.toHaveProperty('author')
    })

    it('of a song\'s page is a MusicComposition at its canonical address, by its author, with its figures', () => {
        const ld = songLd(page, 'Slow.')
        expect(ld).toMatchObject({
            '@context': 'https://schema.org',
            '@type': 'MusicComposition',
            name: 'Moonlit Path',
            url: `${CANONICAL_ORIGIN}/library/song/song00000000000001/moonlit-path`,
            description: 'Slow.',
            author: {'@type': 'Person', name: 'Ana', alternateName: '@ana_plays', url: `${CANONICAL_ORIGIN}/library/author/profile-ana-00000001/ana-plays`},
            datePublished: '2026-11-02',
            dateModified: '2026-11-20',
            genre: ['game'],
            interactionStatistic: {userInteractionCount: 41},
            aggregateRating: {ratingValue: 4.5, ratingCount: 4, bestRating: 5, worstRating: 1},
        })
        expect(songLd({...page, song: {...page.song, reviews: {count: 1, overall: null, accuracy: null, playability: null}}}, '')).not.toHaveProperty('aggregateRating')
        // The picture its link shows, when the page gives one: absolute, as the page's tags name it.
        expect(ld).not.toHaveProperty('image')
        expect(songLd(page, '', 'https://beta.example/library/preview/song/song00000000000001/abc.jpg')).toMatchObject({image: 'https://beta.example/library/preview/song/song00000000000001/abc.jpg'})
        expect(songLd(page, '', '/_app/library.jpg')).toMatchObject({image: `${CANONICAL_ORIGIN}/_app/library.jpg`})
    })

    it('of an author\'s profile is a ProfilePage about the Person, with their links', () => {
        const full: AuthorPage['author'] = {...author, songs: 2, downloads: 3, description: null, links: []}
        expect(authorLd(full, 'Songs by Ana.', ['https://youtube.com/@ana'])).toMatchObject({
            '@type': 'ProfilePage',
            url: `${CANONICAL_ORIGIN}/library/author/profile-ana-00000001/ana-plays`,
            mainEntity: {'@type': 'Person', name: 'Ana', description: 'Songs by Ana.', sameAs: ['https://youtube.com/@ana']},
        })
        expect(authorLd(full, '', []).mainEntity).not.toHaveProperty('sameAs')
        expect(authorLd(full, '', []).mainEntity).not.toHaveProperty('image')
        expect(authorLd(full, '', [], 'https://beta.example/library/preview/author/profile-ana-00000001/abc.jpg').mainEntity).toMatchObject({image: 'https://beta.example/library/preview/author/profile-ana-00000001/abc.jpg'})
    })

    it('of the library\'s home is a CollectionPage; every address absolute, a slug of any script written as an address writes it', () => {
        expect(libraryLd('Song Library', 'Songs.')).toMatchObject({'@type': 'CollectionPage', url: `${CANONICAL_ORIGIN}/library`})
        expect(canonicalUrl('/library/song/song00000000000001/月光')).toBe(`${CANONICAL_ORIGIN}/library/song/song00000000000001/%E6%9C%88%E5%85%89`)
    })

    it('cannot close its script, whatever a title holds', () => {
        const title = '</script><script>alert(1)</script>'
        const tag = jsonLdScriptTag(songLd({...page, song: {...page.song, title}}, ''))
        expect(tag.match(/<\/script>/g)).toHaveLength(1)
        const inner = tag.slice(tag.indexOf('>') + 1, tag.lastIndexOf('<'))
        expect(JSON.parse(inner).name).toBe(title)
    })
})
