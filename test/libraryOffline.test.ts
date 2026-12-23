import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The Song Library's page and a song's page when the service gives no answer, with no connection or
// with one (the interface study, 3.4, 3.5 and 3.15, A9), against the stand-in of the music App
// Service (test/musicHarness.svelte.ts): what was seen is shown under the line that says why, marked
// as seen earlier with when; a song's page as it was last seen, with Listen from the file kept and
// every Download disabled with why; a kept answer never takes the place of a fresh one, and only
// answers a page took are kept. And what a signed-in person saw is theirs: kept for them alone, read
// again when the session changes, and gone when it ends, however it ends (MusicShell.svelte).

vi.mock('$app/navigation', async () => {
    const {goTo} = await import('./libraryAddress.svelte')
    return {goto: vi.fn(goTo), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn(async () => ({type: 'loaded', status: 200, data: {}}))}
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
// Listening with the audio stood in for: the instruments load at once and nothing sounds.
vi.mock('../src/lib/stores/ListenStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/ListenStore.svelte')>()
    const listenStore = new real.ListenStore({
        audio: () => ({
            now: () => 0,
            start: async () => {},
            load: async () => true,
            lengthS: () => 0,
            sound: () => {},
            silence: () => {},
            retract: () => {},
            release: () => {},
            onTeardown: () => () => {},
        }),
        timer: {setTimeout: () => 0, clearTimeout: () => {}},
        every: () => () => {},
        after: () => () => {},
    })
    return {...real, listenStore}
})

import {ANA, clearLibraryKept, keptRecords, startHarness, type Harness} from './musicHarness.svelte'
import {openAt} from './libraryAddress.svelte'
import LibraryPage from '../src/lib/components/music/library/LibraryPage.svelte'
import SongPage from '../src/lib/components/music/library/SongPage.svelte'
import LibraryListenBar from '../src/lib/components/music/library/LibraryListenBar.svelte'
import MusicShell from '../src/lib/components/music/MusicShell.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {listenStore} from '../src/lib/stores/ListenStore.svelte'
import {accountStore} from '../src/lib/stores/AccountStore.svelte'
import {libraryKeeper, type KeptList, type KeptSong} from '../src/lib/music/library/kept'
import {goto, preloadData} from '$app/navigation'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {buildComposedSong} from './builders'
import {music} from '../src/lib/music/switch.svelte'
import {game as currentGame} from '$game'

const GAME = currentGame.id === 'sky' ? 'sky' : 'genshin'

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

let harness: Harness | null = null
let mounted: ReturnType<typeof mount>[] = []
let target: HTMLDivElement

function show(component: Component) {
    mounted.push(mount(component, {target}))
    flushSync()
}

function closePage() {
    for (const one of mounted) unmount(one)
    mounted = []
    target.innerHTML = ''
}

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const titles = (within: Element | null = target) => [...(within ?? target).querySelectorAll('.song-card-title')].map(title => text(title))
const earlier = () => target.querySelector('.library-earlier')
/** The links to the lists kept: each one's name for a screen reader, the words it shows (its name, then a pill for its order
 *  and its filters), where it goes, and whether it is the list shown. */
const keptLinks = () => [...target.querySelectorAll<HTMLAnchorElement>('.library-earlier-list')].map(link => [
    link.getAttribute('aria-label'),
    [...link.children].map(part => text(part)),
    link.getAttribute('href'),
    link.getAttribute('aria-current'),
])
const songTitle = () => target.querySelector('.song-title')
const action = (name: string) => {
    const found = [...target.querySelectorAll('button')].find(candidate => text(candidate) === name || text(candidate).startsWith(`${name} `))
    if (found === undefined) throw new Error(`no button "${name}" in: ${text()}`)
    return found
}
const rowsIn = (selector: string) => [...target.querySelectorAll(`${selector} .song-card`)]

function fileOf(name: string) {
    const song = buildComposedSong().serialize()
    return new File([encodeSongFile({...song, name})], 'song.json.gz', {type: 'application/gzip'})
}

/** Publishes `titles` as Ben, the first the newest; answers their IDs by title. */
async function seed(h: Harness, songs: readonly string[], remixOf?: string): Promise<Record<string, string>> {
    h.standIn.addAuthor(BEN, 'ben_plays')
    const ids: Record<string, string> = {}
    for (const [index, title] of songs.entries())
        ids[title] = await h.standIn.addSong({author: BEN.id, title, file: fileOf(title), categories: ['anime'], publishedAt: Date.now() - (index + 1) * 60_000, remixOf})
    return ids
}

/** The connection as the browser says it, and as the stand-in answers. */
function connected(on: boolean) {
    harness?.standIn.setOffline(!on)
    Object.defineProperty(navigator, 'onLine', {value: on, configurable: true})
    window.dispatchEvent(new Event(on ? 'online' : 'offline'))
}

/** A connection, and the Song Library giving no answer to `what`. */
function notAnswering(what: 'list' | 'get' | 'file') {
    if (harness === null) throw new Error('no harness')
    return vi.spyOn(harness.standIn.service.public.songs, what).mockResolvedValue({ok: false, error: {code: 'NO_ANSWER'}})
}

/** A promise held back until `release` is called. */
function held<T>() {
    let release: (value: T) => void = () => {}
    const promise = new Promise<T>(resolve => { release = resolve })
    return {promise, release}
}

/** What is stored of `store`, as [whose, key]. */
async function storedIn(store: string) {
    return (await keptRecords()).filter(record => record.store === store).map(record => [record.account, record.key])
}

beforeEach(() => {
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    localStorage.clear()
    openAt('/library')
})

afterEach(async () => {
    closePage()
    listenStore.stop()
    target.remove()
    harness?.stop()
    harness = null
    await songService._clearAll()
    await clearLibraryKept()
    songsStore.songs.splice(0, songsStore.songs.length)
    vi.restoreAllMocks()
    vi.mocked(goto).mockClear()
    Object.defineProperty(navigator, 'onLine', {value: true, configurable: true})
})

/** Opens the library's page at `path` with a connection, and waits for its songs, and for them to be kept. */
async function see(path: string, count: number) {
    openAt(path)
    show(LibraryPage)
    await vi.waitFor(() => expect(titles()).toHaveLength(count))
    const view = new URL(path, 'http://localhost').searchParams.toString()
    await vi.waitFor(async () => expect((await libraryKeeper.lists(libraryKeeper.owner())).map(list => list.view)).toContain(view))
    closePage()
}

/** How many songs were Downloaded into the person's songs. */
const downloadsAdded = () => songsStore.songs.length

describe("the library's page with no answer from the service", () => {
    it('with no connection, shows the songs seen for this view under the offline line, marked with when, and Download disabled with why', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Starfall Overture', 'Moonlit Path'])
        await see('/library', 2)
        connected(false)
        openAt('/library')
        show(LibraryPage)
        await vi.waitFor(() => expect(earlier()).not.toBeNull())
        expect(text(target.querySelector('.library-state'))).toContain('You are offline. The Song Library needs a connection.')
        expect(text(earlier()?.querySelector('h2') ?? null)).toBe('Seen 1 minute ago')
        expect(titles(earlier())).toEqual(['Starfall Overture', 'Moonlit Path'])
        expect(target.querySelector('.library-earlier-note')).toBeNull()
        // The Newest section's songs were kept beside them, as the list of their own view: a link to each,
        // named in words, its order a pill after its name.
        expect(keptLinks()).toEqual([
            ['All songs, Newest', ['All songs', 'Newest'], '/library?sort=newest', null],
            ['All songs', ['All songs'], '/library', 'true'],
        ])

        const file = vi.spyOn(harness.standIn.service.public.songs, 'file')
        const download = earlier()?.querySelector<HTMLButtonElement>('.song-card-download')
        expect(download?.getAttribute('aria-disabled')).toBe('true')
        expect(download?.getAttribute('aria-label')).toBe('Download "Starfall Overture". You are offline.')
        expect(text(download?.querySelector('.tooltip') ?? null)).toBe('You are offline.')
        download?.click()
        flushSync()
        expect(file).not.toHaveBeenCalled()
        expect(downloadsAdded()).toBe(0)
    })

    it('for a view not kept, shows the list seen last, says so, and links each list kept', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Starfall Overture', 'Moonlit Path'])
        await see('/library', 2)
        await see('/library?q=moon', 1)
        connected(false)
        openAt('/library?q=star')
        show(LibraryPage)
        await vi.waitFor(() => expect(earlier()).not.toBeNull())
        expect(text(target.querySelector('.library-earlier-note'))).toBe('This list isn\'t available offline. Showing “moon”.')
        expect(titles(earlier())).toEqual(['Moonlit Path'])
        expect(keptLinks()).toEqual([
            ['“moon”', ['“moon”'], '/library?q=moon', 'true'],
            ['All songs, Newest', ['All songs', 'Newest'], '/library?sort=newest', null],
            ['All songs', ['All songs'], '/library', null],
        ])
    })

    it('with a connection, shows the songs kept, marked so, under a line that says the library is not answering; "Try again" puts them aside', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Starfall Overture'])
        await see('/library', 1)
        const list = notAnswering('list')
        openAt('/library')
        show(LibraryPage)
        await vi.waitFor(() => expect(earlier()).not.toBeNull())
        expect(text(target.querySelector('.library-state'))).toBe('Couldn\'t reach the Song Library. Try again')
        expect(text(target)).not.toContain('You are offline.')
        expect(text(earlier()?.querySelector('h2') ?? null)).toBe('Seen 1 minute ago')
        const download = earlier()?.querySelector<HTMLButtonElement>('.song-card-download')
        expect(download?.getAttribute('aria-disabled')).toBe('true')
        expect(download?.getAttribute('aria-label')).toBe('Download "Starfall Overture". Couldn\'t reach the Song Library.')

        list.mockRestore()
        await harness.standIn.addSong({author: BEN.id, title: 'Brand New', file: fileOf('Brand New'), publishedAt: Date.now()})
        action('Try again').click()
        await vi.waitFor(() => expect(titles()).toEqual(['Brand New', 'Starfall Overture']))
        expect(earlier()).toBeNull()
    })

    it('a fresh answer with no songs takes the place of the list kept for its view', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Starfall Overture'])
        await see('/library', 1)
        vi.spyOn(harness.standIn.service.public.songs, 'list').mockResolvedValue({ok: true, value: {songs: [], next: null}})
        openAt('/library')
        show(LibraryPage)
        await vi.waitFor(async () => expect((await libraryKeeper.lists(null)).map(list => [list.view, list.songs.length])).toEqual([['sort=newest', 0], ['', 0]]))
    })

    it('back online, the songs as they are now take the place of the ones kept, even if the kept ones come last', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Starfall Overture'])
        await see('/library', 1)
        const lists = held<readonly KeptList[]>()
        const kept = await libraryKeeper.lists(null)
        vi.spyOn(libraryKeeper, 'lists').mockReturnValue(lists.promise)
        connected(false)
        openAt('/library')
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('You are offline.'))
        await harness.standIn.addSong({author: BEN.id, title: 'Brand New', file: fileOf('Brand New'), publishedAt: Date.now()})
        connected(true)
        await vi.waitFor(() => expect(titles()).toContain('Brand New'))
        lists.release(kept)
        await lists.promise
        flushSync()
        expect(earlier()).toBeNull()
        expect(text()).not.toContain('You are offline.')
    })
})

describe("the library's page beside a list kept", () => {
    it('the filters\' tray says how many songs seen earlier are shown, as from earlier', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Starfall Overture', 'Moonlit Path'])
        await see('/library', 2)
        notAnswering('list')
        openAt('/library')
        show(LibraryPage)
        await vi.waitFor(() => expect(earlier()).not.toBeNull())
        action('Filters').click()
        flushSync()
        await vi.waitFor(() => expect(text(target.querySelector('.library-tray-matching'))).toBe('Previously viewed songs shown: 2'))
    })

    it('the mini player links to the page of a song listened to from the list kept', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Starfall Overture'])
        await see('/library', 1)
        notAnswering('list')
        openAt('/library')
        show(LibraryPage)
        // The mini player is the library layout's, beside the page.
        show(LibraryListenBar)
        await vi.waitFor(() => expect(earlier()).not.toBeNull())
        earlier()?.querySelector<HTMLButtonElement>('.listen-button')?.click()
        await vi.waitFor(() => expect(target.querySelector('.mini-player')).not.toBeNull())
        expect(target.querySelector('.mini-player a.mini-player-song-link')?.getAttribute('href')).toBe(`/library/song/${ids['Starfall Overture']}/starfall-overture`)
    })
})

describe("a song's page with no answer from the service", () => {
    async function seeSong(id: string) {
        openAt(`/library/song/${id}`)
        show(SongPage)
        await vi.waitFor(() => expect(songTitle()).not.toBeNull())
        await vi.waitFor(() => expect(target.querySelector('.song-sheet-place > :not(.song-sheet-waiting)')).not.toBeNull())
        const owner = libraryKeeper.owner()
        await vi.waitFor(async () => expect(await libraryKeeper.song(owner, id)).not.toBeNull())
        await vi.waitFor(async () => expect(await libraryKeeper.file(owner, {id, version: 1})).not.toBeNull())
        closePage()
    }

    it('with no connection, shows the page as it was last seen, marked so; Listen plays the file kept, and every Download is disabled with why', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path'])
        await seed(harness, ['Moonlit Remix'], ids['Moonlit Path'])
        await seeSong(ids['Moonlit Path'])
        connected(false)
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(text(songTitle())).toBe('Moonlit Path'))
        expect(text(target.querySelector('.song-offline-line'))).toBe('You are offline. Seen 1 minute ago')
        const download = action('Download')
        expect(download.disabled).toBe(true)
        expect(download.getAttribute('aria-label')).toBe('Download "Moonlit Path". You are offline.')
        const edit = action('Edit a copy')
        expect(edit.disabled).toBe(true)
        expect(edit.getAttribute('aria-label')).toContain('You are offline.')
        const remix = rowsIn('.song-made-from')[0]
        expect(text(remix.querySelector('.song-card-title'))).toBe('Moonlit Remix')
        expect(remix.querySelector('.song-card-download')?.getAttribute('aria-disabled')).toBe('true')
        await vi.waitFor(() => expect(action('Listen').disabled).toBe(false))
        action('Listen').click()
        await vi.waitFor(() => expect(listenStore.current?.phase).toBe('playing'))
        expect(listenStore.current?.key).toBe(`library:${ids['Moonlit Path']}:1`)
        expect(logger.toasts.filter(toast => toast.type === 'error')).toEqual([])
    })

    it('a page never seen says it is offline, with no song', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path'])
        connected(false)
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(text()).toContain('You are offline. The Song Library needs a connection.'))
        expect(songTitle()).toBeNull()
    })

    it('with a connection, shows the page kept under a line that says the library is not answering, and disables what needs it, rows too', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path', 'Starfall Overture'])
        await seeSong(ids['Moonlit Path'])
        notAnswering('get')
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(text(songTitle())).toBe('Moonlit Path'))
        expect(text(target.querySelector('.song-offline-line [role="status"]'))).toBe('Couldn\'t reach the Song Library. Seen 1 minute ago')
        expect(action('Try again').disabled).toBe(false)
        expect(action('Download').disabled).toBe(true)
        expect(action('Download').getAttribute('aria-label')).toBe('Download "Moonlit Path". Couldn\'t reach the Song Library.')
        // "More by" came, from the author's page: its rows are not offered for Download either.
        await vi.waitFor(() => expect(rowsIn('.song-more-by')).toHaveLength(1))
        expect(rowsIn('.song-more-by')[0].querySelector('.song-card-download')?.getAttribute('aria-disabled')).toBe('true')
    })

    it('"Edit a copy" with no answer opens the copy the person has, with no new one offered', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path'])
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(action('Download').disabled).toBe(false))
        action('Download').click()
        await vi.waitFor(() => expect(downloadsAdded()).toBe(1))
        const copy = songsStore.songs[0].id
        closePage()
        notAnswering('get')
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(target.querySelector('.song-seen')).not.toBeNull())
        await vi.waitFor(() => expect(action('Edit a copy').disabled).toBe(false))
        action('Edit a copy').click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith(`/composer?songId=${encodeURIComponent(copy ?? '')}`))
        expect(downloadsAdded()).toBe(1)
    })

    it('back online, the song as it is now takes the place of the page kept', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path'])
        await seeSong(ids['Moonlit Path'])
        connected(false)
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(target.querySelector('.song-seen')).not.toBeNull())
        harness.standIn.addReview(ids['Moonlit Path'], 'profile-listener-0001', {overall: 5})
        connected(true)
        await vi.waitFor(() => expect(text(target.querySelector('.song-reviews .reviews-count'))).toContain('1 review'))
        expect(target.querySelector('.song-offline-line')).toBeNull()
        expect(target.querySelector('.song-seen')).toBeNull()
    })

    it('a page kept that is read only once the connection is back is never shown', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path'])
        await seeSong(ids['Moonlit Path'])
        const kept = await libraryKeeper.song(null, ids['Moonlit Path'])
        const song = held<KeptSong | null>()
        vi.spyOn(libraryKeeper, 'song').mockReturnValue(song.promise)
        const get = vi.spyOn(harness.standIn.service.public.songs, 'get')
        connected(false)
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(libraryKeeper.song).toHaveBeenCalled())
        connected(true)
        song.release(kept)
        await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2))
        await vi.waitFor(() => expect(text(songTitle())).toBe('Moonlit Path'))
        expect(target.querySelector('.song-offline-line')).toBeNull()
        expect(target.querySelector('.song-seen')).toBeNull()
    })

    it('keeps only the answer the page took: one for a song no longer asked for is not kept', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path', 'Starfall Overture'])
        const real = harness.standIn.service.public.songs.get
        const first = held<void>()
        const get = vi.spyOn(harness.standIn.service.public.songs, 'get').mockImplementationOnce(async query => { await first.promise; return real(query) })
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        openAt(`/library/song/${ids['Starfall Overture']}`)
        await vi.waitFor(() => expect(text(songTitle())).toBe('Starfall Overture'))
        first.release()
        await get.mock.results[0].value
        await vi.waitFor(async () => expect(await libraryKeeper.song(null, ids['Starfall Overture'])).not.toBeNull())
        expect(await libraryKeeper.song(null, ids['Moonlit Path'])).toBeNull()
        expect(await storedIn('songs')).toEqual([[null, ids['Starfall Overture']]])
    })

    it('forgets a song no longer in the library: its page, its file and its rows in the lists kept', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path', 'Starfall Overture'])
        await see('/library', 2)
        await seeSong(ids['Moonlit Path'])
        vi.spyOn(harness.standIn.service.public.songs, 'get').mockResolvedValue({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(text()).toContain('This song is no longer in the Song Library.'))
        await vi.waitFor(async () => expect(await libraryKeeper.song(null, ids['Moonlit Path'])).toBeNull())
        expect(await libraryKeeper.file(null, {id: ids['Moonlit Path'], version: 1})).toBeNull()
        expect((await libraryKeeper.lists(null)).map(list => list.songs.map(song => song.title))).toEqual([['Starfall Overture'], ['Starfall Overture']])
    })

    it('a sheet that did not come is tried again at "Try again"', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path'])
        const file = vi.spyOn(harness.standIn.service.public.songs, 'file').mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(text(target.querySelector('.song-sheet-none'))).toBe("The sheet can't be shown. Try again".replace("The sheet can't be shown.", text(target.querySelector('.song-sheet-none span')))))
        action('Try again').click()
        await vi.waitFor(() => expect(target.querySelector('.song-sheet-none')).toBeNull())
        expect(target.querySelector('.song-sheet-place')).not.toBeNull()
        expect(file).toHaveBeenCalledTimes(2)
    })

    it("a sheet is drawn from the file kept, the service asked nothing: a file of one version never changes", async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path'])
        await seeSong(ids['Moonlit Path'])
        const file = notAnswering('file')
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(target.querySelector('.song-sheet-place > :not(.song-sheet-waiting)')).not.toBeNull())
        expect(target.querySelector('.song-sheet-seen')).toBeNull()
        expect(target.querySelector('.song-offline-line')).toBeNull()
        expect(file).not.toHaveBeenCalled()
    })
})

describe('a page the server rendered, taken over before the start has read who is signed in', () => {
    it('is kept once it is known: a song\'s page', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path'])
        const page = await harness.standIn.service.public.songs.get({id: ids['Moonlit Path']})
        if (!page.ok) throw new Error('the stand-in did not answer')
        // The service is open; sync is still reading the session from the device.
        music.sessionRead = false
        expect(libraryKeeper.owner()).toBeUndefined()
        openAt(`/library/song/${ids['Moonlit Path']}`)
        mounted.push(mount(SongPage, {target, props: {initial: page.value}}))
        flushSync()
        await vi.waitFor(() => expect(text(songTitle())).toBe('Moonlit Path'))
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(await libraryKeeper.song(null, ids['Moonlit Path'])).toBeNull()
        music.sessionRead = true
        flushSync()
        await vi.waitFor(async () => expect(await libraryKeeper.song(null, ids['Moonlit Path'])).not.toBeNull())
    })

    it('is kept once it is known: the library\'s lists', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path', 'Starfall Overture'])
        const best = await harness.standIn.service.public.songs.list({game: GAME, order: 'best'})
        const newest = await harness.standIn.service.public.songs.list({game: GAME, order: 'newest'})
        if (!best.ok || !newest.ok) throw new Error('the stand-in did not answer')
        music.sessionRead = false
        openAt('/library')
        mounted.push(mount(LibraryPage, {target, props: {initial: {key: '', first: best.value, newest: newest.value}}}))
        flushSync()
        await vi.waitFor(() => expect(titles().length).toBeGreaterThan(0))
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(await libraryKeeper.lists(null)).toEqual([])
        music.sessionRead = true
        flushSync()
        await vi.waitFor(async () => expect((await libraryKeeper.lists(null)).map(list => list.view).sort()).toEqual(['', 'sort=newest']))
    })

    it('is not kept when the page closed first', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, ['Moonlit Path'])
        const page = await harness.standIn.service.public.songs.get({id: ids['Moonlit Path']})
        if (!page.ok) throw new Error('the stand-in did not answer')
        music.sessionRead = false
        openAt(`/library/song/${ids['Moonlit Path']}`)
        mounted.push(mount(SongPage, {target, props: {initial: page.value}}))
        flushSync()
        await vi.waitFor(() => expect(text(songTitle())).toBe('Moonlit Path'))
        closePage()
        music.sessionRead = true
        flushSync()
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(await libraryKeeper.song(null, ids['Moonlit Path'])).toBeNull()
    })
})

describe('the error pages loaded ahead as the App starts (MusicShell)', () => {
    it("load the library's through its shell, whose load reads nothing: never /library, whose load reads two lists of the Song Library", async () => {
        harness = await startHarness({signedIn: false})
        vi.mocked(preloadData).mockClear()
        show(MusicShell)
        await vi.waitFor(() => expect(vi.mocked(preloadData).mock.calls.map(([address]) => address)).toEqual(['/library/shell', '/account']))
    })
})

describe('what a signed-in person saw', () => {
    it('is kept for them alone, and goes when they sign out, in the store, while what was seen signed out stays', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Starfall Overture'])
        await see('/library', 1)
        harness.standIn.signInAs(ANA)
        await accountStore.refresh()
        await see('/library?q=star', 1)
        expect(await storedIn('lists')).toEqual(expect.arrayContaining([[null, ''], [ANA.id, 'q=star']]))
        show(MusicShell)
        await accountStore.signOut()
        await vi.waitFor(async () => expect(await storedIn('lists')).toEqual([[null, ''], [null, 'sort=newest']]))
    })

    it('signing out with results on screen keeps nothing of them as nobody\'s', async () => {
        harness = await startHarness({signedIn: true})
        await seed(harness, ['Starfall Overture'])
        openAt('/library?q=star')
        show(MusicShell)
        show(LibraryPage)
        await vi.waitFor(() => expect(titles()).toEqual(['Starfall Overture']))
        await vi.waitFor(async () => expect(await storedIn('lists')).toEqual([[ANA.id, 'q=star']]))
        await accountStore.signOut()
        await vi.waitFor(async () => expect(await keptRecords()).toEqual([]))
        expect(titles()).toEqual(['Starfall Overture'])
    })

    it("the lists on screen are read again for whoever is signed in next: the one before's are not shown", async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Starfall Overture', 'Moonlit Path'])
        await see('/library', 2)
        harness.standIn.signInAs(ANA)
        await accountStore.refresh()
        await see('/library?q=moon', 1)
        show(MusicShell)
        notAnswering('list')
        openAt('/library?q=moon')
        show(LibraryPage)
        await vi.waitFor(() => expect(titles(earlier())).toEqual(['Moonlit Path']))
        expect(target.querySelector('.library-earlier-note')).toBeNull()
        harness.standIn.endSignIn()
        await accountStore.refresh()
        await vi.waitFor(() => expect(text(target.querySelector('.library-earlier-note'))).toBe('This list isn\'t available offline. Showing All songs, Newest.'))
        expect(titles(earlier())).toEqual(['Starfall Overture', 'Moonlit Path'])
        await vi.waitFor(async () => expect(await storedIn('lists')).toEqual([[null, ''], [null, 'sort=newest']]))
    })

    it("a song's page kept, on screen, goes when the session ends, and is read again for nobody", async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, ['Moonlit Path'])
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(async () => expect(await storedIn('songs')).toEqual([[ANA.id, ids['Moonlit Path']]]))
        closePage()
        show(MusicShell)
        const get = notAnswering('get')
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(text(songTitle())).toBe('Moonlit Path'))
        expect(get).toHaveBeenCalledTimes(1)
        harness.standIn.endSignIn()
        await accountStore.refresh()
        await vi.waitFor(() => expect(text()).toContain('Couldn\'t reach the Song Library.'))
        expect(songTitle()).toBeNull()
        expect(get).toHaveBeenCalledTimes(2)
        await vi.waitFor(async () => expect(await keptRecords()).toEqual([]))
    })

    it("a song's file kept for them, drawn on screen, is read again for nobody once the session ends, and never played for them", async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, ['Moonlit Path'])
        const song = {id: ids['Moonlit Path'], version: 1}
        openAt(`/library/song/${song.id}`)
        show(SongPage)
        await vi.waitFor(async () => expect(await libraryKeeper.file(ANA.id, song)).not.toBeNull())
        closePage()
        // Opened again: the sheet is drawn from the copy kept for Ana, with no read of the file.
        const file = vi.spyOn(harness.standIn.service.public.songs, 'file')
        openAt(`/library/song/${song.id}`)
        show(SongPage)
        await vi.waitFor(() => expect(target.querySelector('.song-sheet-place > :not(.song-sheet-waiting)')).not.toBeNull())
        expect(file).not.toHaveBeenCalled()
        // Ana signs out in another tab: the copy that is hers is not used for anyone else.
        harness.standIn.endSignIn()
        await accountStore.refresh()
        await vi.waitFor(() => expect(file).toHaveBeenCalledTimes(1))
        await vi.waitFor(() => expect(target.querySelector('.song-sheet-place > :not(.song-sheet-waiting)')).not.toBeNull())
        expect(file.mock.calls[0][0]).toMatchObject({id: song.id, version: 1})
    })

    it('goes when the Account is closed, as the session ends', async () => {
        harness = await startHarness({signedIn: true})
        await seed(harness, ['Starfall Overture'])
        await see('/library?q=star', 1)
        show(MusicShell)
        expect(await storedIn('lists')).toEqual([[ANA.id, 'q=star']])
        harness.standIn.refuseAccount('closed')
        await accountStore.refresh()
        expect(accountStore.state.kind).toBe('refused')
        await vi.waitFor(async () => expect(await keptRecords()).toEqual([]))
    })
})
