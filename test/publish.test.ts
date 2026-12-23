import {flushSync, mount, unmount, type Component} from 'svelte'
import {rememberedOf} from './remembered'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// Publishing to the Song Library, publishing again and taking down (src/lib/components/music/library/
// PublishPage.svelte and src/lib/music/library/publish.svelte.ts; the interface study, 3.9, 3.14,
// 3.15 A11 and A15, 3.16), against the stand-in of the music App Service
// (test/musicHarness.svelte.ts): the form in each state, what is sent, each refusal where it shows,
// publishing again with the song or the text alone, a Published Song that is gone, taking down from
// the song's page, signing in from the form with what was typed kept, and the rows' "⋯".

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
// The choice between two versions of a song changed on another device, answered as each test says.
vi.mock('../src/lib/music/versions.svelte', async importOriginal => ({
    ...(await importOriginal<typeof import('../src/lib/music/versions.svelte')>()),
    chooseVersion: vi.fn(async () => 'closed'),
}))
// What the page works out from the song, as it does; a test can have it work out nothing.
vi.mock('../src/lib/music/library/publishFacts', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/music/library/publishFacts')>()
    return {...real, workedOutFacts: vi.fn(real.workedOutFacts)}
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

import {ANA, startHarness, visited, type Harness} from './musicHarness.svelte'
import {goTo, openAt, testPage} from './libraryAddress.svelte'
import PublishPage from '../src/lib/components/music/library/PublishPage.svelte'
import SongPage from '../src/lib/components/music/library/SongPage.svelte'
import SongMenu from '../src/lib/components/SongMenu.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import ComposerSongRow from '../src/lib/components/pages/Composer/ComposerSongRow.svelte'
import PublishOpenSong from '../src/lib/components/music/library/PublishOpenSong.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {listenStore} from '../src/lib/stores/ListenStore.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {canLeave} from '../src/lib/stores/navigationGuard.svelte'
import type {SerializedSong, SongStorable} from '../src/lib/core/Songs/Song.svelte'
import type {SongLibrary} from '../src/lib/core/Songs/songLibrary'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {readSignInMark} from '../src/lib/music/signInReturn'
import {
    forgetPublished,
    openPublishPage,
    publishedBySong,
    publishedCopyOf,
    readPublishedSongs,
    refusalPlace,
    rememberPublished,
    takeDown,
} from '../src/lib/music/library/publish.svelte'
import {chooseVersion} from '../src/lib/music/versions.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {changesOf} from '../src/lib/music/library/publishedChanges.svelte'
import {accountStore} from '../src/lib/stores/AccountStore.svelte'
import {browserHistoryStore} from '../src/lib/stores/BrowserHistoryStore'
import {readSongLibrary} from '../src/lib/core/Songs/songLibrary'
import {workedOutFacts} from '../src/lib/music/library/publishFacts'
import {i18n} from '../src/lib/i18n/i18n'
import {readFileSync} from 'node:fs'
import {gunzipSync, strFromU8} from 'fflate'
import type {MusicError, PublishAgainInput, PublishInput} from '../src/lib/music/contract'
import {APP_NAME} from '../src/lib/core/legacyConfig'
import {goto} from '$app/navigation'
import {buildComposedSong, buildRecordedSong} from './builders'
import {readFixture} from './golden'
import {readSongFile} from '../src/lib/music/library/kept'
import {RIGHTS} from './rights'

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
const OTHER_APP = APP_NAME === 'Sky' ? 'Genshin Music' : 'Sky Music'

/** A file of a song made for the other game, as the library keeps one. */
function otherGameFileOf(name: string): File {
    const song = buildComposedSong().serialize()
    const otherAppName = APP_NAME === 'Sky' ? 'Genshin' : 'Sky'
    const instrument = otherAppName === 'Sky' ? 'Piano' : 'Lyre'
    const tracks = song.tracks.map(track => ({...track, instrument: {...track.instrument, name: instrument}}))
    return new File([encodeSongFile({...song, name, data: {...song.data, appName: otherAppName}, tracks})], 'song.json.gz', {type: 'application/gzip'})
}

let harness: Harness | null = null
let mounted: ReturnType<typeof mount>[] = []
let target: HTMLDivElement

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted.push(mount(component, {target, props}))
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
const hasButton = (name: string) => [...target.querySelectorAll('button')].some(candidate => text(candidate) === name)
const field = <E extends Element>(selector: string) => target.querySelector<E>(selector)
const titleField = () => field<HTMLInputElement>('input[id$="-title"]')
const artistField = () => field<HTMLInputElement>('input[id$="-artist"]')
const descriptionField = () => field<HTMLTextAreaElement>('textarea')
const publishButton = () => field<HTMLButtonElement>('.publish-button')
const rightsCheckbox = () => field<HTMLInputElement>('.publish-rights input[type="checkbox"]')
function confirmPublishingRights() {
    const checkbox = rightsCheckbox()
    if (checkbox !== null && !checkbox.checked) checkbox.click()
    flushSync()
}
const problems = () => [...target.querySelectorAll('.publish-field .publish-problem')].map(problem => text(problem))
const songMessage = () => field('.publish-song-message')
const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))
const type = (element: HTMLInputElement | HTMLTextAreaElement | null, value: string) => {
    if (element === null) throw new Error('no field')
    element.value = value
    element.dispatchEvent(new Event('input', {bubbles: true}))
    flushSync()
}
/** The figure the song's panel shows under `name` ("Notes", "Pitch"); null when it shows none. */
const stat = (name: string) => {
    const label = [...target.querySelectorAll('.publish-stats dt')].find(one => text(one) === name)
    return label === undefined ? null : text(label.nextElementSibling)
}
/** What a screen reader hears of `element`'s words: its text, without what is hidden from it. */
const spoken = (element: Element | null) => {
    const copy = element?.cloneNode(true)
    if (!(copy instanceof Element)) return ''
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove()
    return text(copy)
}
const chip = (name: string) => {
    const found = [...target.querySelectorAll<HTMLButtonElement>('.publish-chips .chip')].find(one => text(one) === name)
    if (found === undefined) throw new Error(`no chip "${name}"`)
    return found
}

/**
 * A composed song of `columns` columns of three notes each, long enough to publish: songs of a
 * different length hold different notes, so that no two of a test are one song to the library.
 */
function longSong(name: string, columns = 20): SerializedSong {
    const song = buildComposedSong()
    for (let column = 0; column < columns; column++) song.columns[column] = song.columns[0].clone()
    return {...song.serialize(), name}
}

/** Adds a song to the person's own, remembering `library`; answers its ID. */
async function ownSong(song: SerializedSong, library?: SongLibrary): Promise<string> {
    const id = await songService.addSong({...song, ...(library !== undefined && {library})})
    await songsStore.sync()
    return id
}

const fileOf = (song: SerializedSong) => new File([encodeSongFile(song)], 'song.json.gz', {type: 'application/gzip'})

async function stored(id: string): Promise<SerializedSong> {
    const song = await songService.getSongById(id)
    if (song === null) throw new Error(`no song ${id}`)
    return song
}

/** Opens the form and confirms the publishing rights for tests of the rest of the flow. */
async function openForm(songId: string, confirmRights = true) {
    openAt(`/library/publish?song=${songId}`)
    show(PublishPage, {})
    await vi.waitFor(() => expect(titleField()).not.toBeNull())
    if (confirmRights) confirmPublishingRights()
}

/**
 * The file the stand-in was asked to publish, as it was sent: its bytes unpacked and read as JSON,
 * with nothing put in (no ID, as a helper that reads a song file gives one).
 */
async function sentFile(input: PublishInput | PublishAgainInput | undefined): Promise<Record<string, unknown> | null> {
    const file = input?.file
    if (file === undefined) return null
    const sent: unknown = JSON.parse(strFromU8(gunzipSync(new Uint8Array(await file.arrayBuffer()))))
    if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) throw new Error('not a song')
    return Object.fromEntries(Object.entries(sent))
}

/** What a file sent to be published must be: a copy, with no ID, folder or memory of the library. */
function expectACopy(sent: Record<string, unknown> | null) {
    expect(sent).not.toBeNull()
    expect(sent).toHaveProperty('id', null)
    expect(sent).toHaveProperty('folderId', null)
    expect(sent).not.toHaveProperty('library')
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
    Object.defineProperty(navigator, 'onLine', {value: true, configurable: true})
    // jsdom has no layout, and no scrollIntoView, which the page calls to bring a refusal into view.
    Element.prototype.scrollIntoView = () => {}
})

afterEach(async () => {
    closePage()
    listenStore.stop()
    target.remove()
    harness?.stop()
    harness = null
    asyncPromptStore.clearAll()
    await songService._clearAll()
    songsStore.songs.splice(0, songsStore.songs.length)
    vi.restoreAllMocks()
    vi.mocked(goto).mockClear()
    vi.mocked(goto).mockImplementation(goTo)
    browserHistoryStore.pages.splice(0)
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    Reflect.deleteProperty(navigator, 'onLine')
})

describe('publishing a song', () => {
    it('requires an explicit publishing rights confirmation on each form', async () => {
        harness = await startHarness()
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id, false)

        expect(rightsCheckbox()?.checked).toBe(false)
        expect(rightsCheckbox()?.required).toBe(true)
        expect(publishButton()?.disabled).toBe(false)
        expect([...target.querySelectorAll('.publish-rights a')].map(link => link.getAttribute('href'))).toEqual([
            'https://specy.app/legal/music/terms#publishing',
            'https://specy.app/legal/copyright',
        ])
        expect(field('.publish-rights a')?.textContent?.trim()).toBe('Music Terms')
        // Pressed first, it sends nothing and shows the box that is left to tick.
        expect(rightsCheckbox()?.getAttribute('aria-invalid')).toBe('false')
        publishButton()?.click()
        flushSync()
        expect(publish).not.toHaveBeenCalled()
        expect(document.activeElement).toBe(rightsCheckbox())
        expect(rightsCheckbox()?.getAttribute('aria-invalid')).toBe('true')

        confirmPublishingRights()
        expect(rightsCheckbox()?.getAttribute('aria-invalid')).toBe('false')
        expect(publishButton()?.disabled).toBe(false)
        rightsCheckbox()?.click()
        flushSync()
        expect(publishButton()?.disabled).toBe(false)
        confirmPublishingRights()
        const nextId = await ownSong(longSong('Moonlit Path', 21))
        openAt(`/library/publish?song=${nextId}`)
        await vi.waitFor(() => expect(titleField()?.value).toBe('Moonlit Path'))
        expect(rightsCheckbox()?.checked).toBe(false)
        expect(publishButton()?.disabled).toBe(false)
        confirmPublishingRights()
        publishButton()?.click()
        await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce())
        // The words shown beside the box go with it, and the service keeps them.
        expect(publish.mock.lastCall?.[0].rights).toEqual(RIGHTS)
    })

    it('starts from the song: its name as the title, the line that a copy is published, and what is worked out from it, in its panel', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        expect(text(field('.page-header-title'))).toBe('Publish "Starfall Overture"')
        expect(text(field('.page-header-description'))).toBe(
            'Publishing adds a copy to the Song Library. To share later edits, publish an update.'
        )
        expect(titleField()?.value).toBe('Starfall Overture')
        expect(titleField()?.placeholder).toBe('Title')
        expect(artistField()?.placeholder).toBe('Who made the original music? (optional)')
        expect(text(field('.publish-count'))).toBe('0 / 1,000')
        // The song picked, by its name, under it what is worked out from it, named so for a screen
        // reader; and its name again in the bar that stays in sight.
        expect(text(field('.publish-hero-title'))).toBe('Starfall Overture')
        const facts = field('.publish-facts')
        expect(facts?.getAttribute('aria-label')).toBe('Current song details')
        expect(text(facts)).toContain('Composed')
        expect(facts?.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Complexity: Easy')
        expect(stat('Game')).toBe(APP_NAME === 'Sky' ? 'Sky Music' : 'Genshin Music')
        expect(stat('Notes')).toBe('60')
        expect(stat('Tempo')).toBe('160 BPM')
        expect(stat('Pitch')).toBe('E')
        expect(text(field('.action-bar-status'))).toBe('Starfall Overture')
        // No credit for a song the person made; and no preview of the library's row, which the
        // owner removed.
        expect(field('.publish-credit')).toBeNull()
        expect(field('.publish-preview')).toBeNull()
        expect(text(publishButton())).toBe('Publish')
    })

    it('sends a copy with no library field, its own ID or folder, and the person\'s song is unchanged but for what it remembers', async () => {
        harness = await startHarness()
        const id = await ownSong({...longSong('Starfall Overture'), folderId: 'folder-1'})
        const before = await stored(id)
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        await openForm(id)
        type(artistField(), '  The Night Orchestra ')
        type(descriptionField(), 'An arrangement.')
        chip('Classical').click()
        chip('Game music').click()
        flushSync()
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        const input = publish.mock.calls[0]?.[0]
        expect(input).toMatchObject({
            title: 'Starfall Overture',
            artist: 'The Night Orchestra',
            description: 'An arrangement.',
            categories: ['game', 'classical'],
        })
        expect(input).not.toHaveProperty('remixOf')
        const sent = await sentFile(input)
        expectACopy(sent)
        const {id: _id, folderId: _folder, ...content} = before
        expect({...sent, id: _id, folderId: _folder}).toEqual({...content, id: _id, folderId: _folder})
        // The person's song: as it was, but for what it remembers.
        const published = (await harness.standIn.service.library.listOwn())
        if (!published.ok) throw new Error('not listed')
        const publishedId = published.value.songs[0].id
        const after = await stored(id)
        expect({...after, library: rememberedOf(after.library)}).toEqual({...before, library: {publishedAs: {id: publishedId}}})
        // with the Library Receipt of what was published, to carry in a file handed on (ADR 0027)
        expect(after.library?.publishedAs?.receipt?.song).toMatchObject({id: publishedId, version: 1})
        // The new song's page takes the form's place in the history, so that Back does not open the
        // form again; its line says it is published, with Share one press away, and no toast says it twice.
        expect(goto).toHaveBeenLastCalledWith(`/library/song/${publishedId}/starfall-overture`, {replace: true, state: {justPublished: {id: publishedId, again: false}}})
        expect(toasts()).not.toContain('"Starfall Overture" is in the Song Library now.')
    })

    it('a Download names the song it was edited from, sent as its credit; removed, it is not, and the Download keeps where it came from', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        harness.standIn.checkAccountName(BEN.id, true)
        const original = await harness.standIn.addSong({author: BEN.id, title: 'Original Song', file: fileOf(longSong('Original Song', 12))})
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        const from = {downloadedFrom: {id: original, version: 1}}
        const id = await ownSong(longSong('My Remix', 30), from)
        await openForm(id)
        expect(text(field('.publish-credit'))).toContain('Remix of Original Song by Ben')
        expect(text(field('.publish-credit'))).toContain('Credit links your remix to the original song.')
        button('Remove').click()
        flushSync()
        expect(text(field('.publish-credit'))).toContain('Removed credit for "Original Song".')
        button('Restore credit').click()
        flushSync()
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(publish.mock.calls[0]?.[0]).toMatchObject({remixOf: original})
        expectACopy(await sentFile(publish.mock.calls[0]?.[0]))
        const after = await stored(id)
        expect(rememberedOf(after.library)?.downloadedFrom).toEqual({id: original, version: 1})
        expect(after.library?.publishedAs).toBeDefined()

        // Another, published with the credit removed.
        closePage()
        const second = await ownSong(longSong('Another Remix', 31), from)
        await openForm(second)
        button('Remove').click()
        flushSync()
        publishButton()?.click()
        await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2))
        expect(publish.mock.calls[1]?.[0]).not.toHaveProperty('remixOf')
    })

    it('says what the App checks under each field as it is typed, and Publish cannot be pressed until it is fixed', async () => {
        harness = await startHarness()
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        expect(publishButton()?.disabled).toBe(false)
        type(titleField(), '   ')
        type(descriptionField(), 'x'.repeat(1001))
        expect(field('.publish-count')?.classList.contains('publish-over')).toBe(true)
        expect(problems()).toEqual(['Give the song a title.', 'Use 1,000 characters or fewer.'])
        expect(publishButton()?.disabled).toBe(true)
        publishButton()?.click()
        expect(descriptionField()?.value).toHaveLength(1001)
        expect(publish).not.toHaveBeenCalled()
        // A field fixed loses what was said of it; Publish waits for the last.
        type(titleField(), 'Starfall')
        expect(problems()).toEqual(['Use 1,000 characters or fewer.'])
        expect(publishButton()?.disabled).toBe(true)
        type(descriptionField(), 'x'.repeat(1000))
        expect(problems()).toEqual([])
        expect(publishButton()?.disabled).toBe(false)
    })

    it('says under each field what the Contract\'s rules of text refuse, before sending, in words that say what to change', async () => {
        harness = await startHarness()
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        type(titleField(), 'Free gems at discord.gg/x')
        type(descriptionField(), 'Tab\there')
        publishButton()?.click()
        await vi.waitFor(() => expect(problems()).toEqual([
            "Remove any web or email addresses.",
            "Remove any tabs or invisible characters, or retype the text.",
        ]))
        expect(publish).not.toHaveBeenCalled()
        expect(titleField()?.value).toBe('Free gems at discord.gg/x')
        // No @ in a title: the Song Library's search reads it as an author's handle.
        type(titleField(), 'Starfall by @someone')
        type(descriptionField(), '')
        publishButton()?.click()
        await vi.waitFor(() => expect(problems()).toEqual([
            'Remove the @. In the Song Library, @ is used to search for authors.',
        ]))
        expect(publish).not.toHaveBeenCalled()
    })

    it('fills the title from the song\'s name without any @', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall (by @someone) ＠home'))
        await openForm(id)
        expect(titleField()?.value).toBe('Starfall (by someone) home')
    })

    it('says a refusal of the service it could not tell before as the Song Library\'s, never as no connection, keeping the form', async () => {
        harness = await startHarness()
        vi.spyOn(harness.standIn.service.library, 'publish').mockResolvedValueOnce({ok: false, error: {code: 'INPUT_REFUSED'}})
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        type(titleField(), 'Starfall')
        publishButton()?.click()
        await vi.waitFor(() => expect(text(field('.publish-song-message'))).toContain("Couldn't send this."))
        expect(text(field('.publish-song-message'))).not.toContain('connection')
        expect(titleField()?.value).toBe('Starfall')
    })

    it('puts the text the service refuses under each field it names, keeping what was typed and focusing the first', async () => {
        harness = await startHarness()
        harness.standIn.refuseText('rude')
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        type(artistField(), 'A rude band')
        type(descriptionField(), 'Very rude words.')
        publishButton()?.click()
        await vi.waitFor(() => expect(problems()).toHaveLength(2))
        expect(problems()).toEqual([
            "This can't be published as written. Change the wording and try again.",
            "This can't be published as written. Change the wording and try again.",
        ])
        expect(artistField()?.getAttribute('aria-invalid')).toBe('true')
        expect(descriptionField()?.getAttribute('aria-invalid')).toBe('true')
        expect(titleField()?.getAttribute('aria-invalid')).toBe('false')
        expect(document.activeElement).toBe(artistField())
        expect(artistField()?.value).toBe('A rude band')
        const appeal = document.querySelectorAll('.text-check-review a')
        expect(appeal).toHaveLength(1)
        expect(appeal[0]?.getAttribute('href')).toBe('https://specy.app/legal/copyright#contest')
        expect(goto).not.toHaveBeenCalled()
    })

    it('says what is about the song above Publish, with what the person can do, and focuses it', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        // The same notes are in the library already, under another name.
        const someoneElse = await harness.standIn.addSong({author: BEN.id, title: 'Someone Else', file: fileOf(longSong('Anything', 25))})
        const copy = await ownSong(longSong('My Copy', 25))
        await openForm(copy)
        publishButton()?.click()
        await vi.waitFor(() => expect(songMessage()).not.toBeNull())
        expect(text(songMessage())).toBe('The Song Library already has a song with the same notes. Open song')
        expect(hasButton('Publish update')).toBe(false)
        expect(document.activeElement).toBe(songMessage())
        // Another's song: the person's song remembers nothing of it.
        expect((await stored(copy)).library).toBeUndefined()
        button('Open song').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/song/${someoneElse}`))
        closePage()

        // Too short to publish: the numbers come from the service.
        const short = await ownSong({...buildComposedSong().serialize(), name: 'Tiny'})
        await openForm(short)
        publishButton()?.click()
        await vi.waitFor(() => expect(text(songMessage())).toBe('This song is too short to publish. It needs at least 10 notes and must last at least 2 seconds.'))
        closePage()

        // The check of the text does not answer: try again later.
        harness.standIn.setTextCheck(false)
        const later = await ownSong(longSong('Later', 26))
        await openForm(later)
        publishButton()?.click()
        await vi.waitFor(() => expect(text(songMessage())).toBe('Couldn\'t check the song text. Try again later.'))
    })

    it('says each refusal about the song in its words: the day\'s limit with its wait, a song for the other game, notes the owner hid, a suspended account', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        type Refusal = Extract<MusicError, {code: 'PUBLISHING_LIMIT_REACHED' | 'WRONG_GAME' | 'NOTES_HIDDEN_BY_OWNER' | 'ACCOUNT_REFUSED' | 'RATE_LIMITED'}>
        const refusals: [Refusal, string][] = [
            [{code: 'PUBLISHING_LIMIT_REACHED', limit: 10, retryAfterSeconds: 3 * 60 * 60}, 'You\'ve reached your daily publishing limit. Publish again in 3 hours.'],
            [{code: 'WRONG_GAME', game: APP_NAME === 'Sky' ? 'genshin' : 'sky'}, `This song is for ${OTHER_APP}. Publish it from ${OTHER_APP}.`],
            [{code: 'NOTES_HIDDEN_BY_OWNER'}, 'You can\'t publish this song because a song with the same notes was hidden from the Song Library. Ask for human review'],
            [{code: 'ACCOUNT_REFUSED', reason: 'suspended'}, 'Your account is suspended. Your songs on this device stay here.'],
            [{code: 'RATE_LIMITED', retryAfterSeconds: 30}, 'Too many requests. Try again in 30 seconds.'],
        ]
        await openForm(id)
        for (const [error, words] of refusals) {
            publish.mockResolvedValueOnce({ok: false, error})
            publishButton()?.click()
            await vi.waitFor(() => expect(text(songMessage())).toBe(words))
            await vi.waitFor(() => expect(publishButton()?.disabled).toBe(false))
        }
        expect(titleField()?.value).toBe('Starfall Overture')
    })

    it('no answer is a toast, and the form keeps what was typed; a file that still remembers the library is the App\'s fault, in its general words', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        await openForm(id)
        type(artistField(), 'Someone')
        publish.mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        publishButton()?.click()
        await vi.waitFor(() => expect(toasts()).toEqual(['Couldn\'t reach the service. Check your connection and try again.']))
        expect(artistField()?.value).toBe('Someone')
        expect(songMessage()).toBeNull()
        publish.mockResolvedValueOnce({ok: false, error: {code: 'FILE_REMEMBERS_LIBRARY'}})
        const fault = vi.spyOn(console, 'error').mockImplementation(() => {})
        publishButton()?.click()
        await vi.waitFor(() => expect(toasts()).toContain('There was an error with the app!'))
        expect(fault).toHaveBeenCalled()
        expect(refusalPlace({code: 'FILE_REMEMBERS_LIBRARY'})).toEqual({at: 'fault'})
    })

    it('warns before confirmation when the original was already gone as the form opened', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const original = await harness.standIn.addSong({author: BEN.id, title: 'Original Song', file: fileOf(longSong('Original Song', 12))})
        const id = await ownSong(longSong('My Remix', 30), {downloadedFrom: {id: original, version: 1}})
        harness.standIn.hideSong(original, 'copied')
        await openForm(id, false)
        expect(text(field('.publish-rights'))).toContain('Only publish if you have separate rights')
        expect(text(field('.publish-rights'))).toContain('Crediting the artist alone is not enough')
        expect(publishButton()?.disabled).toBe(false)
    })

    it('requires a new confirmation after removing the link to a song that disappeared', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const original = await harness.standIn.addSong({author: BEN.id, title: 'Original Song', file: fileOf(longSong('Original Song', 12))})
        const id = await ownSong(longSong('My Remix', 30), {downloadedFrom: {id: original, version: 1}})
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        await openForm(id)
        // Taken down by its author after the form was read.
        harness.standIn.signInAs(BEN)
        await harness.standIn.service.library.takeDown({id: original})
        harness.standIn.signInAs(ANA)
        publishButton()?.click()
        await vi.waitFor(() => expect(text(field('.publish-credit .publish-problem'))).toContain(
            'The original song is no longer in the Song Library. Only publish if you have separate rights to do so.'
        ))
        expect(document.activeElement).toBe(field('.publish-without'))
        button('Remove link').click()
        flushSync()
        expect(goto).not.toHaveBeenCalled()
        expect(text(field('.publish-rights'))).toContain('Only publish if you have separate rights')
        expect(rightsCheckbox()?.checked).toBe(false)
        expect(publishButton()?.disabled).toBe(false)
        confirmPublishingRights()
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(publish.mock.calls.at(-1)?.[0]).not.toHaveProperty('remixOf')
    })

    it('an answer lost on the way: the form stays; tried again, the song is already the person\'s, and their song remembers it', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const library = harness.standIn.service.library
        const real = library.publish.bind(library)
        // Published, and the answer lost: no connection, a timeout.
        vi.spyOn(library, 'publish').mockImplementationOnce(async input => {
            await real(input)
            return {ok: false, error: {code: 'NO_ANSWER'}}
        })
        await openForm(id)
        type(descriptionField(), 'Typed once.')
        publishButton()?.click()
        await vi.waitFor(() => expect(toasts()).toEqual(['Couldn\'t reach the service. Check your connection and try again.']))
        expect(descriptionField()?.value).toBe('Typed once.')
        expect((await stored(id)).library).toBeUndefined()
        await vi.waitFor(() => expect(publishButton()?.disabled).toBe(false))
        publishButton()?.click()
        await vi.waitFor(() => expect(songMessage()).not.toBeNull())
        const listed = await library.listOwn()
        if (!listed.ok) throw new Error('not listed')
        const publishedId = listed.value.songs[0].id
        expect(listed.value.songs).toHaveLength(1)
        expect(text(songMessage())).toBe('You\'ve already published this song. Open song Publish update')
        expect(document.activeElement).toBe(songMessage())
        // The person's song remembers it, read back from the store, as after publishing.
        expect(rememberedOf((await stored(id)).library)).toEqual({publishedAs: {id: publishedId}})
        expect(goto).not.toHaveBeenCalled()
        // "Publish update": the page publishes it again, with what was typed.
        button('Publish update').click()
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish an update to "Starfall Overture"'))
        expect(descriptionField()?.value).toBe('Typed once.')
        expect(text(publishButton())).toBe('Publish update')
    })

    it('sends nothing once the page is for another song by the time the song is read', async () => {
        harness = await startHarness()
        const first = await ownSong(longSong('First Song'))
        const second = await ownSong(longSong('Second Song', 21))
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        await openForm(first)
        const real = songService.getSongById.bind(songService)
        let release = () => {}
        const held = new Promise<void>(resolve => { release = resolve })
        const read = vi.spyOn(songService, 'getSongById').mockImplementation(async asked => {
            if (asked === first) await held
            return real(asked)
        })
        publishButton()?.click()
        await vi.waitFor(() => expect(read).toHaveBeenCalledWith(first))
        openAt(`/library/publish?song=${second}`)
        flushSync()
        release()
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish "Second Song"'))
        expect(publish).not.toHaveBeenCalled()
        expect(rightsCheckbox()?.checked).toBe(false)
        expect(publishButton()?.disabled).toBe(false)
    })

    it('stays busy until the person\'s song remembers what it was published as', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const real = songService.setSongLibrary.bind(songService)
        let release = () => {}
        const held = new Promise<void>(resolve => { release = resolve })
        const remembering = vi.spyOn(songService, 'setSongLibrary').mockImplementation(async (...args) => {
            await held
            return real(...args)
        })
        await openForm(id)
        publishButton()?.click()
        await vi.waitFor(() => expect(remembering).toHaveBeenCalled())
        expect(publishButton()?.getAttribute('aria-busy')).toBe('true')
        expect(publishButton()?.disabled).toBe(true)
        expect(titleField()?.readOnly).toBe(true)
        expect(goto).not.toHaveBeenCalled()
        release()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(readSongLibrary((await stored(id)).library)?.publishedAs).toBeDefined()
    })

    it('a song changed on another device is published once the person has picked its version, reached by its address too', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        await openForm(id)
        music.changedElsewhere = new Set([id])
        // The choice closed: nothing is sent.
        vi.mocked(chooseVersion).mockResolvedValueOnce('closed')
        publishButton()?.click()
        await vi.waitFor(() => expect(chooseVersion).toHaveBeenCalledWith(id, 'Starfall Overture'))
        await vi.waitFor(() => expect(publishButton()?.disabled).toBe(false))
        expect(publish).not.toHaveBeenCalled()
        // A version picked: it is sent.
        vi.mocked(chooseVersion).mockImplementationOnce(async () => {
            music.changedElsewhere = new Set()
            return 'picked'
        })
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(publish).toHaveBeenCalledTimes(1)
    })

    it('an editor\'s save keeps what the song remembers of the Song Library as it is stored', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'), {publishedAs: {id: 'published-song-00007'}})
        // Opened in an editor while it remembered being published; taken down since.
        const open = songService.parseSong(await stored(id))
        await forgetPublished('published-song-00007')
        open.bpm = 151
        await songsStore.updateSong(open)
        expect(await stored(id)).toMatchObject({bpm: 151})
        expect((await stored(id)).library).toBeUndefined()
        // Opened while it remembered nothing; published since.
        const again = songService.parseSong(await stored(id))
        expect(await rememberPublished(id, 'Starfall Overture', 'published-song-00008')).toBe(true)
        again.bpm = 152
        await songsStore.updateSong(again)
        expect(await stored(id)).toMatchObject({bpm: 152, library: {publishedAs: {id: 'published-song-00008'}}})
    })

    it('while sending, the button spins and the fields are read-only, and a second press does nothing', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const real = harness.standIn.service.library.publish.bind(harness.standIn.service.library)
        let release: () => void = () => {}
        const held = new Promise<void>(resolve => { release = resolve })
        const publish = vi.spyOn(harness.standIn.service.library, 'publish').mockImplementation(async input => {
            await held
            return real(input)
        })
        await openForm(id)
        publishButton()?.click()
        await vi.waitFor(() => expect(publishButton()?.getAttribute('aria-busy')).toBe('true'))
        expect(field('.publish-spinner')).not.toBeNull()
        expect(titleField()?.readOnly).toBe(true)
        expect(descriptionField()?.readOnly).toBe(true)
        expect(chip('Pop').disabled).toBe(true)
        publishButton()?.click()
        release()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(publish).toHaveBeenCalledTimes(1)
    })

    it('offline, Publish is disabled and says so', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        Object.defineProperty(navigator, 'onLine', {value: false, configurable: true})
        await openForm(id)
        expect(publishButton()?.disabled).toBe(true)
        expect(text(field('.action-bar'))).toContain('You are offline.')
        Object.defineProperty(navigator, 'onLine', {value: true, configurable: true})
        window.dispatchEvent(new Event('online'))
        flushSync()
        expect(publishButton()?.disabled).toBe(false)
        expect(text(field('.action-bar-status'))).toBe('Starfall Overture')
    })

    it('asks before leaving with what was typed, and not once nothing was', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        expect(await canLeave('/player')).toBe(true)
        type(artistField(), 'Someone')
        const leaving = canLeave('/player')
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe('Leave without publishing? What you typed will be lost.')
        asyncPromptStore.answerConfirm(false)
        expect(await leaving).toBe(false)
    })

    it('says so for a song not on this device, and a chart, each with the way back, and no form or bar', async () => {
        harness = await startHarness()
        openAt('/library/publish?song=nothing-here')
        show(PublishPage, {})
        await vi.waitFor(() => expect(text(field('.publish-state'))).toBe('This song isn\'t on this device. Back to the Song Library'))
        expect(text(field('.page-header-title'))).toBe('Publish a song')
        expect(titleField()).toBeNull()
        expect(field('.action-bar')).toBeNull()
        button('Back to the Song Library').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/library'))
        closePage()
        const chart = await songService.addSong({...longSong('A chart'), type: 'vsrg'})
        openAt(`/library/publish?song=${chart}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text(field('.publish-state'))).toBe('Rhythm game charts cannot be published yet. Back to the Song Library'))
        expect(titleField()).toBeNull()
        expect(field('.action-bar')).toBeNull()
    })
})

describe('opened with no song: the person\'s songs to pick from', () => {
    /** The songs the list offers, by name, in the order it shows them. */
    const rows = () => [...target.querySelectorAll('.publish-pick-row')].map(row => text(row.querySelector('.publish-pick-name')))
    const row = (name: string) => [...target.querySelectorAll('.publish-pick-row')].find(one => text(one.querySelector('.publish-pick-name')) === name) ?? null
    const pick = (name: string) => {
        const found = row(name)?.querySelector<HTMLButtonElement>('.publish-pick-button')
        if (found === null || found === undefined) throw new Error(`no "Pick" for "${name}" in: ${text()}`)
        return found
    }
    const search = () => field<HTMLInputElement>('.publish-search-input')

    async function openList() {
        // The list reads the store of the person's songs, which takes what was added a moment later.
        const all = await songService.getStorableSongs()
        await vi.waitFor(() => expect(songsStore.songs).toHaveLength(all.length))
        openAt('/library/publish')
        show(PublishPage, {})
        await vi.waitFor(() => {
            expect(field('.publish-pick-first')).not.toBeNull()
            expect(field('.publish-pick-skeleton')).toBeNull()
        })
    }

    it('lists the recorded and composed songs on this device, with what each is, and no chart', async () => {
        harness = await startHarness()
        await ownSong(longSong('Starfall Overture'))
        await ownSong({...buildRecordedSong().serialize(), name: 'Morning Theme'})
        await ownSong({...longSong('A chart', 21), type: 'vsrg'})
        await openList()
        expect(text(field('.page-header-title'))).toBe('Publish a song')
        expect(text(field('.page-header-description'))).toBe(
            'Publishing adds a copy to the Song Library. To share later edits, publish an update.'
        )
        expect([...rows()].sort()).toEqual(['Morning Theme', 'Starfall Overture'])
        // Each line is worked out from its song, one after the other.
        // Its parts laid out side by side, none joined by a dot: the kind, the instruments together in a
        // pill, the length and the notes.
        const parts = (name: string) => [...(row(name)?.querySelector('.publish-pick-line')?.children ?? [])].map(part => text(part))
        await vi.waitFor(() => expect(parts('Starfall Overture').at(-1)).toBe('60 notes'))
        expect(parts('Starfall Overture')[0]).toBe('Composed')
        expect(parts('Starfall Overture')[2]).toMatch(/^\d+:\d\d$/)
        expect(text(row('Starfall Overture')?.querySelector('.publish-pick-instruments') ?? null)).toBe(parts('Starfall Overture')[1])
        expect(parts('Starfall Overture')[1]).not.toBe('')
        await vi.waitFor(() => expect(parts('Morning Theme').at(-1)).toBe('5 notes'))
        expect(parts('Morning Theme')[0]).toBe('Recorded')
        expect(text(row('Morning Theme')?.querySelector('.publish-pick-line') ?? null)).not.toContain('·')
        expect(row('Starfall Overture')?.querySelector('[role="img"]')?.getAttribute('aria-label')).toMatch(/^Complexity: /)
        // "Pick" is named by its song for a screen reader.
        expect(pick('Starfall Overture').getAttribute('aria-label')).toBe('Select "Starfall Overture"')
        expect(text(pick('Starfall Overture'))).toBe('Select')
        // No line under the list: its last row ends the panel.
        expect(text()).not.toContain('These are the songs saved on this device.')
    })

    it('keeps the details and the bar waiting for a song: nothing to type, and Publish not pressable', async () => {
        harness = await startHarness()
        await ownSong(longSong('Starfall Overture'))
        await openList()
        expect(text(field('.publish-pick-first'))).toBe('Select a song first.')
        expect(titleField()).toBeNull()
        expect(text(field('.action-bar-status'))).toBe('No song selected')
        expect(text(publishButton())).toBe('Publish')
        expect(publishButton()?.disabled).toBe(true)
        expect(button('Cancel').disabled).toBe(false)
        // Signed out, the main action says so, and is no more pressable.
        closePage()
        harness.stop()
        harness = await startHarness({signedIn: false, standIn: harness.standIn})
        await openList()
        expect(text(publishButton())).toBe('Sign in to publish')
        expect(publishButton()?.disabled).toBe(true)
    })

    it('says so when there is no song to pick, a chart being none', async () => {
        harness = await startHarness()
        await openList()
        expect(text(field('.publish-page section'))).toContain('You have no recorded or composed songs on this device.')
        expect(search()).toBeNull()
        closePage()
        await ownSong({...longSong('A chart'), type: 'vsrg'})
        await openList()
        expect(text(field('.publish-page section'))).toContain('You have no recorded or composed songs on this device.')
        expect(field('.publish-pick-row')).toBeNull()
        // The ways to a song: an import, whose song is then there to pick, or the Composer.
        expect(text(field('.publish-ways a[href="/composer"]'))).toBe('Compose song')
        expect(hasButton('Import song sheet')).toBe(true)
    })

    it('leaves out the songs the library has: one the person published, and a Download as it was Downloaded', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const original = await harness.standIn.addSong({author: BEN.id, title: 'Original Song', file: fileOf(longSong('Original Song', 12))})
        // The file of the version, kept as a Download keeps it: the list reads only that.
        expect((await readSongFile(harness.standIn.service, {id: original, version: 1})).ok).toBe(true)
        const reads = harness.standIn.fileReads.length
        await ownSong(longSong('Original Song', 12), {downloadedFrom: {id: original, version: 1}})
        await ownSong(longSong('Starfall Overture'), {publishedAs: {id: 'published-song-00007'}})
        await openList()
        expect(text(field('.publish-page section'))).toContain(
            'All your songs on this device are already in the Song Library. To update one you published, choose Publish update in its menu.'
        )
        expect(field('.publish-pick-row')).toBeNull()
        expect(text(field('.publish-ways a[href="/composer"]'))).toBe('Compose song')
        expect(search()).toBeNull()
        // An edited Download is the person's remix, and their own song is theirs: both are offered.
        closePage()
        await ownSong(longSong('My Remix', 30), {downloadedFrom: {id: original, version: 1}})
        await ownSong(longSong('Moonlit Path', 21))
        await openList()
        expect([...rows()].sort()).toEqual(['Moonlit Path', 'My Remix'])
        // Known from what is on this device: no file was read from the service.
        expect(harness.standIn.fileReads).toHaveLength(reads)
    })

    it('searches the songs by their name, whatever the case, and says when none match', async () => {
        harness = await startHarness()
        await ownSong(longSong('Starfall Overture'))
        await ownSong(longSong('Moonlit Path', 21))
        await openList()
        expect(search()?.getAttribute('aria-label')).toBe('Search your songs')
        type(search(), 'STAR')
        expect(rows()).toEqual(['Starfall Overture'])
        type(search(), 'nothing like it')
        expect(rows()).toEqual([])
        expect(text()).toContain('No songs match.')
        type(search(), '')
        expect([...rows()].sort()).toEqual(['Moonlit Path', 'Starfall Overture'])
    })

    it('"Pick" opens the form for the song, in the list\'s place in the history, keeping how the page was opened', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openList()
        pick('Starfall Overture').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/publish?song=${id}`, {replace: true, reset: false, state: {}}))
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish "Starfall Overture"'))
        expect(titleField()?.value).toBe('Starfall Overture')
        expect(text(field('.action-bar-status'))).toBe('Starfall Overture')
        expect(publishButton()?.disabled).toBe(false)
        closePage()

        // Opened by the App: the form keeps the mark, so that its Cancel goes back there.
        await openList()
        testPage.state = {publishOpenedInApp: true}
        flushSync()
        pick('Starfall Overture').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/publish?song=${id}`, {replace: true, reset: false, state: {publishOpenedInApp: true}}))
    })

    it('offers each song to listen to from this device before it is picked, by the key its form listens by', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openList()
        const toggle = vi.spyOn(listenStore, 'toggle')
        const listen = row('Starfall Overture')?.querySelector<HTMLButtonElement>('.publish-pick-listen')
        expect(listen?.getAttribute('aria-label')).toBe('Listen to "Starfall Overture"')
        listen?.click()
        // The song as this device keeps it, played as the App's own, the library not asked.
        const request = toggle.mock.calls[0]?.[0]
        expect(request).toMatchObject({key: `publish:${id}`, name: 'Starfall Overture', local: true})
        expect(await request?.song()).toMatchObject({id, name: 'Starfall Overture'})
        // Listening picks nothing: the list stays.
        flushSync()
        expect(goto).not.toHaveBeenCalled()
        expect(titleField()).toBeNull()
        // Picked, its form listens by the same key, so a listen begun on the row goes on there.
        pick('Starfall Overture').click()
        await vi.waitFor(() => expect(titleField()).not.toBeNull())
        toggle.mockClear()
        field<HTMLButtonElement>('.publish-listen')?.click()
        expect(toggle.mock.calls[0]?.[0]).toMatchObject({key: `publish:${id}`, name: 'Starfall Overture', local: true})
    })

    it('"Pick" on a song changed on another device opens the form only once the person has picked its version', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openList()
        music.changedElsewhere = new Set([id])
        // The choice closed: the list stays.
        vi.mocked(chooseVersion).mockResolvedValueOnce('closed')
        pick('Starfall Overture').click()
        await vi.waitFor(() => expect(chooseVersion).toHaveBeenCalledWith(id, 'Starfall Overture'))
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(goto).not.toHaveBeenCalled()
        expect(rows()).toEqual(['Starfall Overture'])
        // A version picked: the form opens.
        vi.mocked(chooseVersion).mockImplementationOnce(async () => {
            music.changedElsewhere = new Set()
            return 'picked'
        })
        pick('Starfall Overture').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/publish?song=${id}`, {replace: true, reset: false, state: {}}))
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish "Starfall Overture"'))
    })

    it('"Change song" goes back to the list, in the form\'s place in the history, keeping how the form was opened', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await ownSong(longSong('Moonlit Path', 21))
        await openForm(id)
        button('Change song').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/library/publish', {replace: true, reset: false, state: {}}))
        await vi.waitFor(() => expect([...rows()].sort()).toEqual(['Moonlit Path', 'Starfall Overture']))
        expect(titleField()).toBeNull()
        expect(publishButton()?.disabled).toBe(true)
        // Another song picked: its form.
        pick('Moonlit Path').click()
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish "Moonlit Path"'))
        closePage()

        // Opened by the App: the list keeps the mark, for the form picked from it.
        show(PublishPage, {})
        await openPublishPage(id)
        await vi.waitFor(() => expect(titleField()).not.toBeNull())
        button('Change song').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/library/publish', {replace: true, reset: false, state: {publishOpenedInApp: true}}))
    })
})

describe('signed out', () => {
    it('keeps the form, with "Sign in to publish", and puts what was typed back after the sign-in', async () => {
        harness = await startHarness({signedIn: false})
        const id = await ownSong(longSong('Starfall Overture'))
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        await openForm(id)
        expect(text(publishButton())).toBe('Sign in to publish')
        type(titleField(), 'Starfall (my version)')
        type(descriptionField(), 'Slow.')
        chip('Pop').click()
        flushSync()
        window.history.replaceState(null, '', `/library/publish?song=${id}`)
        publishButton()?.click()
        await vi.waitFor(() => expect(visited).toHaveLength(1))
        expect(publish).not.toHaveBeenCalled()
        const returnTo = new URL(visited[0]).searchParams.get('return_to')
        if (returnTo === null) throw new Error('the sign-in comes back nowhere')
        const back = new URL(returnTo)
        expect(back.pathname).toBe('/library/publish')
        const mark = readSignInMark(back)
        if (mark === null) throw new Error('the sign-in carries no mark')
        closePage()

        // Back from the accounts site, signed in: the form is as it was typed.
        harness = await startHarness({standIn: harness.standIn, signInReturn: {kind: 'signed-in'}, signInMark: mark, before: standIn => standIn.signInAs(ANA)})
        await openForm(id)
        expect(titleField()?.value).toBe('Starfall (my version)')
        expect(descriptionField()?.value).toBe('Slow.')
        expect(chip('Pop').getAttribute('aria-pressed')).toBe('true')
        expect(text(publishButton())).toBe('Publish')
        // Kept once: opened again, the form starts from the song.
        closePage()
        await openForm(id)
        expect(titleField()?.value).toBe('Starfall Overture')
    })
})

describe('what was typed, kept for one sign-in, one song and one Account', () => {
    /** Types in the form of `id`, signed out, and presses "Sign in to publish": answers the sign-in's mark. */
    async function signInFromForm(id: string, title: string): Promise<string> {
        await openForm(id)
        type(titleField(), title)
        window.history.replaceState(null, '', `/library/publish?song=${id}`)
        publishButton()?.click()
        await vi.waitFor(() => expect(visited).toHaveLength(1))
        const returnTo = new URL(visited[0]).searchParams.get('return_to')
        if (returnTo === null) throw new Error('the sign-in comes back nowhere')
        const mark = readSignInMark(new URL(returnTo))
        if (mark === null) throw new Error('the sign-in carries no mark')
        closePage()
        return mark
    }

    it('is not put back after a sign-in that did not go through', async () => {
        harness = await startHarness({signedIn: false})
        const id = await ownSong(longSong('Starfall Overture'))
        const mark = await signInFromForm(id, 'Typed while signed out')
        harness = await startHarness({standIn: harness.standIn, signInReturn: {kind: 'failed', reason: 'cancelled'}, signInMark: mark})
        await openForm(id)
        expect(titleField()?.value).toBe('Starfall Overture')
    })

    it('goes back only into the form of the same song, and is dropped otherwise', async () => {
        harness = await startHarness({signedIn: false})
        const id = await ownSong(longSong('Starfall Overture'))
        const other = await ownSong(longSong('Another Song', 21))
        const mark = await signInFromForm(id, 'Typed for the first song')
        harness = await startHarness({standIn: harness.standIn, signInReturn: {kind: 'signed-in'}, signInMark: mark, before: standIn => standIn.signInAs(ANA)})
        // Back at another song's page: it starts from that song.
        await openForm(other)
        expect(titleField()?.value).toBe('Another Song')
        closePage()
        // And the first song's form, opened after, starts from its song too: the form was dropped.
        await openForm(id)
        expect(titleField()?.value).toBe('Starfall Overture')
    })

    it('stays in the form when the page reads the song again, as the sign-in ends', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        type(titleField(), 'Typed before the sign-in ended')
        expect(text(publishButton())).toBe('Publish')
        harness.standIn.endSignIn()
        await harness.engine.refreshSignIn()
        await vi.waitFor(() => {
            expect(text(publishButton())).toBe('Sign in to publish')
            expect(titleField()).not.toBeNull()
        })
        expect(titleField()?.value).toBe('Typed before the sign-in ended')
    })

    it('"Publish as new" holds for the Account it was chosen for', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const song = longSong('Starfall Overture')
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Starfall Overture', categories: [], file: fileOf(song)})
        if (!answer.ok) throw new Error('not published')
        await harness.standIn.service.library.takeDown({id: answer.value.song.id})
        const id = await ownSong(song, {publishedAs: {id: answer.value.song.id}})
        openAt(`/library/publish?song=${id}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(hasButton('Publish as new')).toBe(true))
        button('Publish as new').click()
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish "Starfall Overture"'))
        // Another Account signs in: the page reads the song again for it, as publishing again.
        harness.standIn.signInAs(BEN)
        await harness.engine.refreshSignIn()
        await vi.waitFor(() => expect(hasButton('Publish as new')).toBe(true))
        expect(titleField()).toBeNull()
    })
})

describe('publishing again', () => {
    /** Publishes `song` as Ana and answers its Published Song's ID, the person's song remembering it. */
    async function published(h: Harness, song: SerializedSong, more: {artist?: string; description?: string; categories?: ('pop' | 'anime')[]} = {}) {
        const answer = await h.standIn.service.library.publish({rights: RIGHTS, title: `${song.name} (published)`, categories: more.categories ?? ['pop'], ...more, file: fileOf(song)})
        if (!answer.ok) throw new Error(`not published: ${answer.error.code}`)
        const id = await ownSong(song, {publishedAs: {id: answer.value.song.id}})
        return {id, publishedId: answer.value.song.id}
    }

    it('opens with the text in the library, under the line that it replaces the song, and sends the song as it is now', async () => {
        harness = await startHarness()
        const {id, publishedId} = await published(harness, longSong('Starfall Overture'), {artist: 'Someone', description: 'Old words.', categories: ['anime', 'pop']})
        const again = vi.spyOn(harness.standIn.service.library, 'publishAgain')
        const changes = changesOf(ANA.id)
        await openForm(id)
        expect(text(field('.page-header-title'))).toBe('Publish an update to "Starfall Overture (published)"')
        expect(text(field('.page-header-description'))).toBe('This updates "Starfall Overture (published)" in the Song Library and keeps its reviews and download count.')
        expect(titleField()?.value).toBe('Starfall Overture (published)')
        expect(artistField()?.value).toBe('Someone')
        expect(descriptionField()?.value).toBe('Old words.')
        expect(chip('Anime').getAttribute('aria-pressed')).toBe('true')
        expect(chip('Pop').getAttribute('aria-pressed')).toBe('true')
        const toggle = field<HTMLInputElement>('.publish-switch input')
        expect(toggle?.checked).toBe(true)
        expect(text(field('.publish-switch'))).toContain('Include changes to the song')
        expect(text(publishButton())).toBe('Publish update')
        type(descriptionField(), 'New words.')
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        const input = again.mock.calls[0]?.[0]
        expect(input).toMatchObject({id: publishedId, title: 'Starfall Overture (published)', description: 'New words.', categories: ['anime', 'pop']})
        // The person's song remembers what it was published as; the copy sent does not.
        expectACopy(await sentFile(input))
        expect(toasts()).not.toContain('"Starfall Overture (published)" was published again.')
        // The views of Ana's Published Songs hear it, in this tab and the others.
        expect(changesOf(ANA.id)).toBe(changes + 1)
        expect(goto).toHaveBeenLastCalledWith(`/library/song/${publishedId}/starfall-overture-published`, {replace: true, state: {justPublished: {id: publishedId, again: true}}})
        expect(rememberedOf((await stored(id)).library)).toEqual({publishedAs: {id: publishedId}})
    })

    it('with the switch off, sends the text alone, and shows what the library has', async () => {
        harness = await startHarness()
        const {id, publishedId} = await published(harness, longSong('Starfall Overture'))
        const again = vi.spyOn(harness.standIn.service.library, 'publishAgain')
        await openForm(id)
        const toggle = field<HTMLInputElement>('.publish-switch input')
        expect(stat('Pitch')).toBe('E')
        expect(field('.publish-listen')).not.toBeNull()
        expect(field('.song-sheet')).not.toBeNull()
        toggle?.click()
        flushSync()
        expect(toggle?.checked).toBe(false)
        // The facts are the library's now, and the pitch of a song not sent is not said.
        expect(field('.publish-facts')?.getAttribute('aria-label')).toBe('Published song details')
        expect(stat('Pitch')).toBeNull()
        // No file is sent, so the song as it is now is neither offered to listen to nor drawn.
        expect(field('.publish-listen')).toBeNull()
        expect(field('.song-sheet')).toBeNull()
        expect(text(field('.publish-switch'))).toContain('This updates only the published text.')
        type(titleField(), 'A better title')
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        const input = again.mock.calls[0]?.[0]
        expect(input).toMatchObject({id: publishedId, title: 'A better title'})
        expect(input).not.toHaveProperty('file')
        const own = await harness.standIn.service.library.getOwn({id: publishedId})
        expect(own.ok && own.value.version).toBe(1)
        expect(own.ok && own.value.title).toBe('A better title')
    })

    it('a song for another game: "Update text only" turns the switch off', async () => {
        harness = await startHarness()
        const {id} = await published(harness, longSong('Starfall Overture'))
        const again = vi.spyOn(harness.standIn.service.library, 'publishAgain')
        again.mockResolvedValueOnce({ok: false, error: {code: 'GAME_CHANGED', game: APP_NAME === 'Sky' ? 'sky' : 'genshin'}})
        await openForm(id)
        publishButton()?.click()
        await vi.waitFor(() => expect(songMessage()).not.toBeNull())
        button('Update text only').click()
        await vi.waitFor(() => expect(field<HTMLInputElement>('.publish-switch input')?.checked).toBe(false))
        expect(document.activeElement).toBe(field('.publish-switch input'))
        expect(songMessage()).toBeNull()
    })

    it('a hidden song says it stays hidden until it is restored', async () => {
        harness = await startHarness()
        const {id, publishedId} = await published(harness, longSong('Old Tune'))
        harness.standIn.hideSong(publishedId, 'misleading')
        const again = vi.spyOn(harness.standIn.service.library, 'publishAgain')
        await openForm(id)
        expect(text(field('.publish-warning'))).toBe('This song stays hidden after you publish an update. Only moderators can restore it.')
        // Published again with the song as it is, its own notes: taken, and still hidden.
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(again.mock.calls[0]?.[0]).toHaveProperty('file')
        expectACopy(await sentFile(again.mock.calls[0]?.[0]))
        const own = await harness.standIn.service.library.getOwn({id: publishedId})
        expect(own.ok && own.value).toMatchObject({version: 2, state: 'hidden'})
    })

    it('a refused update also needs a new confirmation after removing a missing original', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const original = await harness.standIn.addSong({author: BEN.id, title: 'Original Song', file: fileOf(longSong('Original Song', 12))})
        const song = longSong('My Remix', 30)
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'My Remix', categories: [], remixOf: original, file: fileOf(song)})
        if (!answer.ok) throw new Error('not published')
        const id = await ownSong(song, {downloadedFrom: {id: original, version: 1}, publishedAs: {id: answer.value.song.id}})
        // Hidden by the owner since: the library shows it no more.
        harness.standIn.hideSong(original, 'copied')
        const again = vi.spyOn(harness.standIn.service.library, 'publishAgain')
        await openForm(id)
        expect(field('.publish-credit')).toBeNull()
        publishButton()?.click()
        await vi.waitFor(() => expect(text(field('.publish-credit .publish-problem'))).toContain(
            'The original song is no longer in the Song Library. Only publish if you have separate rights to do so.'
        ))
        expect(again.mock.calls[0]?.[0]).toMatchObject({remixOf: original})
        expect(document.activeElement).toBe(field('.publish-without'))
        button('Remove link').click()
        flushSync()
        expect(goto).not.toHaveBeenCalled()
        expect(text(field('.publish-rights'))).toContain('Only publish if you have separate rights')
        expect(rightsCheckbox()?.checked).toBe(false)
        expect(publishButton()?.disabled).toBe(false)
        confirmPublishingRights()
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(again.mock.calls.at(-1)?.[0]).not.toHaveProperty('remixOf')
    })

    it('a Published Song that is gone says so, and offers to publish it as a new song', async () => {
        harness = await startHarness()
        const {id, publishedId} = await published(harness, longSong('Starfall Overture'))
        await harness.standIn.service.library.takeDown({id: publishedId})
        openAt(`/library/publish?song=${id}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text()).toContain('"Starfall Overture" is no longer in the Song Library for this account.'))
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        button('Publish as new').click()
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish "Starfall Overture"'))
        confirmPublishingRights()
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(publish).toHaveBeenCalledTimes(1)
        const listed = await harness.standIn.service.library.listOwn()
        if (!listed.ok) throw new Error('not listed')
        expect(rememberedOf((await stored(id)).library)).toEqual({publishedAs: {id: listed.value.songs[0].id}})
    })

    it('opens for the Published Song chosen only while the person\'s song still remembers it; otherwise says so and offers what is true', async () => {
        harness = await startHarness()
        const {id, publishedId} = await published(harness, longSong('Starfall Overture'))
        // Chosen, and still remembered: the form for it.
        openAt(`/library/publish?song=${id}&as=${publishedId}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish an update to "Starfall Overture (published)"'))
        closePage()
        // Remembering another one since: says so, and "Publish update" opens the form for that one.
        openAt(`/library/publish?song=${id}&as=published-song-chosen-1`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text()).toContain('Your song "Starfall Overture" now links to a different song in the Song Library. You can publish an update to that one.'))
        expect(titleField()).toBeNull()
        button('Publish update').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/publish?song=${id}&as=${publishedId}`, {replace: true, reset: false, state: {}}))
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish an update to "Starfall Overture (published)"'))
        closePage()
        // Remembering none any more: says so, and offers to publish it as a new song.
        await forgetPublished(publishedId)
        openAt(`/library/publish?song=${id}&as=${publishedId}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text()).toContain('Your song "Starfall Overture" no longer links to that song in the Song Library. You can publish it as a new song.'))
        button('Publish as new').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/publish?song=${id}`, {replace: true, reset: false, state: {}}))
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish "Starfall Overture"'))
    })

    it('an author\'s own Download is published again as it from its row, and is then their song, no Download', async () => {
        harness = await startHarness()
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Starfall Overture (published)', categories: ['pop'], file: fileOf(longSong('Starfall Overture'))})
        if (!answer.ok) throw new Error(`not published: ${answer.error.code}`)
        const publishedId = answer.value.song.id
        const id = await ownSong(longSong('Starfall Overture', 24), {downloadedFrom: {id: publishedId, version: 1}, publishedAs: {id: publishedId}})
        const again = vi.spyOn(harness.standIn.service.library, 'publishAgain')
        await openForm(id)
        expect(text(field('.page-header-title'))).toBe('Publish an update to "Starfall Overture (published)"')
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(again.mock.calls[0]?.[0]).toMatchObject({id: publishedId})
        // No Download of it any more: no mark that the library has a newer version of it.
        expect(rememberedOf((await stored(id)).library)).toEqual({publishedAs: {id: publishedId}})
    })

    it('a Download of the person\'s own from before, chosen to be published again as it, is; from its own row, it is a new song crediting it', async () => {
        harness = await startHarness()
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Starfall Overture (published)', categories: ['pop'], file: fileOf(longSong('Starfall Overture'))})
        if (!answer.ok) throw new Error(`not published: ${answer.error.code}`)
        const publishedId = answer.value.song.id
        // Downloaded where the song it was published from never was, then edited.
        const id = await ownSong(longSong('Starfall Overture', 24), {downloadedFrom: {id: publishedId, version: 1}})
        const getOwn = vi.spyOn(harness.standIn.service.library, 'getOwn')
        // From its own row: a first publishing, crediting the song, with nothing asked of whose it is.
        await openForm(id)
        expect(text(field('.page-header-title'))).toBe('Publish "Starfall Overture"')
        expect(text(field('.publish-credit'))).toContain('Starfall Overture (published)')
        expect(getOwn).not.toHaveBeenCalled()
        closePage()
        // Chosen from the Published Song's "⋯", or its page: the form for publishing it again.
        const publish = vi.spyOn(harness.standIn.service.library, 'publish')
        const again = vi.spyOn(harness.standIn.service.library, 'publishAgain')
        openAt(`/library/publish?song=${id}&as=${publishedId}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish an update to "Starfall Overture (published)"'))
        expect(field('.publish-credit')).toBeNull()
        confirmPublishingRights()
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(publish).not.toHaveBeenCalled()
        expect(again.mock.calls[0]?.[0]).toMatchObject({id: publishedId})
        expectACopy(await sentFile(again.mock.calls[0]?.[0]))
        expect(rememberedOf((await stored(id)).library)).toEqual({publishedAs: {id: publishedId}})
    })

    it('an author\'s own Download published again with its text alone keeps where it came from', async () => {
        harness = await startHarness()
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Starfall Overture (published)', categories: ['pop'], file: fileOf(longSong('Starfall Overture'))})
        if (!answer.ok) throw new Error(`not published: ${answer.error.code}`)
        const publishedId = answer.value.song.id
        const id = await ownSong(longSong('Starfall Overture', 24), {downloadedFrom: {id: publishedId, version: 1}, publishedAs: {id: publishedId}})
        await openForm(id)
        field<HTMLInputElement>('.publish-switch input')?.click()
        flushSync()
        publishButton()?.click()
        await vi.waitFor(() => expect(goto).toHaveBeenCalled())
        expect(rememberedOf((await stored(id)).library)).toEqual({downloadedFrom: {id: publishedId, version: 1}, publishedAs: {id: publishedId}})
    })

    it('a Download of the person\'s own song of the other game, chosen to be published again as it, says so, as no new file can be', async () => {
        harness = await startHarness()
        const publishedId = await harness.standIn.addSong({author: ANA.id, title: 'Ported Tune', file: otherGameFileOf('Ported Tune')})
        const id = await ownSong(longSong('Ported Tune', 24), {downloadedFrom: {id: publishedId, version: 1}})
        openAt(`/library/publish?song=${id}&as=${publishedId}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text()).toContain('Your song "Ported Tune" no longer links to that song in the Song Library. You can publish it as a new song.'))
        expect(titleField()).toBeNull()
    })

    it('a Download chosen to be published again as a song that is not the person\'s says so, and offers to publish it as new', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const original = await harness.standIn.addSong({author: BEN.id, title: 'Original Song', file: fileOf(longSong('Original Song', 12))})
        const id = await ownSong(longSong('My Remix', 30), {downloadedFrom: {id: original, version: 1}})
        openAt(`/library/publish?song=${id}&as=${original}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text()).toContain('Your song "My Remix" no longer links to that song in the Song Library. You can publish it as a new song.'))
        expect(titleField()).toBeNull()
    })

    it('a Download of the person\'s own from before, chosen while signed out, asks to sign in first', async () => {
        harness = await startHarness({signedIn: false})
        const id = await ownSong(longSong('Starfall Overture', 24), {downloadedFrom: {id: 'published-song-chosen-1', version: 1}})
        openAt(`/library/publish?song=${id}&as=published-song-chosen-1`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text()).toContain('Sign in to publish an update to this song.'))
        expect(titleField()).toBeNull()
    })

    it('signed out, asks to sign in before anything is shown of the text', async () => {
        harness = await startHarness()
        const {id} = await published(harness, longSong('Starfall Overture'))
        harness.stop()
        harness = await startHarness({signedIn: false, standIn: harness.standIn})
        openAt(`/library/publish?song=${id}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(text()).toContain('Sign in to publish an update to this song.'))
        expect(titleField()).toBeNull()
        expect(hasButton('Sign in to publish')).toBe(true)
    })
})

describe('taking down', () => {
    it('from the "⋯" of its page, after the question with No focused; the person\'s song then forgets it', async () => {
        harness = await startHarness()
        const song = longSong('Starfall Overture')
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Starfall Overture', categories: [], file: fileOf(song)})
        if (!answer.ok) throw new Error('not published')
        const publishedId = answer.value.song.id
        const id = await ownSong(song, {downloadedFrom: {id: 'some-original-000001', version: 2}, publishedAs: {id: publishedId}})
        openAt(`/library/song/${publishedId}`)
        show(SongPage, {})
        await vi.waitFor(() => expect(field('.song-title')).not.toBeNull())
        const pressMenu = (name: string) => {
            field<HTMLButtonElement>('.song-more .song-button')?.click()
            flushSync()
            const row = [...target.querySelectorAll<HTMLButtonElement>('.song-more .floating-dropdown-children button')].find(one => text(one).startsWith(name))
            if (row === undefined) throw new Error(`no menu row "${name}"`)
            return row
        }
        // The author's own song: Publish update in the row under the facts.
        await vi.waitFor(() => expect([...target.querySelectorAll('.song-actions button')].some(one => text(one) === 'Publish update')).toBe(true))
        // Nobody reports their own song.
        expect([...target.querySelectorAll('.song-more .floating-dropdown-children button')].map(row => text(row))).not.toContain('Report')
        // Kept, when the answer is No.
        pressMenu('Take down').click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe(
            'Take down "Starfall Overture"? The song and its reviews leave the Song Library immediately. You and anyone who downloaded it keep your copies.'
        )
        expect(asyncPromptStore.confirmState.safe).toBe(true)
        asyncPromptStore.answerConfirm(false)
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).toBeNull())
        expect((await harness.standIn.service.library.getOwn({id: publishedId})).ok).toBe(true)
        // Taken down on Yes.
        await vi.waitFor(() => {
            pressMenu('Take down').click()
            expect(asyncPromptStore.confirmState.deferred).not.toBeNull()
        })
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(toasts()).toContain('"Starfall Overture" was taken down.'))
        expect((await harness.standIn.service.library.getOwn({id: publishedId})).ok).toBe(false)
        // The page it was on is no more: the person's Published Songs take its place, the toast there.
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/account/published', {replace: true}))
        expect(rememberedOf((await stored(id)).library)).toEqual({downloadedFrom: {id: 'some-original-000001', version: 2}})
    })

    it('a song that remembered only what it was published as remembers nothing after, read back from the store', async () => {
        harness = await startHarness()
        const song = longSong('Only Published')
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Only Published', categories: [], file: fileOf(song)})
        if (!answer.ok) throw new Error('not published')
        const publishedId = answer.value.song.id
        const id = await ownSong(song, {publishedAs: {id: publishedId}})
        await readPublishedSongs()
        expect(publishedBySong.get(id)).toBe(publishedId)
        const taking = takeDown(harness.standIn.service, {id: publishedId, title: 'Only Published'})
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        expect(await taking).toBe('gone')
        const after = await songService.getSongById(id)
        expect(after).not.toBeNull()
        expect(after?.library).toBeUndefined()
        await readPublishedSongs()
        expect(publishedBySong.has(id)).toBe(false)
    })

    it('an author\'s own Download remembers nothing after, as the song they published', async () => {
        harness = await startHarness()
        const song = longSong('Own Download')
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Own Download', categories: [], file: fileOf(song)})
        if (!answer.ok) throw new Error('not published')
        const publishedId = answer.value.song.id
        const id = await ownSong(song, {downloadedFrom: {id: publishedId, version: 1}, publishedAs: {id: publishedId}})
        const taking = takeDown(harness.standIn.service, {id: publishedId, title: 'Own Download'})
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        expect(await taking).toBe('gone')
        // No Download of a song no longer in the library, which Share would give the address of.
        expect((await stored(id)).library).toBeUndefined()
    })

    it('a song published again as another meanwhile keeps that', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'), {publishedAs: {id: 'published-song-newer'}})
        const now = await songService.getSongInfo(id)
        if (now === null) throw new Error('not stored')
        // The list read before the song was published again: it still remembered the older.
        vi.spyOn(songService, 'getSongInfos').mockResolvedValueOnce([{...now, song: {...now.song, library: {publishedAs: {id: 'published-song-older'}}}}])
        await forgetPublished('published-song-older')
        expect(rememberedOf((await stored(id)).library)).toEqual({publishedAs: {id: 'published-song-newer'}})
    })

    it('the question closes by itself once another Account is signed in, and nothing is done', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const song = longSong('Starfall Overture')
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Starfall Overture', categories: [], file: fileOf(song)})
        if (!answer.ok) throw new Error('not published')
        const publishedId = answer.value.song.id
        const id = await ownSong(song, {publishedAs: {id: publishedId}})
        const down = vi.spyOn(harness.standIn.service.library, 'takeDown')
        const taking = takeDown(harness.standIn.service, {id: publishedId, title: 'Starfall Overture'})
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        harness.standIn.signInAs(BEN)
        await harness.engine.refreshSignIn()
        await vi.waitFor(() => expect(accountStore.state.kind === 'signed-in' && accountStore.state.profile.id).toBe(BEN.id))
        // Closed unanswered: the question about Ana's song is not left open for Ben.
        expect(asyncPromptStore.confirmState.deferred).toBeNull()
        expect(await taking).toBe('kept')
        expect(down).not.toHaveBeenCalled()
        expect(toasts()).toContain('The account changed before your choice could be saved.')
        expect(rememberedOf((await stored(id)).library)).toEqual({publishedAs: {id: publishedId}})
    })

    it('an answer that comes once another session is on says nothing that names the song, and the song remembers what it did', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const song = longSong('Starfall Overture')
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Starfall Overture', categories: [], file: fileOf(song)})
        if (!answer.ok) throw new Error('not published')
        const publishedId = answer.value.song.id
        const id = await ownSong(song, {publishedAs: {id: publishedId}})
        const real = harness.standIn.service.library.takeDown
        let release = () => {}
        vi.spyOn(harness.standIn.service.library, 'takeDown').mockImplementationOnce(input => {
            const taken = real(input)
            return new Promise(resolve => { release = () => void taken.then(resolve) })
        })
        const taking = takeDown(harness.standIn.service, {id: publishedId, title: 'Starfall Overture'})
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(harness?.standIn.service.library.takeDown).toHaveBeenCalled())
        harness.standIn.signInAs(BEN)
        await harness.engine.refreshSignIn()
        release()
        expect(await taking).toBe('gone')
        expect(toasts().filter(toast => toast.includes('Starfall Overture'))).toEqual([])
        expect(rememberedOf((await stored(id)).library)).toEqual({publishedAs: {id: publishedId}})
    })

    it('not found under this Account: says so, and the person\'s song forgets it only once they say yes', async () => {
        harness = await startHarness()
        const publishedId = 'published-song-elsewhere'
        const id = await ownSong(longSong('Starfall Overture'), {publishedAs: {id: publishedId}})
        vi.spyOn(harness.standIn.service.library, 'takeDown').mockResolvedValue({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
        const ask = async (forget: boolean) => {
            const taking = takeDown(harness?.standIn.service ?? (() => { throw new Error('no harness') })(), {id: publishedId, title: 'Starfall Overture'})
            await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
            asyncPromptStore.answerConfirm(true)
            await vi.waitFor(() => expect(asyncPromptStore.confirmState.question).toBe(
                '"Starfall Overture" is no longer listed under this account. Remove the link between your copy and the published song?'
            ))
            expect(asyncPromptStore.confirmState.safe).toBe(true)
            asyncPromptStore.answerConfirm(forget)
            return taking
        }
        expect(await ask(false)).toBe('gone')
        expect(rememberedOf((await stored(id)).library)).toEqual({publishedAs: {id: publishedId}})
        expect(await ask(true)).toBe('gone')
        expect((await stored(id)).library).toBeUndefined()
    })

    it('is not offered on another author\'s song', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const theirs = await harness.standIn.addSong({author: BEN.id, title: 'Moonlit Path', file: fileOf(longSong('Moonlit Path', 12))})
        openAt(`/library/song/${theirs}`)
        show(SongPage, {})
        await vi.waitFor(() => expect(field('.song-title')).not.toBeNull())
        field<HTMLButtonElement>('.song-more .song-button')?.click()
        flushSync()
        const rows = [...target.querySelectorAll('.song-more .floating-dropdown-children button')].map(row => text(row))
        expect(rows).not.toContain('Take down')
        expect(rows).not.toContain('Publish update')
        expect(rows).toContain('Report')
    })

    it('just published, the song\'s page offers Share at once', async () => {
        harness = await startHarness()
        const answer = await harness.standIn.service.library.publish({rights: RIGHTS, title: 'Starfall Overture', categories: [], file: fileOf(longSong('Starfall Overture'))})
        if (!answer.ok) throw new Error('not published')
        openAt(`/library/song/${answer.value.song.id}`)
        testPage.state = {justPublished: {id: answer.value.song.id, again: false}}
        show(SongPage, {})
        await vi.waitFor(() => expect(text(field('.song-published'))).toBe('Your song is in the Song Library. Share it? Share'))
        // Its Share copies the address of the song's page in the App, with ?from=share, as the page's
        // own Share does (decision 0023).
        const writeText = vi.fn(async () => {})
        Object.defineProperty(navigator, 'clipboard', {value: {writeText}, configurable: true})
        field<HTMLButtonElement>('.song-published button')?.click()
        await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/library/song/${answer.value.song.id}/starfall-overture?from=share`))
        await vi.waitFor(() => expect(toasts()).toContain('Song link copied.'))
        closePage()
        testPage.state = {justPublished: {id: answer.value.song.id, again: true}}
        show(SongPage, {})
        await vi.waitFor(() => expect(text(field('.song-published'))).toBe('Your song is updated. Share it? Share'))
    })
})

describe('the rows\' "⋯"', () => {
    const noop = () => {}

    function showPanel(songs: SongStorable[], row: 'player' | 'composer') {
        if (row === 'player')
            show(SongMenu, {songs, SongComponent: PlayerSongRow, componentProps: {folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop}}, baseType: 'composed'})
        else
            show(SongMenu, {songs, SongComponent: ComposerSongRow, componentProps: {folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, loadSong: noop, downloadSong: noop, exportSongAudio: noop}}, baseType: 'composed'})
    }

    const menuOf = (name: string) => {
        const row = [...target.querySelectorAll('.song-row')].find(one => text(one.querySelector('.song-name-text')) === name)
        return [...(row?.querySelectorAll<HTMLButtonElement>('.floating-dropdown-children button') ?? [])]
    }

    it('offers "Publish to the Song Library", or "Publish update" for a song that remembers it, in the Player and the composer, signed in or not', async () => {
        for (const row of ['player', 'composer'] as const) {
            harness = await startHarness({signedIn: row === 'player'})
            const first = await ownSong(longSong('Never Published'))
            const again = await ownSong(longSong('Published Once', 21), {publishedAs: {id: 'published-song-00001'}})
            showPanel([
                {id: first, folderId: null, name: 'Never Published', type: 'composed', _thisIsNotASerializedSong: null},
                {id: again, folderId: null, name: 'Published Once', type: 'composed', _thisIsNotASerializedSong: null},
            ], row)
            await vi.waitFor(() => expect(menuOf('Published Once').map(one => text(one))).toContain('Publish update'))
            expect(menuOf('Never Published').map(one => text(one))).toContain('Publish to the Song Library')
            menuOf('Never Published').find(one => text(one) === 'Publish to the Song Library')?.click()
            await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/publish?song=${first}`, {replace: false, state: {publishOpenedInApp: true}}))
            closePage()
            harness.stop()
            harness = null
            await songService._clearAll()
        }
    })

    it('waits for the open song menu to finish going back before opening Publish', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Menu Song'))
        openAt('/player')
        showPanel([{id, folderId: null, name: 'Menu Song', type: 'composed', _thisIsNotASerializedSong: null}], 'player')
        const menu = target.querySelector<HTMLElement>('.song-row .floating-dropdown')!
        vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 32, 32))
        const back = vi.spyOn(window.history, 'go').mockImplementation(() => {})
        Object.defineProperty(navigator, 'userActivation', {value: {isActive: true}, configurable: true})
        try {
            menu.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click()
            await vi.waitFor(() => expect(testPage.state.layers).toHaveLength(1))
            menuOf('Menu Song').find(one => text(one) === 'Publish to the Song Library')!.click()
            await vi.waitFor(() => expect(back).toHaveBeenCalledWith(-1))
            expect(goto).toHaveBeenCalledTimes(1)

            testPage.state = {}
            window.dispatchEvent(new PopStateEvent('popstate'))
            await vi.waitFor(() => expect(testPage.url.pathname).toBe('/library/publish'))
            expect(testPage.url.searchParams.get('song')).toBe(id)
        } finally {
            Reflect.deleteProperty(navigator, 'userActivation')
        }
    })

    it('the composer\'s Songs panel offers it for the song open in it, once saved', async () => {
        harness = await startHarness()
        const first = await ownSong(longSong('Open Song'))
        const again = await ownSong(longSong('Open Again', 22), {publishedAs: {id: 'published-song-00002'}})
        show(PublishOpenSong, {id: null})
        expect(text()).toBe('')
        closePage()
        show(PublishOpenSong, {id: first})
        await vi.waitFor(() => expect(text()).toBe('Publish to the Song Library'))
        button('Publish to the Song Library').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/publish?song=${first}`, {replace: false, state: {publishOpenedInApp: true}}))
        closePage()
        show(PublishOpenSong, {id: again})
        await vi.waitFor(() => expect(text()).toBe('Publish update'))
    })
})


describe('the form\'s layout: the categories\' count, the song\'s panel, and the bar that stays in sight', () => {
    it('says in the categories\' heading how many are chosen of how many, and names the chips by both', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        const chosen = () => text(field('.publish-categories .publish-count'))
        expect(chosen()).toBe('0 of 3 chosen')
        const group = field('.publish-chips')
        const names = (group?.getAttribute('aria-labelledby') ?? '').split(' ').map(one => text(document.getElementById(one)))
        expect(names).toEqual(['Categories', '0 of 3 chosen'])
        chip('Classical').click()
        chip('Game music').click()
        flushSync()
        expect(chosen()).toBe('2 of 3 chosen')
        chip('Folk').click()
        flushSync()
        expect(chosen()).toBe('3 of 3 chosen')
        // The most are chosen: the others cannot be, and say why.
        expect(chip('Rock').disabled).toBe(true)
        expect(chip('Rock').title).toBe('Choose up to 3.')
        chip('Folk').click()
        flushSync()
        expect(chosen()).toBe('2 of 3 chosen')
        expect(chip('Rock').disabled).toBe(false)
    })

    it('puts the title and the original artist in one pair, and the description\'s count beside its name', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        const pair = field('.publish-pair')
        expect(pair?.contains(titleField())).toBe(true)
        expect(pair?.contains(artistField())).toBe(true)
        expect(field('.publish-count')?.parentElement?.classList.contains('publish-label-line')).toBe(true)
    })

    it('shows the song and what it is worked out from once, in the panel named "Song", and the fields in the one named "Details"', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        expect(target.querySelectorAll('.publish-facts')).toHaveLength(1)
        const panels = [...target.querySelectorAll('.publish-page section')]
        const named = (section: Element) => spoken(document.getElementById(section.getAttribute('aria-labelledby') ?? ''))
        expect(panels.map(named)).toEqual(['Song', 'Sheet', 'Details'])
        expect(panels[0].contains(field('.publish-hero'))).toBe(true)
        expect(panels[0].contains(field('.publish-facts'))).toBe(true)
        expect(hasButton('Change song')).toBe(true)
        expect(panels[2].contains(titleField())).toBe(true)
        expect(panels[2].contains(field('.publish-chips'))).toBe(true)
    })

    it('shows the song as it would be sent: Listen under its facts, and its sheet between the two panels', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const saved = await stored(id)
        await openForm(id)
        const song = target.querySelector('.publish-song-panel')
        const listen = field<HTMLButtonElement>('.publish-listen')
        expect(song?.contains(listen)).toBe(true)
        expect(listen?.getAttribute('aria-label')).toBe('Listen to "Starfall Overture"')
        const sheet = field('.song-sheet')
        expect(sheet).not.toBeNull()
        expect(song?.nextElementSibling).toBe(sheet)
        // Its frames are drawn, and its heading's ▶ is the same listen.
        expect(sheet?.querySelectorAll('.song-sheet-frames > *').length).toBeGreaterThan(0)
        expect(sheet?.querySelector('.listen-button')?.getAttribute('aria-label')).toBe('Listen to "Starfall Overture"')
        // Drawing it changed nothing of what is kept, and so of what is sent.
        expect(await stored(id)).toEqual(saved)
    })

    it('keeps Cancel and Publish in a foot that stays in view, Publish last in the order of the focus', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        const page = field('.publish-page')
        const foot = field('.action-bar')
        if (page === null || foot === null) throw new Error('no foot')
        expect(page.lastElementChild).toBe(foot)
        expect(getComputedStyle(foot).position).toBe('sticky')
        // One group for a screen reader, named by its main action.
        expect(foot.getAttribute('role')).toBe('group')
        expect(foot.getAttribute('aria-label')).toBe('Publish')
        const focusable = [...page.querySelectorAll<HTMLElement>('button, input, textarea, a[href]')]
        expect(focusable.slice(-2).map(element => text(element))).toEqual(['Cancel', 'Publish'])
        expect(focusable.slice(-2).every(element => foot.contains(element))).toBe(true)
    })

    it('keeps "Remove" on the credit\'s line, on the right', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const original = await harness.standIn.addSong({author: BEN.id, title: 'Moonlit Path', file: fileOf(longSong('Moonlit Path', 30))})
        const id = await ownSong(longSong('Moonlit Path (remix)'), {downloadedFrom: {id: original, version: 1}})
        await openForm(id)
        await vi.waitFor(() => expect(field('.publish-credit')).not.toBeNull())
        const remove = button('Remove')
        expect(remove.classList.contains('publish-tile-button')).toBe(true)
        expect(remove.parentElement?.classList.contains('publish-credit-line')).toBe(true)
        expect(remove.parentElement?.lastElementChild).toBe(remove)
    })
})


describe('Cancel on the form', () => {
    /**
     * The browser's history as the App moves in it, standing in for the router and the App's layout:
     * goto pushes an entry or replaces this one, with its state; Back goes to the entry before, or out
     * of the App when there is none; and each asks the leave guard first (+layout.svelte) and is
     * counted in browserHistoryStore once it lands (AppInit.svelte).
     */
    function browserHistory(first: string) {
        const entries: {url: string; state: App.PageState}[] = [{url: first, state: {}}]
        let at = 0
        let left = false
        const land = () => {
            const entry = entries[at]
            testPage.url = new URL(entry.url, 'http://localhost')
            testPage.state = entry.state
            browserHistoryStore.addPage(entry.url)
        }
        openAt(first)
        vi.mocked(goto).mockImplementation(async (to, options = {}) => {
            const url = String(to)
            if (!(await canLeave(url))) return
            const entry = {url, state: options.state ?? {}}
            if (options.replace === true) entries[at] = entry
            else {
                entries.splice(at + 1, entries.length, entry)
                at += 1
            }
            land()
        })
        vi.spyOn(window.history, 'back').mockImplementation(() => {
            void (async () => {
                if (!(await canLeave('__back__'))) return
                if (at === 0) left = true
                else {
                    at -= 1
                    land()
                }
            })()
        })
        return {
            /** The address of the entry the browser is at. */
            get address() { return entries[at].url },
            /** Whether Back went out of the App, to whatever was before it. */
            get left() { return left },
        }
    }

    const cancel = () => {
        const found = [...(field('.action-bar')?.querySelectorAll('button') ?? [])].find(one => text(one) === 'Cancel')
        if (found === undefined) throw new Error('no Cancel')
        return found
    }

    async function publishedSong(h: Harness, song: SerializedSong) {
        const answer = await h.standIn.service.library.publish({rights: RIGHTS, title: `${song.name} (published)`, categories: ['pop'], file: fileOf(song)})
        if (!answer.ok) throw new Error(`not published: ${answer.error.code}`)
        const id = await ownSong(song, {publishedAs: {id: answer.value.song.id}})
        return {id, publishedId: answer.value.song.id}
    }

    it('goes back to the page of the App that opened the form', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const browser = browserHistory('/library/song/published-1')
        show(PublishPage, {})
        await openPublishPage(id)
        await vi.waitFor(() => expect(publishButton()).not.toBeNull())
        cancel().click()
        await vi.waitFor(() => expect(browser.address).toBe('/library/song/published-1'))
        expect(browser.left).toBe(false)
    })

    it('opened by its address, goes to the library, also after a link was followed and Back pressed', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const original = await harness.standIn.addSong({author: BEN.id, title: 'Moonlit Path', file: fileOf(longSong('Moonlit Path', 30))})
        const id = await ownSong(longSong('Moonlit Path (remix)'), {downloadedFrom: {id: original, version: 1}})
        // A reload, or a new tab: the entry before the form is not the App's.
        const browser = browserHistory(`/library/publish?song=${id}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(field('.publish-credit a')).not.toBeNull())
        // "Edited from", followed, and the browser's Back.
        await goto(field('.publish-credit a')?.getAttribute('href') ?? '')
        expect(browser.address).toBe(`/library/song/${original}/moonlit-path`)
        window.history.back()
        await vi.waitFor(() => expect(publishButton()).not.toBeNull())
        expect(browser.address).toBe(`/library/publish?song=${id}`)
        cancel().click()
        await vi.waitFor(() => expect(browser.address).toBe('/library'))
        expect(browser.left).toBe(false)
    })

    it('keeps how the form was opened when its button opens it again in the place of its address', async () => {
        harness = await startHarness()
        const {id, publishedId} = await publishedSong(harness, longSong('Starfall Overture'))
        // Opened by its address, for a Published Song the person's song no longer remembers.
        let browser = browserHistory(`/library/publish?song=${id}&as=published-song-chosen-1`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(hasButton('Publish update')).toBe(true))
        button('Publish update').click()
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish an update to "Starfall Overture (published)"'))
        expect(browser.address).toBe(`/library/publish?song=${id}&as=${publishedId}`)
        cancel().click()
        await vi.waitFor(() => expect(browser.address).toBe('/library'))
        expect(browser.left).toBe(false)
        closePage()

        // Opened by the App: back to the page that opened it.
        browser = browserHistory('/account/published')
        show(PublishPage, {})
        await openPublishPage(id, 'published-song-chosen-1')
        await vi.waitFor(() => expect(hasButton('Publish update')).toBe(true))
        button('Publish update').click()
        await vi.waitFor(() => expect(text(field('.page-header-title'))).toBe('Publish an update to "Starfall Overture (published)"'))
        cancel().click()
        await vi.waitFor(() => expect(browser.address).toBe('/account/published'))
        expect(browser.left).toBe(false)
    })

    it('with text typed, asks before leaving, and stays when the answer is no', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        // Opened by the App: Cancel goes back.
        let browser = browserHistory('/library')
        show(PublishPage, {})
        await openPublishPage(id)
        await vi.waitFor(() => expect(titleField()).not.toBeNull())
        type(artistField(), 'Someone')
        cancel().click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe('Leave without publishing? What you typed will be lost.')
        asyncPromptStore.answerConfirm(false)
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).toBeNull())
        expect(browser.address).toBe(`/library/publish?song=${id}`)
        expect(artistField()?.value).toBe('Someone')
        cancel().click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(browser.address).toBe('/library'))
        closePage()

        // Opened by its address: Cancel goes to the library, and asks the same.
        browser = browserHistory(`/library/publish?song=${id}`)
        show(PublishPage, {})
        await vi.waitFor(() => expect(titleField()).not.toBeNull())
        type(descriptionField(), 'Some words.')
        cancel().click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(false)
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).toBeNull())
        expect(browser.address).toBe(`/library/publish?song=${id}`)
        cancel().click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(browser.address).toBe('/library'))
    })
})


describe('the refusals in view, clear of the foot', () => {
    /** Each element scrollIntoView is called on, in order. */
    function scrolledInto(): Element[] {
        const scrolled: Element[] = []
        Element.prototype.scrollIntoView = function (this: Element) {
            scrolled.push(this)
        }
        return scrolled
    }

    it('brings a field\'s refusal into view after its field takes the focus', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        vi.spyOn(harness.standIn.service.library, 'publish').mockResolvedValueOnce({ok: false, error: {code: 'TEXT_REFUSED', fields: ['title']}})
        const scrolled = scrolledInto()
        publishButton()?.click()
        await vi.waitFor(() => expect(problems()).toHaveLength(1))
        expect(document.activeElement).toBe(titleField())
        const line = document.getElementById(titleField()?.getAttribute('aria-describedby') ?? '')
        expect(line).not.toBeNull()
        await vi.waitFor(() => expect(scrolled.at(-1)).toBe(line))
    })

    it('brings the refusal about the song into view after it takes the focus', async () => {
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        await harness.standIn.addSong({author: BEN.id, title: 'Someone Else', file: fileOf(longSong('Anything', 25))})
        const copy = await ownSong(longSong('My Copy', 25))
        await openForm(copy)
        const scrolled = scrolledInto()
        publishButton()?.click()
        await vi.waitFor(() => expect(songMessage()).not.toBeNull())
        expect(document.activeElement).toBe(songMessage())
        expect(scrolled.at(-1)).toBe(songMessage())
    })

    it('keeps room clear of the foot on what is brought into view, and none on the foot\'s own buttons', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        await openForm(id)
        const room = (element: Element | null) => (element === null ? 'none' : getComputedStyle(element).scrollMarginBottom)
        type(titleField(), '   ')
        publishButton()?.click()
        await vi.waitFor(() => expect(problems()).toHaveLength(1))
        for (const kept of [titleField(), descriptionField(), field('.publish-field .publish-problem'), chip('Pop')])
            expect(room(kept)).toBe('var(--publish-room)')
        for (const own of field('.action-bar')?.querySelectorAll('button') ?? []) expect(room(own)).toBe('0')
        closePage()

        // The box about the song, which takes the focus itself.
        harness.standIn.addAuthor(BEN, 'ben_plays')
        await harness.standIn.addSong({author: BEN.id, title: 'Someone Else', file: fileOf(longSong('Anything', 25))})
        const copy = await ownSong(longSong('My Copy', 25))
        await openForm(copy)
        publishButton()?.click()
        await vi.waitFor(() => expect(songMessage()).not.toBeNull())
        expect(room(songMessage())).toBe('var(--publish-room)')
    })
})


describe('the facts and the categories\' count, in each language', () => {
    it('says so when nothing could be worked out from the song, under the facts\' name', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const real = await vi.importActual<typeof import('../src/lib/music/library/publishFacts')>('../src/lib/music/library/publishFacts')
        vi.mocked(workedOutFacts).mockReturnValue(null)
        try {
            await openForm(id)
            const facts = field('.publish-facts')
            expect(text(facts)).toBe('Couldn\'t read the song details.')
            expect(facts?.getAttribute('aria-label')).toBe('Current song details')
            expect(field('.publish-stats')).toBeNull()
            // The song is still named, and Publish can still be pressed.
            expect(text(field('.publish-hero-title'))).toBe('Starfall Overture')
            expect(publishButton()?.disabled).toBe(false)
        } finally {
            vi.mocked(workedOutFacts).mockImplementation(real.workedOutFacts)
        }
    })

    it('says how many categories are chosen in the plural form the language takes for the number', async () => {
        harness = await startHarness()
        const id = await ownSong(longSong('Starfall Overture'))
        const {publish} = JSON.parse(readFileSync('static/locales/ru.json', 'utf8'))
        i18n.addResourceBundle('ru', 'publish', publish, true, true)
        await i18n.changeLanguage('ru')
        try {
            await openForm(id)
            const chosen = () => text(field('.publish-categories .publish-count'))
            const chips = [...target.querySelectorAll<HTMLButtonElement>('.publish-chips .chip')]
            expect(chosen()).toBe('Выбрано 0 из 3')
            chips[0].click()
            flushSync()
            expect(chosen()).toBe('Выбрана 1 из 3')
            chips[1].click()
            flushSync()
            expect(chosen()).toBe('Выбрано 2 из 3')
        } finally {
            await i18n.changeLanguage('en')
        }
    })
})

describe('a song the device keeps in an older format', () => {
    it('is published, and worked out, as a copy in the current format (ADR-0024)', async () => {
        const {readSong} = await import('@specy/song-format')
        const older = {...readFixture('composed-song-v4').serialized, id: 'older-song', folderId: 'folder-1'} as SerializedSong
        const copy = publishedCopyOf(older)
        expect(copy).toMatchObject({version: 5, id: null, folderId: null})
        expect(readSong(JSON.parse(JSON.stringify(copy))).ok).toBe(true)
        expect(workedOutFacts(older)).not.toBeNull()
        expect(older.version).toBe(4)
    })
})
