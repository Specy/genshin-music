// @vitest-environment node
import {render} from 'svelte/server'
import {describe, expect, it, vi} from 'vite-plus/test'

// The tags a page's link is previewed from, as the server writes them
// (src/lib/components/shell/PageMetadata.svelte): crawlers read these and run no script.

vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))

import PageMetadata from '../src/lib/components/shell/PageMetadata.svelte'
import {CANONICAL_ORIGIN, SHARE_IMAGES} from '../src/lib/seo'

/** The content of each tag of `head` named `name`, by `property` or by `name`. */
function tags(head: string, name: string): string[] {
    const found = head.matchAll(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`, 'g'))
    return [...found].map(([, content]) => content)
}

const DRAWN = 'https://beta.sky-music.specy.app/library/preview/song/song00000000000001/1s0fbt6nvf8.jpg'

describe('a page\'s preview tags', () => {
    it('name the picture a page drew for itself as it is, at the origin the page gave, with its size and format', () => {
        const {head} = render(PageMetadata, {props: {text: 'Moonlit Path | Sky Music Nightly', image: DRAWN}})
        expect(tags(head, 'og:image')).toEqual([DRAWN])
        expect(tags(head, 'twitter:image')).toEqual([DRAWN])
        expect(tags(head, 'og:image:width')).toEqual(['1200'])
        expect(tags(head, 'og:image:height')).toEqual(['630'])
        expect(tags(head, 'og:image:type')).toEqual(['image/jpeg'])
        expect(tags(head, 'twitter:card')).toEqual(['summary_large_image'])
    })

    it('name a page\'s static picture on the canonical origin, with the same size and format, and the game\'s own when the page gives none', () => {
        const library = render(PageMetadata, {props: {text: 'Song Library', image: SHARE_IMAGES.library}}).head
        expect(tags(library, 'og:image')).toEqual([`${CANONICAL_ORIGIN}${SHARE_IMAGES.library}`])
        expect(tags(library, 'og:image:width')).toEqual(['1200'])
        const none = render(PageMetadata, {props: {text: 'Changelog'}}).head
        expect(tags(none, 'og:image')).toEqual([`${CANONICAL_ORIGIN}${SHARE_IMAGES.home}`])
        expect(tags(none, 'og:image:height')).toEqual(['630'])
        expect(tags(none, 'og:image:type')).toEqual(['image/jpeg'])
    })

    it('state no size for an image that is not the App\'s own picture, as a blog post\'s header', () => {
        const {head} = render(PageMetadata, {props: {text: 'How to use the composer', image: '/assets/blog/help-composer.webp'}})
        expect(tags(head, 'og:image')).toEqual([`${CANONICAL_ORIGIN}/assets/blog/help-composer.webp`])
        expect(tags(head, 'og:image:width')).toEqual([])
        expect(tags(head, 'og:image:height')).toEqual([])
        expect(tags(head, 'og:image:type')).toEqual([])
    })

    it('describe every image by the page\'s title, once for each family of tags', () => {
        const {head} = render(PageMetadata, {props: {text: 'Moonlit Path | Sky Music Nightly', image: DRAWN}})
        expect(tags(head, 'og:image:alt')).toEqual(['Moonlit Path | Sky Music Nightly'])
        expect(tags(head, 'twitter:image:alt')).toEqual(['Moonlit Path | Sky Music Nightly'])
    })
})
