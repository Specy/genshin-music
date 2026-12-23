import {flushSync, mount, unmount} from 'svelte'
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// AppLink (src/lib/components/AppLink.svelte) under app.html's `data-sveltekit-preload-data="hover"`:
// a link to a page of the Song Library or a Share Link's page preloads its code and never its data,
// whose load would call the music service's Worker for a page the person may never open; every other
// link keeps the body's preloading.

vi.mock('$app/paths', () => ({resolve: (path: string) => `/base${path}`}))

import AppLink from '../src/lib/components/AppLink.svelte'

let mounted: ReturnType<typeof mount> | null = null

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    document.body.innerHTML = ''
})

function linkTo(href: string, rest: Record<string, unknown> = {}): HTMLAnchorElement {
    const target = document.createElement('div')
    document.body.append(target)
    mounted = mount(AppLink, {target, props: {href, ...rest}})
    flushSync()
    const link = target.querySelector('a')
    if (link === null) throw new Error('no link')
    return link
}

const preloading = (link: HTMLAnchorElement) => [
    link.getAttribute('data-sveltekit-preload-data'),
    link.getAttribute('data-sveltekit-preload-code'),
]

describe('a link of the App', () => {
    it('to the Song Library, a song, an author or a Share Link preloads its code on hover, never its data', () => {
        for (const href of ['/library', '/library?q=star', '/library/song/song00000000000001/moonlit-path', '/library/author/profile-ben-00000001/ben-plays', '/shared/Ab3_-xY9Ab3_-xY9Ab3_-x/moonlit-path']) {
            const link = linkTo(href)
            expect(preloading(link), href).toEqual(['false', 'hover'])
            expect(link.getAttribute('href')).toBe(`/base${href}`)
            unmount(mounted!)
            mounted = null
        }
    })

    it('to any other page keeps the body\'s preloading', () => {
        for (const href of ['/', '/player', '/account', 'https://specy.app/library']) {
            expect(preloading(linkTo(href)), href).toEqual([null, null])
            unmount(mounted!)
            mounted = null
        }
    })

    it('takes the preloading its caller gives over its own', () => {
        expect(preloading(linkTo('/library', {'data-sveltekit-preload-data': 'tap'}))).toEqual(['tap', 'hover'])
    })
})
