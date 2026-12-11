import {flushSync, mount, unmount, type Component} from 'svelte'
import {rememberedOf} from './remembered'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// A Published Song's page (src/lib/components/music/library/SongPage.svelte; the interface study,
// 3.5, 3.7, 3.8, 3.10 and 3.14), against the stand-in of the music App Service
// (test/musicHarness.svelte.ts): the page in each state, each action, the Reviews and the person's
// own, reporting, and what was made from the song. The page's address is a reactive stand-in for
// SvelteKit's (test/libraryAddress.svelte.ts), which a goto changes a moment later.

vi.mock('$app/navigation', async () => {
    const {goTo} = await import('./libraryAddress.svelte')
    return {goto: vi.fn(goTo), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}
})
/** The site's base, '' at the root of the site: a build not at the root puts its own before every address. */
const paths = vi.hoisted(() => ({base: ''}))
vi.mock('$app/paths', () => ({
    resolve: (path: string, params: Record<string, string> = {}) => paths.base + path.replace(/\[(\w+)=\w+\]/g, (_found, key: string) => params[key] ?? ''),
    asset: (file: string) => `${paths.base}/${file}`,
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

import {ANA, clearLibraryKept, startHarness, testSync, visited, type Harness} from './musicHarness.svelte'
import {SIGNED_OUT_STATE} from '../src/lib/sync/engine'
import {liveProps, openAt, testPage} from './libraryAddress.svelte'
import SongPage from '../src/lib/components/music/library/SongPage.svelte'
import LibraryListenBar from '../src/lib/components/music/library/LibraryListenBar.svelte'
import ReportNote from '../src/lib/components/music/ReportNote.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {listenStore} from '../src/lib/stores/ListenStore.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {goto} from '$app/navigation'
import {playHandedSong, type HandedMode} from '../src/lib/stores/PlayerSongRoute'
import {readSongIdParam} from '../src/lib/music/library/addresses'
import {readSignInMark} from '../src/lib/music/signInReturn'
import {BROWSER_DIALOGS} from '../src/lib/music/noticeDialogs.svelte'
import {RecordedSong} from '../src/lib/core/Songs/RecordedSong'
import {ComposedSong} from '../src/lib/core/Songs/ComposedSong.svelte'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {REMIXES_SHOWN, type ReviewScore} from '../src/lib/music/contract'
import {APP_NAME} from '../src/lib/core/legacyConfig'
import {buildComposedSong, buildRecordedSong} from './builders'
import {accessibleName} from './accessibleName'
import {music} from '../src/lib/music/switch.svelte'

const OTHER_APP_NAME = APP_NAME === 'Sky' ? 'Genshin' : 'Sky'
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
const button = (name: string) => {
    const found = [...target.querySelectorAll('button')].find(candidate => text(candidate) === name)
    if (found === undefined) throw new Error(`no button "${name}" in: ${text()}`)
    return found
}
/** A button by the words it starts with: a button's tooltip, and a tile's line under its name, are part of its text. */
const action = (name: string) => {
    const found = [...target.querySelectorAll('button')].find(candidate => text(candidate) === name || text(candidate).startsWith(`${name} `))
    if (found === undefined) throw new Error(`no button "${name}" in: ${text()}`)
    return found
}
const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))
/** Waits until no score is being sent. */
const sent = () => vi.waitFor(() => expect(target.querySelector('.your-review-sending')).toBeNull())
const title = () => target.querySelector('.song-title')
/** The five stars of a score, by its name: each of the three is picked with five stars. */
const stars = (name = 'Overall') => [...target.querySelectorAll<HTMLButtonElement>(`.score-input[aria-label="${name}"] .score-button`)]
const pressed = (buttons: HTMLButtonElement[]) => buttons.findIndex(one => one.getAttribute('aria-pressed') === 'true') + 1
/** The hero's row of figures, each its name and its value, as the list of terms reads them. */
const figures = () => [...target.querySelectorAll('.song-stats .song-stat')].map(stat => [text(stat.querySelector('dt')), text(stat.querySelector('dd'))])
/** The status line of "Your review", for screen readers. */
const said = () => text(target.querySelector('.your-review-said'))
// What the tab keeps for later (a score, a form), leaving out the reader pass it keeps for its life.
const keptInTab = () => Object.keys(sessionStorage).filter(key => !key.endsWith('_reader_pass')).length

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

/**
 * A song of sixty columns of notes, whose sheet is many rows long: each column at the usual tempo
 * (one frame each, in a chunk of its own), or all at a slower one (one chunk of sixty frames).
 */
function longFileOf(name: string, tempoChanger: 0 | 1) {
    const song = buildComposedSong()
    for (let column = 0; column < 60; column++) {
        song.columns[column] = song.columns[0].clone()
        song.columns[column].tempoChanger = tempoChanger
    }
    return new File([encodeSongFile({...song.serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
}

interface Seed {
    readonly title: string
    readonly artist?: string
    readonly description?: string
    readonly other?: boolean
    readonly reviews?: readonly ReviewScore[]
    readonly downloads?: number
    readonly remixOf?: string
    readonly author?: {readonly id: string; readonly displayName: string}
    readonly file?: File
}

/** Publishes `songs` as Ben (or their author), one after another; answers their IDs by title. */
async function seed(h: Harness, songs: readonly Seed[]): Promise<Record<string, string>> {
    h.standIn.addAuthor(BEN, 'ben_plays', {picture: 'harp'})
    h.standIn.checkAccountName(BEN.id, true)
    const ids: Record<string, string> = {}
    for (const [index, song] of songs.entries()) {
        const id = await h.standIn.addSong({
            author: song.author?.id ?? BEN.id,
            title: song.title,
            artist: song.artist,
            description: song.description,
            categories: ['anime'],
            remixOf: song.remixOf,
            file: song.file ?? fileOf(song.title, song.other),
            publishedAt: Date.UTC(2026, 10, 3) - index * 60_000,
        })
        for (const [at, overall] of (song.reviews ?? []).entries())
            h.standIn.addReview(id, `profile-listener-${String(at).padStart(4, '0')}`, {overall, accuracy: 4, playability: at % 2 === 0 ? 5 : undefined})
        if (song.downloads !== undefined) h.standIn.addDownloads(id, [], song.downloads)
        ids[song.title] = id
    }
    return ids
}

/** Opens the page of the song `id` and waits for its title. */
async function openSong(id: string) {
    openAt(`/library/song/${id}`)
    show(SongPage)
    await vi.waitFor(() => expect(title()).not.toBeNull())
}

/** The person's songs Downloaded from the Published Song `id`. */
async function copiesOf(id: string) {
    return (await songService.getSongs()).filter(song => rememberedOf(song.library)?.downloadedFrom?.id === id)
}

/** Opens the page's "⋯" and presses the row named `name`. */
function pressMenu(name: string) {
    target.querySelector<HTMLButtonElement>('.song-more .song-button')?.click()
    flushSync()
    const row = [...target.querySelectorAll<HTMLButtonElement>('.song-more .floating-dropdown-children button')].find(one => text(one).startsWith(name))
    if (row === undefined) throw new Error(`no menu row "${name}"`)
    return row
}

/**
 * Presses "Sign in" in "Your review" of the song `songId`, shown signed out with a score pressed;
 * answers the mark the sign-in carries in the address it comes back to, and closes the page, as the
 * browser leaves for the accounts site.
 */
async function signInFrom(songId: string): Promise<string> {
    // The browser's own address, which a sign-in comes back to.
    window.history.replaceState(null, '', `/library/song/${songId}`)
    button('Sign in').click()
    await vi.waitFor(() => expect(visited).toHaveLength(1))
    const returnTo = new URL(visited[0]).searchParams.get('return_to')
    if (returnTo === null) throw new Error('the sign-in comes back nowhere')
    const back = new URL(returnTo)
    expect(back.pathname).toBe(`/library/song/${songId}`)
    const mark = readSignInMark(back)
    if (mark === null) throw new Error('the sign-in carries no mark')
    closePage()
    return mark
}

beforeEach(() => {
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    logger.hidePill()
    localStorage.clear()
    sessionStorage.clear()
    openAt('/library/song')
})

afterEach(async () => {
    closePage()
    asyncPromptStore.clearAll()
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
    window.history.replaceState(null, '', '/')
    paths.base = ''
})

describe('the page in each state', () => {
    it('shows the title block, its facts, the description, the categories, the row of figures and the Reviews\' average', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Starfall Overture', artist: 'Some Artist', description: 'A cover.\nThe second half is harder.', reviews: [5, 4, 5, 3], downloads: 1282}])
        await openSong(ids['Starfall Overture'])
        expect(text(title())).toBe('Starfall Overture')
        expect(text(target.querySelector('.song-credit'))).toContain('Original artist: Some Artist')
        const author = target.querySelector('.song-author')
        expect(author?.getAttribute('href')).toBe(`/library/author/${BEN.id}/ben-plays`)
        expect(author?.getAttribute('aria-label')).toBe('Published by Ben')
        // The display name, or the handle where there is none: never both.
        expect(text(author)).toBe('Ben')
        const facts = [...target.querySelectorAll('.song-facts .fact-pill')].map(pill => text(pill))
        expect(facts[0]).toBe('Composed')
        expect(facts[1]).toMatch(/^(Very easy|Easy|Medium|Hard|Very hard)$/)
        // One instrument has a key for every note: named once the song's file is read.
        expect(facts[2]).toMatch(/^Playable on (one instrument|\w[\w ]*)$/)
        expect(facts[3]).toMatch(/^\d+:\d\d$/)
        expect(facts).toHaveLength(5)
        expect(text(target.querySelector('.reviews-average'))).toBe('★ 4.3 4 reviews')
        expect(target.querySelector('.song-description')?.textContent).toBe('A cover.\nThe second half is harder.')
        expect(target.querySelector('.song-category a')?.getAttribute('href')).toBe('/library?category=anime')
        expect(target.querySelector('.song-edited-from')).toBeNull()
        expect(figures()).toEqual([['Downloads', '1.3K'], ['Published', 'Nov 3, 2026'], ['Tempo', expect.stringMatching(/^\d+ BPM$/)], ['Notes', expect.stringMatching(/^\d+$/)]])
        expect(document.title).toContain('Starfall Overture')
    })

    it('marks a song made for the other game, and lists no Remixes where there are none', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', other: true}])
        await openSong(ids['Moonlit Path'])
        expect(text(target.querySelector('.song-game-mark .fact-pill'))).toMatch(/^Made for (Sky|Genshin) Music$/)
        expect(target.querySelector('.song-made-from')).toBeNull()
    })

    it('shows the shape of the title block while the song loads', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const real = harness.standIn.service.public.songs.get
        let release: () => void = () => {}
        vi.spyOn(harness.standIn.service.public.songs, 'get').mockImplementation(async input => {
            await new Promise<void>(resolve => { release = resolve })
            return real(input)
        })
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(target.querySelector('.song-placeholder')).not.toBeNull())
        expect(target.querySelector('[aria-busy="true"]')).not.toBeNull()
        expect(title()).toBeNull()
        release()
        await vi.waitFor(() => expect(text(title())).toBe('Moonlit Path'))
        expect(target.querySelector('.song-placeholder')).toBeNull()
    })

    it('says a song is not in the library any more, and offers the person\'s copy when they have one', async () => {
        harness = await startHarness({signedIn: false})
        const gone = 'song00000000000099'
        openAt(`/library/song/${gone}`)
        show(SongPage)
        await vi.waitFor(() => expect(text()).toContain('This song is no longer in the Song Library.'))
        expect(text()).not.toContain('You still have your downloaded copy.')
        expect(() => button('Open')).toThrow()
        closePage()

        const copy = await songService.addSong({...buildComposedSong().serialize(), name: 'Mine', library: {downloadedFrom: {id: gone, version: 2}}})
        show(SongPage)
        await vi.waitFor(() => expect(text()).toContain('You still have your downloaded copy.'))
        button('Open').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {id: copy}}}))
        button('Back to the Song Library').click()
        expect(goto).toHaveBeenLastCalledWith('/library')
    })

    it('takes an address with no song in it as not found, and asks the service nothing', async () => {
        harness = await startHarness({signedIn: false})
        const get = vi.spyOn(harness.standIn.service.public.songs, 'get')
        openAt('/library/song/..%2F..%2Fx')
        show(SongPage)
        await vi.waitFor(() => expect(text()).toContain('This song is no longer in the Song Library.'))
        expect(get).not.toHaveBeenCalled()
        expect(readSongIdParam('song00000000000001')).toBe('song00000000000001')
        expect(readSongIdParam('short')).toBeNull()
        expect(readSongIdParam(undefined)).toBeNull()
    })

    it('says it is offline, with the way back to the library', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        harness.standIn.setOffline(true)
        Object.defineProperty(navigator, 'onLine', {value: false, configurable: true})
        await (async () => {
            openAt(`/library/song/${ids['Moonlit Path']}`)
            show(SongPage)
        })()
        await vi.waitFor(() => expect(text()).toContain('You are offline. The Song Library needs a connection.'))
        expect(() => button('Try again')).toThrow()
        // Back online, the song is asked again.
        harness.standIn.setOffline(false)
        Object.defineProperty(navigator, 'onLine', {value: true, configurable: true})
        window.dispatchEvent(new Event('online'))
        await vi.waitFor(() => expect(text(title())).toBe('Moonlit Path'))
    })

    it('says when it was asked too often, or got no answer, and "Try again" asks again', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        harness.standIn.limitFor(60)
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(text()).toContain('Too many requests. Try again in 1 minute.'))
        harness.standIn.limitFor(0)
        button('Try again').click()
        await vi.waitFor(() => expect(text(title())).toBe('Moonlit Path'))
        closePage()

        vi.spyOn(harness.standIn.service.public.songs, 'get').mockRejectedValueOnce(new Error('broken'))
        show(SongPage)
        await vi.waitFor(() => expect(text()).toContain('Couldn\'t reach the Song Library.'))
        button('Try again').click()
        await vi.waitFor(() => expect(text(title())).toBe('Moonlit Path'))
    })

    it('uses an answer only for the song it was asked for', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        const real = harness.standIn.service.public.songs.get
        let releaseFirst: () => void = () => {}
        const get = vi.spyOn(harness.standIn.service.public.songs, 'get').mockImplementation(async input => {
            if (input.id === ids['Moonlit Path']) await new Promise<void>(resolve => { releaseFirst = resolve })
            return real(input)
        })
        openAt(`/library/song/${ids['Moonlit Path']}`)
        show(SongPage)
        await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1))
        openAt(`/library/song/${ids['River Song']}`)
        flushSync()
        await vi.waitFor(() => expect(text(title())).toBe('River Song'))
        const first = get.mock.results[0].value
        releaseFirst()
        await first
        flushSync()
        expect(text(title())).toBe('River Song')
    })
})

describe('the page\'s "⋯"', () => {
    it('is named "More options", and each of its rows by its words, as a screen reader says them', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Starfall Overture'}])
        await openSong(ids['Starfall Overture'])
        const more = target.querySelector<HTMLButtonElement>('.song-more .song-button')
        if (more === null) throw new Error('no "⋯"')
        expect(accessibleName(more)).toBe('More options')
        expect(more.getAttribute('aria-expanded')).toBe('false')
        more.click()
        flushSync()
        expect(more.getAttribute('aria-expanded')).toBe('true')
        const rows = [...target.querySelectorAll('.song-more .floating-dropdown-children button')].map(accessibleName)
        expect(rows).toEqual(['Share', 'Report'])
    })
})

describe('the actions', () => {
    it('Listen plays the song here, with the mini player', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        // The mini player is the library layout's, beside the page.
        show(LibraryListenBar)
        target.querySelector<HTMLButtonElement>('.song-actions .listen-button')?.click()
        await vi.waitFor(() => expect(listenStore.current?.key).toBe(`library:${ids['Moonlit Path']}:1`))
        await vi.waitFor(() => expect(target.querySelector('.mini-player')).not.toBeNull())
    })

    it('reads the song\'s file with the Reader Pass, got with the check as the page opened', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        // The sheet reads the file; the pass was asked for, the check run (the stand-in, with no site
        // key), and asked for again with its token.
        await vi.waitFor(() => expect(harness?.standIn.fileReads.length).toBeGreaterThan(0))
        const reads = harness.standIn.fileReads
        expect(reads.every(read => read.pass?.startsWith('stand-in-pass-'))).toBe(true)
        expect(harness.standIn.calls.filter(call => call === 'library.readerPass')).toHaveLength(2)
        expect(target.querySelector('.reader-check')).not.toBeNull()
        expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull()
    })

    it('Play opens the song in the Player without keeping it, converted when it is the other game\'s', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', other: true}])
        await openSong(ids['Moonlit Path'])
        action('Play').click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        const handed = testPage.state.handedSong
        if (handed === undefined || !('unsaved' in handed)) throw new Error('no song handed over')
        expect(vi.mocked(goto).mock.calls.at(-1)).toEqual(['/player', {state: {handedSong: {unsaved: handed.unsaved}}}])
        const played: {song: RecordedSong | ComposedSong; mode: HandedMode}[] = []
        expect(await playHandedSong(handed, {ready: Promise.resolve(), untouched: () => true, play: (song, mode) => played.push({song, mode})})).toBe(true)
        expect(played).toHaveLength(1)
        expect(played[0].mode).toBe('play')
        expect(played[0].song.name).toBe('Moonlit Path')
        expect(played[0].song.serialize().data.appName).toBe(APP_NAME)
        expect(await songService.getSongs()).toEqual([])
        expect(harness.standIn.calls).not.toContain('library.countDownload')
        // Handed over once: Back to the same entry hands nothing.
        expect(await playHandedSong(handed, {ready: Promise.resolve(), untouched: () => true, play: () => played.push(played[0])})).toBe(false)
    })

    it('Practice takes the song into the person\'s songs first, in the same press, and Approach then opens that copy', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        const practice = action('Practice')
        expect(practice.getAttribute('aria-label')).toBe('Practice "Moonlit Path" on the keyboard. Downloads the song first')
        practice.click()
        practice.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        const copies = await copiesOf(ids['Moonlit Path'])
        expect(copies).toHaveLength(1)
        const copy = copies[0].id
        expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {id: copy, mode: 'practice'}}})
        expect(harness.standIn.calls.filter(call => call === 'library.countDownload')).toHaveLength(1)
        expect(toasts()).toContain('Downloaded "Moonlit Path".')

        // The Player starts the copy in the mode it was handed in.
        const handed = testPage.state.handedSong
        if (handed === undefined) throw new Error('no song handed over')
        const modes: HandedMode[] = []
        expect(await playHandedSong(handed, {ready: Promise.resolve(), untouched: () => true, play: (_song, mode) => modes.push(mode)})).toBe(true)
        expect(modes).toEqual(['practice'])

        openAt(`/library/song/${ids['Moonlit Path']}`)
        await vi.waitFor(() => expect(action('Approach').getAttribute('aria-label')).toBe('Play "Moonlit Path" in Approach mode'))
        action('Approach').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {id: copy, mode: 'approaching'}}}))
        expect(await copiesOf(ids['Moonlit Path'])).toHaveLength(1)
    })

    it('Download takes the song into the person\'s songs, and "Download again" makes a second copy, saying so', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        button('Download').click()
        await vi.waitFor(() => expect(button('Download again')).toBeTruthy())
        expect(await copiesOf(ids['Moonlit Path'])).toHaveLength(1)
        expect(toasts()).toContain('Downloaded "Moonlit Path".')
        button('Download again').click()
        await vi.waitFor(async () => expect(await copiesOf(ids['Moonlit Path'])).toHaveLength(2))
        await vi.waitFor(() => expect(toasts()).toContain('Downloaded another copy of "Moonlit Path".'))
    })

    it('"Edit a copy" downloads the song and opens it in the composer', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        action('Edit a copy').click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        const copies = await copiesOf(ids['Moonlit Path'])
        expect(copies).toHaveLength(1)
        expect(goto).toHaveBeenLastCalledWith(`/composer?songId=${copies[0].id}`)
    })

    it('"Edit a copy" of a recorded song makes one composed song to edit, remembering it, counted as one Download', async () => {
        harness = await startHarness({signedIn: false})
        const recorded = buildRecordedSong().serialize()
        const file = new File([encodeSongFile({...recorded, name: 'Moonlit Path'})], 'song.json.gz', {type: 'application/gzip'})
        const ids = await seed(harness, [{title: 'Moonlit Path', file}])
        const songId = ids['Moonlit Path']
        const downloads = async () => {
            const got = await harness?.standIn.service.public.songs.get({id: songId})
            return got?.ok ? got.value.song.downloads : -1
        }
        const before = await downloads()
        await openSong(songId)
        action('Edit a copy').click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        const songs = await songService.getSongs()
        expect(songs).toHaveLength(1)
        expect(songs[0].type).toBe('composed')
        expect(songs[0].name).toBe('Moonlit Path')
        expect(rememberedOf(songs[0].library)).toEqual({downloadedFrom: {id: songId, version: 1}})
        expect(goto).toHaveBeenLastCalledWith(`/composer?songId=${songs[0].id}`)
        expect(await downloads()).toBe(before + 1)

        // A new copy of one the person has, recorded: again one song, composed, and no second recording.
        await songService._clearAll()
        songsStore.songs.splice(0, songsStore.songs.length)
        const mine = await songService.addSong({...recorded, name: 'Moonlit Path', library: {downloadedFrom: {id: songId, version: 1}}})
        // Added around the store, so the store is told, as the App's own adds tell it: the page looks
        // for the person's copy again when their list changes.
        await songsStore.sync()
        openAt(`/library/song/${songId}`)
        await vi.waitFor(() => expect(button('Download again')).toBeTruthy())
        action('Edit a copy').click()
        await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
        asyncPromptStore.answerSelect('new')
        await vi.waitFor(async () => expect(await songService.getSongs()).toHaveLength(2))
        const made = (await songService.getSongs()).find(song => song.id !== mine)
        expect(made?.type).toBe('composed')
        expect(rememberedOf(made?.library)).toEqual({downloadedFrom: {id: songId, version: 1}})
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/composer?songId=${made?.id}`))
        expect(await downloads()).toBe(before + 2)
    })

    it('Share copies the address of the song\'s page in the App and says so, never the device\'s share sheet', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        // The address bar says more than the page's own address: what it says is not what is copied.
        window.history.replaceState(null, '', `/library/song/${ids['Moonlit Path']}/moonlit-path&music-demo`)
        await openSong(ids['Moonlit Path'])
        const writeText = vi.fn(async () => {})
        Object.defineProperty(navigator, 'clipboard', {value: {writeText}, configurable: true})
        // A device with a share sheet: Share does not open it. The address is the page's own, with
        // ?from=share, as every share of a Library song is (decision 0023).
        const share = vi.fn(async () => {})
        Object.defineProperty(navigator, 'share', {value: share, configurable: true})
        try {
            pressMenu('Share').click()
            await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/library/song/${ids['Moonlit Path']}/moonlit-path?from=share`))
            await vi.waitFor(() => expect(toasts()).toContain('Song link copied.'))
            expect(share).not.toHaveBeenCalled()
        } finally {
            Reflect.deleteProperty(navigator, 'share')
        }

        // A copy refused says so, and says nothing was copied.
        logger.clearToasts()
        writeText.mockRejectedValueOnce(new Error('refused'))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        pressMenu('Share').click()
        await vi.waitFor(() => expect(toasts()).toContain('Couldn\'t copy the song link.'))
        expect(toasts()).not.toContain('Song link copied.')
        closePage()

        // Under the site's base, the address carries it.
        paths.base = '/skyMusic'
        await openSong(ids['Moonlit Path'])
        pressMenu('Share').click()
        await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/skyMusic/library/song/${ids['Moonlit Path']}/moonlit-path?from=share`))
    })

    it('offline once shown, says so and disables what needs a connection; the file read already still plays', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        await vi.waitFor(() => expect(target.querySelector('.song-sheet-place > :not(.song-sheet-waiting)')).not.toBeNull())
        Object.defineProperty(navigator, 'onLine', {value: false, configurable: true})
        window.dispatchEvent(new Event('offline'))
        flushSync()
        expect(text(target.querySelector('.song-offline-line'))).toBe('You are offline.')
        for (const name of ['Download', 'Practice', 'Approach', 'Edit a copy']) expect(action(name).disabled, name).toBe(true)
        // The song's file came with the page, for its sheet: listening and playing need nothing more.
        for (const name of ['Play', 'Listen']) expect(action(name).disabled, name).toBe(false)
        expect(stars().every(star => star.disabled)).toBe(true)
        expect(text(target.querySelector('.your-review'))).toContain('You are offline.')
        expect(pressMenu('Report').disabled).toBe(true)
    })
})

describe("one's own Published Song", () => {
    it('with their song here, offers "View in my songs" for Download and Edit for "Edit a copy", and plays, practises and edits their song', async () => {
        harness = await startHarness({signedIn: true})
        const publishedId = (await seed(harness, [{title: 'Starfall Overture', author: ANA}]))['Starfall Overture']
        const mine = await songService.addSong({...buildComposedSong().serialize(), name: 'Starfall Overture', library: {publishedAs: {id: publishedId}}})
        await openSong(publishedId)
        await vi.waitFor(() => expect(button('View in my songs')).toBeTruthy())
        const names = [...target.querySelectorAll('.song-actions button, .song-open button')].map(one => text(one))
        expect(names.some(name => name.startsWith('Download'))).toBe(false)
        expect(names.some(name => name.startsWith('Edit a copy'))).toBe(false)
        // Practising takes nothing into their songs: it is there.
        expect(action('Practice').getAttribute('aria-label')).toBe('Practice "Starfall Overture" on the keyboard')
        button('View in my songs').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {reveal: mine}}}))
        openAt(`/library/song/${publishedId}`)
        await vi.waitFor(() => expect(action('Play').disabled).toBe(false))
        action('Play').click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalledTimes(2))
        expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {id: mine}}})
        openAt(`/library/song/${publishedId}`)
        await vi.waitFor(() => expect(action('Approach').disabled).toBe(false))
        action('Approach').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {id: mine, mode: 'approaching'}}}))
        // Edit opens their song itself in the composer: no copy made.
        openAt(`/library/song/${publishedId}`)
        await vi.waitFor(() => expect(action('Edit').disabled).toBe(false))
        expect(action('Edit').getAttribute('aria-label')).toBe('Edit "Starfall Overture" in the Composer')
        action('Edit').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/composer?songId=${mine}`))
        expect(await songService.getSongs()).toHaveLength(1)
    })

    it('with their Download of it from before, that is their song: "View in my songs", and "Publish update" opens the form for it as this song', async () => {
        harness = await startHarness({signedIn: true})
        const publishedId = (await seed(harness, [{title: 'Starfall Overture', author: ANA}]))['Starfall Overture']
        const mine = await songService.addSong({...buildComposedSong().serialize(), name: 'Starfall Overture', library: {downloadedFrom: {id: publishedId, version: 1}}})
        await openSong(publishedId)
        await vi.waitFor(() => expect(button('View in my songs')).toBeTruthy())
        button('Publish update').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/publish?song=${mine}&as=${publishedId}`, {replace: false, state: {publishOpenedInApp: true}}))
    })

    it('a remix of it the person published as another song is not their song for it, nor their Download of it of the other game', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Starfall Overture', author: ANA}, {title: 'Starfall Remix', author: ANA}, {title: 'Ported Tune', author: ANA, other: true}])
        const serialized = buildComposedSong().serialize()
        await songService.addSong({...serialized, name: 'Starfall Remix', library: {downloadedFrom: {id: ids['Starfall Overture'], version: 1}, publishedAs: {id: ids['Starfall Remix']}}})
        await songService.addSong({...serialized, name: 'Ported Tune', library: {downloadedFrom: {id: ids['Ported Tune'], version: 1}}})
        /** Waits for the page to have looked for the person's song for the song open. */
        const settled = async () => { for (let turn = 0; turn < 5; turn++) await new Promise(resolve => setTimeout(resolve, 10)) }
        // The person has a song from it, the remix: as for anyone, Download again.
        await openSong(ids['Starfall Overture'])
        await vi.waitFor(() => expect(button('Download again')).toBeTruthy())
        await settled()
        expect([...target.querySelectorAll('button')].some(one => text(one) === 'View in my songs')).toBe(false)
        expect([...target.querySelectorAll('button')].some(one => text(one) === 'Publish update')).toBe(false)
        // Their Download of their song of the other game: no new file can publish it again.
        await openSong(ids['Ported Tune'])
        await vi.waitFor(() => expect(button('Download again')).toBeTruthy())
        await settled()
        expect([...target.querySelectorAll('button')].some(one => text(one) === 'View in my songs')).toBe(false)
    })

    it('without their song on this device, is as for anyone: a Download is how they get it back', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Starfall Overture', author: ANA}])
        await openSong(ids['Starfall Overture'])
        await vi.waitFor(() => expect(button('Download')).toBeTruthy())
        expect(action('Edit a copy')).toBeTruthy()
        expect([...target.querySelectorAll('button')].some(one => text(one) === 'View in my songs')).toBe(false)
    })

    it("the rows of their own songs offer their song in the place of Download, as a song they have", async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        Object.assign(ids, await seed(harness, [{title: 'Starfall Overture', author: ANA, remixOf: ids['Moonlit Path']}]))
        await songService.addSong({...buildComposedSong().serialize(), name: 'Starfall Overture', library: {publishedAs: {id: ids['Starfall Overture']}}})
        await openSong(ids['Moonlit Path'])
        const row = () => target.querySelector(`[data-library-song="${ids['Starfall Overture']}"]`)
        await vi.waitFor(() => expect(row()).not.toBeNull())
        await vi.waitFor(() => expect(row()?.querySelector('.song-card-has')).not.toBeNull())
        expect(row()?.querySelector('.song-card-download')?.getAttribute('aria-label')).toBe('In your songs. Open "Starfall Overture" in Play & Practice')
    })
})

describe('an action that waits', () => {
    /** Holds back every file the service sends until `release` is called. */
    function holdFiles(h: Harness) {
        const real = h.standIn.service.public.songs.file
        let release: () => void = () => {}
        const held = new Promise<void>(resolve => { release = resolve })
        const file = vi.spyOn(h.standIn.service.public.songs, 'file').mockImplementation(async input => {
            await held
            return real(input)
        })
        return {release: () => release(), file}
    }

    it('Practice goes nowhere once another song was opened, and the song it took stays in the person\'s songs', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        const {release} = holdFiles(harness)
        await openSong(ids['Moonlit Path'])
        action('Practice').click()
        await vi.waitFor(() => expect(button('Download').disabled).toBe(true))
        openAt(`/library/song/${ids['River Song']}`)
        await vi.waitFor(() => expect(text(title())).toBe('River Song'))
        release()
        await vi.waitFor(() => expect(toasts()).toContain('Downloaded "Moonlit Path".'))
        expect(await copiesOf(ids['Moonlit Path'])).toHaveLength(1)
        await vi.waitFor(() => expect(action('Play').disabled).toBe(false))
        expect(goto).not.toHaveBeenCalled()
    })

    it('Play and "Edit a copy" go nowhere once the page was left', async () => {
        harness = await startHarness({signedIn: false})
        // Two songs: the file Play read is kept, and read from the device at once the next time.
        const ids = await seed(harness, [{title: 'Moonlit Path'}, {title: 'River Song'}])
        const held = holdFiles(harness)
        const parse = vi.spyOn(songService, 'parseSong')
        await openSong(ids['Moonlit Path'])
        action('Play').click()
        flushSync()
        closePage()
        held.release()
        // The file came and was read as a song: Play would go now.
        await vi.waitFor(() => expect(parse).toHaveBeenCalled())
        expect(goto).not.toHaveBeenCalled()

        held.file.mockRestore()
        const again = holdFiles(harness)
        await openSong(ids['River Song'])
        action('Edit a copy').click()
        await vi.waitFor(() => expect(button('Download').disabled).toBe(true))
        closePage()
        again.release()
        await vi.waitFor(() => expect(toasts()).toContain('Downloaded "River Song".'))
        expect(await copiesOf(ids['River Song'])).toHaveLength(1)
        expect(goto).not.toHaveBeenCalled()
    })

    it('lets go of a song handed to the Player when the navigation does not arrive', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        const player = {ready: Promise.resolve(), untouched: () => true, play: () => {}}
        const handedBy = (call: number) => {
            const handed = vi.mocked(goto).mock.calls[call]?.[1]?.state?.handedSong
            if (handed === undefined) throw new Error('no song handed over')
            return handed
        }
        // A navigation that ended without arriving, as one a page stops does.
        vi.mocked(goto).mockImplementationOnce(async () => {})
        action('Play').click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalledTimes(1))
        await vi.mocked(goto).mock.results[0].value
        expect(await playHandedSong(handedBy(0), player)).toBe(false)
        // A navigation that failed.
        await vi.waitFor(() => expect(action('Play').disabled).toBe(false))
        vi.mocked(goto).mockRejectedValueOnce(new Error('not loaded'))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        action('Play').click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalledTimes(2))
        await vi.waitFor(() => expect(action('Play').disabled).toBe(false))
        expect(await playHandedSong(handedBy(1), player)).toBe(false)
    })

    it('"Edit a copy" asks, when the person has a copy, whether to open it or to make a new one', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const songId = ids['Moonlit Path']
        const mine = await songService.addSong({...buildComposedSong().serialize(), name: 'My Moonlit Path', library: {downloadedFrom: {id: songId, version: 1}}})
        await openSong(songId)
        await vi.waitFor(() => expect(button('Download again')).toBeTruthy())
        action('Edit a copy').click()
        await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
        const select = asyncPromptStore.selectState
        expect(select.question).toBe('You already have "Moonlit Path". Which copy do you want to edit?')
        expect(select.options.map(option => [option.value, option.text, option.description])).toEqual([
            ['open', 'Existing copy', 'Save edits to the copy you have.'],
            ['new', 'New copy', 'Download the song again and edit the new copy.'],
            ['cancel', 'Cancel', undefined],
        ])
        // The answer that changes nothing comes first, and has focus.
        expect(select.focus).toBe(0)
        asyncPromptStore.answerSelect('open')
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/composer?songId=${mine}`))
        expect(await copiesOf(songId)).toHaveLength(1)

        openAt(`/library/song/${songId}`)
        await vi.waitFor(() => expect(action('Edit a copy').disabled).toBe(false))
        action('Edit a copy').click()
        await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
        asyncPromptStore.answerSelect('new')
        await vi.waitFor(async () => expect(await copiesOf(songId)).toHaveLength(2))
        const made = (await copiesOf(songId)).find(copy => copy.id !== mine)
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/composer?songId=${made?.id}`))
        await vi.waitFor(() => expect(toasts()).toContain('Downloaded another copy of "Moonlit Path".'))

        openAt(`/library/song/${songId}`)
        await vi.waitFor(() => expect(action('Edit a copy').disabled).toBe(false))
        const calls = vi.mocked(goto).mock.calls.length
        action('Edit a copy').click()
        await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
        asyncPromptStore.answerSelect('cancel')
        await vi.waitFor(() => expect(action('Edit a copy').disabled).toBe(false))
        expect(goto).toHaveBeenCalledTimes(calls)
        expect(await copiesOf(songId)).toHaveLength(2)
    })

    it('opens the copy of the highest version when the person has several', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const songId = ids['Moonlit Path']
        const newer = await songService.addSong({...buildComposedSong().serialize(), name: 'Newer', library: {downloadedFrom: {id: songId, version: 2}}})
        await songService.addSong({...buildComposedSong().serialize(), name: 'Older', library: {downloadedFrom: {id: songId, version: 1}}})
        await openSong(songId)
        await vi.waitFor(() => expect(action('Approach').getAttribute('aria-label')).toBe('Play "Moonlit Path" in Approach mode'))
        action('Approach').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {id: newer, mode: 'approaching'}}}))
    })
})

describe('Reviews', () => {
    it('shows the average large with its count, the spread of the scores, and Accuracy and Playability', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', reviews: [5, 4, 5, 1, 3]}])
        await openSong(ids['Moonlit Path'])
        const summary = target.querySelector('.reviews-summary')
        expect(text(summary?.querySelector('.reviews-average'))).toBe('★ 3.6 5 reviews')
        expect([...(summary?.querySelectorAll('.reviews-spread-row') ?? [])].map(row => row.getAttribute('aria-label'))).toEqual([
            'Reviews giving 5 out of 5: 2', 'Reviews giving 4 out of 5: 1', 'Reviews giving 3 out of 5: 1', 'Reviews giving 2 out of 5: 0', 'Reviews giving 1 out of 5: 1',
        ])
        expect([...(summary?.querySelectorAll('.reviews-score') ?? [])].map(row => text(row))).toEqual(['Accuracy 4.0', 'Playability 5.0'])
    })

    it('says "Not enough reviews yet" under three, with the count', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', reviews: [5, 4]}])
        await openSong(ids['Moonlit Path'])
        expect(text(target.querySelector('.reviews-summary'))).toBe('Reviews 2 reviews Not enough reviews yet')
        expect(target.querySelector('.reviews-spread')).toBeNull()
        // No average anywhere on the page, the hero's figures included.
        expect(target.querySelector('.reviews-average')).toBeNull()
        expect(text(target.querySelector('.song-stats'))).not.toContain('★')
    })

    it('saves the overall score with one press, then each other score as pressed, and removes the review after asking', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const put = vi.spyOn(harness.standIn.service.reviews, 'put')
        await openSong(ids['Moonlit Path'])
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        expect(stars('Accuracy')).toHaveLength(0)
        stars()[3].click()
        flushSync()
        expect(pressed(stars())).toBe(4)
        await vi.waitFor(() => expect(toasts()).toContain('Review saved.'))
        expect(put).toHaveBeenLastCalledWith({songId: ids['Moonlit Path'], overall: 4})
        await vi.waitFor(() => expect(stars('Accuracy')).toHaveLength(5))
        expect(text(target.querySelector('.your-review'))).toContain('How closely the song matches the original music')

        stars('Accuracy')[4].click()
        await vi.waitFor(() => expect(put).toHaveBeenLastCalledWith({songId: ids['Moonlit Path'], overall: 4, accuracy: 5}))
        await sent()
        expect(pressed(stars('Accuracy'))).toBe(5)
        stars()[1].click()
        await vi.waitFor(() => expect(put).toHaveBeenLastCalledWith({songId: ids['Moonlit Path'], overall: 2, accuracy: 5}))
        await sent()
        expect(pressed(stars())).toBe(2)
        const own = await harness.standIn.service.reviews.getOwn({songId: ids['Moonlit Path']})
        expect(own.ok && own.value.review).toMatchObject({overall: 2, accuracy: 5, playability: null})

        button('Remove my review').click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe('Remove your review of "Moonlit Path"?')
        expect(asyncPromptStore.confirmState.safe).toBe(true)
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(toasts()).toContain('Review removed.'))
        expect(pressed(stars())).toBe(0)
        const gone = await harness.standIn.service.reviews.getOwn({songId: ids['Moonlit Path']})
        expect(gone.ok && gone.value.review).toBeNull()
    })

    it('takes no second press while a score is sent, with a spinner on its row; a refused score is put back, saying why', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const real = harness.standIn.service.reviews.put
        let release: () => void = () => {}
        const put = vi.spyOn(harness.standIn.service.reviews, 'put').mockImplementationOnce(async input => {
            await new Promise<void>(resolve => { release = resolve })
            return real(input)
        })
        await openSong(ids['Moonlit Path'])
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        stars()[3].click()
        flushSync()
        expect(target.querySelector('.your-review-sending')).not.toBeNull()
        stars()[1].click()
        flushSync()
        expect(put).toHaveBeenCalledTimes(1)
        release()
        await vi.waitFor(() => expect(target.querySelector('.your-review-sending')).toBeNull())
        expect(pressed(stars())).toBe(4)

        put.mockResolvedValueOnce({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        stars()[0].click()
        flushSync()
        expect(pressed(stars())).toBe(1)
        await vi.waitFor(() => expect(pressed(stars())).toBe(4))
        expect(toasts()).toContain('Too many requests. Try again in 30 seconds.')
        expect(said()).toBe('Too many requests. Try again in 30 seconds.')
    })

    it('keeps a score pressed while signed out for the sign-in started from it, and sends it on that sign-in\'s return', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const songId = ids['Moonlit Path']
        await openSong(songId)
        expect(stars()).toHaveLength(5)
        stars()[2].click()
        flushSync()
        // The stars stay as pressed, with the line that says signing in sends them.
        expect(stars()).toHaveLength(5)
        expect(pressed(stars())).toBe(3)
        expect(text(target.querySelector('.your-review-sign-in'))).toBe('Sign in to review this song. Your stars will be submitted when you sign in. Sign in')
        const mark = await signInFrom(songId)

        // Back from the accounts site, signed in: the page opens again and sends the score, once.
        harness = await startHarness({standIn: harness.standIn, signInReturn: {kind: 'signed-in'}, signInMark: mark})
        const put = vi.spyOn(harness.standIn.service.reviews, 'put')
        await openSong(songId)
        await vi.waitFor(() => expect(put).toHaveBeenCalledWith({songId, overall: 3}))
        await vi.waitFor(() => expect(pressed(stars())).toBe(3))
        await vi.waitFor(() => expect(toasts()).toContain('Review saved.'))
        expect(said()).toBe('Review saved.')
        expect(keptInTab()).toBe(0)
        closePage()
        await openSong(songId)
        await vi.waitFor(() => expect(pressed(stars())).toBe(3))
        expect(put).toHaveBeenCalledTimes(1)
    })

    it('drops a kept score when its sign-in failed or was cancelled, and never sends it after another sign-in', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const songId = ids['Moonlit Path']
        await openSong(songId)
        stars()[2].click()
        flushSync()
        const mark = await signInFrom(songId)
        harness = await startHarness({standIn: harness.standIn, signedIn: false, signInReturn: {kind: 'failed', reason: 'cancelled'}, signInMark: mark})
        await openSong(songId)
        await vi.waitFor(() => expect(keptInTab()).toBe(0))
        // The person then signs in from elsewhere in the App: nothing is sent.
        closePage()
        harness = await startHarness({standIn: harness.standIn, signInReturn: {kind: 'signed-in'}})
        const put = vi.spyOn(harness.standIn.service.reviews, 'put')
        await openSong(songId)
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        expect(pressed(stars())).toBe(0)
        expect(put).not.toHaveBeenCalled()
    })

    it('does not send a kept score after a sign-in that was not the one started for it', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const songId = ids['Moonlit Path']
        await openSong(songId)
        stars()[2].click()
        flushSync()
        await signInFrom(songId)
        // A return that carries another sign-in's mark, as when two were started.
        harness = await startHarness({standIn: harness.standIn, signInReturn: {kind: 'signed-in'}, signInMark: 'another-sign-in-0001'})
        const put = vi.spyOn(harness.standIn.service.reviews, 'put')
        await openSong(songId)
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        expect(keptInTab()).toBe(0)
        expect(pressed(stars())).toBe(0)
        expect(put).not.toHaveBeenCalled()
    })

    it('drops a kept score, saying so, when the person signs in as the song\'s author', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'My Tune', author: ANA}])
        const songId = ids['My Tune']
        await openSong(songId)
        stars()[4].click()
        flushSync()
        const mark = await signInFrom(songId)
        harness = await startHarness({standIn: harness.standIn, signInReturn: {kind: 'signed-in'}, signInMark: mark})
        const put = vi.spyOn(harness.standIn.service.reviews, 'put')
        await openSong(songId)
        await vi.waitFor(() => expect(toasts()).toContain('You can\'t review your own song. Your stars weren\'t submitted.'))
        expect(target.querySelector('.your-review')).toBeNull()
        expect(put).not.toHaveBeenCalled()
        expect(keptInTab()).toBe(0)
    })

    it('says when "Your review" could not be read, and "Try again" reads it', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const getOwn = vi.spyOn(harness.standIn.service.reviews, 'getOwn').mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        await openSong(ids['Moonlit Path'])
        await vi.waitFor(() => expect(text(target.querySelector('.your-review'))).toContain('Couldn\'t load your review.'))
        expect(said()).toBe('Couldn\'t load your review.')
        button('Try again').click()
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        expect(getOwn).toHaveBeenCalledTimes(2)
        expect(text(target.querySelector('.your-review'))).not.toContain('could not be read')
    })

    it('reads the review again when a score got no answer, and shows what the service holds', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const songId = ids['Moonlit Path']
        const real = harness.standIn.service.reviews.put
        // Saved, but the answer is lost on its way back.
        const put = vi.spyOn(harness.standIn.service.reviews, 'put').mockImplementationOnce(async input => {
            await real(input)
            return {ok: false, error: {code: 'NO_ANSWER'}}
        })
        await openSong(songId)
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        stars()[3].click()
        await vi.waitFor(() => expect(said()).toBe('Review saved.'))
        await sent()
        expect(pressed(stars())).toBe(4)
        expect(toasts()).toContain('Review saved.')

        // Not saved, and no answer: the score saved before is shown again, saying so.
        put.mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        stars()[0].click()
        flushSync()
        expect(pressed(stars())).toBe(1)
        await vi.waitFor(() => expect(said()).toBe('Couldn\'t reach the Song Library.'))
        await sent()
        expect(pressed(stars())).toBe(4)

        // Read again in vain: the review is not known, and "Try again" reads it.
        put.mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        vi.spyOn(harness.standIn.service.reviews, 'getOwn').mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        stars()[1].click()
        await vi.waitFor(() => expect(said()).toBe('Couldn\'t confirm whether your review was saved. Try again.'))
        button('Try again').click()
        await vi.waitFor(() => expect(pressed(stars())).toBe(4))
    })

    it('reads the song\'s figures again after the person\'s own review, so that a third brings out the average', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path', reviews: [5, 4]}])
        await openSong(ids['Moonlit Path'])
        expect(text(target.querySelector('.reviews-summary'))).toBe('Reviews 2 reviews Not enough reviews yet')
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        stars()[2].click()
        await vi.waitFor(() => expect(text(target.querySelector('.reviews-average'))).toBe('★ 4.0 3 reviews'))
        expect(target.querySelector('.reviews-spread')).not.toBeNull()
        // The page was not read as new: the review stays as it is shown.
        expect(pressed(stars())).toBe(3)
    })

    it('leaves "Your review" out on the author\'s own song, which they can find in their songs', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'My Tune', author: ANA}])
        const mine = await songService.addSong({...buildComposedSong().serialize(), name: 'My Tune', library: {publishedAs: {id: ids['My Tune']}}})
        await openSong(ids['My Tune'])
        await vi.waitFor(() => expect(target.querySelector('.reviews-summary')).not.toBeNull())
        expect(target.querySelector('.your-review')).toBeNull()
        await vi.waitFor(() => expect(button('View in my songs')).toBeTruthy())
        button('View in my songs').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {reveal: mine}}}))
    })
})

describe('Remixes and the author', () => {
    it('names what a Remix was edited from, lists the Remixes made from a song with "Show all", and more by its author', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Original Song'}])
        const remixes = Array.from({length: REMIXES_SHOWN + 1}, (_, index) => ({title: `Remix ${index + 1}`, remixOf: ids['Original Song']}))
        Object.assign(ids, await seed(harness, remixes))
        await openSong(ids['Original Song'])
        const madeFrom = target.querySelector('.song-made-from')
        // Song cards in a real list, named by the section's heading.
        const madeFromList = madeFrom?.querySelector('ul.song-card-list') ?? null
        expect(madeFromList?.querySelectorAll(':scope > li > .song-card')).toHaveLength(REMIXES_SHOWN)
        expect(document.getElementById(madeFromList?.getAttribute('aria-labelledby') ?? '')).toBe(madeFrom?.querySelector('h2'))
        const showAll = madeFrom?.querySelector('.section-heading-more')
        expect(text(showAll ?? null)).toBe(`Show all (${REMIXES_SHOWN + 1})`)
        expect(showAll?.getAttribute('href')).toBe(`/library?games=all&madeFrom=${ids['Original Song']}`)
        await vi.waitFor(() => expect(text(target.querySelector('.song-more-by h2'))).toBe('More by Ben'))
        expect(target.querySelectorAll('.song-more-by .song-card').length).toBeGreaterThan(0)
        expect([...target.querySelectorAll('.song-more-by .song-card-title')].map(row => text(row))).not.toContain('Original Song')
        const profile = target.querySelector('.song-more-by .section-heading-more')
        expect(text(profile)).toBe('View profile')
        expect(profile?.getAttribute('href')).toBe(`/library/author/${BEN.id}/ben-plays`)
        closePage()

        await openSong(ids['Remix 1'])
        const edited = target.querySelector('.song-edited-from')
        expect(text(edited?.querySelector('h2') ?? null)).toBe('Original song')
        // The song it was edited from, as one line: its title to its page, and its author to theirs.
        const original = edited?.querySelector(`.song-card[data-library-song="${ids['Original Song']}"]`) ?? null
        expect(original?.classList.contains('song-card-row')).toBe(true)
        expect(text(original?.querySelector('.song-card-title') ?? null)).toBe('Original Song')
        expect(original?.querySelector('.song-card-title')?.getAttribute('href')).toBe(`/library/song/${ids['Original Song']}/original-song`)
        const author = original?.querySelector('a.song-card-author') ?? null
        expect(text(author?.querySelector('.song-card-author-name') ?? null)).toBe('Ben')
        expect(author?.getAttribute('href')).toBe(`/library/author/${BEN.id}/ben-plays`)
        expect(author?.getAttribute('aria-label')).toBe('Songs by Ben')
        expect(edited?.querySelectorAll('.song-card')).toHaveLength(1)
    })

    it('draws the lists of song cards without the glass\'s blur, which costs behind a list; the hero and the Reviews keep it', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Original Song'}])
        Object.assign(ids, await seed(harness, [{title: 'Remix 1', remixOf: ids['Original Song']}]))
        await openSong(ids['Original Song'])
        await vi.waitFor(() => expect(target.querySelectorAll('.song-more-by .song-card').length).toBeGreaterThan(0))
        const blurred = (one: Element | null) => [one?.classList.contains('glass'), one?.classList.contains('glass-plain')]
        const cards = () => [...target.querySelectorAll('.song-card-list .song-card')]
        expect(target.querySelectorAll('.song-made-from .song-card')).toHaveLength(1)
        expect(cards().map(blurred)).toEqual(cards().map(() => [false, true]))
        expect(blurred(target.querySelector('.song-hero'))).toEqual([true, false])
        expect(blurred(target.querySelector('.song-reviews'))).toEqual([true, false])
        closePage()

        await openSong(ids['Remix 1'])
        const original = target.querySelector(`.song-edited-from .song-card[data-library-song="${ids['Original Song']}"]`)
        expect(blurred(original)).toEqual([false, true])
    })

    it('draws the song\'s sheet with the Sheet Visualizer\'s frames, its first three rows and then the whole', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', file: longFileOf('Moonlit Path', 0)}])
        await openSong(ids['Moonlit Path'])
        // Counted once the file is read: until then the panel holds its place with the first rows of
        // empty frames (`.song-sheet-waiting`), as many as the drawn sheet's, and no pill.
        const frames = () => target.querySelectorAll('.song-sheet:not(.song-sheet-waiting) .frame-outer-background').length
        await vi.waitFor(() => expect(frames()).toBeGreaterThan(0))
        // Seven frames a row, the Sheet Visualizer's own setting, three rows.
        expect(frames()).toBe(21)
        const whole = button('Show full sheet')
        expect(whole.getAttribute('aria-expanded')).toBe('false')
        whole.click()
        flushSync()
        expect(frames()).toBe(60)
        expect(button('Show less').getAttribute('aria-expanded')).toBe('true')
    })

    it('draws the sheet of a page rendered on the server once the service has started, never saying it could not be drawn', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', file: longFileOf('Moonlit Path', 0)}])
        const service = music.service
        if (service === null) throw new Error('the harness started no service')
        const got = await service.public.songs.get({id: ids['Moonlit Path']})
        if (!got.ok) throw new Error('the stand-in did not give the song')
        // The page hydrates with the server's copy of the song before the App's start code has set
        // the service, as a song's address opened in a new tab does.
        music.service = null
        openAt(`/library/song/${ids['Moonlit Path']}`)
        mounted.push(mount(SongPage, {target, props: {initial: got.value}}))
        flushSync()
        expect(text(title())).toBe('Moonlit Path')
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(text()).not.toContain('Couldn\'t display the sheet.')
        music.service = service
        flushSync()
        const frames = () => target.querySelectorAll('.song-sheet:not(.song-sheet-waiting) .frame-outer-background').length
        await vi.waitFor(() => expect(frames()).toBeGreaterThan(0))
        expect(text()).not.toContain('Couldn\'t display the sheet.')
    })

    it('cuts a long stretch at one tempo where the first rows end', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Slow Song', file: longFileOf('Slow Song', 1)}])
        await openSong(ids['Slow Song'])
        const frames = () => target.querySelectorAll('.song-sheet:not(.song-sheet-waiting) .frame-outer-background').length
        await vi.waitFor(() => expect(frames()).toBeGreaterThan(0))
        expect(frames()).toBe(21)
        button('Show full sheet').click()
        flushSync()
        expect(frames()).toBeGreaterThanOrEqual(60)
    })
})

describe('reporting', () => {
    // One dialog of two steps (ReportNote.svelte): the reasons, then the note.
    const dialog = () => target.querySelector<HTMLElement>('.report-note')
    const reasons = () => [...target.querySelectorAll('.report-reason')].map(one => [text(one.querySelector('.report-reason-words > span')), one.querySelector('.report-reason-text') === null ? undefined : text(one.querySelector('.report-reason-text'))])
    /** Presses the reason that reads `name`, then Continue. */
    function chooseReason(name: string) {
        const found = [...target.querySelectorAll<HTMLButtonElement>('.report-reason')].find(one => text(one.querySelector('.report-reason-words > span')) === name)
        if (found === undefined) throw new Error(`no reason "${name}" in: ${text()}`)
        found.click()
        flushSync()
        button('Continue').click()
        flushSync()
    }
    async function report(h: Harness, songTitle: string, ids: Record<string, string>) {
        await openSong(ids[songTitle])
        show(ReportNote)
        pressMenu('Report').click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
    }

    it('asks the reason, each with its second line, then an optional note, with a way back', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Original Song'}])
        Object.assign(ids, await seed(harness, [{title: 'Remix', remixOf: ids['Original Song']}]))
        await report(harness, 'Remix', ids)
        expect(dialog()?.getAttribute('role')).toBe('dialog')
        expect(text(document.getElementById(dialog()?.getAttribute('aria-labelledby') ?? ''))).toBe('Why are you reporting "Remix"?')
        expect(reasons()).toEqual([
            ['Broken or invalid song', 'The song is empty or won\'t play'],
            ['Spam or misleading', 'The title or description misrepresents the song'],
            ['Offensive', 'The title, artist or description is offensive'],
            ['Copied without credit', "It is someone else's song, published as their own"],
            ['Wrong original song', 'This song isn\'t a remix of the song it credits'],
            ['Something else', 'Something not listed here'],
        ])
        // The reasons scroll in the dialog's body, between its title and its footer.
        expect(dialog()?.querySelector('.prompt-body .report-reasons')).not.toBeNull()
        expect(text(dialog()?.querySelector('.prompt-footer') ?? null)).toBe('Step 1 of 2')
        expect(button('Continue').disabled).toBe(true)
        chooseReason('Spam or misleading')
        expect(text(document.getElementById(dialog()?.getAttribute('aria-labelledby') ?? ''))).toBe('Report: Spam or misleading')
        const note = target.querySelector<HTMLTextAreaElement>('.report-note-text')
        if (note === null) throw new Error('no note')
        note.value = '  It is a different tune.  '
        note.dispatchEvent(new Event('input', {bubbles: true}))
        flushSync()
        // "Change reason" goes back to the reasons, the one chosen still pressed, and keeps the note.
        button('Change reason').click()
        flushSync()
        expect(target.querySelector('.report-note-text')).toBeNull()
        expect(text(target.querySelector('.report-reason[aria-checked="true"] .report-reason-words > span'))).toBe('Spam or misleading')
        chooseReason('Wrong original song')
        expect(text(document.getElementById(dialog()?.getAttribute('aria-labelledby') ?? ''))).toBe('Report: Wrong original song')
        const again = target.querySelector<HTMLTextAreaElement>('.report-note-text')
        // Named by its label; no line says who reads the note, by a screen reader either.
        expect(text(target.querySelector(`label[for="${again?.id}"]`))).toBe('Note (optional)')
        expect(again?.hasAttribute('aria-describedby')).toBe(false)
        expect(text(dialog())).not.toContain('read this note')
        expect(again?.maxLength).toBe(1000)
        expect(again?.value).toBe('  It is a different tune.  ')
        expect(text(target.querySelector('.report-note-count'))).toBe('27 / 1,000')
        button('Send report').click()
        await vi.waitFor(() => expect(toasts()).toContain('Report sent.'))
        expect(harness.standIn.reports).toEqual([{about: 'song', id: ids.Remix, reason: 'not-made-from-original', note: 'It is a different tune.'}])
        expect(dialog()).toBeNull()
    })

    it('refused by a limit on calls, says the wait, and gives the note typed back the next time; a tab in it is sent as a space', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        harness.standIn.limitCall('reports.send', 60)
        const typeNote = (value: string) => {
            const note = target.querySelector<HTMLTextAreaElement>('.report-note-text')
            if (note === null) throw new Error('no note')
            note.value = value
            note.dispatchEvent(new Event('input', {bubbles: true}))
            flushSync()
        }
        await report(harness, 'Moonlit Path', ids)
        chooseReason('Broken or invalid song')
        typeNote('It does not\tplay.')
        button('Send report').click()
        await vi.waitFor(() => expect(toasts()).toContain('Too many requests. Try again in 1 minute.'))
        expect(harness.standIn.reports).toEqual([])
        pressMenu('Report').click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        chooseReason('Broken or invalid song')
        await vi.waitFor(() => expect(target.querySelector<HTMLTextAreaElement>('.report-note-text')?.value).toBe('It does not\tplay.'))
        harness.standIn.limitCall('reports.send', 0)
        button('Send report').click()
        await vi.waitFor(() => expect(toasts()).toContain('Report sent.'))
        expect(harness.standIn.reports).toEqual([{about: 'song', id: ids['Moonlit Path'], reason: 'broken', note: 'It does not play.'}])
    })

    it('takes its turn among the App\'s dialogs, and gives focus back to "⋯" as it ends', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        show(ReportNote)
        const row = pressMenu('Report')
        row.focus()
        row.click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        // No notice of the queue opens over it, at either step.
        expect(BROWSER_DIALOGS.questionOpen()).toBe(true)
        chooseReason('Broken or invalid song')
        expect(BROWSER_DIALOGS.questionOpen()).toBe(true)
        expect(document.activeElement).toBe(target.querySelector('.report-note-text'))
        button('Cancel').click()
        await vi.waitFor(() => expect(dialog()).toBeNull())
        await vi.waitFor(() => expect(BROWSER_DIALOGS.questionOpen()).toBe(false))
        expect(document.activeElement).toBe(target.querySelector('.song-more button'))
    })

    it('Escape closes it, sending nothing', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await report(harness, 'Moonlit Path', ids)
        chooseReason('Offensive')
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect(harness.standIn.reports).toEqual([])
    })

    it('sends a report without a note, says the same when sent twice, and sends nothing when cancelled', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await report(harness, 'Moonlit Path', ids)
        expect(reasons().map(([name]) => name)).not.toContain('Wrong original song')
        chooseReason('Broken or invalid song')
        button('Send report').click()
        await vi.waitFor(() => expect(harness?.standIn.reports).toHaveLength(1))
        await vi.waitFor(() => {
            pressMenu('Report').click()
            expect(dialog()).not.toBeNull()
        })
        chooseReason('Broken or invalid song')
        button('Send report').click()
        await vi.waitFor(() => expect(harness?.standIn.reports).toHaveLength(2))
        expect(harness.standIn.reports).toEqual([
            {about: 'song', id: ids['Moonlit Path'], reason: 'broken'},
            {about: 'song', id: ids['Moonlit Path'], reason: 'broken'},
        ])
        // The same news while it shows is one card, counted.
        await vi.waitFor(() => expect(logger.toasts.filter(toast => (toast.text ?? toast.heading) === 'Report sent.').map(toast => toast.count)).toEqual([2]))

        pressMenu('Report').click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        // Cancelled at the first step.
        button('Cancel').click()
        await vi.waitFor(() => expect(dialog()).toBeNull())
        // Once the cancelled report has ended, Report asks again.
        await vi.waitFor(() => {
            pressMenu('Report').click()
            expect(dialog()).not.toBeNull()
        })
        chooseReason('Offensive')
        button('Cancel').click()
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect(harness.standIn.reports).toHaveLength(2)
    })
})


describe('the page as revised: actions, facts, categories, details, the spread and the scores', () => {
    it('groups the actions: Listen and Download side by side, then the ways to open the song as tiles, each with its line', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        const actions = target.querySelector('.song-actions')
        expect(actions?.querySelector('.listen-button')).not.toBeNull()
        expect([...(actions?.querySelectorAll(':scope > button:not(.listen-button)') ?? [])].map(one => text(one))).toEqual(['Download'])
        const open = target.querySelector('.song-open')
        expect(text(document.getElementById(open?.getAttribute('aria-labelledby') ?? ''))).toBe('Open song')
        // A real list of tiles, each a button with its word and the line that says what it does.
        const tiles = [...(open?.querySelectorAll<HTMLButtonElement>('ul > li > button.song-open-tile') ?? [])]
        expect(tiles.map(one => [text(one.querySelector('.song-open-word')), text(one.querySelector('.song-open-hint'))])).toEqual([
            ['Play', 'Watch it played on the keyboard'],
            ['Practice', 'Learn to play this song on the keyboard'],
            ['Approach', 'Learn the timing of this song'],
            ['Edit a copy', 'Edit your own copy in the Composer'],
        ])
        // Named by what each does to this song, the line being only a reminder.
        expect(tiles.map(one => one.getAttribute('aria-label'))).toEqual([
            'Play "Moonlit Path" on the keyboard',
            'Practice "Moonlit Path" on the keyboard. Downloads the song first',
            'Play "Moonlit Path" in Approach mode. Downloads the song first',
            'Edit a copy of "Moonlit Path" in the Composer',
        ])
        // No badge on Practice and Approach, and no line under them: their names say that they add
        // the song to the person's songs first, only while it is true.
        expect(target.querySelector('.song-practice-badge')).toBeNull()
        expect(action('Practice').getAttribute('aria-label')).toBe('Practice "Moonlit Path" on the keyboard. Downloads the song first')
        button('Download').click()
        await vi.waitFor(() => expect(button('Download again')).toBeTruthy())
        await vi.waitFor(() => expect(action('Practice').getAttribute('aria-label')).toBe('Practice "Moonlit Path" on the keyboard'))
    })

    it('shows the facts as quiet pills that are not controls, and each category as a link to the library filtered by it', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        const facts = [...target.querySelectorAll('.song-facts .fact-pill')]
        expect(facts.length).toBeGreaterThan(0)
        for (const fact of facts) {
            expect(fact.tagName).toBe('SPAN')
            expect(fact.closest('a, button')).toBeNull()
        }
        // A real list of categories, each a link.
        const categories = [...target.querySelectorAll<HTMLAnchorElement>('ul.song-categories > li.song-category > a')]
        expect(categories.length).toBeGreaterThan(0)
        for (const category of categories) {
            const address = new URL(category.getAttribute('href') ?? '', 'https://app.test')
            expect(address.pathname).toBe('/library')
            expect(address.searchParams.getAll('category')).toHaveLength(1)
            expect(category.querySelector('.song-category-icon')?.getAttribute('aria-hidden')).toBe('true')
        }
    })

    it('shows every figure in one row of names and values, with no "More details" to open, and "Last updated" once published again', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', downloads: 12}])
        await openSong(ids['Moonlit Path'])
        expect([...target.querySelectorAll('button')].some(one => text(one).startsWith('More details'))).toBe(false)
        expect(figures().map(([name]) => name)).toEqual(['Downloads', 'Published', 'Tempo', 'Notes'])
        expect(figures()[0]).toEqual(['Downloads', '12'])
        closePage()

        // Published again later: when it last changed, after when it was published.
        const songs = harness.standIn.service.public.songs
        const real = songs.get.bind(songs)
        vi.spyOn(songs, 'get').mockImplementation(async input => {
            const got = await real(input)
            if (!got.ok) return got
            return {...got, value: {...got.value, song: {...got.value.song, updatedAt: new Date(Date.UTC(2026, 10, 20))}}}
        })
        await openSong(ids['Moonlit Path'])
        expect(figures().slice(0, 3)).toEqual([['Downloads', '12'], ['Published', 'Nov 3, 2026'], ['Last updated', 'Nov 20, 2026']])
    })

    it('puts each count beside its bar of the spread, the bars a share of all the Reviews', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', reviews: [5, 4, 5, 1, 3]}])
        await openSong(ids['Moonlit Path'])
        const rows = [...target.querySelectorAll('.reviews-spread-row')]
        expect(rows.map(row => text(row))).toEqual(['5 2', '4 1', '3 1', '2 0', '1 1'])
        expect(rows.map(row => row.querySelector<HTMLElement>('.reviews-bar-fill')?.style.width)).toEqual(['40%', '20%', '20%', '0%', '20%'])
    })

    it('names each score with what it is under its name, in the place of a "?" that needs a pointer, its buttons a finger wide', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        stars()[3].click()
        await vi.waitFor(() => expect(stars('Accuracy')).toHaveLength(5))
        const card = target.querySelector('.your-review')
        expect([...(card?.querySelectorAll('.your-review-name') ?? [])].map(name => text(name))).toEqual([
            'Overall',
            'Accuracy optional How closely the song matches the original music',
            'Playability optional How comfortable the notes are to play on the instrument',
        ])
        expect(card?.querySelector('.help-tooltip, [class*="help-tooltip"]')).toBeNull()
        // At least 36 px (2.25rem) each way, as the component's own rule sets it.
        const px = (length: string) => (length.endsWith('rem') ? parseFloat(length) * 16 : parseFloat(length))
        for (const one of [...stars(), ...stars('Accuracy'), ...stars('Playability')]) {
            expect(px(getComputedStyle(one).width)).toBeGreaterThanOrEqual(36)
            expect(px(getComputedStyle(one).height)).toBeGreaterThanOrEqual(36)
        }
        // What each score is describes each of its buttons.
        for (const name of ['Accuracy', 'Playability']) {
            const help = stars(name).map(one => document.getElementById(one.getAttribute('aria-describedby') ?? ''))
            expect(help.every(line => line !== null && line.classList.contains('your-review-help'))).toBe(true)
            expect(new Set(help).size).toBe(1)
        }
        expect(text(document.getElementById(stars('Accuracy')[0].getAttribute('aria-describedby') ?? ''))).toBe('How closely the song matches the original music')
    })

    it('shows a score chosen by its shape, not by colour alone: filled up to it, the outline after it', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        const shape = (one: HTMLButtonElement) => one.querySelector('svg')?.innerHTML ?? ''
        // Nothing chosen: every star the outline.
        expect(new Set(stars().map(shape)).size).toBe(1)
        const outline = shape(stars()[0])
        stars()[2].click()
        await sent()
        await vi.waitFor(() => expect(pressed(stars())).toBe(3))
        expect(stars().map(one => shape(one) === outline)).toEqual([false, false, false, true, true])
        // Accuracy the same: its stars filled up to the score chosen, the outline after it.
        await vi.waitFor(() => expect(stars('Accuracy')).toHaveLength(5))
        stars('Accuracy')[1].click()
        await sent()
        await vi.waitFor(() => expect(pressed(stars('Accuracy'))).toBe(2))
        expect(stars('Accuracy').map(one => shape(one) === outline)).toEqual([false, false, true, true, true])
    })

    it('picks Accuracy and Playability with five stars as Overall is: optional, shown once Overall is set, each sent when pressed', async () => {
        harness = await startHarness({signedIn: true})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const songId = ids['Moonlit Path']
        const put = vi.spyOn(harness.standIn.service.reviews, 'put')
        await openSong(songId)
        await vi.waitFor(() => expect(stars().every(star => !star.disabled)).toBe(true))
        // Not there before the overall score is set.
        expect(stars('Accuracy')).toHaveLength(0)
        expect(stars('Playability')).toHaveLength(0)
        const shape = (one: HTMLButtonElement) => one.querySelector('svg')?.innerHTML ?? ''
        const outline = shape(stars()[0])
        stars()[3].click()
        await sent()
        const filled = shape(stars()[0])
        // Each of the two its group of five stars, drawn as Overall's, with none chosen yet.
        await vi.waitFor(() => expect(stars('Playability')).toHaveLength(5))
        for (const name of ['Accuracy', 'Playability']) {
            expect(stars(name)).toHaveLength(5)
            expect(stars(name).map(shape)).toEqual(Array(5).fill(outline))
            expect(pressed(stars(name))).toBe(0)
            expect(stars(name).map(one => one.getAttribute('aria-label'))).toEqual([1, 2, 3, 4, 5].map(score => `${name}: ${score} out of 5`))
        }
        expect([...target.querySelectorAll('.your-review-optional')].map(one => text(one))).toEqual(['optional', 'optional'])
        // The review is saved with the overall score alone.
        expect(put).toHaveBeenCalledTimes(1)
        expect(put).toHaveBeenLastCalledWith({songId, overall: 4})

        // Each sent when pressed, on its own.
        await vi.waitFor(() => expect(stars('Playability').every(star => !star.disabled)).toBe(true))
        stars('Playability')[2].click()
        await vi.waitFor(() => expect(put).toHaveBeenLastCalledWith({songId, overall: 4, playability: 3}))
        await sent()
        expect(pressed(stars('Playability'))).toBe(3)
        expect(stars('Playability').map(shape)).toEqual([filled, filled, filled, outline, outline])
        expect(pressed(stars('Accuracy'))).toBe(0)
        // The score already set, pressed again, is taken back: the review is saved without it.
        stars('Playability')[2].click()
        await vi.waitFor(() => expect(put).toHaveBeenLastCalledWith({songId, overall: 4}))
        await sent()
        expect(put).toHaveBeenCalledTimes(3)
        expect(pressed(stars('Playability'))).toBe(0)
        expect(stars('Playability').map(shape)).toEqual(Array(5).fill(outline))
    })

    it('draws the hero\'s Download in its "again" look once the person has the song, and only then', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}, {title: 'Starfall Overture'}])
        await openSong(ids['Moonlit Path'])
        expect(button('Download').classList.contains('song-keep')).toBe(true)
        expect(button('Download').classList.contains('song-keep-again')).toBe(false)
        button('Download').click()
        await vi.waitFor(() => expect(button('Download again')).toBeTruthy())
        expect(button('Download again').classList.contains('song-keep-again')).toBe(true)
        expect(button('Download again').getAttribute('aria-label')).toBe('Download another copy of "Moonlit Path"')
        closePage()

        // A song the person had before the page opened is the same.
        await songService.addSong({...buildComposedSong().serialize(), name: 'Starfall Overture', library: {downloadedFrom: {id: ids['Starfall Overture'], version: 1}}})
        await openSong(ids['Starfall Overture'])
        await vi.waitFor(() => expect(button('Download again').classList.contains('song-keep-again')).toBe(true))
    })

    it('links each category to the library filtered by it, given to AppLink as the App\'s other links are, under the site\'s base', async () => {
        paths.base = '/skyMusic'
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}, {title: 'Starfall', other: true}])
        await openSong(ids['Moonlit Path'])
        expect(target.querySelector('.song-categories .song-category a')?.getAttribute('href')).toBe('/skyMusic/library?category=anime')
        closePage()
        // A song of the other game is in the library of every game, not in this game's alone.
        await openSong(ids['Starfall'])
        expect(target.querySelector('.song-categories .song-category a')?.getAttribute('href')).toBe('/skyMusic/library?games=all&category=anime')
    })

    it('draws a category the App does not know as its name, not as a link that would open an unfiltered list', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        const songs = harness.standIn.service.public.songs
        const real = songs.get.bind(songs)
        vi.spyOn(songs, 'get').mockImplementation(async input => {
            const got = await real(input)
            if (!got.ok) return got
            // A category a newer service knows and this App does not.
            const categories = JSON.parse('["anime", "sea-shanty"]')
            return {...got, value: {...got.value, song: {...got.value.song, categories}}}
        })
        await openSong(ids['Moonlit Path'])
        // Each in its item of the list: a link to the library filtered by it, or only its name.
        const shown = [...target.querySelectorAll('.song-categories .song-category')]
        expect(shown.map(one => [one.firstElementChild?.tagName, text(one)])).toEqual([['A', 'Anime'], ['SPAN', 'sea-shanty']])
        expect(shown[1].querySelector('a')).toBeNull()
    })

    it('says in no line of the page that Practice and Approach download first: their names say it, and offline, why they cannot', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        // The person's songs are not looked at yet: whether they have a copy is not known.
        const realSongs = songService.getSongInfos.bind(songService)
        let release = () => {}
        const waiting = new Promise<void>(resolve => { release = resolve })
        vi.spyOn(songService, 'getSongInfos').mockImplementation(async () => {
            await waiting
            return realSongs()
        })
        await openSong(ids['Moonlit Path'])
        const said = () => text(target.querySelector('.song-actions')) + text(target.querySelector('.song-open'))
        expect(said()).not.toContain('into your songs first')
        release()
        await vi.waitFor(() => expect(action('Approach').getAttribute('aria-label')).toBe('Play "Moonlit Path" in Approach mode. Downloads the song first'))
        expect(said()).not.toContain('into your songs first')
        // With no connection Practice and Approach cannot take the song: their names say why instead.
        Object.defineProperty(navigator, 'onLine', {value: false, configurable: true})
        window.dispatchEvent(new Event('offline'))
        flushSync()
        expect(action('Practice').disabled).toBe(true)
        expect(action('Practice').getAttribute('aria-label')).toBe('Practice "Moonlit Path" on the keyboard. You are offline.')
        expect(said()).not.toContain('into your songs first')
    })

    it('shows the Complexity breakdown ("Complexity breakdown") once the song file has been read', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        await openSong(ids['Moonlit Path'])
        // Its place is held, unseen, until then.
        await vi.waitFor(() => expect(target.querySelector('.complexity-breakdown:not(.complexity-waiting)')).not.toBeNull())
        const panel = target.querySelector('.complexity-breakdown')
        expect(text(panel?.querySelector('.complexity-heading') ?? null)).toBe('Complexity breakdown')
        expect(panel?.querySelectorAll('.complexity-pillar')).toHaveLength(5)
        // The sheet draws its frames in its own time: beside the breakdown, never held back by it.
        await vi.waitFor(() => expect(target.querySelector('.song-sheet:not(.song-sheet-waiting)')).not.toBeNull())
    })
})

describe('the reads a page opens with', () => {
    it('reads the sheet once the device has said who is signed in, so that a page loaded again reads the copy kept, not the service', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path', file: longFileOf('Moonlit Path', 0)}])
        const frames = () => target.querySelectorAll('.song-sheet:not(.song-sheet-waiting) .frame-outer-background').length
        await openSong(ids['Moonlit Path'])
        await vi.waitFor(() => expect(frames()).toBeGreaterThan(0))
        expect(harness.standIn.fileReads).toHaveLength(1)
        // Let the copy be kept.
        await new Promise(resolve => setTimeout(resolve, 50))
        closePage()
        // The page loads again: the start has set the service, and the device's memory has not
        // yet said who is signed in.
        music.sessionRead = false
        await openSong(ids['Moonlit Path'])
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(harness.standIn.fileReads).toHaveLength(1)
        music.sessionRead = true
        await vi.waitFor(() => expect(frames()).toBeGreaterThan(0))
        expect(harness.standIn.fileReads).toHaveLength(1)
    })

    // Sync waits for the songs' storage, which may never be ready (src/lib/music/start.ts says so
    // with music.syncWaits for these states, test/appStart.test.ts): the page reads its sheet as for
    // nobody signed in, and never waits for a session that sync has not read.
    it.each(['failed', 'moving'])('reads the sheet and its complexity while sync waits for storage that is %s', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        music.sessionRead = false
        music.ready = false
        music.syncWaits = true
        try {
            await openSong(ids['Moonlit Path'])
            await vi.waitFor(() => expect(target.querySelector('.song-sheet:not(.song-sheet-waiting)')).not.toBeNull())
            await vi.waitFor(() => expect(target.querySelector('.complexity-breakdown:not(.complexity-waiting)')).not.toBeNull())
            expect(harness.standIn.fileReads).toHaveLength(1)
        } finally {
            music.syncWaits = false
        }
    })

    // The page opens while sync waits for storage, and reads the file as for nobody signed in; storage
    // becomes ready and sync starts, reading who is signed in, while the file is on its way.
    it.each([
        ['signed out', false],
        ['signed in', true],
    ])('shows the sheet when sync starts while its file is on its way, %s, the file read once', async (_who, signedIn) => {
        harness = await startHarness({signedIn})
        const ids = await seed(harness, [{title: 'Moonlit Path'}])
        // what sync will read from the device's memory once it starts
        const read = testSync.state
        testSync.state = SIGNED_OUT_STATE
        music.ready = false
        music.syncWaits = true
        const service = music.service
        if (service === null) throw new Error('the harness started no service')
        const real = service.public.songs.file
        let arrive: (() => void) | null = null
        vi.spyOn(service.public.songs, 'file').mockImplementationOnce(async input => {
            const answer = await real(input)
            await new Promise<void>(resolve => { arrive = resolve })
            return answer
        })
        try {
            await openSong(ids['Moonlit Path'])
            await vi.waitFor(() => expect(arrive).not.toBeNull())
            // storage is ready: sync starts and reads who is signed in
            music.syncWaits = false
            testSync.state = read
            music.sessionRead = true
            music.ready = true
            flushSync()
            await new Promise(resolve => setTimeout(resolve, 20))
            arrive!()
            await vi.waitFor(() => expect(target.querySelector('.song-sheet:not(.song-sheet-waiting) .frame-outer-background')).not.toBeNull())
            expect(target.querySelector('.song-sheet-none')).toBeNull()
            expect(harness.standIn.fileReads).toHaveLength(1)
        } finally {
            music.syncWaits = false
        }
    })

    it('opens another song from a song\'s page with the song its route read, asking the service for it no more', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}, {title: 'Starlit Road'}])
        const service = music.service
        if (service === null) throw new Error('the harness started no service')
        const first = await service.public.songs.get({id: ids['Moonlit Path']})
        const second = await service.public.songs.get({id: ids['Starlit Road']})
        if (!first.ok || !second.ok) throw new Error('the stand-in did not give the songs')
        openAt(`/library/song/${ids['Moonlit Path']}`)
        const props = liveProps({initial: first.value})
        mounted.push(mount(SongPage, {target, props}))
        flushSync()
        expect(text(title())).toBe('Moonlit Path')
        const get = vi.spyOn(service.public.songs, 'get')
        // A link on the page opens the other song: the page stays, and its address and the song the
        // route's load read change together.
        openAt(`/library/song/${ids['Starlit Road']}`)
        props.initial = second.value
        flushSync()
        await vi.waitFor(() => expect(text(title())).toBe('Starlit Road'))
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(get).not.toHaveBeenCalled()
        // Back to the first song with no song read for it (its load read none): the page reads it.
        openAt(`/library/song/${ids['Moonlit Path']}`)
        flushSync()
        await vi.waitFor(() => expect(text(title())).toBe('Moonlit Path'))
        expect(get).toHaveBeenCalledWith({id: ids['Moonlit Path']})
    })

    it('draws "More by" the server read with the page at once, and asks the service for it no more once it has started', async () => {
        harness = await startHarness({signedIn: false})
        const ids = await seed(harness, [{title: 'Moonlit Path'}, {title: 'Starlit Road'}])
        const service = music.service
        if (service === null) throw new Error('the harness started no service')
        const got = await service.public.songs.get({id: ids['Moonlit Path']})
        const other = await service.public.songs.get({id: ids['Starlit Road']})
        if (!got.ok || !other.ok) throw new Error('the stand-in did not give the songs')
        const authors = vi.spyOn(service.public.authors, 'get')
        // The page hydrates with the server's reads before the App's start code has set the service.
        music.service = null
        openAt(`/library/song/${ids['Moonlit Path']}`)
        mounted.push(mount(SongPage, {target, props: {initial: got.value, initialMoreBy: {song: ids['Moonlit Path'], songs: [other.value.song]}}}))
        flushSync()
        const moreBy = () => [...target.querySelectorAll('.song-more-by .song-card-title')].map(one => text(one))
        expect(moreBy()).toEqual(['Starlit Road'])
        music.service = service
        flushSync()
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(moreBy()).toEqual(['Starlit Road'])
        expect(authors).not.toHaveBeenCalled()
    })
})
