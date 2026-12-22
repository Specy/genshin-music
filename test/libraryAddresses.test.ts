import {describe, expect, it} from 'vite-plus/test'
import {
    authorPageOf,
    authorPagePath,
    authorRoute,
    isLibraryPageHref,
    LIBRARY_PATH,
    openedFromShare,
    readProfileIdParam,
    readShareLinkIdParam,
    readSongIdParam,
    shareLinkAddress,
    shareLinkRoute,
    sharedSongAddress,
    SHARED_PATH,
    slugIsCanonical,
    slugOf,
    SLUG_MAX,
    songPageOf,
    songPagePath,
    songRoute,
} from '../src/lib/music/library/addresses'

// The addresses of the Song Library's pages (src/lib/music/library/addresses.ts): the ID decides
// what is shown, the slug is for people and search engines only.

describe('a slug', () => {
    it('is the title or handle in lowercase, letters and digits of any script kept, anything else one hyphen', () => {
        expect(slugOf('Moonlit Path')).toBe('moonlit-path')
        expect(slugOf('  --Hello__World!! ')).toBe('hello-world')
        expect(slugOf('Starfall Overture (published)')).toBe('starfall-overture-published')
        expect(slugOf('haru_k')).toBe('haru-k')
        expect(slugOf('kq7wn2xr9a')).toBe('kq7wn2xr9a')
        expect(slugOf('Canção do Mar')).toBe('canção-do-mar')
        expect(slugOf('Über Straße')).toBe('über-straße')
        expect(slugOf('風の歌')).toBe('風の歌')
        expect(slugOf('月光小夜曲 / Op. 2')).toBe('月光小夜曲-op-2')
        expect(slugOf('मेरा गीत')).toBe('मेरा-गीत')
        expect(slugOf('Песня 5')).toBe('песня-5')
        // Compatibility characters are read as what they stand for (NFKC): № is "No".
        expect(slugOf('Песня №5')).toBe('песня-no5')
        // Full-width letters are read as the letters they are.
        expect(slugOf('Ｆｕｌｌ　Ｗｉｄｔｈ')).toBe('full-width')
    })

    it('is left out when nothing of it remains', () => {
        expect(slugOf('')).toBe('')
        expect(slugOf('🎵🎶')).toBe('')
        expect(slugOf('--- ... ---')).toBe('')
        expect(songPagePath('song00000000000001', '🎵')).toBe('/library/song/song00000000000001')
    })

    it('is at most about sixty characters, cut after a whole word', () => {
        const long = slugOf('word '.repeat(20))
        expect(Array.from(long).length).toBeLessThanOrEqual(SLUG_MAX)
        expect(long.endsWith('-')).toBe(false)
        expect(long.split('-').every(part => part === 'word')).toBe(true)
        // One long word is cut where it reaches the limit.
        expect(slugOf('a'.repeat(70))).toBe('a'.repeat(SLUG_MAX))
        // Characters, not UTF-16 units: a title in a script outside the basic plane is cut by characters.
        expect(Array.from(slugOf('𠀀'.repeat(70))).length).toBe(SLUG_MAX)
    })
})

describe('the addresses of the pages', () => {
    it('name the song or the author by ID, with the slug after it', () => {
        expect(LIBRARY_PATH).toBe('/library')
        expect(songPageOf({id: 'song00000000000001', title: 'Moonlit Path'})).toBe('/library/song/song00000000000001/moonlit-path')
        expect(authorPageOf({id: 'profile-ana-00000001', handle: 'ana_plays'})).toBe('/library/author/profile-ana-00000001/ana-plays')
        expect(songPagePath('song00000000000001')).toBe('/library/song/song00000000000001')
        expect(authorPagePath('profile-ana-00000001', null)).toBe('/library/author/profile-ana-00000001')
    })

    it('give resolve() the route\'s parameters, the slug only when there is one', () => {
        expect(songRoute('song00000000000001', 'Moonlit Path')).toEqual({library: 'library', id: 'song00000000000001', slug: 'moonlit-path'})
        expect(songRoute('song00000000000001')).toEqual({library: 'library', id: 'song00000000000001'})
        expect(songRoute('song00000000000001', '!!')).toEqual({library: 'library', id: 'song00000000000001'})
        expect(authorRoute('profile-ana-00000001', 'ana_plays')).toEqual({library: 'library', id: 'profile-ana-00000001', slug: 'ana-plays'})
        expect(authorRoute('profile-ana-00000001', null)).toEqual({library: 'library', id: 'profile-ana-00000001'})
    })

    it('read only an ID the service could know', () => {
        expect(readSongIdParam('song00000000000001')).toBe('song00000000000001')
        expect(readProfileIdParam('profile-ana-00000001')).toBe('profile-ana-00000001')
        for (const wrong of [undefined, null, '', 'short', 'a'.repeat(65), '../../x', 'has space in it here']) {
            expect(readSongIdParam(wrong)).toBeNull()
            expect(readProfileIdParam(wrong)).toBeNull()
        }
    })

    it('say whether the slug given is the canonical one, none being none', () => {
        expect(slugIsCanonical('moonlit-path', 'moonlit-path')).toBe(true)
        expect(slugIsCanonical(undefined, '')).toBe(true)
        expect(slugIsCanonical('', '')).toBe(true)
        expect(slugIsCanonical(undefined, 'moonlit-path')).toBe(false)
        expect(slugIsCanonical('old-title', 'moonlit-path')).toBe(false)
        expect(slugIsCanonical('moonlit-path', '')).toBe(false)
    })
})

// Sharing a song (the music Apps' decision 0023, specy-services decision 0047): a song in the
// account by its Share Link's page, a Library song by its Library page with ?from=share.
describe('the addresses of a shared song', () => {
    const LINK = 'Ab3_-xY9Ab3_-xY9Ab3_-x'

    it('give a Share Link\'s page under /shared, its ID, then the slug of the title it shows', () => {
        expect(SHARED_PATH).toBe('/shared')
        expect(shareLinkAddress(LINK, 'Moonlit Path')).toBe(`/shared/${LINK}/moonlit-path`)
        expect(shareLinkAddress(LINK, 'Canção do Mar (v2)')).toBe(`/shared/${LINK}/canção-do-mar-v2`)
        // The same slug as a Library page's for the same title.
        expect(shareLinkAddress(LINK, 'word '.repeat(20))).toBe(`/shared/${LINK}/${slugOf('word '.repeat(20))}`)
    })

    it('leave the slug out of a Share Link\'s page when the title shown is none, or nothing of it remains', () => {
        expect(shareLinkAddress(LINK, null)).toBe(`/shared/${LINK}`)
        expect(shareLinkAddress(LINK)).toBe(`/shared/${LINK}`)
        expect(shareLinkAddress(LINK, '🎵')).toBe(`/shared/${LINK}`)
    })

    it('give a Library song as its Library page\'s own address with ?from=share, on that page\'s slug', () => {
        expect(sharedSongAddress('song00000000000001', 'Moonlit Path'))
            .toBe('/library/song/song00000000000001/moonlit-path?from=share')
        expect(sharedSongAddress('song00000000000001'))
            .toBe('/library/song/song00000000000001?from=share')
        expect(sharedSongAddress('song00000000000001', '!!'))
            .toBe('/library/song/song00000000000001?from=share')
        // Its path is the page's canonical address: the query alone is added.
        const shared = sharedSongAddress('song00000000000001', 'Moonlit Path')
        expect(shared.split('?')[0]).toBe(songPageOf({id: 'song00000000000001', title: 'Moonlit Path'}))
    })

    it('say whether a Library page was opened from a share', () => {
        const shared = new URL(sharedSongAddress('song00000000000001', 'Moonlit Path'), 'https://app.invalid')
        expect(openedFromShare(shared.searchParams)).toBe(true)
        expect(openedFromShare(new URLSearchParams())).toBe(false)
        expect(openedFromShare(new URLSearchParams('from=elsewhere'))).toBe(false)
    })

    it('give resolve() a Share Link\'s route, the slug only when there is one', () => {
        expect(shareLinkRoute(LINK, 'Moonlit Path')).toEqual({shared: 'shared', id: LINK, slug: 'moonlit-path'})
        expect(shareLinkRoute(LINK, null)).toEqual({shared: 'shared', id: LINK})
        expect(shareLinkRoute(LINK, '!!')).toEqual({shared: 'shared', id: LINK})
    })

    it('read only a Share Link ID the service could have made: 22 characters of base64url', () => {
        expect(readShareLinkIdParam(LINK)).toBe(LINK)
        for (const wrong of [undefined, null, '', 'library', LINK.slice(1), `${LINK}A`, 'Ab3_-xY9Ab3_-xY9Ab3_+x', 'Ab3_-xY9Ab3_-xY9Ab3_=x']) {
            expect(readShareLinkIdParam(wrong)).toBeNull()
        }
    })
})

describe('a link that preloads no data', () => {
    // AppLink preloads only the code of the pages whose loads read the music service in the browser.
    const LINK = 'Ab3_-xY9Ab3_-xY9Ab3_-x'
    it('is any link to the Song Library or a Share Link, its query and hash aside', () => {
        for (const href of [
            LIBRARY_PATH,
            '/library?q=star&sort=newest',
            '/library#top',
            '/library/publish',
            songPagePath('song00000000000001', 'Moonlit Path'),
            sharedSongAddress('song00000000000001', 'Moonlit Path'),
            authorPagePath('profile-ben-00000001', 'ben_plays'),
            shareLinkAddress(LINK, 'Moonlit Path'),
            `${SHARED_PATH}/${LINK}`,
        ]) {
            expect(isLibraryPageHref(href), href).toBe(true)
        }
    })

    it('is no other page, nor an address that only starts with the same letters', () => {
        for (const href of ['/', '/player', '/composer', '/account', '/account/published', '/librarything', '/library-old', '/sharedx', '/blog?from=/library', 'https://specy.app/library', '#library']) {
            expect(isLibraryPageHref(href), href).toBe(false)
        }
    })
})
