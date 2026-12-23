import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The Player's Library tab with the switch on (src/lib/components/music/library/PlayerLibraryTab.svelte;
// the interface study, 3.4; the owner's choice 5; A2), in the Player's menu, against the stand-in of
// the music App Service (test/musicHarness.svelte.ts): a quick search of the Song Library that reads
// nothing until the tab is open, the first ten songs as the library's rows, the way to the library's
// page with the search, a title and a play button that play the song on the keyboard without
// keeping it, and only while the person still wants it, Download, and each state of the list.

vi.mock('$app/navigation', () => ({goto: vi.fn(), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({
    resolve: (path: string, params: Record<string, string> = {}) =>
        path
            .replace(/\/\[\[(\w+)\]\]/g, (_found, key: string) => (params[key] === undefined ? '' : `/${params[key]}`))
            .replace(/\[(\w+)(?:=\w+)?\]/g, (_found, key: string) => params[key] ?? ''),
    asset: (file: string) => `/${file}`,
}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))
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

import {clearLibraryKept, reactiveProps, startHarness, type Harness} from './musicHarness.svelte'
import PlayerMenu from '../src/lib/components/pages/Player/PlayerMenu.svelte'
import {settingsService} from '../src/lib/core/Services/SettingsService'
import {songService} from '../src/lib/core/Services/SongService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {playerStore} from '../src/lib/stores/PlayerStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {listenStore} from '../src/lib/stores/ListenStore.svelte'
import {APP_NAMES} from '../src/lib/music/messages'
import {RecordedSong} from '../src/lib/core/Songs/RecordedSong'
import {ComposedSong} from '../src/lib/core/Songs/ComposedSong.svelte'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {buildComposedSong} from './builders'
import {game as currentGame} from '$game'

const GAME = currentGame.id === 'sky' ? 'sky' : 'genshin'
const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

let harness: Harness | null = null
let mounted: ReturnType<typeof mount> | null = null
let target: HTMLDivElement
/** The Player's own, as it passes them to its menu: whether notes are being recorded. */
let menuProps: {recording: boolean} = {recording: false}

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const tab = () => target.querySelector('.library-tab')
const titles = () => [...target.querySelectorAll('.library-tab .library-row-title')].map(title => text(title))
const rowOf = (title: string) => {
    const found = [...target.querySelectorAll('.library-tab .library-row')].find(row => text(row.querySelector('.library-row-title')) === title)
    if (found === undefined) throw new Error(`no row "${title}" in: ${text(tab())}`)
    return found
}
const searchBox = () => {
    const found = target.querySelector<HTMLInputElement>('.library-tab input[type="search"]')
    if (found === null) throw new Error('no search box')
    return found
}

function fileOf(name: string) {
    const song = buildComposedSong().serialize()
    return new File([encodeSongFile({...song, name})], 'song.json.gz', {type: 'application/gzip'})
}

/** Publishes `titles` as Ben, the first the newest; answers their IDs by title. */
async function seed(h: Harness, songs: readonly string[]): Promise<Record<string, string>> {
    h.standIn.addAuthor(BEN, 'ben_plays')
    const ids: Record<string, string> = {}
    for (const [index, title] of songs.entries())
        ids[title] = await h.standIn.addSong({author: BEN.id, title, file: fileOf(title), publishedAt: Date.now() - (index + 1) * 60_000})
    return ids
}

function showMenu() {
    const functions = {
        addSong: vi.fn(),
        removeSong: vi.fn(),
        renameSong: vi.fn(),
        handleSettingChange: vi.fn(),
        changeVolume: vi.fn(),
        changeInstrumentSettings: vi.fn(),
        exportSongAudio: vi.fn(),
    }
    const props = reactiveProps({functions, data: {settings: settingsService.getDefaultPlayerSettings()}, recording: false})
    menuProps = props
    mounted = mount(PlayerMenu, {target, props})
    flushSync()
}

function openTab() {
    target.querySelector<HTMLButtonElement>('[aria-label="Open library menu"]')?.click()
    flushSync()
}

function typeSearch(value: string, enter = false) {
    const input = searchBox()
    input.value = value
    input.dispatchEvent(new Event('input', {bubbles: true}))
    if (enter) input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
    flushSync()
}

/** A promise held back until `release` is called. */
function held<T>() {
    let release: (value: T) => void = () => {}
    const promise = new Promise<T>(resolve => { release = resolve })
    return {promise, release}
}

const TWELVE = ['Starfall Overture', 'Moonlit Path', 'Windward Waltz', 'Lantern Rite', 'Embers', 'Snowbound', 'Little Fox', 'Dreamers', 'Sea of Stars', 'Evening Bells', 'Paper Boats', 'Silver Wind']

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    logger.hidePill()
    localStorage.clear()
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
    Object.defineProperty(navigator, 'onLine', {value: true, configurable: true})
})

describe("the Player's Library tab, with the switch on", () => {
    it('reads nothing until it is open, then shows the first ten songs, the best first, and the way to the library', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, TWELVE)
        const list = vi.spyOn(harness.standIn.service.public.songs, 'list')
        showMenu()
        // The tab is loaded the first time it shows (MusicPart): in the first test of a run, with all
        // it imports, which can take longer than a wait's usual second while other files run.
        await vi.waitFor(() => expect(tab()).not.toBeNull(), {timeout: 10000})
        expect(target.querySelector('input.library-search-input')).toBeNull()
        // The tab asks as its effects run, at once: once they have run, it has asked nothing.
        flushSync()
        expect(list).not.toHaveBeenCalled()

        openTab()
        await vi.waitFor(() => expect(titles()).toHaveLength(10))
        expect(list).toHaveBeenCalledTimes(1)
        expect(list.mock.calls[0][0]).toEqual({game: GAME, order: 'best', limit: 10})
        // A compact head in the place of the panel's title and the lines of introduction: the title,
        // and "Full library" beside it, before the songs, always in reach.
        const panel = tab()?.closest('.menu-panel')
        expect(panel?.querySelector('.menu-title')).toBeNull()
        expect(target.querySelector('.library-tab-text')).toBeNull()
        expect(text(target.querySelector('.library-tab-head .library-tab-title'))).toBe('Song Library')
        const open = target.querySelector<HTMLAnchorElement>('.library-tab-head a.library-tab-open')
        expect(text(open)).toBe('Open Song Library')
        expect(open?.getAttribute('href')).toBe('/library')
        const listed = target.querySelector('.library-tab-rows')
        if (open === null || listed === null) throw new Error('no head or no songs')
        expect(open.compareDocumentPosition(listed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        // A row's one way to play, named so, its title plain text with no icon before it.
        const row = target.querySelector('.library-tab .library-row')
        expect(row?.querySelector('.library-row-title svg')).toBeNull()
        expect(row?.querySelector('.listen-button')).toBeNull()

        // Closed and opened again, it asks nothing more.
        openTab()
        openTab()
        flushSync()
        expect(list).toHaveBeenCalledTimes(1)
    })

    it('searches once the person stops typing, or at once with Enter, and the way to the library keeps the search', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, TWELVE)
        const list = vi.spyOn(harness.standIn.service.public.songs, 'list')
        showMenu()
        openTab()
        await vi.waitFor(() => expect(titles()).toHaveLength(10))
        expect(text(target.querySelector('.library-tab [role="status"]'))).toBe('Songs shown: 10')
        typeSearch('moon')
        expect(list).toHaveBeenCalledTimes(1)
        // While it waits to run, the songs of the search before are marked as such, and not counted.
        const rows = target.querySelector('.library-tab-list')
        expect(rows?.classList.contains('library-tab-list-waiting')).toBe(true)
        expect(rows?.getAttribute('aria-busy')).toBe('true')
        expect(titles()).toHaveLength(10)
        expect(text(target.querySelector('.library-tab [role="status"]'))).toBe('')
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))
        expect(rows?.classList.contains('library-tab-list-waiting')).toBe(false)
        expect(rows?.getAttribute('aria-busy')).toBe('false')
        expect(text(target.querySelector('.library-tab [role="status"]'))).toBe('Songs shown: 1')
        expect(list.mock.calls.at(-1)?.[0]).toEqual({game: GAME, order: 'best', limit: 10, search: 'moon'})
        expect(target.querySelector('.library-tab-open')?.getAttribute('href')).toBe('/library?q=moon')

        typeSearch('fox', true)
        await vi.waitFor(() => expect(titles()).toEqual(['Little Fox']))
        typeSearch('nothing like it', true)
        await vi.waitFor(() => expect(text(target.querySelector('.library-tab-state'))).toContain('No songs match.'))
        expect(text(target.querySelector('.library-tab [role="status"]'))).toBe('No songs match.')
    })

    it('shows only the answer to the last search, whatever comes back last', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, TWELVE)
        const real = harness.standIn.service.public.songs.list
        const first = held<void>()
        vi.spyOn(harness.standIn.service.public.songs, 'list')
            .mockImplementationOnce(async query => { await first.promise; return real(query) })
        showMenu()
        openTab()
        await vi.waitFor(() => expect(tab()).not.toBeNull())
        typeSearch('fox', true)
        await vi.waitFor(() => expect(titles()).toEqual(['Little Fox']))
        first.release()
        await vi.mocked(harness.standIn.service.public.songs.list).mock.results[0].value
        flushSync()
        expect(titles()).toEqual(['Little Fox'])
    })

    it("pressing a title plays the song on the Player's keyboard at once, without keeping it", async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path'])
        const play = vi.spyOn(playerStore, 'play').mockImplementation(() => {})
        showMenu()
        openTab()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))
        const title = rowOf('Moonlit Path').querySelector<HTMLButtonElement>('button.library-row-title')
        expect(title?.getAttribute('aria-label')).toBe('Play "Moonlit Path" without saving it')
        title?.click()
        title?.click()
        await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
        const [song, start] = play.mock.calls[0]
        expect(song instanceof RecordedSong || song instanceof ComposedSong).toBe(true)
        expect(song.name).toBe('Moonlit Path')
        expect(start).toBe(0)
        expect(await songService.getSongs()).toEqual([])
        await vi.waitFor(() => expect(logger.pillState.visible).toBe(false))
    })

    it('reads a file with a Reader Pass signed out: the tab runs the check, as the library\'s pages do, and asks for the pass as a song\'s button is near', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path'])
        vi.spyOn(playerStore, 'play').mockImplementation(() => {})
        const passes = () => harness?.standIn.calls.filter(call => call === 'library.readerPass').length ?? 0
        showMenu()
        openTab()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(passes()).toBe(0)
        // Asked for as the keyboard comes onto a song, so that it is ready by the press.
        const title = rowOf('Moonlit Path').querySelector<HTMLButtonElement>('button.library-row-title')
        title?.dispatchEvent(new FocusEvent('focusin', {bubbles: true}))
        await vi.waitFor(() => expect(passes()).toBeGreaterThan(0))
        title?.click()
        await vi.waitFor(() => expect(harness?.standIn.fileReads).toHaveLength(1))
        expect(harness?.standIn.fileReads[0]?.pass).toMatch(/^stand-in-pass-/)
    })

    it('asks for no pass on opening the Player, its tab closed, nor in the open tab while it shows no song', async () => {
        harness = await startHarness({signedIn: false})
        const passes = () => harness?.standIn.calls.filter(call => call === 'library.readerPass').length ?? 0
        showMenu()
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(passes()).toBe(0)
        openTab()
        await vi.waitFor(() => expect(text(tab())).toContain(`No songs for ${APP_NAMES[GAME]} yet.`))
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(passes()).toBe(0)
        expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull()
    })

    it("a row has one way to play: its play button plays on the Player's keyboard, as its title does, and starts no listen", async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path'])
        const play = vi.spyOn(playerStore, 'play').mockImplementation(() => {})
        const listen = vi.spyOn(listenStore, 'listen')
        showMenu()
        openTab()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))
        expect(target.querySelector('.library-tab .listen-button')).toBeNull()
        const button = rowOf('Moonlit Path').querySelector<HTMLButtonElement>('button.library-row-listen')
        expect(button?.getAttribute('aria-label')).toBe('Play "Moonlit Path" without saving it')
        button?.click()
        button?.click()
        await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
        expect(play.mock.calls[0][0].name).toBe('Moonlit Path')
        expect(play.mock.calls[0][1]).toBe(0)
        expect(listen).not.toHaveBeenCalled()
        expect(listenStore.current).toBeNull()
        expect(await songService.getSongs()).toEqual([])

        // Through the same guard as the title: refused while notes are being recorded.
        await vi.waitFor(() => expect(logger.pillState.visible).toBe(false))
        menuProps.recording = true
        flushSync()
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('button.library-row-listen')?.click()
        expect(logger.toasts.map(toast => (toast.text ?? toast.heading))).toContain('Stop the recording before you play a song.')
        expect(play).toHaveBeenCalledTimes(1)
        expect(listen).not.toHaveBeenCalled()
    })

    it("Download takes the song into the person's songs, and then its check plays their copy", async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path'])
        const play = vi.spyOn(playerStore, 'play').mockImplementation(() => {})
        showMenu()
        openTab()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))

        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')?.click()
        await vi.waitFor(() => expect(rowOf('Moonlit Path').querySelector('.library-row-has')).not.toBeNull())
        const songs = await songService.getSongs()
        expect(songs).toHaveLength(1)
        expect(logger.toasts.map(toast => (toast.text ?? toast.heading))).toContain('Added "Moonlit Path" to your songs.')
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')?.click()
        await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
        expect(play.mock.calls[0][0].id).toBe(songs[0].id)
        expect(await songService.getSongs()).toHaveLength(1)
    })

    it('says it is offline, says when the library did not answer, and "Try again" asks again', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path'])
        harness.standIn.setOffline(true)
        Object.defineProperty(navigator, 'onLine', {value: false, configurable: true})
        showMenu()
        openTab()
        await vi.waitFor(() => expect(text(tab())).toContain('You are offline. The Song Library needs a connection.'))
        harness.standIn.setOffline(false)
        Object.defineProperty(navigator, 'onLine', {value: true, configurable: true})
        window.dispatchEvent(new Event('online'))
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))

        const list = vi.spyOn(harness.standIn.service.public.songs, 'list').mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        typeSearch('moon', true)
        await vi.waitFor(() => expect(text(tab())).toContain('Couldn\'t reach the Song Library.'))
        ;[...target.querySelectorAll<HTMLButtonElement>('.library-tab button')].find(button => text(button) === 'Try again')?.click()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))
        expect(list).toHaveBeenCalledTimes(2)
    })

    /** Holds the next file the service gives back until `release`. */
    function holdFile(h: Harness) {
        const real = h.standIn.service.public.songs.file
        const file = held<void>()
        const spy = vi.spyOn(h.standIn.service.public.songs, 'file').mockImplementationOnce(async query => { await file.promise; return real(query) })
        return {release: file.release, done: async () => { await spy.mock.results[0]?.value }}
    }

    async function pressTitle(title: string) {
        rowOf(title).querySelector<HTMLButtonElement>('button.library-row-title')?.click()
        await vi.waitFor(() => expect(logger.pillState.visible).toBe(true))
    }

    it('a song still loading when the tab is closed does not play', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path'])
        const play = vi.spyOn(playerStore, 'play').mockImplementation(() => {})
        showMenu()
        openTab()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))
        const file = holdFile(harness)
        await pressTitle('Moonlit Path')
        openTab()
        file.release()
        await file.done()
        await vi.waitFor(() => expect(logger.pillState.visible).toBe(false))
        expect(play).not.toHaveBeenCalled()
    })

    it('a song still loading does not take the place of what the person started in the Player meanwhile', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path'])
        showMenu()
        openTab()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))
        const file = holdFile(harness)
        await pressTitle('Moonlit Path')
        const practising = buildComposedSong()
        playerStore.practice(practising, 0)
        file.release()
        await file.done()
        await vi.waitFor(() => expect(logger.pillState.visible).toBe(false))
        expect(playerStore.song).toBe(practising)
        expect(playerStore.eventType).toBe('practice')
    })

    it('plays nothing over notes being recorded, pressed during the recording or begun while it loads, and says why', async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path'])
        const play = vi.spyOn(playerStore, 'play').mockImplementation(() => {})
        const file = vi.spyOn(harness.standIn.service.public.songs, 'file')
        showMenu()
        openTab()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))
        menuProps.recording = true
        flushSync()
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('button.library-row-title')?.click()
        expect(logger.toasts.map(toast => (toast.text ?? toast.heading))).toContain('Stop the recording before you play a song.')
        expect(file).not.toHaveBeenCalled()

        menuProps.recording = false
        logger.clearToasts()
        flushSync()
        file.mockRestore()
        const held = holdFile(harness)
        await pressTitle('Moonlit Path')
        menuProps.recording = true
        flushSync()
        held.release()
        await held.done()
        await vi.waitFor(() => expect(logger.toasts.map(toast => (toast.text ?? toast.heading))).toContain('Stop the recording before you play a song.'))
        expect(play).not.toHaveBeenCalled()
    })

    it("the person's own copy goes through the same guard: closed meanwhile, it does not play", async () => {
        harness = await startHarness({signedIn: false})
        await seed(harness, ['Moonlit Path'])
        const play = vi.spyOn(playerStore, 'play').mockImplementation(() => {})
        showMenu()
        openTab()
        await vi.waitFor(() => expect(titles()).toEqual(['Moonlit Path']))
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')?.click()
        await vi.waitFor(() => expect(rowOf('Moonlit Path').querySelector('.library-row-has')).not.toBeNull())
        const stored = held<void>()
        const real = songService.getSongById.bind(songService)
        // Every read is held: another one than the press's may come first.
        const getSong = vi.spyOn(songService, 'getSongById').mockImplementation(async id => { await stored.promise; return real(id) })
        menuProps.recording = true
        flushSync()
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')?.click()
        expect(logger.toasts.map(toast => (toast.text ?? toast.heading))).toContain('Stop the recording before you play a song.')
        menuProps.recording = false
        flushSync()
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')?.click()
        await vi.waitFor(() => expect(getSong).toHaveBeenCalled())
        openTab()
        stored.release()
        await getSong.mock.results[0].value
        await vi.waitFor(() => expect(logger.pillState.visible).toBe(false))
        expect(play).not.toHaveBeenCalled()
        // Open, the same press plays it.
        openTab()
        rowOf('Moonlit Path').querySelector<HTMLButtonElement>('.library-row-download')?.click()
        await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    })
})
