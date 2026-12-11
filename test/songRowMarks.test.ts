// The tags on a row of the person's own songs (SongRowMarks.svelte): the book for a song of the
// Song Library, a Download or a song the person published alike, and the person's own tag over its
// right edge on a song they published. Drawn from what the panel read (downloadsBySong,
// publishedBySong), so these maps are filled by hand here.
import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import SongRowMarks from '$cmp/music/library/SongRowMarks.svelte'
import {downloadsBySong} from '$lib/music/library/ownDownloads.svelte'
import {publishedBySong} from '$lib/music/library/publish.svelte'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

function marksOf(id: string) {
    mounted = mount(SongRowMarks, {target, props: {id}})
    flushSync()
    return {
        library: target.querySelector('[data-library-mark]')?.getAttribute('aria-label') ?? null,
        published: target.querySelector('[data-published-mark]')?.getAttribute('aria-label') ?? null,
    }
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.appendChild(target)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    downloadsBySong.clear()
    publishedBySong.clear()
})

describe('the tags on a row of the person\'s own songs', () => {
    it('a song of their own that is not in the Song Library has none', () => {
        expect(marksOf('mine')).toEqual({library: null, published: null})
    })

    it('a Download has the book alone', () => {
        downloadsBySong.set('download', {id: 'published-song-0001', version: 1})
        expect(marksOf('download')).toEqual({library: 'In the Song Library', published: null})
    })

    it('a song they published has the book and their own tag, with no Download remembered', () => {
        publishedBySong.set('uploaded', 'published-song-0002')
        expect(marksOf('uploaded')).toEqual({library: 'In the Song Library', published: 'Published by you'})
        expect(target.querySelector('[data-published-mark]')?.classList.contains('song-row-mark-second')).toBe(true)
    })
})
