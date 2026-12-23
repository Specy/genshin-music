import {describe, expect, it, vi} from 'vite-plus/test'

// The picture a link to a page of the Song Library shows (src/lib/music/library/previewPicture.ts):
// each page's own, at the origin the page was asked at, and the Song Library's where there is
// nothing to picture or the build draws none.

const build = vi.hoisted(() => ({drawn: true, base: ''}))
vi.mock('../src/lib/env', async (original) => ({
    ...(await original<typeof import('../src/lib/env')>()),
    get DRAWN_PREVIEWS() {
        return build.drawn
    },
}))
vi.mock('$app/paths', () => ({asset: (file: string) => `/${file}`, resolve: (path: string) => `${build.base}${path}`}))

import {authorPicture, isSharePicture, SHARE_PICTURE, sharePicture, songPicture} from '../src/lib/music/library/previewPicture'
import {authorCard, cardHash, shareCard, songCard} from '../src/lib/music/library/previewCard'
import {SHARE_IMAGES} from '../src/lib/seo'
import type {AuthorPage, LibrarySongPage, ShareLinkPage} from '../src/lib/music/contract'

const author = {id: 'profile-ana-00000001', handle: 'ana_plays', displayName: 'Ana', picture: 'lyre'} as const
const at = new Date('2026-11-02T10:00:00Z')
const page: Pick<LibrarySongPage, 'song'> = {
    song: {
        id: 'song00000000000001',
        version: 1,
        title: 'Moonlit Path',
        artist: null,
        author,
        facts: {game: 'genshin', kind: 'composed', instruments: ['Lyre'], lengthMs: 60_000, noteCount: 120, bpm: 220, complexity: 3, keyboardFit: 1},
        downloads: 41,
        reviews: {count: 4, overall: 4.5, accuracy: null, playability: null},
        publishedAt: at,
        updatedAt: at,
        description: 'Slow.',
        categories: ['game'],
    },
}
const profile: AuthorPage['author'] = {...author, songs: 2, downloads: 3, description: null, links: []}
const link: ShareLinkPage = {id: 'AAAAAAAAAAAAAAAAAAAAAA', game: 'sky', title: 'Paper Boats', version: 3, author: {id: author.id, handle: author.handle}}
const BETA = 'https://beta.sky-music.specy.app'

describe('the picture a page\'s link shows', () => {
    it('is the page\'s own, at the origin the page was asked at, by its kind, its ID and its card\'s hash', () => {
        expect(songPicture(page, BETA)).toBe(`${BETA}/library/preview/song/song00000000000001/${cardHash(songCard(page))}.jpg`)
        expect(authorPicture(profile, BETA)).toBe(`${BETA}/library/preview/author/profile-ana-00000001/${cardHash(authorCard({author: profile}))}.jpg`)
        expect(sharePicture(link, BETA)).toBe(`${BETA}/library/preview/share/AAAAAAAAAAAAAAAAAAAAAA/${cardHash(shareCard(link))}.jpg`)
    })

    it('carries the App\'s base path, for a build under one', () => {
        build.base = '/skyMusic'
        try {
            expect(songPicture(page, 'https://apps.example')).toBe(`https://apps.example/skyMusic/library/preview/song/song00000000000001/${cardHash(songCard(page))}.jpg`)
        } finally {
            build.base = ''
        }
    })

    it('is the Song Library\'s while the page has nothing to picture: not read, not found, gone', () => {
        expect(songPicture(null, BETA)).toBe(SHARE_IMAGES.library)
        expect(authorPicture(null, BETA)).toBe(SHARE_IMAGES.library)
        expect(sharePicture(null, BETA)).toBe(SHARE_IMAGES.library)
    })

    it('is the Song Library\'s in a build that draws none, as experiment\'s', () => {
        build.drawn = false
        try {
            expect(songPicture(page, BETA)).toBe(SHARE_IMAGES.library)
            expect(authorPicture(profile, BETA)).toBe(SHARE_IMAGES.library)
            expect(sharePicture(link, BETA)).toBe(SHARE_IMAGES.library)
        } finally {
            build.drawn = true
        }
    })

    it('changes its address when what it shows changes', () => {
        const renamed = {song: {...page.song, title: 'Moonlit Paths'}}
        expect(songPicture(renamed, BETA)).not.toBe(songPicture(page, BETA))
        expect(songPicture({song: {...page.song, downloads: 9000}}, BETA)).toBe(songPicture(page, BETA))
    })
})

describe('a picture of the App\'s own', () => {
    it('is 1200 by 630, a JPEG: each page\'s static picture and every drawn one, and no other image', () => {
        expect(SHARE_PICTURE).toEqual({width: 1200, height: 630, type: 'image/jpeg'})
        for (const image of Object.values(SHARE_IMAGES)) expect(isSharePicture(image), image).toBe(true)
        expect(isSharePicture(songPicture(page, BETA))).toBe(true)
        expect(isSharePicture('/assets/blog/help-composer.webp')).toBe(false)
        expect(isSharePicture('https://example.com/picture.jpg')).toBe(false)
    })
})
