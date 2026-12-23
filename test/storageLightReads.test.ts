import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// What the song list and the Song Library's lookups of the person's songs read from storage
// (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 1.4): the light part
// of each song only, never its notes, which a library of a hundred songs holds tens of megabytes of.
// The picker of the publish page needs each song's notes to work out its facts, and reads them one
// song at a time. Counted on the build's own storage, which every service reads through.

vi.mock('$app/navigation', async () => {
    const {goTo} = await import('./libraryAddress.svelte')
    return {goto: vi.fn(goTo), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}
})
vi.mock('$app/paths', () => ({
    resolve: (path: string, params: Record<string, string> = {}) =>
        path
            .replace(/\/\[\[(\w+)\]\]/g, (_found, key: string) => (params[key] === undefined ? '' : `/${params[key]}`))
            .replace(/\[(\w+)(?:=\w+)?\]/g, (_found, key: string) => params[key] ?? ''),
    asset: (file: string) => `/${file}`,
}))
vi.mock('$app/state', async () => ({page: (await import('./libraryAddress.svelte')).testPage}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {startHarness, type Harness} from './musicHarness.svelte'
import {openAt} from './libraryAddress.svelte'
import {buildComposedSong, buildRecordedSong} from './builders'
import PublishPage from '../src/lib/components/music/library/PublishPage.svelte'
import {library} from '../src/lib/core/Services/library'
import {songService} from '../src/lib/core/Services/SongService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {forgetPublished, publishedBySong, readPublishedSongs} from '../src/lib/music/library/publish.svelte'
import {downloadedCopies, downloadedSongs} from '../src/lib/music/library/download'
import {downloadsBySong, readOwnDownloads} from '../src/lib/music/library/ownDownloads.svelte'
import {ownSongsFor} from '../src/lib/music/library/songActions'
import {readSongLibrary, type SongLibrary} from '../src/lib/core/Songs/songLibrary'
import type {SerializedSong} from '../src/lib/core/Songs/Song.svelte'

let harness: Harness | null = null
let mounted: ReturnType<typeof mount> | null = null
let target: HTMLDivElement

/** Counts every read of the storage from here on, each still doing what it does. */
function countReads() {
    return {
        allInfo: vi.spyOn(library.songs, 'allInfo'),
        info: vi.spyOn(library.songs, 'info'),
        get: vi.spyOn(library.songs, 'get'),
        each: vi.spyOn(library.songs, 'each'),
    }
}

function expectLightOnly(reads: ReturnType<typeof countReads>) {
    expect(reads.allInfo).toHaveBeenCalled()
    expect(reads.get).not.toHaveBeenCalled()
    expect(reads.each).not.toHaveBeenCalled()
}

/** A composed song of `columns` columns, named `name`: songs of other lengths hold other notes. */
function longSong(name: string, columns = 20): SerializedSong {
    const song = buildComposedSong()
    for (let column = 0; column < columns; column++) song.columns[column] = song.columns[0].clone()
    return {...song.serialize(), name}
}

/** Adds a song to the person's own, remembering `remembers` of the Song Library; answers its ID. */
function own(song: SerializedSong, remembers?: SongLibrary): Promise<string> {
    return songService.addSong({...song, ...(remembers !== undefined && {library: remembers})})
}

beforeEach(() => {
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    target = document.createElement('div')
    document.body.append(target)
    localStorage.clear()
    sessionStorage.clear()
    Object.defineProperty(navigator, 'onLine', {value: true, configurable: true})
    Element.prototype.scrollIntoView = () => {}
})

afterEach(async () => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    harness?.stop()
    harness = null
    asyncPromptStore.clearAll()
    vi.restoreAllMocks()
    await songService._clearAll()
    songsStore.songs.splice(0, songsStore.songs.length)
    publishedBySong.clear()
    downloadsBySong.clear()
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    Reflect.deleteProperty(navigator, 'onLine')
})

describe('the song list and the Song Library\'s lookups read no notes', () => {
    it('refreshing the song list', async () => {
        const first = await own(longSong('First'))
        const second = await own({...buildRecordedSong().serialize(), name: 'Second'})
        const reads = countReads()
        songsStore.sync()
        await vi.waitFor(() => expect(songsStore.songs.map(song => song.id)).toEqual([first, second]))
        expect(songsStore.songs.map(song => song.name)).toEqual(['First', 'Second'])
        expectLightOnly(reads)
    })

    it('the songs that remember being published, read again', async () => {
        const mine = await own(longSong('Mine'), {publishedAs: {id: 'published-song-00001'}})
        await own(longSong('Other', 12))
        const reads = countReads()
        await readPublishedSongs()
        expect([...publishedBySong]).toEqual([[mine, 'published-song-00001']])
        expectLightOnly(reads)
    })

    it('forgetting what was published, once it is taken down', async () => {
        const mine = await own(longSong('Mine'), {publishedAs: {id: 'published-song-00001'}})
        const kept = await own(longSong('Kept', 12), {publishedAs: {id: 'published-song-00002'}})
        const reads = countReads()
        await forgetPublished('published-song-00001')
        // What it set going settles before it is counted: the song list and the publish marks read again.
        await vi.waitFor(() => expect(songsStore.songs.map(song => song.id)).toEqual([mine, kept]))
        await readPublishedSongs()
        expect(readSongLibrary((await library.songs.info(mine))?.song.library)).toBeUndefined()
        expect(readSongLibrary((await library.songs.info(kept))?.song.library)?.publishedAs?.id).toBe('published-song-00002')
        expectLightOnly(reads)
    })

    it('the Downloads kept, by the Published Song each came from', async () => {
        await own(longSong('Old copy'), {downloadedFrom: {id: 'published-song-00001', version: 1}})
        const newer = await own(longSong('New copy', 12), {downloadedFrom: {id: 'published-song-00001', version: 2}})
        const reads = countReads()
        expect([...await downloadedCopies()]).toEqual([['published-song-00001', {songId: newer, version: 2}]])
        expectLightOnly(reads)
    })

    it('the person\'s song for each Published Song they have', async () => {
        const copy = await own(longSong('Copy'), {downloadedFrom: {id: 'published-song-00001', version: 1}})
        const mine = await own(longSong('Mine', 12), {publishedAs: {id: 'published-song-00002'}})
        const reads = countReads()
        expect(new Map(await downloadedSongs())).toEqual(new Map([['published-song-00001', copy], ['published-song-00002', mine]]))
        expectLightOnly(reads)
    })

    it('which of the person\'s songs are Downloads', async () => {
        const copy = await own(longSong('Copy'), {downloadedFrom: {id: 'published-song-00001', version: 3}})
        await own(longSong('Mine', 12))
        const reads = countReads()
        await readOwnDownloads()
        expect([...downloadsBySong]).toEqual([[copy, {id: 'published-song-00001', version: 3}]])
        expectLightOnly(reads)
    })

    it('the person\'s own song published as a Published Song', async () => {
        const mine = await own(longSong('Mine'), {publishedAs: {id: 'published-song-00001'}})
        const reads = countReads()
        expect(await ownSongsFor('published-song-00001')).toEqual({own: mine, ownOrDownload: mine})
        expect(await ownSongsFor('published-song-00002')).toEqual({own: null, ownOrDownload: null})
        expectLightOnly(reads)
    })
})

describe('the publish page\'s songs to pick from', () => {
    const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    const row = (name: string) => [...target.querySelectorAll('.publish-pick-row')].find(one => text(one.querySelector('.publish-pick-name')) === name) ?? null
    const parts = (name: string) => [...(row(name)?.querySelector('.publish-pick-line')?.children ?? [])].map(part => text(part))

    it('reads each song whole, one at a time, and shows what each holds', async () => {
        harness = await startHarness()
        await own(longSong('Starfall Overture'))
        await own({...buildRecordedSong().serialize(), name: 'Morning Theme'})
        songsStore.sync()
        await vi.waitFor(() => expect(songsStore.songs).toHaveLength(2))
        const reads = countReads()
        openAt('/library/publish')
        mounted = mount(PublishPage, {target, props: {}})
        flushSync()
        await vi.waitFor(() => expect(parts('Starfall Overture').at(-1)).toBe('60 notes'))
        await vi.waitFor(() => expect(parts('Morning Theme').at(-1)).toBe('5 notes'))
        expect(parts('Starfall Overture')[0]).toBe('Composed')
        expect(parts('Morning Theme')[0]).toBe('Recorded')
        expect(reads.each).toHaveBeenCalled()
    })
})
