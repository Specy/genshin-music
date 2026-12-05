import {describe, expect, it} from 'vite-plus/test'
import {
    authorPageOf,
    authorPagePath,
    authorRoute,
    LIBRARY_PATH,
    readProfileIdParam,
    readSongIdParam,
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
