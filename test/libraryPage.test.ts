import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

// The Song Library's page (src/lib/components/music/library/LibraryPage.svelte; the interface
// study, 3.4 and 3.14), against the stand-in of the music App Service (test/musicHarness.svelte.ts):
// the view read from and written to the address, each filter and the order reaching the service
// as the Contract's input, the rows in each of their shapes, a Download, every state of the list,
// and the mini player's own buttons. The page's address is a reactive stand-in for SvelteKit's
// (test/libraryAddress.svelte.ts), which a goto changes a moment later, as a navigation does.

vi.mock('$app/navigation', async () => {
    const {goTo} = await import('./libraryAddress.svelte')
    return {goto: vi.fn(goTo), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}
})
vi.mock('$app/paths', () => ({
    resolve: (path: string, params: Record<string, string> = {}) => path.replace(/\[(\w+)=\w+\]/g, (_found, key: string) => params[key] ?? ''),
    base: '',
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
            release: () => {},
            onTeardown: () => () => {},
        }),
        timer: {setTimeout: () => 0, clearTimeout: () => {}},
        every: () => () => {},
        after: () => () => {},
    })
    return {...real, listenStore}
})

import {clearLibraryKept, startHarness, type Harness} from './musicHarness.svelte'
import {openAt, testPage, visits} from './libraryAddress.svelte'
import LibraryPage from '../src/lib/components/music/library/LibraryPage.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {listenStore} from '../src/lib/stores/ListenStore.svelte'
import {goto, replaceState} from '$app/navigation'
import {playHandedSong} from '../src/lib/stores/PlayerSongRoute'
import {downloadsUnderWay} from '../src/lib/music/library/download'
import {RecordedSong} from '../src/lib/core/Songs/RecordedSong'
import {ComposedSong} from '../src/lib/core/Songs/ComposedSong.svelte'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {APP_NAMES} from '../src/lib/music/messages'
import {LIBRARY_PAGE_DEFAULT, SONG_CATEGORIES, type LibraryQuery} from '../src/lib/music/contract'
import {instrumentsOf} from '../src/lib/components/music/library/LibraryFilters.svelte'
import {isNewSong, NEW_SONG_DAYS} from '../src/lib/music/library/newSong'
import {tInstrument} from '../src/lib/i18n/binding.svelte'
import {APP_NAME} from '../src/lib/core/legacyConfig'
import {buildComposedSong} from './builders'
import {game as currentGame} from '$game'

const GAME = currentGame.id === 'sky' ? 'sky' : 'genshin'
const OTHER = GAME === 'sky' ? 'genshin' : 'sky'
const OTHER_APP_NAME = APP_NAME === 'Sky' ? 'Genshin' : 'Sky'
const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

let harness: Harness | null = null
let mounted: ReturnType<typeof mount> | null = null
let target: HTMLDivElement

function show(component: Component) {
    mounted = mount(component, {target})
    flushSync()
}

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const rows = () => [...target.querySelectorAll('.library-row')]
const rowOf = (title: string) => {
    const found = rows().find(row => row.querySelector('.library-row-title')?.textContent?.trim() === title)
    if (found === undefined) throw new Error(`no row "${title}" in: ${text()}`)
    return found
}
const button = (name: string) => {
    const found = [...target.querySelectorAll('button')].find(candidate => text(candidate) === name)
    if (found === undefined) throw new Error(`no button "${name}" in: ${text()}`)
    return found
}
const toasts = () => logger.toasts.map(toast => toast.text)

/** A song file of this game, or of the other one, as an author published it. */
function fileOf(name: string, other = false) {
    const song = buildComposedSong().serialize()
    const data = other ? {...song.data, appName: OTHER_APP_NAME} : song.data
    return new File([encodeSongFile({...song, name, data})], 'song.json.gz', {type: 'application/gzip'})
}

interface Seed {
    readonly title: string
    readonly artist?: string
    readonly other?: boolean
    readonly reviews?: readonly (1 | 2 | 3 | 4 | 5)[]
    readonly downloads?: number
    readonly at?: number
}

/** Publishes `songs` as Ben, the first the newest; answers their IDs by title. */
async function seed(h: Harness, songs: readonly Seed[]): Promise<Record<string, string>> {
    h.standIn.addAuthor(BEN, 'ben_plays')
    // The server shows an Account's name once its check passed it.
    h.standIn.checkAccountName(BEN.id, true)
    const ids: Record<string, string> = {}
    for (const [index, song] of songs.entries()) {
        const id = await h.standIn.addSong({
            author: BEN.id,
            title: song.title,
            artist: song.artist,
            file: fileOf(song.title, song.other),
            publishedAt: song.at ?? Date.now() - index * 60_000,
        })
        for (const [at, overall] of (song.reviews ?? []).entries())
            h.standIn.addReview(id, `profile-listener-${String(at).padStart(4, '0')}`, {overall})
        if (song.downloads !== undefined) h.standIn.addDownloads(id, [], song.downloads)
        ids[song.title] = id
    }
    return ids
}

/** The input of the service's list each time it was asked, in order. */
function listCalls(h: Harness) {
    return vi.spyOn(h.standIn.service.public.songs, 'list')
}
const lastQuery = (spy: ReturnType<typeof listCalls>): LibraryQuery | undefined => spy.mock.calls.at(-1)?.[0]

beforeEach(() => {
    // jsdom has no media queries; the page asks one whether the filters start open.
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    logger.hidePill()
    localStorage.clear()
    openAt('/library')
})

afterEach(async () => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    listenStore.stop()
    target.remove()
    harness?.stop()
    harness = null
    await songService._clearAll()
    await clearLibraryKept()
    songsStore.songs.splice(0, songsStore.songs.length)
    vi.restoreAllMocks()
    vi.mocked(goto).mockClear()
    vi.mocked(replaceState).mockClear()
})

describe('the view in the address', () => {
    it('reads the address and asks the service for it with the Contract\'s input, dropping what does not fit', async () => {
        harness = await startHarness({signedIn: false})
        const list = listCalls(harness)
        openAt('/library?q=moon&sort=newest&games=all&kind=composed&kind=chart&complexity=2&complexity=9&length=over-5-min&length=forever&instrument=Lyre&category=anime&category=nope')
        show(LibraryPage)
        await vi.waitFor(() => expect(list).toHaveBeenCalled())
        expect(list.mock.calls[0][0]).toEqual({
            game: GAME,
            order: 'newest',
            limit: LIBRARY_PAGE_DEFAULT,
            otherGames: true,
            search: 'moon',
            kinds: ['composed'],
            complexity: [2],
            lengths: ['over-5-min'],
            instruments: ['Lyre'],
            categories: ['anime'],
        })
    })

    it('sends each filter and the order as soon as it changes, and keeps them in the address', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        const list = listCalls(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        expect(lastQuery(list)).toEqual({game: GAME, order: 'best', limit: LIBRARY_PAGE_DEFAULT})

        const choose = async (press: () => void, expected: Partial<LibraryQuery>) => {
            press()
            flushSync()
            await vi.waitFor(() => expect(lastQuery(list)).toMatchObject(expected))
        }
        const chip = (name: string) => {
            const found = [...target.querySelectorAll<HTMLButtonElement>('.library-filters .chip')].find(candidate => text(candidate) === name)
            if (found === undefined) throw new Error(`no chip "${name}"`)
            return found
        }
        await choose(() => target.querySelector<HTMLButtonElement>('[data-value="newest"]')?.click(), {order: 'newest'})
        button('Filters').click()
        flushSync()
        await choose(() => target.querySelector<HTMLButtonElement>('.library-filters [data-value="all"]')?.click(), {otherGames: true})
        await choose(() => chip('Composed').click(), {kinds: ['composed']})
        await choose(() => chip('Recorded').click(), {kinds: ['recorded', 'composed']})
        await choose(() => chip('Easy').click(), {complexity: [2]})
        await choose(() => chip('3–5 min').click(), {lengths: ['3-to-5-min']})
        const firstInstrument = target.querySelector<HTMLButtonElement>('.library-filters .library-filter:nth-child(5) .chip')
        const instrumentName = text(firstInstrument)
        await choose(() => firstInstrument?.click(), {instruments: [expect.any(String)]})
        await choose(() => chip('Anime').click(), {categories: ['anime']})
        expect(chip(instrumentName).getAttribute('aria-pressed')).toBe('true')

        await vi.waitFor(() => expect(testPage.url.searchParams.getAll('category')).toEqual(['anime']))
        const params = testPage.url.searchParams
        expect(params.get('sort')).toBe('newest')
        expect(params.get('games')).toBe('all')
        expect(params.getAll('kind')).toEqual(['recorded', 'composed'])
        expect(params.getAll('complexity')).toEqual(['2'])
        expect(params.getAll('length')).toEqual(['3-to-5-min'])
        expect(params.getAll('instrument')).toHaveLength(1)
        expect(params.getAll('category')).toEqual(['anime'])
        // A choice made again takes it away, and none chosen in a group means all of it.
        await choose(() => chip('Anime').click(), {order: 'newest'})
        expect(lastQuery(list)?.categories).toBeUndefined()
    })

    it('shows the chosen filters as chips that take them away, and "Clear" takes them all', async () => {
        harness = await startHarness({signedIn: false})
        const list = listCalls(harness)
        openAt('/library?q=moon&games=all&kind=composed&complexity=1&complexity=2')
        show(LibraryPage)
        await vi.waitFor(() => expect(target.querySelector('.library-chosen')).not.toBeNull())
        const chips = [...target.querySelectorAll('.library-chosen .chip')]
        expect(chips.map(chip => text(chip))).toEqual(['All games', 'Composed', 'Very easy or Easy'])
        expect(chips[2].getAttribute('aria-label')).toBe('Remove the filter: Very easy or Easy')
        ;(chips[2] as HTMLButtonElement).click()
        await vi.waitFor(() => expect(lastQuery(list)?.complexity).toBeUndefined())
        expect(lastQuery(list)).toMatchObject({otherGames: true, kinds: ['composed'], search: 'moon'})
        button('Clear').click()
        await vi.waitFor(() => expect(lastQuery(list)).toEqual({game: GAME, order: 'best', limit: LIBRARY_PAGE_DEFAULT, search: 'moon'}))
        expect(target.querySelector('.library-chosen')).toBeNull()
        await vi.waitFor(() => expect(testPage.url.search).toBe('?q=moon'))
    })

    it('searches once typing stops, or at once on Enter, and its cross clears it', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        const list = listCalls(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(2))
        const input = target.querySelector('input[type="search"]')
        if (!(input instanceof HTMLInputElement)) throw new Error('no search box')
        const calls = list.mock.calls.length
        input.value = 'moon'
        input.dispatchEvent(new Event('input', {bubbles: true}))
        flushSync()
        // Not on each key: only once the typing has stopped.
        expect(list.mock.calls.length).toBe(calls)
        expect(target.querySelector('.library-search-on')).not.toBeNull()
        await vi.waitFor(() => expect(lastQuery(list)?.search).toBe('moon'))
        await vi.waitFor(() => expect(rows().map(row => text(row.querySelector('.library-row-title')))).toEqual(['Moonlit Path']))
        await vi.waitFor(() => expect(testPage.url.searchParams.get('q')).toBe('moon'))

        input.value = 'river'
        input.dispatchEvent(new Event('input', {bubbles: true}))
        input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
        flushSync()
        await vi.waitFor(() => expect(testPage.url.searchParams.get('q')).toBe('river'))
        await vi.waitFor(() => expect(lastQuery(list)?.search).toBe('river'))

        target.querySelector<HTMLButtonElement>('[aria-label="Clear the search"]')?.click()
        flushSync()
        await vi.waitFor(() => expect(testPage.url.searchParams.get('q')).toBeNull())
        await vi.waitFor(() => expect(rows()).toHaveLength(2))
    })

    it('follows the address when it changes under it, as Back changes it', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(2))
        openAt('/library?q=river')
        flushSync()
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        expect(target.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('river')
    })
})

describe('a row', () => {
    it('shows a song of this game, with the average of its Reviews', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', artist: 'Some Artist', reviews: [5, 4, 4], downloads: 1234}])
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const row = rowOf('Moonlit Path')
        expect(text(row.querySelector('.library-row-artist'))).toBe('Some Artist')
        expect(row.querySelector('.library-row-game')).toBeNull()
        expect(row.querySelector('.library-row-title')?.getAttribute('href')).toBe(`/library/song?id=${ids['Moonlit Path']}`)
        expect(row.querySelector('.library-row-author')?.getAttribute('href')).toBe(`/library/author?id=${BEN.id}`)
        expect(text(row.querySelector('.library-row-author'))).toBe('Ben @ben_plays')
        expect(text(row.querySelector('.library-row-average'))).toMatch(/^★ 4\.3/)
        expect(text(row.querySelector('.library-row-average .tooltip'))).toBe('Average of 3 reviews')
        expect(text(row.querySelector('.library-row-downloads-words'))).toBe('1.2K downloads')
        // Where the words do not fit, the number beside the download icon, the words its name.
        expect(text(row.querySelector('.library-row-downloads-short'))).toBe('1.2K')
        expect(row.querySelector('.library-row-downloads-short')?.getAttribute('aria-hidden')).toBe('true')
        expect(row.querySelector('.complexity-mark')?.getAttribute('aria-label')).toMatch(/^Complexity: (Very easy|Easy|Medium|Hard|Very hard)$/)
        expect(row.querySelectorAll('.complexity-bar')).toHaveLength(5)
        expect(text(row.querySelector('.library-row-length'))).toMatch(/^\d+:\d\d$/)
        const download = row.querySelector('.library-row-download')
        expect(download?.getAttribute('aria-label')).toBe('Download "Moonlit Path"')
        expect(text(download)).toBe('Download')
        expect(row.querySelector('.listen-button')?.getAttribute('aria-label')).toBe('Listen to "Moonlit Path"')
    })

    it('shows another game\'s song with its game\'s mark, and no average under three Reviews', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Starfall', other: true, reviews: [5, 5], downloads: 1}])
        openAt('/library?games=all')
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const row = rowOf('Starfall')
        const mark = row.querySelector('.library-row-game')
        expect(mark?.getAttribute('aria-label')).toBe(`Made for ${APP_NAMES[OTHER]}. Converted when played or downloaded.`)
        expect(text(mark)).toContain(OTHER === 'sky' ? 'Sky' : 'Genshin')
        // "New", quietly, in the place of the star and the average; the tooltip and the name say why.
        expect(text(row.querySelector('.library-row-average'))).toBe('New Not enough reviews yet')
        expect(row.querySelector('.library-row-new')?.getAttribute('aria-label')).toBe('New. Not enough reviews yet.')
        expect(row.querySelector('.library-row-no-average')).toBeNull()
        expect(row.querySelector('.library-row-artist')).toBeNull()
        expect(text(row.querySelector('.library-row-downloads-words'))).toBe('1 download')
    })

    it('names an author with no name by their handle alone', async () => {
        harness = await startHarness({signedIn: false})
        harness.standIn.addAuthor({id: 'profile-anon-0000001', displayName: null}, 'quiet_one')
        await harness.standIn.addSong({author: 'profile-anon-0000001', title: 'Hush', file: fileOf('Hush')})
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        expect(text(rowOf('Hush').querySelector('.library-row-author'))).toBe('@quiet_one')
        expect(text(rowOf('Hush').querySelector('.library-row-downloads-words'))).toBe('0 downloads')
    })
})

describe('a Download', () => {
    it('makes the song one of the person\'s, remembering what it came from, and counts it once', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const download = rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')
        // A second press while the first is under way does nothing.
        download?.click()
        download?.click()
        await vi.waitFor(() => expect(download?.getAttribute('aria-label')).toBe('In your songs. Open "Moonlit Path" in the Player'))
        expect(text(download)).toBe('In your songs')
        const kept = (await songService.getSongs()).filter(song => song.library?.downloadedFrom?.id === ids['Moonlit Path'])
        expect(kept).toHaveLength(1)
        expect(kept[0].name).toBe('Moonlit Path')
        expect(kept[0].library).toEqual({downloadedFrom: {id: ids['Moonlit Path'], version: 1}})
        expect(kept[0].data.appName).toBe(APP_NAME)
        expect(harness.standIn.calls.filter(call => call === 'library.countDownload')).toHaveLength(1)
        expect(toasts()).toContain('"Moonlit Path" is in your songs now.')
        const listed = await harness.standIn.service.public.songs.list({game: GAME})
        expect(listed.ok && listed.value.songs[0].downloads).toBe(1)

        // The check opens the person's song in the Player, handed to that one navigation.
        download?.click()
        await vi.waitFor(() => expect(visits).toContain('/player'))
        expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {id: kept[0].id}}})
    })

    it('converts another game\'s song into this game\'s', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Starfall', other: true}])
        openAt('/library?games=all')
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        rowOf('Starfall').querySelector<HTMLButtonElement>('.library-row-download')?.click()
        await vi.waitFor(async () => expect((await songService.getSongs()).some(song => song.library?.downloadedFrom?.id === ids.Starfall)).toBe(true))
        const kept = (await songService.getSongs()).find(song => song.library?.downloadedFrom?.id === ids.Starfall)
        expect(kept?.data.appName).toBe(APP_NAME)
    })

    it('shows the check from the start for a song the person already has from it', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        await songService.addSong({...buildComposedSong().serialize(), name: 'My copy', library: {downloadedFrom: {id: ids['River Song'], version: 1}}})
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(2))
        await vi.waitFor(() => expect(text(rowOf('River Song').querySelector('.library-row-download'))).toBe('In your songs'))
        expect(text(rowOf('Moonlit Path').querySelector('.library-row-download'))).toBe('Download')
    })

    it('says why when the song is no longer there, and adds nothing', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        harness.standIn.hideSong(ids['Moonlit Path'], 'broken')
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')?.click()
        await vi.waitFor(() => expect(toasts()).toContain('This song is not in the Song Library any more.'))
        expect(await songService.getSongs()).toEqual([])
        expect(harness.standIn.calls).not.toContain('library.countDownload')
        expect(text(rowOf('Moonlit Path').querySelector('.library-row-download'))).toBe('Download')
    })
})

describe('the states of the list', () => {
    it('shows rows of the row\'s shape while the first songs load', async () => {
        harness = await startHarness({signedIn: false})
        vi.spyOn(harness.standIn.service.public.songs, 'list').mockReturnValue(new Promise(() => {}))
        show(LibraryPage)
        expect(target.querySelectorAll('.library-placeholder-row')).toHaveLength(6)
        expect(target.querySelector('.library-list')?.getAttribute('aria-busy')).toBe('true')
    })

    it('pages by 30 with "Show more", a spinner in its place while more load', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 1}, (_, index) => ({title: `Song ${String(index).padStart(2, '0')}`})))
        const real = harness.standIn.service.public.songs.list
        let release: () => void = () => {}
        const list = vi.spyOn(harness.standIn.service.public.songs, 'list').mockImplementation(async query => {
            if (query.cursor !== undefined) await new Promise<void>(resolve => { release = resolve })
            return real(query)
        })
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        button('Show more').click()
        flushSync()
        expect(target.querySelector('.library-more-loading')?.getAttribute('aria-label')).toBe('Loading more songs…')
        // A second press is not possible while the first is under way.
        expect([...target.querySelectorAll('button')].some(candidate => text(candidate) === 'Show more')).toBe(false)
        release()
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT + 1))
        expect(list).toHaveBeenCalledTimes(2)
        expect(target.querySelector('.library-more')).toBeNull()
    })

    it('says that no songs match, with "Clear filters" and "Show songs from all games"', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path', other: true}])
        openAt('/library?kind=recorded')
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('No songs match.'))
        expect(text(target.querySelector('.library-status'))).toBe('No songs match.')
        button('Show songs from all games').click()
        flushSync()
        await vi.waitFor(() => expect(testPage.url.searchParams.get('games')).toBe('all'))
        await vi.waitFor(() => expect(text()).toContain('No songs match.'))
        expect([...target.querySelectorAll('button')].some(candidate => text(candidate) === 'Show songs from all games')).toBe(false)
        button('Clear filters').click()
        await vi.waitFor(() => expect(testPage.url.search).toBe(''))
    })

    it('says that the library has no songs yet, with nothing to clear', async () => {
        harness = await startHarness({signedIn: false})
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('There are no songs in the Song Library yet.'))
        expect(target.querySelector('.library-state-buttons')).toBeNull()
    })

    it('says that it is offline, and offers the Player', async () => {
        harness = await startHarness({signedIn: false})
        harness.standIn.setOffline(true)
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('You are offline. The Song Library needs a connection. Your own songs are all on this device.'))
        button('Open the Player').click()
        await vi.waitFor(() => expect(visits).toContain('/player'))
    })

    it('says that there were too many requests, with the wait the service gave, and "Try again" asks again', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        vi.spyOn(harness.standIn.service.public.songs, 'list').mockResolvedValueOnce({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('Too many requests in a short time. Try again in 30 seconds.'))
        button('Try again').click()
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
    })

    it('says that the library did not answer, and "Try again" asks again', async () => {
        harness = await startHarness({signedIn: true})
        await seed(harness, [{title: 'Moonlit Path'}])
        harness.standIn.setOffline(true)
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('The Song Library did not answer.'))
        harness.standIn.setOffline(false)
        button('Try again').click()
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
    })

    it('uses an answer only for the view it was asked for', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        const real = harness.standIn.service.public.songs.list
        let releaseFirst: () => void = () => {}
        const list = vi.spyOn(harness.standIn.service.public.songs, 'list').mockImplementation(async query => {
            if (query.search === undefined) await new Promise<void>(resolve => { releaseFirst = resolve })
            return real(query)
        })
        show(LibraryPage)
        openAt('/library?q=river')
        flushSync()
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        // The answer for the view before comes last, and the page has moved on from it.
        const first = list.mock.results[0].value
        releaseFirst()
        await first
        flushSync()
        expect(rows().map(row => text(row.querySelector('.library-row-title')))).toEqual(['River Song'])
    })
})

type ListAnswer = Awaited<ReturnType<Harness['standIn']['service']['public']['songs']['list']>>

/** Holds every answer of the service's list until the test gives it, in whatever order it likes. */
function holdLists(h: Harness) {
    const real = h.standIn.service.public.songs.list
    const held: {query: LibraryQuery; give: (change?: (answer: ListAnswer) => ListAnswer) => Promise<void>}[] = []
    const spy = vi.spyOn(h.standIn.service.public.songs, 'list').mockImplementation(query => new Promise<ListAnswer>(resolve => {
        held.push({query, give: async (change = answer => answer) => resolve(change(await real(query)))})
    }))
    /** The promise the page was given for the `index`th request: awaited, the page has used its answer. */
    const answered = (index: number) => spy.mock.results[index]?.value
    return {held, answered}
}

const chipNamed = (name: string, within = '.library-filters') => {
    const found = [...target.querySelectorAll<HTMLButtonElement>(`${within} .chip`)].find(candidate => text(candidate) === name)
    if (found === undefined) throw new Error(`no chip "${name}" in: ${text()}`)
    return found
}
const titles = () => rows().map(row => text(row.querySelector('.library-row-title')))

describe('requests overtaken', () => {
    it('never shows an older request\'s answer, even for the same view come back to', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        const {held, answered} = holdLists(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(held).toHaveLength(1))
        openAt('/library?q=river')
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(2))
        openAt('/library')
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(3))
        await held[2].give()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path', 'River Song']))
        // The first request, for the same view, answers last, with what the library held then.
        await held[0].give(answer => answer.ok ? {...answer, value: {...answer.value, songs: answer.value.songs.slice(0, 1)}} : answer)
        await answered(0)
        await held[1].give()
        await answered(1)
        flushSync()
        expect(titles()).toEqual(['Moonlit Path', 'River Song'])
    })

    it('drops a "Show more" asked for a list that is no longer the one shown', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 1}, (_, index) => ({title: `Song ${String(index).padStart(2, '0')}`})))
        const {held, answered} = holdLists(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(held).toHaveLength(1))
        await held[0].give()
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        button('Show more').click()
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(2))
        expect(held[1].query.cursor).toBeDefined()
        // Another view, then the first one again, each read anew.
        openAt('/library?sort=newest')
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(3))
        await held[2].give()
        openAt('/library')
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(4))
        await held[3].give()
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        await held[1].give()
        await answered(1)
        flushSync()
        expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT)
        expect(button('Show more')).toBeDefined()
    })
})

describe('the address, changed quickly or from outside', () => {
    it('keeps each of several quick changes, made before the first is in the address', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        const list = listCalls(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        target.querySelector<HTMLButtonElement>('[data-value="newest"]')?.click()
        flushSync()
        button('Filters').click()
        flushSync()
        chipNamed('Composed').click()
        flushSync()
        // Neither change is in the address yet, and the second was built on the first.
        expect(testPage.url.search).toBe('')
        await vi.waitFor(() => expect(testPage.url.searchParams.getAll('kind')).toEqual(['composed']))
        expect(testPage.url.searchParams.get('sort')).toBe('newest')
        await vi.waitFor(() => expect(lastQuery(list)).toMatchObject({order: 'newest', kinds: ['composed']}))
        expect(chipNamed('Composed').getAttribute('aria-pressed')).toBe('true')
    })

    it('drops a search still waiting to run when the address changes from outside, as Back changes it', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        openAt('/library?q=moon&sort=newest')
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const input = target.querySelector('input[type="search"]')
        if (!(input instanceof HTMLInputElement)) throw new Error('no search box')
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        try {
            input.value = 'moonlit'
            input.dispatchEvent(new Event('input', {bubbles: true}))
            flushSync()
            // Back restores an address with the same search, and the typing is not the person's any more.
            openAt('/library?q=moon')
            flushSync()
            vi.advanceTimersByTime(60_000)
            flushSync()
            expect(visits).toEqual([])
            expect(input.value).toBe('moon')
        } finally {
            vi.useRealTimers()
        }
        expect(testPage.url.search).toBe('?q=moon')
    })
})

describe('a Download, once for the whole App', () => {
    it('makes no second copy of a song the person has, though the page has not read it yet', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'River Song'}])
        await songService.addSong({...buildComposedSong().serialize(), name: 'My copy', library: {downloadedFrom: {id: ids['River Song'], version: 1}}})
        // The page's own read of the person's songs is held back.
        const real = songService.getSongs.bind(songService)
        let release: () => void = () => {}
        vi.spyOn(songService, 'getSongs').mockImplementationOnce(async () => {
            await new Promise<void>(resolve => { release = resolve })
            return real()
        })
        const fetched = vi.spyOn(harness.standIn.service.public.songs, 'file')
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const download = rowOf('River Song').querySelector<HTMLButtonElement>('.library-row-download')
        expect(text(download)).toBe('Download')
        download?.click()
        await vi.waitFor(() => expect(text(download)).toBe('In your songs'))
        release()
        expect((await real()).filter(song => song.library?.downloadedFrom?.id === ids['River Song'])).toHaveLength(1)
        expect(fetched).not.toHaveBeenCalled()
        expect(harness.standIn.calls).not.toContain('library.countDownload')
    })

    it('shows a Download under way on a page left and opened again, and a press there adds no second copy', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const real = harness.standIn.service.public.songs.file
        let release: () => void = () => {}
        vi.spyOn(harness.standIn.service.public.songs, 'file').mockImplementationOnce(async input => {
            await new Promise<void>(resolve => { release = resolve })
            return real(input)
        })
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')?.click()
        await vi.waitFor(() => expect(downloadsUnderWay.has(ids['Moonlit Path'])).toBe(true))
        if (mounted !== null) unmount(mounted)
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const again = rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')
        expect(again?.getAttribute('aria-busy')).toBe('true')
        again?.click()
        release()
        await vi.waitFor(() => expect(text(again)).toBe('In your songs'))
        expect((await songService.getSongs()).filter(song => song.library?.downloadedFrom?.id === ids['Moonlit Path'])).toHaveLength(1)
        expect(harness.standIn.calls.filter(call => call === 'library.countDownload')).toHaveLength(1)
    })

    it('is a Download when the song is saved and its count then fails: the person has the song', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        vi.spyOn(harness.standIn.service.library, 'countDownload').mockRejectedValue(new Error('no answer'))
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const download = rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')
        download?.click()
        await vi.waitFor(() => expect(toasts()).toContain('"Moonlit Path" is in your songs now.'))
        expect(toasts()).not.toContain('"Moonlit Path" could not be read as a song.')
        await vi.waitFor(() => expect(text(download)).toBe('In your songs'))
    })

    it('looks at the check again before opening the Player: a song deleted since is to Download again', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'River Song'}])
        const copy = await songService.addSong({...buildComposedSong().serialize(), name: 'My copy', library: {downloadedFrom: {id: ids['River Song'], version: 1}}})
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const download = rowOf('River Song').querySelector<HTMLButtonElement>('.library-row-download')
        await vi.waitFor(() => expect(text(download)).toBe('In your songs'))
        // Deleted where the page does not see it, as another tab or a sync deletes it.
        await songService.removeSong(copy)
        download?.click()
        await vi.waitFor(() => expect(text(download)).toBe('Download'))
        expect(goto).not.toHaveBeenCalled()
    })
})

describe('a song handed to the Player', () => {
    it('plays once the Player is ready, and is taken off the history entry so that Back and Forward do not hand it again', async () => {
        harness = await startHarness({signedIn: false})
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Mine'})
        testPage.state = {handedSong: {id}}
        const handed = testPage.state.handedSong
        if (handed === undefined) throw new Error('no song handed over')
        let go: () => void = () => {}
        const ready = new Promise<void>(resolve => { go = resolve })
        const played: string[] = []
        const playing = playHandedSong(handed, {ready, untouched: () => true, play: song => played.push(song.name)})
        expect(replaceState).toHaveBeenCalledWith('', {})
        go()
        expect(await playing).toBe(true)
        expect(played).toEqual(['Mine'])
    })

    it('plays nothing once the person began anything in the Player, or when the song is gone', async () => {
        harness = await startHarness({signedIn: false})
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Mine'})
        const played: (RecordedSong | ComposedSong)[] = []
        let touched = false
        let go: () => void = () => {}
        const ready = new Promise<void>(resolve => { go = resolve })
        const playing = playHandedSong({id}, {ready, untouched: () => !touched, play: song => played.push(song)})
        // A slow start: the person pressed a key before the instrument was in.
        touched = true
        go()
        expect(await playing).toBe(false)
        await songService.removeSong(id)
        expect(await playHandedSong({id}, {ready: Promise.resolve(), untouched: () => true, play: song => played.push(song)})).toBe(false)
        expect(played).toEqual([])
    })
})

describe('when a request fails', () => {
    it('ends a request that throws as "did not answer", with "Try again"', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        vi.spyOn(harness.standIn.service.public.songs, 'list').mockRejectedValueOnce(new Error('broken'))
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('The Song Library did not answer.'))
        expect(target.querySelector('.library-placeholder-row')).toBeNull()
        expect(target.querySelector('.library-list')?.getAttribute('aria-busy')).toBe('false')
        button('Try again').click()
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
    })

    it('ends a "Show more" that throws with its button back, the focus on it, and says so', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 1}, (_, index) => ({title: `Song ${String(index).padStart(2, '0')}`})))
        const real = harness.standIn.service.public.songs.list
        vi.spyOn(harness.standIn.service.public.songs, 'list').mockImplementation(async query => {
            if (query.cursor !== undefined) throw new Error('broken')
            return real(query)
        })
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        button('Show more').click()
        await vi.waitFor(() => expect(toasts()).toContain('There was no answer. Check your connection and try again.'))
        await vi.waitFor(() => expect(document.activeElement).toBe(button('Show more')))
        expect(target.querySelector('.library-more-loading')).toBeNull()
    })

    it('asks again once back online, whatever the list showed', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        harness.standIn.setOffline(true)
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('The Song Library did not answer.'))
        harness.standIn.setOffline(false)
        window.dispatchEvent(new Event('online'))
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
    })
})

describe('for the keyboard and screen readers', () => {
    it('says in one status that stays how many songs are shown, and gives the focus to the first song "Show more" added', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 1}, (_, index) => ({title: `Song ${String(index).padStart(2, '0')}`})))
        show(LibraryPage)
        const status = target.querySelector('.library-status')
        expect(status?.getAttribute('role')).toBe('status')
        await vi.waitFor(() => expect(text(status)).toBe('Songs shown: 30'))
        button('Show more').click()
        await vi.waitFor(() => expect(text(target.querySelector('.library-status'))).toBe('Songs shown: 31'))
        expect(target.querySelector('.library-status')).toBe(status)
        const added = rows().at(-1)
        await vi.waitFor(() => expect(document.activeElement).toBe(added?.querySelector('.library-row-title')))
    })

    it('gives the focus to the next chip when one is taken away, and to Filters when none is left', async () => {
        harness = await startHarness({signedIn: false})
        openAt('/library?games=all&kind=composed&complexity=1')
        show(LibraryPage)
        await vi.waitFor(() => expect(target.querySelectorAll('.library-chosen .chip')).toHaveLength(3))
        const filters = target.querySelector<HTMLButtonElement>('.library-filters-button')
        // Named by its word in every width: a narrow window hides the word from sight only.
        expect(text(filters?.querySelector('.library-filters-word') ?? null)).toBe('Filters')
        chipNamed('Composed', '.library-chosen').click()
        await vi.waitFor(() => expect(document.activeElement).toBe(chipNamed('Very easy', '.library-chosen')))
        chipNamed('Very easy', '.library-chosen').click()
        await vi.waitFor(() => expect(document.activeElement).toBe(chipNamed('All games', '.library-chosen')))
        openAt('/library?games=all&kind=composed')
        flushSync()
        await vi.waitFor(() => expect(target.querySelectorAll('.library-chosen .chip')).toHaveLength(2))
        button('Clear').click()
        await vi.waitFor(() => expect(document.activeElement).toBe(filters))
        await vi.waitFor(() => expect(target.querySelector('.library-chosen')).toBeNull())
        expect(text(target.querySelector('.library-status'))).toBe('There are no songs in the Song Library yet.')
    })
})

describe('the mini player on the page', () => {
    it('holds the song listened to, its title and author a link to its page, and Download', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.listen-button')?.click()
        await vi.waitFor(() => expect(target.querySelector('.mini-player')).not.toBeNull())
        // No separate "Open": the title and the author are the link, with the word that says so.
        expect(target.querySelector('.mini-player a.library-mini-button')).toBeNull()
        const open = target.querySelector('.mini-player a.mini-player-song-link')
        expect(open?.getAttribute('href')).toBe(`/library/song?id=${ids['Moonlit Path']}`)
        expect(text(open)).toBe('Moonlit Path Ben · Open song')
        const download = target.querySelector<HTMLButtonElement>('.mini-player button.library-mini-button')
        expect(download?.getAttribute('aria-label')).toBe('Download "Moonlit Path"')
        download?.click()
        await vi.waitFor(() => expect(download?.getAttribute('aria-label')).toBe('In your songs. Open "Moonlit Path" in the Player'))
        expect(text(rowOf('Moonlit Path').querySelector('.library-row-download'))).toBe('In your songs')
        expect(harness.standIn.calls.filter(call => call === 'library.countDownload')).toHaveLength(1)
    })
})


describe('the filters\' tray', () => {
    it('starts folded in every window, a wide one too, and asks no media query whether to open', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        const asked = vi.fn((query: string) => Object.assign(new EventTarget(), {matches: true, media: query, onchange: null, addListener: () => {}, removeListener: () => {}}))
        window.matchMedia = asked
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        expect(target.querySelector('.library-filters')).toBeNull()
        expect(target.querySelector('.library-filters-button')?.getAttribute('aria-expanded')).toBe('false')
        expect(asked).not.toHaveBeenCalled()
    })

    it('opens with the game and the kind first, each other group a line of chips, and says how many songs match', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(2))
        button('Filters').click()
        flushSync()
        const tray = target.querySelector('.library-filters')
        expect(target.querySelector('.library-filters-button')?.getAttribute('aria-expanded')).toBe('true')
        expect([...(tray?.querySelectorAll('.library-filter-name') ?? [])].map(name => text(name))).toEqual(['Game', 'Kind', 'Complexity', 'Length', 'Instruments', 'Categories'])
        expect(tray?.querySelectorAll('.library-filter-short')).toHaveLength(2)
        // The service answers no total: the songs it has listed, all of them here.
        expect(text(tray?.querySelector('.library-tray-matching') ?? null)).toBe('Songs that match: 2')
        // Nothing chosen: no "Clear filters" yet, and "Done" on the right.
        expect(tray?.querySelector('.library-tray-buttons .library-clear')).toBeNull()
        expect(text(tray?.querySelector('.library-tray-buttons') ?? null)).toBe('Done')
    })

    it('takes a chip chosen, counts the songs again, and "Done" folds it with the choice kept', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        const list = listCalls(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        button('Filters').click()
        flushSync()
        chipNamed('Anime').click()
        await vi.waitFor(() => expect(lastQuery(list)?.categories).toEqual(['anime']))
        expect(chipNamed('Anime').getAttribute('aria-pressed')).toBe('true')
        await vi.waitFor(() => expect(text(target.querySelector('.library-tray-matching'))).toBe('No songs match.'))
        expect(text(target.querySelector('.library-tray-buttons'))).toBe('Clear filters Done')
        button('Done').click()
        flushSync()
        expect(target.querySelector('.library-filters')).toBeNull()
        expect(document.activeElement).toBe(target.querySelector('.library-filters-button'))
        // Folded, the choice shows as its chip.
        expect(text(target.querySelector('.library-chosen'))).toContain('Anime')
        expect(testPage.url.searchParams.getAll('category')).toEqual(['anime'])
    })

    it('says "or more" while the library has more of the songs that match', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 1}, (_, index) => ({title: `Song ${String(index).padStart(2, '0')}`})))
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        button('Filters').click()
        flushSync()
        expect(text(target.querySelector('.library-tray-matching'))).toBe(`Songs that match: ${LIBRARY_PAGE_DEFAULT} or more`)
        button('Show more').click()
        await vi.waitFor(() => expect(text(target.querySelector('.library-tray-matching'))).toBe(`Songs that match: ${LIBRARY_PAGE_DEFAULT + 1}`))
    })
})

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The selectors that hide something in a narrow row: the rules with `display: none` inside the
 * row's container query, as the component's injected styles hold them.
 */
function hiddenInNarrowRows(): string[] {
    const css = [...document.querySelectorAll('style')].map(style => style.textContent ?? '').join('\n')
    const start = css.indexOf('@container library-row')
    if (start < 0) throw new Error('no container query for the row')
    let depth = 0
    let end = css.indexOf('{', start)
    const open = end
    for (; end < css.length; end++) {
        if (css[end] === '{') depth++
        else if (css[end] === '}' && --depth === 0) break
    }
    const inside = css.slice(open + 1, end)
    return [...inside.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(rule => /display:\s*none/.test(rule[2]))
        .flatMap(rule => rule[1].split(',').map(selector => selector.trim()))
}

describe('"New" in a row', () => {
    it('is decided in one place: too few Reviews, and published in the last thirty days', () => {
        const now = Date.UTC(2026, 11, 2)
        const song = (count: number, daysAgo: number) => ({reviews: {count, overall: null, accuracy: null, playability: null}, publishedAt: new Date(now - daysAgo * DAY_MS)})
        expect(NEW_SONG_DAYS).toBe(30)
        expect(isNewSong(song(0, 0), now)).toBe(true)
        expect(isNewSong(song(2, 29.9), now)).toBe(true)
        expect(isNewSong(song(2, 30), now)).toBe(false)
        expect(isNewSong(song(3, 0), now)).toBe(false)
    })

    it('shows for a new song with too few Reviews, at every size, named with both things', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Fresh Tune', reviews: [5]}])
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const badge = rowOf('Fresh Tune').querySelector('.library-row-new')
        expect(badge?.getAttribute('aria-label')).toBe('New. Not enough reviews yet.')
        expect(text(badge)).toContain('New')
        // A narrow row (a phone held upright) hides some of the facts: never "New".
        const hidden = hiddenInNarrowRows()
        expect(hidden.length).toBeGreaterThan(0)
        for (const selector of hidden) expect(badge?.matches(selector)).toBe(false)
    })

    it('shows nothing for an older song with too few Reviews', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Old Tune', reviews: [5, 4], at: Date.now() - (NEW_SONG_DAYS + 1) * DAY_MS}])
        show(LibraryPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const row = rowOf('Old Tune')
        expect(row.querySelector('.library-row-new')).toBeNull()
        expect(text(row)).not.toContain('New')
        expect(text(row)).not.toContain('★')
        const place = row.querySelector('.library-row-no-average')
        expect(text(place)).toBe('')
        expect(place?.getAttribute('aria-hidden')).toBe('true')
    })
})

describe('the tray\'s foot, and what is chosen in the tray', () => {
    it('says while the songs load that it looks for them, and with no answer that the count is not known', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        const songs = harness.standIn.service.public.songs
        const real = songs.list.bind(songs)
        let release = () => {}
        const waiting = new Promise<void>(resolve => { release = resolve })
        vi.spyOn(songs, 'list').mockImplementation(async query => {
            await waiting
            return real(query)
        })
        show(LibraryPage)
        button('Filters').click()
        flushSync()
        expect(text(target.querySelector('.library-tray-matching'))).toBe('Looking for songs that match…')
        release()
        await vi.waitFor(() => expect(text(target.querySelector('.library-tray-matching'))).toBe('Songs that match: 1'))
        closeAndStop()
        // Nothing seen earlier is kept to show in the place of an answer.
        await clearLibraryKept()

        harness = await startHarness({signedIn: false})
        harness.standIn.setOffline(true)
        show(LibraryPage)
        button('Filters').click()
        flushSync()
        await vi.waitFor(() => expect(text(target.querySelector('.library-state'))).toContain('The Song Library did not answer.'))
        expect(text(target.querySelector('.library-tray-matching'))).toBe('How many songs match is not known right now.')
    })

    it('keeps every instrument chosen in the tray to take off: the other game\'s with this game\'s songs, and one neither game has', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        const own = instrumentsOf(GAME)
        const otherOnly = instrumentsOf(OTHER).find(name => !own.includes(name))
        if (otherOnly === undefined) throw new Error('the other game has no instrument of its own')
        openAt(`/library?instrument=${encodeURIComponent(otherOnly)}&instrument=Kazoo`)
        show(LibraryPage)
        await vi.waitFor(() => expect(text(target.querySelector('.library-state'))).toContain('No songs match.'))
        target.querySelector<HTMLButtonElement>('.library-filters-button')?.click()
        flushSync()
        const chosen = [...target.querySelectorAll('.library-filters .chip[aria-pressed="true"]')].map(chip => text(chip))
        expect(chosen).toEqual([tInstrument(otherOnly), 'Kazoo'])
        chipNamed(tInstrument(otherOnly)).click()
        await vi.waitFor(() => expect(testPage.url.searchParams.getAll('instrument')).toEqual(['Kazoo']))
        flushSync()
        // Taken off, the other game's instrument is offered no more while this game's songs show.
        expect([...target.querySelectorAll('.library-filters .chip')].map(chip => text(chip))).not.toContain(tInstrument(otherOnly))
        chipNamed('Kazoo').click()
        await vi.waitFor(() => expect(testPage.url.searchParams.getAll('instrument')).toEqual([]))
    })

    it('opens with the first chip chosen of each line in view, the focus where it was, its focus ring inside the chip', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        const last = SONG_CATEGORIES[SONG_CATEGORIES.length - 1]
        openAt(`/library?category=${last}`)
        show(LibraryPage)
        await vi.waitFor(() => expect(text(target.querySelector('.library-state'))).toContain('No songs match.'))
        // Each line 200 px wide, its chips 100 px each, running on past it as on a phone held sideways.
        vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(2000)
        vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(200)
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            if (this.classList.contains('library-chips')) return new DOMRect(0, 0, 200, 30)
            const line = this.parentElement
            const index = line === null ? 0 : [...line.children].indexOf(this)
            return new DOMRect(index * 100 - (line?.scrollLeft ?? 0), 0, 100, 30)
        })
        const filters = target.querySelector<HTMLButtonElement>('.library-filters-button')
        filters?.focus()
        filters?.click()
        flushSync()
        const lines = [...target.querySelectorAll<HTMLElement>('.library-filters .library-chips')]
        const categories = lines.find(line => line.querySelector('.chip-on') !== null)
        if (categories === undefined) throw new Error('no line with a chip chosen')
        // The chip chosen, the line's last, comes to the middle of the line.
        await vi.waitFor(() => expect(categories.scrollLeft).toBe((SONG_CATEGORIES.length - 1) * 100 - 50))
        for (const line of lines) if (line !== categories) expect(line.scrollLeft).toBe(0)
        expect(document.activeElement).toBe(filters)
        const css = [...document.querySelectorAll('style')].map(style => style.textContent ?? '').join('\n')
        expect(css).toMatch(/\.library-chips[^{}]*\.chip:focus-visible\s*\{[^}]*outline-offset:\s*-2px/)
    })
})

describe('the states of the list, with their icons', () => {
    it('marks "none found" with the search icon, no connection with the orange edge and no answer with the red', async () => {
        harness = await startHarness({signedIn: false})
        openAt('/library?q=nothing')
        show(LibraryPage)
        await vi.waitFor(() => expect(text(target.querySelector('.library-state'))).toContain('No songs match.'))
        expect(target.querySelector('.library-state .library-state-icon')?.getAttribute('aria-hidden')).toBe('true')
        expect(target.querySelector('.library-state')?.classList.contains('library-state-offline')).toBe(false)
        closeAndStop()

        harness = await startHarness({signedIn: false})
        harness.standIn.setOffline(true)
        show(LibraryPage)
        await vi.waitFor(() => expect(text(target.querySelector('.library-state'))).toContain('The Song Library did not answer.'))
        expect(target.querySelector('.library-state')?.classList.contains('library-state-failed')).toBe(true)
        expect(target.querySelector('.library-state .library-state-icon')).not.toBeNull()
        closeAndStop()

        harness = await startHarness({signedIn: false})
        harness.standIn.setOffline(true)
        Object.defineProperty(navigator, 'onLine', {value: false, configurable: true})
        try {
            show(LibraryPage)
            await vi.waitFor(() => expect(text(target.querySelector('.library-state'))).toContain('You are offline.'))
            expect(target.querySelector('.library-state')?.classList.contains('library-state-offline')).toBe(true)
        } finally {
            Object.defineProperty(navigator, 'onLine', {value: true, configurable: true})
        }
    })
})

/** Unmounts the page and stops its service, for a second start in the same test. */
function closeAndStop() {
    if (mounted !== null) unmount(mounted)
    mounted = null
    harness?.stop()
    harness = null
}
