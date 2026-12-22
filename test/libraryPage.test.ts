import {flushSync, mount, unmount, type Component} from 'svelte'
import {rememberedOf} from './remembered'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The Song Library's page (src/lib/components/music/library/LibraryPage.svelte; the interface
// study, 3.4 and 3.14; its look, HANDOFF.md 8.1), against the stand-in of the music App Service
// (test/musicHarness.svelte.ts): the view read from and written to the address, each filter and the
// order reaching the service as the Contract's input, the default view's two sections and the one
// list of results that takes their place, the song cards in each of their shapes, a Download, every
// state of the list, the filters' dropdown, and the mini player's own buttons. The page's address is a reactive stand-in for SvelteKit's
// (test/libraryAddress.svelte.ts), which a goto changes a moment later, as a navigation does.

vi.mock('$app/navigation', async () => {
    const {goTo} = await import('./libraryAddress.svelte')
    return {goto: vi.fn(goTo), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}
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

import {listenToLibrary} from '../src/lib/sync/hooks'
import {ANA, clearLibraryKept, startHarness, type Harness} from './musicHarness.svelte'
import {openAt, testPage, visits} from './libraryAddress.svelte'
import LibraryPage from '../src/lib/components/music/library/LibraryPage.svelte'
import LibraryListenBar from '../src/lib/components/music/library/LibraryListenBar.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {listenStore} from '../src/lib/stores/ListenStore.svelte'
import {goto} from '$app/navigation'
import {playHandedSong} from '../src/lib/stores/PlayerSongRoute'
import {downloadPublishedSong, downloadsUnderWay} from '../src/lib/music/library/download'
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
import {readerPasses} from '../src/lib/music/library/readerPass'
import {music} from '../src/lib/music/switch.svelte'
import {game as currentGame} from '$game'
import {RIGHTS} from './rights'

const GAME = currentGame.id === 'sky' ? 'sky' : 'genshin'
const OTHER = GAME === 'sky' ? 'genshin' : 'sky'
const OTHER_APP_NAME = APP_NAME === 'Sky' ? 'Genshin' : 'Sky'
const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

let harness: Harness | null = null
let mounted: ReturnType<typeof mount> | null = null
/** Mounted beside the page, as the library layout's mini player is. */
let beside: ReturnType<typeof mount>[] = []
let target: HTMLDivElement

function show(component: Component) {
    mounted = mount(component, {target})
    flushSync()
}

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const cards = () => [...target.querySelectorAll('.song-card')]
const cardOf = (title: string) => {
    const found = cards().find(card => card.querySelector('.song-card-title')?.textContent?.trim() === title)
    if (found === undefined) throw new Error(`no card "${title}" in: ${text()}`)
    return found
}
/** The headings of the list's sections, each with the titles of the songs in the list it labels. */
const sections = () => [...target.querySelectorAll('.library-list h2')].map(heading => ({
    heading: text(heading),
    titles: [...target.querySelectorAll(`ul[aria-labelledby="${heading.id}"] .song-card-title`)].map(title => text(title)),
}))
const button = (name: string) => {
    const found = [...target.querySelectorAll('button')].find(candidate => text(candidate) === name)
    if (found === undefined) throw new Error(`no button "${name}" in: ${text()}`)
    return found
}
/** Presses `found` as a pointer or a key does, the focus on it first (jsdom's click does not move it). */
function press(found: HTMLElement) {
    found.focus()
    found.click()
    flushSync()
}
const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))

/** A song file of this game, or of the other one, as an author published it. */
function fileOf(name: string, other = false) {
    const song = buildComposedSong().serialize()
    const otherInstrument = OTHER_APP_NAME === 'Sky' ? 'Piano' : 'Lyre'
    const data = other ? {...song.data, appName: OTHER_APP_NAME} : song.data
    const tracks = other
        ? song.tracks.map(track => ({...track, instrument: {...track.instrument, name: otherInstrument}}))
        : song.tracks
    return new File([encodeSongFile({...song, name, data, tracks})], 'song.json.gz', {type: 'application/gzip'})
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
    for (const one of beside) unmount(one)
    beside = []
    listenStore.stop()
    target.remove()
    harness?.stop()
    harness = null
    await songService._clearAll()
    await clearLibraryKept()
    songsStore.songs.splice(0, songsStore.songs.length)
    vi.restoreAllMocks()
    vi.mocked(goto).mockClear()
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
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        // The default view's two sections: the best songs, and the newest.
        expect(list.mock.calls.map(([query]) => query)).toEqual([
            {game: GAME, order: 'best', limit: LIBRARY_PAGE_DEFAULT},
            {game: GAME, order: 'newest', limit: LIBRARY_PAGE_DEFAULT},
        ])

        const choose = async (press: () => void, expected: Partial<LibraryQuery>) => {
            const before = list.mock.calls.length
            press()
            flushSync()
            await vi.waitFor(() => expect(list.mock.calls.slice(before).at(-1)?.[0]).toMatchObject(expected))
        }
        const chip = (name: string) => {
            const found = [...target.querySelectorAll<HTMLButtonElement>('.library-filters .chip')].find(candidate => text(candidate) === name)
            if (found === undefined) throw new Error(`no chip "${name}"`)
            return found
        }
        // The order is in the filters' panel, first.
        button('Filters').click()
        flushSync()
        await choose(() => target.querySelector<HTMLButtonElement>('.library-filters [data-value="newest"]')?.click(), {order: 'newest'})
        await choose(() => target.querySelector<HTMLButtonElement>('.library-filters [data-value="all"]')?.click(), {otherGames: true})
        await choose(() => chip('Composed').click(), {kinds: ['composed']})
        await choose(() => chip('Recorded').click(), {kinds: ['recorded', 'composed']})
        await choose(() => chip('Playable').click(), {fitsOneKeyboard: true})
        expect(chip('Playable').getAttribute('aria-pressed')).toBe('true')
        await choose(() => chip('Easy').click(), {complexity: [2]})
        await choose(() => chip('3–5 min').click(), {lengths: ['3-to-5-min']})
        const instruments = [...target.querySelectorAll('.library-filters .library-filter')].find(group => text(group.querySelector('.library-filter-name')) === 'Instruments')
        const firstInstrument = instruments?.querySelector<HTMLButtonElement>('.chip') ?? null
        const instrumentName = text(firstInstrument)
        await choose(() => firstInstrument?.click(), {instruments: [expect.any(String)]})
        await choose(() => chip('Anime').click(), {categories: ['anime']})
        expect(chip(instrumentName).getAttribute('aria-pressed')).toBe('true')

        await vi.waitFor(() => expect(testPage.url.searchParams.getAll('category')).toEqual(['anime']))
        const params = testPage.url.searchParams
        expect(params.get('sort')).toBe('newest')
        expect(params.get('games')).toBe('all')
        expect(params.getAll('kind')).toEqual(['recorded', 'composed'])
        expect(params.get('playable')).toBe('1')
        expect(params.getAll('complexity')).toEqual(['2'])
        expect(params.getAll('length')).toEqual(['3-to-5-min'])
        expect(params.getAll('instrument')).toHaveLength(1)
        expect(params.getAll('category')).toEqual(['anime'])
        // A choice made again takes it away, and none chosen in a group means all of it.
        await choose(() => chip('Anime').click(), {order: 'newest'})
        expect(lastQuery(list)?.categories).toBeUndefined()
        await choose(() => chip('Playable').click(), {order: 'newest'})
        expect(lastQuery(list)?.fitsOneKeyboard).toBeUndefined()
    })

    it('shows the chosen filters as chips that take them away, and "Clear" takes them all', async () => {
        harness = await startHarness({signedIn: false})
        const list = listCalls(harness)
        openAt('/library?q=moon&games=all&kind=composed&playable=1&complexity=1&complexity=2')
        show(LibraryPage)
        await vi.waitFor(() => expect(target.querySelector('.library-chosen')).not.toBeNull())
        const chips = [...target.querySelectorAll('.library-chosen .chip')]
        expect(chips.map(chip => text(chip))).toEqual(['All games', 'Composed', 'Playable on one instrument', 'Very easy or Easy'])
        expect(chips[3].getAttribute('aria-label')).toBe('Remove filter Very easy or Easy')
        ;(chips[3] as HTMLButtonElement).click()
        await vi.waitFor(() => expect(lastQuery(list)?.complexity).toBeUndefined())
        expect(lastQuery(list)).toMatchObject({otherGames: true, kinds: ['composed'], fitsOneKeyboard: true, search: 'moon'})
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
        await vi.waitFor(() => expect(cards()).toHaveLength(2))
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
        await vi.waitFor(() => expect(cards().map(card => text(card.querySelector('.song-card-title')))).toEqual(['Moonlit Path']))
        await vi.waitFor(() => expect(testPage.url.searchParams.get('q')).toBe('moon'))

        input.value = 'river'
        input.dispatchEvent(new Event('input', {bubbles: true}))
        input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
        flushSync()
        await vi.waitFor(() => expect(testPage.url.searchParams.get('q')).toBe('river'))
        await vi.waitFor(() => expect(lastQuery(list)?.search).toBe('river'))

        target.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')?.click()
        flushSync()
        await vi.waitFor(() => expect(testPage.url.searchParams.get('q')).toBeNull())
        await vi.waitFor(() => expect(cards()).toHaveLength(2))
    })

    it('opens an author\'s page on Enter when the search is one @handle alone, and else searches their songs', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        const list = listCalls(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(2))
        const input = target.querySelector('input[type="search"]')
        if (!(input instanceof HTMLInputElement)) throw new Error('no search box')
        const enter = (typed: string) => {
            input.value = typed
            input.dispatchEvent(new Event('input', {bubbles: true}))
            input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
            flushSync()
        }
        const authorPages = () => vi.mocked(goto).mock.calls.map(([to]) => String(to)).filter(to => to.includes('/author/'))

        // With other words, the author's songs that have them: no page opened.
        enter('@ben_plays river')
        await vi.waitFor(() => expect(lastQuery(list)?.search).toBe('@ben_plays river'))
        await vi.waitFor(() => expect(cards().map(card => text(card.querySelector('.song-card-title')))).toEqual(['River Song']))
        expect(authorPages()).toEqual([])

        // A handle nobody has: the search stays, finding nothing.
        enter('@nobody_here')
        await vi.waitFor(() => expect(testPage.url.searchParams.get('q')).toBe('@nobody_here'))
        await vi.waitFor(() => expect(cards()).toHaveLength(0))
        expect(authorPages()).toEqual([])

        enter('@Ben_Plays')
        await vi.waitFor(() => expect(authorPages()).toEqual([`/library/author/${BEN.id}/ben-plays`]))
    })

    it('follows the address when it changes under it, as Back changes it', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(2))
        openAt('/library?q=river')
        flushSync()
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        expect(target.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('river')
    })
})

describe('a song card', () => {
    it('shows a song of this game, with the average of its Reviews', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', artist: 'Some Artist', reviews: [5, 4, 4], downloads: 1234}])
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const card = cardOf('Moonlit Path')
        // The card names the author and the instruments; the original artist is on the song's page.
        expect(text(card)).not.toContain('Some Artist')
        expect(card.querySelector('.song-card-game')).toBeNull()
        expect(card.querySelector('.song-card-title')?.getAttribute('href')).toBe(`/library/song/${ids['Moonlit Path']}/moonlit-path`)
        // The name the author's profile gives, never with the handle beside it.
        expect(text(card.querySelector('.song-card-author'))).toBe('Ben')
        const average = card.querySelector('.song-card-average')
        expect(average?.getAttribute('aria-label')).toBe('★ 4.3. Average of 3 reviews')
        expect(text(average?.querySelector('.tooltip') ?? null)).toBe('Average of 3 reviews')
        // The number beside the download icon, short; the words, for a screen reader, its name.
        const downloads = card.querySelector('.song-card-downloads')
        expect(text(downloads?.querySelector('.song-card-hidden') ?? null)).toBe('1.2K downloads')
        expect(text(downloads?.querySelector('[aria-hidden="true"]') ?? null)).toBe('1.2K')
        const length = card.querySelector('.song-card-length')
        expect(text(length?.querySelector('.song-card-hidden') ?? null)).toMatch(/^Length: \d+:\d\d$/)
        expect(text(length?.querySelector('[aria-hidden="true"]') ?? null)).toMatch(/^\d+:\d\d$/)
        expect(card.querySelector('.complexity-mark')?.getAttribute('aria-label')).toMatch(/^Complexity: (Very easy|Easy|Medium|Hard|Very hard)$/)
        expect(card.querySelectorAll('.complexity-diamond')).toHaveLength(5)
        expect(text(card.querySelector('.complexity-word'))).toMatch(/^(Very easy|Easy|Medium|Hard|Very hard)$/)
        const download = card.querySelector('.song-card-download')
        expect(download?.getAttribute('aria-label')).toBe('Download "Moonlit Path"')
        expect(text(download)).toBe('Download')
        expect(card.querySelector('.listen-button')?.getAttribute('aria-label')).toBe('Listen to "Moonlit Path"')
        expect(card.querySelector('.song-card-new')).toBeNull()
    })

    it('shows another game\'s song with its game\'s mark, and "New" in the place of an average under three Reviews', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Starfall', other: true, reviews: [5, 5], downloads: 1}])
        openAt('/library?games=all')
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const card = cardOf('Starfall')
        const mark = card.querySelector('.song-card-game')
        expect(mark?.getAttribute('aria-label')).toBe(`Made for ${APP_NAMES[OTHER]}. The app converts it when you play or download it.`)
        expect(text(mark)).toContain(OTHER === 'sky' ? 'Sky' : 'Genshin')
        // "New" on the card's corner, and no star or average in the strip; its name says why.
        const badge = card.querySelector('.song-card-new')
        expect(badge?.getAttribute('aria-label')).toBe('New. Not enough reviews yet.')
        expect(text(badge)).toBe('New')
        expect(card.querySelector('.song-card-average')).toBeNull()
        expect(text(card.querySelector('.song-card-downloads .song-card-hidden'))).toBe('1 download')
    })

    it('names an author with no name by their handle alone', async () => {
        harness = await startHarness({signedIn: false})
        harness.standIn.addAuthor({id: 'profile-anon-0000001', displayName: null}, 'quiet_one')
        await harness.standIn.addSong({author: 'profile-anon-0000001', title: 'Hush', file: fileOf('Hush')})
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        expect(text(cardOf('Hush').querySelector('.song-card-author'))).toBe('@quiet_one')
        expect(text(cardOf('Hush').querySelector('.song-card-downloads .song-card-hidden'))).toBe('0 downloads')
    })
})

describe('a Download', () => {
    it('by its author, signed in, is their song back: it remembers being published as it, and where it came from', async () => {
        harness = await startHarness()
        const id = await harness.standIn.addSong({author: ANA.id, title: 'My Own Tune', file: fileOf('My Own Tune')})
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        cardOf('My Own Tune').querySelector<HTMLButtonElement>('.song-card-download')?.click()
        await vi.waitFor(async () => expect((await songService.getSongs()).filter(song => song.name === 'My Own Tune')).toHaveLength(1))
        const [kept] = (await songService.getSongs()).filter(song => song.name === 'My Own Tune')
        expect(rememberedOf(kept.library)).toEqual({downloadedFrom: {id, version: 1}, publishedAs: {id}})
    })

    it('by its author, of the other game, is a Download as any: published, it is a new song crediting it', async () => {
        harness = await startHarness()
        const id = await harness.standIn.addSong({author: ANA.id, title: 'Ported Tune', file: fileOf('Ported Tune', true)})
        const listed = await harness.standIn.service.public.songs.list({game: OTHER})
        const song = listed.ok ? listed.value.songs.find(one => one.id === id) : undefined
        if (song === undefined) throw new Error('not listed')
        expect((await downloadPublishedSong(harness.standIn.service, song)).ok).toBe(true)
        const [kept] = (await songService.getSongs()).filter(one => one.name === 'Ported Tune')
        expect(rememberedOf(kept.library)).toEqual({downloadedFrom: {id, version: 1}})
    })

    it('by its author, of a newer version, is made once: pressed again, it is the copy they have', async () => {
        harness = await startHarness()
        const id = await harness.standIn.addSong({author: ANA.id, title: 'My Own Tune', file: fileOf('My Own Tune')})
        // A Download from before a Download of one's own remembered being published as it.
        await songService.addSong({...buildComposedSong().serialize(), name: 'My Own Tune', library: {downloadedFrom: {id, version: 1}}})
        // Published again from another device, long enough for the library to take it.
        const longer = buildComposedSong()
        for (let column = 0; column < 24; column++) longer.columns[column] = longer.columns[0].clone()
        const file = new File([encodeSongFile({...longer.serialize(), name: 'My Own Tune'})], 'song.json.gz', {type: 'application/gzip'})
        const again = await harness.standIn.service.library.publishAgain({rights: RIGHTS, id, title: 'My Own Tune', categories: [], file})
        expect(again.ok ? 'ok' : again.error.code).toBe('ok')
        const listed = await harness.standIn.service.public.songs.list({game: GAME})
        const song = listed.ok ? listed.value.songs.find(one => one.id === id) : undefined
        if (song === undefined) throw new Error('not listed')
        expect(song.version).toBe(2)
        const first = await downloadPublishedSong(harness.standIn.service, song, {reuse: 'this-version'})
        const second = await downloadPublishedSong(harness.standIn.service, song, {reuse: 'this-version'})
        expect(first.ok && first.already).toBe(false)
        expect(second.ok && second.already).toBe(true)
        const copies = (await songService.getSongs()).filter(one => one.name === 'My Own Tune')
        expect(copies.map(one => rememberedOf(one.library))).toEqual([
            {downloadedFrom: {id, version: 1}},
            {downloadedFrom: {id, version: 2}, publishedAs: {id}},
        ])
    })

    it('makes the song one of the person\'s, remembering what it came from, and counts it once', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const download = cardOf('Moonlit Path').querySelector<HTMLButtonElement>('.song-card-download')
        // A second press while the first is under way does nothing.
        download?.click()
        download?.click()
        await vi.waitFor(() => expect(download?.getAttribute('aria-label')).toBe('In your songs. Open "Moonlit Path" in Play & Practice'))
        expect(text(download)).toBe('In your songs')
        const kept = (await songService.getSongs()).filter(song => rememberedOf(song.library)?.downloadedFrom?.id === ids['Moonlit Path'])
        expect(kept).toHaveLength(1)
        expect(kept[0].name).toBe('Moonlit Path')
        expect(rememberedOf(kept[0].library)).toEqual({downloadedFrom: {id: ids['Moonlit Path'], version: 1}})
        expect(kept[0].data.appName).toBe(APP_NAME)
        expect(harness.standIn.calls.filter(call => call === 'library.countDownload')).toHaveLength(1)
        expect(toasts()).toContain('Added "Moonlit Path" to your songs.')
        const listed = await harness.standIn.service.public.songs.list({game: GAME})
        expect(listed.ok && listed.value.songs[0].downloads).toBe(1)

        // The check opens the person's song in the Player, handed to that one navigation.
        download?.click()
        await vi.waitFor(() => expect(visits).toContain('/player'))
        expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {id: kept[0].id}}})
    })

    it('keeps a Download only on this device while signed in without changing the last choice or using Allowance', async () => {
        harness = await startHarness({signedIn: true})
        const stop = listenToLibrary(harness.engine)
        try {
            const ids = await seed(harness, [{title: 'Moonlit Path'}])
            show(LibraryPage)
            await vi.waitFor(() => expect(cards()).toHaveLength(1))
            cardOf('Moonlit Path').querySelector<HTMLButtonElement>('.song-card-download')?.click()
            await vi.waitFor(() => expect(toasts()).toContain('Added "Moonlit Path" to your songs.\nSaved only on this device.'))
            await harness.engine.syncNow()
            const kept = (await songService.getSongs()).filter(song => rememberedOf(song.library)?.downloadedFrom?.id === ids['Moonlit Path'])
            expect(kept).toHaveLength(1)
            expect(harness.engine.state.songs.has(kept[0].id ?? '')).toBe(false)
            expect(harness.standIn.allowance().used).toBe(0)
            expect(harness.engine.state.lastPlace).toBe('account')
        } finally {
            stop()
        }
    })

    it('converts another game\'s song into this game\'s', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Starfall', other: true}])
        openAt('/library?games=all')
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        cardOf('Starfall').querySelector<HTMLButtonElement>('.song-card-download')?.click()
        await vi.waitFor(async () => expect((await songService.getSongs()).some(song => rememberedOf(song.library)?.downloadedFrom?.id === ids.Starfall)).toBe(true))
        const kept = (await songService.getSongs()).find(song => rememberedOf(song.library)?.downloadedFrom?.id === ids.Starfall)
        expect(kept?.data.appName).toBe(APP_NAME)
    })

    it('shows the check from the start for a song the person already has from it', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        await songService.addSong({...buildComposedSong().serialize(), name: 'My copy', library: {downloadedFrom: {id: ids['River Song'], version: 1}}})
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(2))
        await vi.waitFor(() => expect(text(cardOf('River Song').querySelector('.song-card-download'))).toBe('In your songs'))
        expect(text(cardOf('Moonlit Path').querySelector('.song-card-download'))).toBe('Download')
    })

    it('says why when the song is no longer there, and adds nothing', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        harness.standIn.hideSong(ids['Moonlit Path'], 'broken')
        cardOf('Moonlit Path').querySelector<HTMLButtonElement>('.song-card-download')?.click()
        await vi.waitFor(() => expect(toasts()).toContain('This song is no longer in the Song Library.'))
        expect(await songService.getSongs()).toEqual([])
        expect(harness.standIn.calls).not.toContain('library.countDownload')
        expect(text(cardOf('Moonlit Path').querySelector('.song-card-download'))).toBe('Download')
    })
})

describe('the states of the list', () => {
    it('shows cards of the card\'s shape while the first songs load', async () => {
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
        // Paged in the one list of results: the default view's two sections show no "Show more".
        openAt('/library?sort=newest')
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        button('Show more').click()
        flushSync()
        expect(target.querySelector('.library-more-loading')?.getAttribute('aria-label')).toBe('Loading more songs…')
        // A second press is not possible while the first is under way.
        expect([...target.querySelectorAll('button')].some(candidate => text(candidate) === 'Show more')).toBe(false)
        release()
        await vi.waitFor(() => expect(cards()).toHaveLength(LIBRARY_PAGE_DEFAULT + 1))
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

    it('says that there are no songs for this App yet, and offers to publish one or to show those of all games', async () => {
        harness = await startHarness({signedIn: false})
        show(LibraryPage)
        await vi.waitFor(() => expect(text(target.querySelector('.library-state-words'))).toBe(`No songs for ${APP_NAMES[GAME]} yet. Be the first to publish one.`))
        expect(target.querySelector('.library-state .library-state-icon')).toBeNull()
        const offered = () => [...target.querySelectorAll('.library-state-buttons button')].map(offer => text(offer))
        expect(offered()).toEqual(['Show songs from all games', 'Publish a song'])
        // With all games on there is nothing to search better, nor another game's songs to show.
        button('Show songs from all games').click()
        await vi.waitFor(() => expect(testPage.url.searchParams.get('games')).toBe('all'))
        await vi.waitFor(() => expect(text(target.querySelector('.library-state-words'))).toBe('No songs in the Song Library yet. Be the first to publish one.'))
        expect(offered()).toEqual(['Publish a song'])
        button('Publish a song').click()
        await vi.waitFor(() => expect(visits).toContain('/library/publish'))
    })

    it('says that it is offline, and offers the Player', async () => {
        harness = await startHarness({signedIn: false})
        harness.standIn.setOffline(true)
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('You are offline. The Song Library needs a connection. You can still play the songs on this device.'))
        button('Open Play & Practice').click()
        await vi.waitFor(() => expect(visits).toContain('/player'))
    })

    it('says that there were too many requests, with the wait the service gave, and "Try again" asks again', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        vi.spyOn(harness.standIn.service.public.songs, 'list').mockResolvedValueOnce({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('Too many requests. Try again in 30 seconds.'))
        button('Try again').click()
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
    })

    it('says that the library did not answer, and "Try again" asks again', async () => {
        harness = await startHarness({signedIn: true})
        await seed(harness, [{title: 'Moonlit Path'}])
        harness.standIn.setOffline(true)
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('Couldn\'t reach the Song Library.'))
        harness.standIn.setOffline(false)
        button('Try again').click()
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
    })

    it('uses an answer only for the view it was asked for', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        const real = harness.standIn.service.public.songs.list
        const held: (() => void)[] = []
        const list = vi.spyOn(harness.standIn.service.public.songs, 'list').mockImplementation(async query => {
            if (query.search === undefined) await new Promise<void>(resolve => { held.push(resolve) })
            return real(query)
        })
        show(LibraryPage)
        // The view before asked for its two sections: the best songs and the newest.
        expect(held).toHaveLength(2)
        openAt('/library?q=river')
        flushSync()
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        // The answers for the view before come last, and the page has moved on from them.
        const first = list.mock.results.slice(0, 2).map(result => result.value)
        for (const release of held) release()
        await Promise.all(first)
        flushSync()
        expect(cards().map(card => text(card.querySelector('.song-card-title')))).toEqual(['River Song'])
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
const titles = () => cards().map(card => text(card.querySelector('.song-card-title')))

describe('requests overtaken', () => {
    it('never shows an older request\'s answer, even for the same view come back to', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        const {held, answered} = holdLists(harness)
        show(LibraryPage)
        // The default view asks for its two sections, the best songs and the newest; a search, for one list.
        await vi.waitFor(() => expect(held).toHaveLength(2))
        openAt('/library?q=river')
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(3))
        openAt('/library')
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(5))
        await held[3].give()
        await held[4].give()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path', 'River Song']))
        // The first requests, for the same view, answer last, with what the library held then.
        const older = (answer: ListAnswer) => answer.ok ? {...answer, value: {...answer.value, songs: answer.value.songs.slice(0, 1)}} : answer
        await held[0].give(older)
        await answered(0)
        await held[1].give(older)
        await answered(1)
        await held[2].give()
        await answered(2)
        flushSync()
        expect(titles()).toEqual(['Moonlit Path', 'River Song'])
    })

    it('drops a "Show more" asked for a list that is no longer the one shown', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 1}, (_, index) => ({title: `Song ${String(index).padStart(2, '0')}`})))
        const {held, answered} = holdLists(harness)
        openAt('/library?sort=newest')
        show(LibraryPage)
        await vi.waitFor(() => expect(held).toHaveLength(1))
        await held[0].give()
        await vi.waitFor(() => expect(cards()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        button('Show more').click()
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(2))
        expect(held[1].query.cursor).toBeDefined()
        // Another view, then the first one again, each read anew.
        openAt('/library?sort=newest&games=all')
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(3))
        await held[2].give()
        openAt('/library?sort=newest')
        flushSync()
        await vi.waitFor(() => expect(held).toHaveLength(4))
        await held[3].give()
        await vi.waitFor(() => expect(cards()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        await held[1].give()
        await answered(1)
        flushSync()
        expect(cards()).toHaveLength(LIBRARY_PAGE_DEFAULT)
        expect(button('Show more')).toBeDefined()
    })
})

describe('the address, changed quickly or from outside', () => {
    it('keeps each of several quick changes, made before the first is in the address', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        const list = listCalls(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        // The order is in the filters' panel, with the chips.
        button('Filters').click()
        flushSync()
        target.querySelector<HTMLButtonElement>('.library-filters [data-value="newest"]')?.click()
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
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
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
        const real = songService.getSongInfos.bind(songService)
        let release: () => void = () => {}
        vi.spyOn(songService, 'getSongInfos').mockImplementationOnce(async () => {
            await new Promise<void>(resolve => { release = resolve })
            return real()
        })
        const fetched = vi.spyOn(harness.standIn.service.public.songs, 'file')
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const download = cardOf('River Song').querySelector<HTMLButtonElement>('.song-card-download')
        expect(text(download)).toBe('Download')
        download?.click()
        await vi.waitFor(() => expect(text(download)).toBe('In your songs'))
        release()
        expect((await real()).filter(({song}) => rememberedOf(song.library)?.downloadedFrom?.id === ids['River Song'])).toHaveLength(1)
        expect(fetched).not.toHaveBeenCalled()
        expect(harness.standIn.calls).not.toContain('library.countDownload')
    })

    it('shows a Download under way on a page left and opened again, and a press there adds no second copy', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const real = harness.standIn.service.public.songs.file
        let release: () => void = () => {}
        let readingFile = false
        vi.spyOn(harness.standIn.service.public.songs, 'file').mockImplementationOnce(async input => {
            readingFile = true
            await new Promise<void>(resolve => { release = resolve })
            return real(input)
        })
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        cardOf('Moonlit Path').querySelector<HTMLButtonElement>('.song-card-download')?.click()
        await vi.waitFor(() => expect(downloadsUnderWay.has(ids['Moonlit Path'])).toBe(true))
        if (mounted !== null) unmount(mounted)
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const again = cardOf('Moonlit Path').querySelector<HTMLButtonElement>('.song-card-download')
        expect(again?.getAttribute('aria-busy')).toBe('true')
        again?.click()
        await vi.waitFor(() => expect(readingFile).toBe(true))
        release()
        await vi.waitFor(() => expect(text(again)).toBe('In your songs'))
        expect((await songService.getSongs()).filter(song => rememberedOf(song.library)?.downloadedFrom?.id === ids['Moonlit Path'])).toHaveLength(1)
        expect(harness.standIn.calls.filter(call => call === 'library.countDownload')).toHaveLength(1)
    })

    it('is a Download when the song is saved and its count then fails: the person has the song', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        vi.spyOn(harness.standIn.service.library, 'countDownload').mockRejectedValue(new Error('no answer'))
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const download = cardOf('Moonlit Path').querySelector<HTMLButtonElement>('.song-card-download')
        download?.click()
        await vi.waitFor(() => expect(toasts()).toContain('Added "Moonlit Path" to your songs.'))
        expect(toasts()).not.toContain('Couldn\'t open "Moonlit Path" as a song.')
        await vi.waitFor(() => expect(text(download)).toBe('In your songs'))
    })

    it('looks at the check again before opening the Player: a song deleted since is to Download again', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'River Song'}])
        const copy = await songService.addSong({...buildComposedSong().serialize(), name: 'My copy', library: {downloadedFrom: {id: ids['River Song'], version: 1}}})
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const download = cardOf('River Song').querySelector<HTMLButtonElement>('.song-card-download')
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
        expect(goto).toHaveBeenCalledWith('', {shallow: true, replace: true, state: {}})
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
        await vi.waitFor(() => expect(text()).toContain('Couldn\'t reach the Song Library.'))
        expect(target.querySelector('.library-placeholder-row')).toBeNull()
        expect(target.querySelector('.library-list')?.getAttribute('aria-busy')).toBe('false')
        button('Try again').click()
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
    })

    it('ends a "Show more" that throws with its button back, the focus on it, and says so', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 1}, (_, index) => ({title: `Song ${String(index).padStart(2, '0')}`})))
        const real = harness.standIn.service.public.songs.list
        vi.spyOn(harness.standIn.service.public.songs, 'list').mockImplementation(async query => {
            if (query.cursor !== undefined) throw new Error('broken')
            return real(query)
        })
        openAt('/library?sort=newest')
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        button('Show more').click()
        await vi.waitFor(() => expect(toasts()).toContain('Couldn\'t reach the service. Check your connection and try again.'))
        await vi.waitFor(() => expect(document.activeElement).toBe(button('Show more')))
        expect(target.querySelector('.library-more-loading')).toBeNull()
    })

    it('asks again once back online, whatever the list showed', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        harness.standIn.setOffline(true)
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('Couldn\'t reach the Song Library.'))
        harness.standIn.setOffline(false)
        window.dispatchEvent(new Event('online'))
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
    })
})

describe('for the keyboard and screen readers', () => {
    it('says in one status that stays how many songs are shown, and gives the focus to the first song "Show more" added', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 1}, (_, index) => ({title: `Song ${String(index).padStart(2, '0')}`})))
        openAt('/library?sort=newest')
        show(LibraryPage)
        const status = target.querySelector('.library-status')
        expect(status?.getAttribute('role')).toBe('status')
        await vi.waitFor(() => expect(text(status)).toBe('Songs shown: 30'))
        button('Show more').click()
        await vi.waitFor(() => expect(text(target.querySelector('.library-status'))).toBe('Songs shown: 31'))
        expect(target.querySelector('.library-status')).toBe(status)
        const added = cards().at(-1)
        await vi.waitFor(() => expect(document.activeElement).toBe(added?.querySelector('.song-card-title')))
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
        expect(text(target.querySelector('.library-status'))).toBe(`No songs for ${APP_NAMES[GAME]} yet.`)
    })
})

describe('the Reader Pass, signed out', () => {
    const passes = () => harness?.standIn.calls.filter(call => call === 'library.readerPass').length ?? 0

    it('is asked for once a Listen is near (a pointer, a finger or the keyboard comes onto it), its check run then, so that it is ready by the press', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        // A visit that plays nothing asks for no pass, nor for one as the pointer crosses the page.
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(passes()).toBe(0)
        cardOf('Moonlit Path').querySelector('.song-card-title')?.dispatchEvent(new PointerEvent('pointerover', {bubbles: true}))
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(passes()).toBe(0)
        const listen = cardOf('Moonlit Path').querySelector<HTMLButtonElement>('.listen-button')
        listen?.dispatchEvent(new PointerEvent('pointerover', {bubbles: true}))
        // CHECK_NEEDED, the check (the stand-in, with no site key), and the pass asked for with its token.
        await vi.waitFor(() => expect(passes()).toBe(2))
        // Coming onto a button again asks for nothing more.
        listen?.dispatchEvent(new FocusEvent('focusin', {bubbles: true}))
        listen?.click()
        await vi.waitFor(() => expect(harness?.standIn.fileReads).toHaveLength(1))
        expect(harness.standIn.fileReads[0]?.pass).toMatch(/^stand-in-pass-/)
        expect(passes()).toBe(2)
    })

    it('is not asked for while the library shows no song, and the check runs only when a file is first read', async () => {
        harness = await startHarness({signedIn: false})
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain(`No songs for ${APP_NAMES[GAME]} yet.`))
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(passes()).toBe(0)
        expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull()

        // A file read with the page still showing none (as a Download of a newer version in the
        // person's own songs reads one): the page's check runs then, and the read carries the pass.
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const service = music.service
        if (service === null) throw new Error('no service')
        const read = await readerPasses.readFile(service, {id: ids['Moonlit Path'], version: 1})
        expect(read.ok).toBe(true)
        expect(passes()).toBe(2)
        expect(harness.standIn.fileReads[0]?.pass).toMatch(/^stand-in-pass-/)
    })

    it('is not asked for when the filters find no song', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path', other: true}])
        openAt('/library?kind=recorded')
        show(LibraryPage)
        await vi.waitFor(() => expect(text()).toContain('No songs match.'))
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(passes()).toBe(0)
    })
})

describe('the mini player on the page', () => {
    it('holds the song listened to, its title and author, "Open song" to its page, and Download', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        show(LibraryPage)
        // The mini player is the library layout's, beside the page, which offers it Download.
        beside.push(mount(LibraryListenBar, {target}))
        flushSync()
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        cardOf('Moonlit Path').querySelector<HTMLButtonElement>('.listen-button')?.click()
        await vi.waitFor(() => expect(target.querySelector('.mini-player')).not.toBeNull())
        expect(text(target.querySelector('.mini-player-name'))).toBe('Moonlit Path')
        expect(text(target.querySelector('.mini-player-author'))).toBe('Ben')
        // One link to the song's page, "Open song", after the page's own buttons: no "Open" among them.
        expect(target.querySelector('.mini-player a.library-mini-button')).toBeNull()
        const open = target.querySelector('.mini-player a.mini-player-song-link')
        expect(open?.getAttribute('href')).toBe(`/library/song/${ids['Moonlit Path']}/moonlit-path`)
        expect(text(open)).toBe('Open song')
        const download = target.querySelector<HTMLButtonElement>('.mini-player button.library-mini-button')
        expect(download?.getAttribute('aria-label')).toBe('Download "Moonlit Path"')
        download?.click()
        await vi.waitFor(() => expect(download?.getAttribute('aria-label')).toBe('In your songs. Open "Moonlit Path" in Play & Practice'))
        expect(text(cardOf('Moonlit Path').querySelector('.song-card-download'))).toBe('In your songs')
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
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        expect(target.querySelector('.library-filters')).toBeNull()
        expect(target.querySelector('.library-filters-button')?.getAttribute('aria-expanded')).toBe('false')
        // The one query asked is the phone's, for the search's shorter words: none for the panel.
        expect(asked.mock.calls.map(([query]) => query)).toEqual(['(max-width: 920px)'])
    })

    it('opens with the order, the game and the kind on its first line, each other group a line of chips, and says how many songs match', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(2))
        button('Filters').click()
        flushSync()
        const tray = target.querySelector('.library-filters')
        expect(target.querySelector('.library-filters-button')?.getAttribute('aria-expanded')).toBe('true')
        expect([...(tray?.querySelectorAll('.library-filter-name') ?? [])].map(name => text(name))).toEqual(['Sort by', 'Game', 'Song type', 'Complexity', 'Length', 'Instruments', 'Categories'])
        // The order, the game, the kind, and "Playable", a chip with no name beside it.
        const first = [...(tray?.querySelectorAll('.library-filter-line .library-filter-short') ?? [])]
        expect(first).toHaveLength(4)
        expect(text(first[3])).toBe('Playable')
        expect(first[3].querySelector('.chip')?.getAttribute('title')).toBe('Songs one person can play whole on one instrument')
        // The service answers no total: the songs it has listed, all of them here.
        expect(text(tray?.querySelector('.library-tray-matching') ?? null)).toBe('Matching songs: 2')
        // Nothing chosen, in the library's own order: no "Clear all" yet, and "Done" on the right.
        expect(tray?.querySelector('.library-tray-buttons .library-clear')).toBeNull()
        expect(text(tray?.querySelector('.library-tray-buttons') ?? null)).toBe('Done')
    })

    it('takes a chip chosen, counts the songs again, and "Done" folds it with the choice kept', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        const list = listCalls(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        button('Filters').click()
        flushSync()
        chipNamed('Anime').click()
        await vi.waitFor(() => expect(lastQuery(list)?.categories).toEqual(['anime']))
        expect(chipNamed('Anime').getAttribute('aria-pressed')).toBe('true')
        await vi.waitFor(() => expect(text(target.querySelector('.library-tray-matching'))).toBe('No songs match.'))
        expect(text(target.querySelector('.library-tray-buttons'))).toBe('Clear all Done')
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
        openAt('/library?sort=newest')
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        button('Filters').click()
        flushSync()
        expect(text(target.querySelector('.library-tray-matching'))).toBe(`Matching songs: ${LIBRARY_PAGE_DEFAULT} or more`)
        // A press outside the panel, as on "Show more", closes it.
        button('Show more').click()
        flushSync()
        expect(target.querySelector('.library-filters')).toBeNull()
        await vi.waitFor(() => expect(cards()).toHaveLength(LIBRARY_PAGE_DEFAULT + 1))
        button('Filters').click()
        flushSync()
        expect(text(target.querySelector('.library-tray-matching'))).toBe(`Matching songs: ${LIBRARY_PAGE_DEFAULT + 1}`)
    })
})

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * What the song card's injected styles hide at some size: the selectors of the rules with
 * `display: none` inside each of its media and container queries, and how many queries it has.
 */
function hiddenAtSomeSize(): {readonly queries: number; readonly hidden: string[]} {
    const css = [...document.querySelectorAll('style')].map(style => style.textContent ?? '').find(one => one.includes('.song-card-new'))
    if (css === undefined) throw new Error('no styles of the song card')
    const blocks = [...css.matchAll(/@(media|container)\b/g)].map(query => {
        const open = css.indexOf('{', query.index)
        let depth = 0
        let end = open
        for (; end < css.length; end++) {
            if (css[end] === '{') depth++
            else if (css[end] === '}' && --depth === 0) break
        }
        return css.slice(open + 1, end)
    })
    const hidden = blocks.flatMap(inside => [...inside.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(rule => /display:\s*none/.test(rule[2]))
        .flatMap(rule => rule[1].split(',').map(selector => selector.trim())))
    return {queries: blocks.length, hidden}
}

describe('"New" on a song card', () => {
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
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const badge = cardOf('Fresh Tune').querySelector('.song-card-new')
        expect(badge?.getAttribute('aria-label')).toBe('New. Not enough reviews yet.')
        expect(text(badge)).toBe('New')
        // The card has its sizes (a phone's tighter card among them), and none of them hides "New".
        const {queries, hidden} = hiddenAtSomeSize()
        expect(queries).toBeGreaterThan(0)
        for (const selector of hidden) expect(badge?.matches(selector)).toBe(false)
    })

    it('shows nothing for an older song with too few Reviews', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Old Tune', reviews: [5, 4], at: Date.now() - (NEW_SONG_DAYS + 1) * DAY_MS}])
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const card = cardOf('Old Tune')
        expect(card.querySelector('.song-card-new')).toBeNull()
        expect(text(card)).not.toContain('New')
        // No average either: the strip starts at the Downloads.
        expect(card.querySelector('.song-card-average')).toBeNull()
        expect(card.querySelector('.song-card-strip')?.firstElementChild?.classList.contains('song-card-downloads')).toBe(true)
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
        expect(text(target.querySelector('.library-tray-matching'))).toBe('Finding matches…')
        release()
        await vi.waitFor(() => expect(text(target.querySelector('.library-tray-matching'))).toBe('Matching songs: 1'))
        closeAndStop()
        // Nothing seen earlier is kept to show in the place of an answer.
        await clearLibraryKept()

        harness = await startHarness({signedIn: false})
        harness.standIn.setOffline(true)
        show(LibraryPage)
        button('Filters').click()
        flushSync()
        await vi.waitFor(() => expect(text(target.querySelector('.library-state'))).toContain('Couldn\'t reach the Song Library.'))
        expect(text(target.querySelector('.library-tray-matching'))).toBe('Couldn\'t count matches.')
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
        await vi.waitFor(() => expect(text(target.querySelector('.library-state'))).toContain('Couldn\'t reach the Song Library.'))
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

describe('the default view\'s two sections', () => {
    it('shows "Best rated", the first songs of the library\'s own order, and "Newest", the newest of the others, each a list under its heading', async () => {
        harness = await startHarness({signedIn: false})
        // The two oldest have the Reviews that put them first in the library's own order.
        await seed(harness, Array.from({length: 8}, (_, index): Seed => ({title: `Song ${index}`, reviews: index >= 6 ? [5, 5, 5] : []})))
        const list = listCalls(harness)
        show(LibraryPage)
        // As many as two rows of three cards hold, the width unmeasured.
        await vi.waitFor(() => expect(sections()).toEqual([
            {heading: 'Best rated', titles: ['Song 6', 'Song 7', 'Song 0', 'Song 1', 'Song 2', 'Song 3']},
            {heading: 'Newest', titles: ['Song 4', 'Song 5']},
        ]))
        expect(list.mock.calls.map(([query]) => query)).toEqual([
            {game: GAME, order: 'best', limit: LIBRARY_PAGE_DEFAULT},
            {game: GAME, order: 'newest', limit: LIBRARY_PAGE_DEFAULT},
        ])
        expect(text(target.querySelector('.library-status'))).toBe('Songs shown: 8')
        expect([...target.querySelectorAll('button')].some(candidate => text(candidate) === 'Show more')).toBe(false)
    })

    it('says in its status how many songs the two sections show, though each list holds a page of its own', async () => {
        harness = await startHarness({signedIn: false})
        // The four oldest first in the library's own order, the newest page without them.
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 2}, (_, index): Seed => ({
            title: `Song ${String(index).padStart(2, '0')}`,
            reviews: index >= LIBRARY_PAGE_DEFAULT - 2 ? [5, 5, 5] : [],
        })))
        show(LibraryPage)
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Best rated', 'Newest']))
        await vi.waitFor(() => expect(sections()[1].titles.length).toBeGreaterThan(0))
        const shown = sections().flatMap(section => section.titles)
        expect(new Set(shown).size).toBe(LIBRARY_PAGE_DEFAULT + 2)
        expect(text(target.querySelector('.library-status'))).toBe(`Songs shown: ${LIBRARY_PAGE_DEFAULT + 2}`)
    })

    it('gives way to one list of "Results" for a search, a filter and all games, and to Newest\'s list whole for the Newest order', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        show(LibraryPage)
        // Newest has no song that Best rated does not show: it is left out.
        await vi.waitFor(() => expect(sections()).toEqual([{heading: 'Best rated', titles: ['Moonlit Path', 'River Song']}]))
        for (const [address, heading, titles] of [
            ['/library?q=moon', 'Results', ['Moonlit Path']],
            ['/library?kind=composed', 'Results', ['Moonlit Path', 'River Song']],
            ['/library?sort=newest', 'Newest', ['Moonlit Path', 'River Song']],
            ['/library?games=all', 'Results', ['Moonlit Path', 'River Song']],
        ] as const) {
            openAt(address)
            flushSync()
            await vi.waitFor(() => expect(sections()).toEqual([{heading, titles}]))
        }
        openAt('/library')
        flushSync()
        await vi.waitFor(() => expect(sections()).toEqual([{heading: 'Best rated', titles: ['Moonlit Path', 'River Song']}]))
    })

    it('"See all" of Best rated shows its first page as one list headed Best rated, paged, the address as it was, and "Best rated and newest" goes back', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: LIBRARY_PAGE_DEFAULT + 1}, (_, index) => ({title: `Song ${String(index).padStart(2, '0')}`})))
        const list = listCalls(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(sections().map(section => section.titles.length)).toEqual([6, LIBRARY_PAGE_DEFAULT - 6]))
        const asked = list.mock.calls.length
        const seeAll = target.querySelector<HTMLButtonElement>('.section-heading-more[aria-describedby="library-best"]')
        expect(text(seeAll)).toBe('See all')
        seeAll?.click()
        await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.library-results-head')))
        expect(sections()).toEqual([{heading: 'Best rated', titles: Array.from({length: LIBRARY_PAGE_DEFAULT}, (_, index) => `Song ${String(index).padStart(2, '0')}`)}])
        // The page it had already: nothing asked again, and nothing new in the address.
        expect(list.mock.calls.length).toBe(asked)
        expect(visits).toEqual([])
        expect(testPage.url.search).toBe('')
        button('Show more').click()
        await vi.waitFor(() => expect(cards()).toHaveLength(LIBRARY_PAGE_DEFAULT + 1))

        button('Best rated and newest').click()
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Best rated', 'Newest']))
        await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.section-heading-more[aria-describedby="library-best"]')))
    })

    it('"See all" of Newest puts the Newest order in the address, as one list headed Newest, and "Best rated and newest" goes back', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: 8}, (_, index): Seed => ({title: `Song ${index}`, reviews: index >= 6 ? [5, 5, 5] : []})))
        const list = listCalls(harness)
        show(LibraryPage)
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Best rated', 'Newest']))
        target.querySelector<HTMLButtonElement>('.section-heading-more[aria-describedby="library-newest"]')?.click()
        await vi.waitFor(() => expect(testPage.url.searchParams.get('sort')).toBe('newest'))
        await vi.waitFor(() => expect(sections()).toEqual([{heading: 'Newest', titles: Array.from({length: 8}, (_, index) => `Song ${index}`)}]))
        expect(lastQuery(list)).toEqual({game: GAME, order: 'newest', limit: LIBRARY_PAGE_DEFAULT})
        expect(document.activeElement).toBe(target.querySelector('.library-results-head'))
        // Its order is in the address, and the way back is in the heading, as for Best rated's list.
        const back = button('Best rated and newest')
        expect(back.closest('.library-results-head')).not.toBeNull()
        const asked = list.mock.calls.length
        press(back)
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Best rated', 'Newest']))
        expect(testPage.url.searchParams.get('sort')).toBeNull()
        expect(list.mock.calls.slice(asked).map(([query]) => query)).toEqual([
            {game: GAME, order: 'best', limit: LIBRARY_PAGE_DEFAULT},
            {game: GAME, order: 'newest', limit: LIBRARY_PAGE_DEFAULT},
        ])
        // The focus, gone with the way back, comes to the "See all" that left the sections.
        await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.section-heading-more[aria-describedby="library-newest"]')))
    })

    it('shows "Best rated and newest" whenever the one list is only the Newest order, from the Filters\' order or from the address', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: 8}, (_, index): Seed => ({title: `Song ${index}`, reviews: index >= 6 ? [5, 5, 5] : []})))
        show(LibraryPage)
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Best rated', 'Newest']))
        button('Filters').click()
        flushSync()
        target.querySelector<HTMLButtonElement>('.library-filters [data-value="newest"]')?.click()
        flushSync()
        await vi.waitFor(() => expect(testPage.url.searchParams.get('sort')).toBe('newest'))
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Newest']))
        expect(button('Best rated and newest').closest('.library-results-head')).not.toBeNull()
        closeAndStop()

        harness = await startHarness({signedIn: false})
        await seed(harness, Array.from({length: 8}, (_, index): Seed => ({title: `Song ${index}`, reviews: index >= 6 ? [5, 5, 5] : []})))
        openAt('/library?sort=newest')
        show(LibraryPage)
        await vi.waitFor(() => expect(sections()).toEqual([{heading: 'Newest', titles: Array.from({length: 8}, (_, index) => `Song ${index}`)}]))
        press(button('Best rated and newest'))
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Best rated', 'Newest']))
        await vi.waitFor(() => expect(testPage.url.searchParams.get('sort')).toBeNull())
        await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.section-heading-more[aria-describedby="library-newest"]')))
    })

    it('back from the Newest order, puts the focus on Best rated\'s "See all" when Newest has none to show, and leaves it where the person put it meanwhile', async () => {
        harness = await startHarness({signedIn: false})
        // Newest has no song that Best rated does not show: it is left out.
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        openAt('/library?sort=newest')
        show(LibraryPage)
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Newest']))
        press(button('Best rated and newest'))
        await vi.waitFor(() => expect(sections()).toEqual([{heading: 'Best rated', titles: ['Moonlit Path', 'River Song']}]))
        await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.section-heading-more[aria-describedby="library-best"]')))

        openAt('/library?sort=newest')
        flushSync()
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Newest']))
        press(button('Best rated and newest'))
        const search = target.querySelector<HTMLInputElement>('input[type="search"]')
        search?.focus()
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Best rated']))
        expect(document.activeElement).toBe(search)
    })

    it('has no way back once a search, a filter or all games narrows the Newest order\'s list', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(sections().map(section => section.heading)).toEqual(['Best rated']))
        for (const [address, titles] of [
            ['/library?sort=newest&q=moon', ['Moonlit Path']],
            ['/library?sort=newest&kind=composed', ['Moonlit Path', 'River Song']],
            ['/library?sort=newest&games=all', ['Moonlit Path', 'River Song']],
        ] as const) {
            openAt(address)
            flushSync()
            await vi.waitFor(() => expect(sections()).toEqual([{heading: 'Results', titles}]))
            expect([...target.querySelectorAll('button')].some(candidate => text(candidate) === 'Best rated and newest')).toBe(false)
        }
        // Only the Newest order again: the way back is there again.
        openAt('/library?sort=newest')
        flushSync()
        await vi.waitFor(() => expect(button('Best rated and newest')).toBeDefined())
    })
})

describe('the filters\' dropdown', () => {
    // jsdom has no Web Animations: the panel's movement is skipped, so it is in the page as soon as
    // Filters is pressed and gone as soon as it is asked closed, as where a browser cannot animate.
    it('opens over the songs as a group named for a screen reader, and closes on Done, Escape and a press outside, at once and the focus back on Filters', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, [{title: 'Moonlit Path'}])
        show(LibraryPage)
        await vi.waitFor(() => expect(cards()).toHaveLength(1))
        const filters = target.querySelector<HTMLButtonElement>('.library-filters-button')
        if (filters === null) throw new Error('no Filters button')
        const open = () => {
            filters.click()
            flushSync()
            const panel = target.querySelector<HTMLElement>('.library-filters')
            if (panel === null) throw new Error('the filters did not open')
            // The focus somewhere in the panel, as a press on a chip leaves it.
            chipNamed('Easy').focus()
            return panel
        }
        const closed = () => {
            expect(target.querySelector('.library-filters')).toBeNull()
            expect(filters.getAttribute('aria-expanded')).toBe('false')
            expect(document.activeElement).toBe(filters)
        }

        const panel = open()
        expect(filters.getAttribute('aria-expanded')).toBe('true')
        expect(filters.getAttribute('aria-controls')).toBe(panel.id)
        expect(panel.getAttribute('role')).toBe('group')
        expect(panel.getAttribute('aria-label')).toBe('Song filters')
        // Over the songs, out of the row above them: the songs stay where they are.
        expect(getComputedStyle(panel).position).toBe('absolute')
        expect(panel.closest('.library-list')).toBeNull()
        expect(cards()).toHaveLength(1)
        // A press inside it keeps it open.
        chipNamed('Easy').click()
        flushSync()
        expect(target.querySelector('.library-filters')).not.toBeNull()

        button('Done').click()
        flushSync()
        closed()

        open()
        document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
        flushSync()
        closed()

        open()
        target.querySelector('.library-list')?.dispatchEvent(new MouseEvent('click', {bubbles: true}))
        flushSync()
        closed()

        // Filters itself closes it as it opened it.
        open()
        filters.click()
        flushSync()
        expect(target.querySelector('.library-filters')).toBeNull()
        expect(filters.getAttribute('aria-expanded')).toBe('false')
    })

    it('"Clear all" takes every filter, the game and the Newest order, keeps the search and the panel open, and leaves the focus on Filters', async () => {
        harness = await startHarness({signedIn: false})
        const list = listCalls(harness)
        openAt('/library?q=moon&sort=newest&games=all&kind=composed&complexity=2')
        show(LibraryPage)
        await vi.waitFor(() => expect(list).toHaveBeenCalled())
        target.querySelector<HTMLButtonElement>('.library-filters-button')?.click()
        flushSync()
        const clear = button('Clear all')
        clear.focus()
        clear.click()
        await vi.waitFor(() => expect(lastQuery(list)).toEqual({game: GAME, order: 'best', limit: LIBRARY_PAGE_DEFAULT, search: 'moon'}))
        await vi.waitFor(() => expect(testPage.url.search).toBe('?q=moon'))
        // Nothing left for it to clear: it goes, and the focus goes to Filters.
        await vi.waitFor(() => expect(document.activeElement).toBe(target.querySelector('.library-filters-button')))
        expect([...target.querySelectorAll('button')].some(candidate => text(candidate) === 'Clear all')).toBe(false)
        expect(target.querySelector('.library-filters')).not.toBeNull()
        // The Newest order alone is something to clear.
        target.querySelector<HTMLButtonElement>('.library-filters [data-value="newest"]')?.click()
        flushSync()
        expect(text(target.querySelector('.library-tray-buttons'))).toBe('Clear all Done')
    })

    it('counts on the Filters button each filter chosen, the order and the search not among them', async () => {
        harness = await startHarness({signedIn: false})
        openAt('/library?games=all&kind=composed&kind=recorded&complexity=1')
        show(LibraryPage)
        const filters = target.querySelector('.library-filters-button')
        expect(text(filters?.querySelector('.library-filters-count') ?? null)).toBe('4')
        expect(text(filters)).toBe('Filters 4')
        openAt('/library?category=anime')
        flushSync()
        await vi.waitFor(() => expect(text(filters?.querySelector('.library-filters-count') ?? null)).toBe('1'))
        openAt('/library?q=moon&sort=newest')
        flushSync()
        await vi.waitFor(() => expect(filters?.querySelector('.library-filters-count')).toBeNull())
        expect(text(filters)).toBe('Filters')
    })
})

/** Unmounts the page and stops its service, for a second start in the same test. */
function closeAndStop() {
    if (mounted !== null) unmount(mounted)
    mounted = null
    harness?.stop()
    harness = null
}
