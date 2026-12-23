import {flushSync, mount, unmount, type Component} from 'svelte'
import {rememberedOf} from './remembered'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// An author's profile and editing one's own (src/lib/components/music/profile/; the interface study,
// 3.11, 3.14 and 3.16), against the stand-in of the music App Service (test/musicHarness.svelte.ts):
// the profile of another and one's own in each of their states, its links, description, songs and
// "⋯"; each field of the editing page and its refusals; and the account page's card.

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

import {ANA, startHarness, type Harness} from './musicHarness.svelte'
import {openAt, testPage, visits} from './libraryAddress.svelte'
import AuthorPage from '../src/lib/components/music/profile/AuthorPage.svelte'
import ProfileEditor from '../src/lib/components/music/profile/ProfileEditor.svelte'
import AccountPage from '../src/lib/components/music/AccountPage.svelte'
import ReportNote from '../src/lib/components/music/ReportNote.svelte'
import {accountStore} from '../src/lib/stores/AccountStore.svelte'
import {canLeave, navigationGuard} from '../src/lib/stores/navigationGuard.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {listenStore} from '../src/lib/stores/ListenStore.svelte'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {APP_NAME} from '../src/lib/core/legacyConfig'
import {LIBRARY_PAGE_DEFAULT, PROFILE_PICTURES} from '../src/lib/music/contract'
import {i18n_en} from '../src/lib/i18n/locales/en'
import Boat from '../src/lib/components/music/pictures/Boat.svelte'
import {goto} from '$app/navigation'
import {buildComposedSong} from './builders'
import {optionValues, pick, pickedValue} from './appSelect'

const OTHER_APP_NAME = APP_NAME === 'Sky' ? 'Genshin' : 'Sky'
/** The App's own game, as the Contract names it. */
const APP_GAME = APP_NAME === 'Sky' ? 'sky' : 'genshin'
const MIRA = {id: 'profile-mira-0000001', displayName: 'Mira Lune'}
const NEW = {id: 'profile-new-00000001', displayName: 'Newcomer'}

let harness: Harness | null = null
let mounted: ReturnType<typeof mount> | null = null
let target: HTMLDivElement

function show(component: Component) {
    mounted = mount(component, {target})
    flushSync()
}

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const button = (name: string) => {
    const found = [...target.querySelectorAll('button')].find(candidate => text(candidate) === name || candidate.getAttribute('aria-label') === name)
    if (found === undefined) throw new Error(`no button "${name}" in: ${text()}`)
    return found
}
const rows = () => [...target.querySelectorAll('.song-card')]
const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))
const problems = () => [...target.querySelectorAll('.profile-problem')].map(problem => text(problem))
const type = (element: HTMLInputElement | HTMLTextAreaElement | null, value: string) => {
    if (element === null) throw new Error('no field')
    element.value = value
    element.dispatchEvent(new Event('input', {bubbles: true}))
    flushSync()
}
const field = <E extends Element>(selector: string) => target.querySelector<E>(selector)

function fileOf(name: string, other = false) {
    const song = buildComposedSong().serialize()
    const otherInstrument = OTHER_APP_NAME === 'Sky' ? 'Piano' : 'Lyre'
    const data = other ? {...song.data, appName: OTHER_APP_NAME} : song.data
    const tracks = other
        ? song.tracks.map(track => ({...track, instrument: {...track.instrument, name: otherInstrument}}))
        : song.tracks
    return new File([encodeSongFile({...song, name, data, tracks})], 'song.json.gz', {type: 'application/gzip'})
}

/** Mira, with a name, links, a description and songs of both games, the first the newest. */
async function seedMira(h: Harness, songs = ['Moonlit Path', 'Lantern Rite']) {
    h.standIn.addAuthor(MIRA, 'miralune', {
        picture: 'harp',
        description: '## Requests\n\nI play **slow** songs.\n\n- one a week\n\n> Music.',
        links: [
            {service: 'youtube', name: 'miralune'},
            {service: 'bilibili', name: '123456'},
        ],
    })
    // The server shows the Account's name once its check passed it.
    h.standIn.checkAccountName(MIRA.id, true)
    const ids: string[] = []
    for (const [index, title] of songs.entries()) {
        const id = await h.standIn.addSong({author: MIRA.id, title, file: fileOf(title, index === 1), publishedAt: Date.now() - index * 60_000})
        h.standIn.addDownloads(id, [], 600 * (index + 1))
        ids.push(id)
    }
    return ids
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    logger.hidePill()
    localStorage.clear()
    openAt('/library/author')
    // jsdom has no layout, and no scrollIntoView, which the editor calls to bring a refusal into view.
    Element.prototype.scrollIntoView = () => {}
})

afterEach(async () => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    listenStore.stop()
    target.remove()
    harness?.stop()
    harness = null
    asyncPromptStore.clearAll()
    await songService._clearAll()
    songsStore.songs.splice(0, songsStore.songs.length)
    vi.restoreAllMocks()
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    vi.mocked(goto).mockClear()
})

describe('another author\'s profile', () => {
    it('shows the picture, the name with the handle beside it, the totals, the links, the description and the songs of the App\'s game, both games when asked', async () => {
        harness = await startHarness({signedIn: false})
        await seedMira(harness)
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        expect(text(field('.author-name'))).toBe('Mira Lune')
        expect(text(field('.author-handle'))).toBe('@miralune')
        expect(text(field('.author-songs-title'))).toBe('Songs 1')
        expect(text(field('.author-downloads'))).toBe('600 downloads')
        expect(text(rows()[0].querySelector('.song-card-title'))).toBe('Moonlit Path')
        // Every game, from the Filters: the totals follow the songs shown.
        button('Filters').click()
        flushSync()
        button('All games').click()
        await vi.waitFor(() => expect(rows()).toHaveLength(2))
        expect(text(field('.author-songs-title'))).toBe('Songs 2')
        expect(text(field('.author-downloads'))).toBe('1.8K downloads')
        expect([...target.querySelectorAll('.author-link')].map(link => link.getAttribute('aria-label'))).toEqual([
            'miralune on YouTube',
            '123456 on bilibili',
        ])
        expect(field('.profile-description h4')?.textContent).toBe('Requests')
        expect(field('.profile-description strong')?.textContent).toBe('slow')
        expect(field('.profile-description blockquote')).not.toBeNull()
        expect(rows().map(row => text(row.querySelector('.song-card-title')))).toEqual(['Moonlit Path', 'Lantern Rite'])
        expect(rows()[1].querySelector('.song-card-game')).not.toBeNull()
        // Another's profile: no Edit, and no line about one's own.
        expect(text()).not.toContain('Edit')
        expect(text()).not.toContain('not public')
    })

    it('shows a picture of those added to the set, drawn as the set draws it', async () => {
        harness = await startHarness({signedIn: false})
        harness.standIn.addAuthor({id: 'profile-boat-0000001', displayName: 'Ferry'}, 'ferry_plays', {picture: 'boat'})
        harness.standIn.checkAccountName('profile-boat-0000001', true)
        await harness.standIn.addSong({author: 'profile-boat-0000001', title: 'Embers', file: fileOf('Embers')})
        openAt('/library/author/profile-boat-0000001')
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const drawn = field('.author-picture .profile-picture svg')
        const alone = document.createElement('div')
        const boat = mount(Boat, {target: alone})
        try {
            expect(drawn?.outerHTML).toBe(alone.querySelector('svg')?.outerHTML)
        } finally {
            unmount(boat)
        }
    })

    it('a profile whose name is not shown yet shows its handle alone, and nothing odd', async () => {
        harness = await startHarness({signedIn: false})
        harness.standIn.addAuthor({id: 'profile-anon-0000001', displayName: null}, 'kq7wn2xr9a')
        await harness.standIn.addSong({author: 'profile-anon-0000001', title: 'Embers', file: fileOf('Embers')})
        openAt('/library/author/profile-anon-0000001')
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        expect(text(field('.author-name'))).toBe('@kq7wn2xr9a')
        expect(field('.author-handle')).toBeNull()
        expect(text(field('.author-songs-title'))).toBe('Songs 1')
        expect(text(field('.author-downloads'))).toBe('0 downloads')
        expect(field('.author-links')).toBeNull()
        expect(field('.profile-description')).toBeNull()
    })

    it('asks the usual question before leaving for a link, naming the site, and leaves only on Yes', async () => {
        harness = await startHarness({signedIn: false})
        await seedMira(harness)
        const open = vi.spyOn(window, 'open').mockReturnValue(null)
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        button('miralune on YouTube').click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe('Leave the app to open YouTube?\nhttps://youtube.com/@miralune')
        asyncPromptStore.answerConfirm(false)
        await Promise.resolve()
        expect(open).not.toHaveBeenCalled()
        button('123456 on bilibili').click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(open).toHaveBeenCalledWith('https://space.bilibili.com/123456', '_blank', 'noopener,noreferrer'))
    })

    it('orders the songs by Best or Newest, keeping the profile in place, and pages them with "Show more"', async () => {
        harness = await startHarness({signedIn: false})
        const titles = Array.from({length: LIBRARY_PAGE_DEFAULT + 2}, (_, index) => `Song ${index + 1}`)
        await seedMira(harness, titles)
        const get = vi.spyOn(harness.standIn.service.public.authors, 'get')
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        expect(get.mock.calls[0][0]).toEqual({id: MIRA.id, game: APP_GAME, order: 'best', limit: LIBRARY_PAGE_DEFAULT})

        button('Newest').click()
        flushSync()
        expect(text(field('.author-name'))).toBe('Mira Lune')
        await vi.waitFor(() => expect(get.mock.calls.at(-1)?.[0]).toMatchObject({order: 'newest'}))
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        expect(text(rows()[0].querySelector('.song-card-title'))).toBe('Song 1')

        // The second song is the other game's: the App's own are one fewer.
        button('Show more').click()
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT + 1))
        expect(get.mock.calls.at(-1)?.[0]).toMatchObject({id: MIRA.id, game: APP_GAME, order: 'newest', cursor: expect.any(String)})
        expect(field('.author-more')).toBeNull()
    })

    it('"Show more" takes the profile from its answer: what the service took out since goes, and a profile gone empties the page', async () => {
        harness = await startHarness({signedIn: false})
        const titles = Array.from({length: LIBRARY_PAGE_DEFAULT * 2 + 2}, (_, index) => `Song ${index + 1}`)
        await seedMira(harness, titles)
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT))
        expect(field('.profile-description')).not.toBeNull()
        expect(field('.author-links')).not.toBeNull()
        // Its name changed meanwhile, to one the server's check has not passed yet: its handle shows.
        harness.standIn.signInAs({...MIRA, displayName: 'Mira L.'})
        harness.standIn.endSignIn()
        button('Show more').click()
        await vi.waitFor(() => expect(rows()).toHaveLength(LIBRARY_PAGE_DEFAULT * 2))
        expect(text(field('.author-name'))).toBe('@miralune')
        expect(field('.profile-description')).not.toBeNull()

        // Hidden by the owner meanwhile: the server answers that there is no such profile, as it
        // does for any page of a hidden profile, and the page empties.
        harness.standIn.hideProfile(MIRA.id, 'spam-links')
        button('Show more').click()
        await vi.waitFor(() => expect(text()).toBe('Author not found 404 This profile is missing or isn\'t public. Back to the Song Library'))
        expect(rows()).toHaveLength(0)
    })

    it('opens a song the person has in the Player, though their songs are read again in the background meanwhile', async () => {
        harness = await startHarness({signedIn: false})
        const [id] = await seedMira(harness, ['Moonlit Path'])
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const download = rows()[0].querySelector<HTMLButtonElement>('.song-card-download')
        download?.click()
        await vi.waitFor(() => expect(download?.getAttribute('aria-label')).toBe('In your songs. Open "Moonlit Path" in Play & Practice'))
        const kept = (await songService.getSongs()).find(song => rememberedOf(song.library)?.downloadedFrom?.id === id)

        // Open's look-up is held until a read in the background has started and ended.
        const real = songService.getSongInfos.bind(songService)
        let release: () => void = () => {}
        const held = new Promise<void>(resolve => { release = resolve })
        const getSongInfos = vi.spyOn(songService, 'getSongInfos').mockImplementationOnce(async () => {
            const found = await real()
            await held
            return found
        })
        download?.click()
        await vi.waitFor(() => expect(getSongInfos).toHaveBeenCalledTimes(1))
        await songsStore.addSong(buildComposedSong())
        flushSync()
        // The read in the background has started, and has its answer.
        await vi.waitFor(() => expect(getSongInfos.mock.calls.length).toBeGreaterThan(1))
        await getSongInfos.mock.results[1]?.value
        release()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {id: kept?.id}}}))
    })

    // The cut itself is measured by the browser: it is looked at in the pictures, not here.
    it('cuts a long description after four lines, with "Show more"', async () => {
        const heights = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
            return this.classList.contains('profile-description-cut') ? 300 : 0
        })
        harness = await startHarness({signedIn: false})
        await seedMira(harness)
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const more = button('Show more')
        expect(field('.profile-description-cut')).not.toBeNull()
        expect(more.getAttribute('aria-expanded')).toBe('false')
        more.click()
        flushSync()
        expect(field('.profile-description-cut')).toBeNull()
        expect(button('Show less').getAttribute('aria-expanded')).toBe('true')
        heights.mockRestore()
    })

    it('shares from "⋯" by copying the address of the profile\'s page in the App, and says so, never by the device\'s share sheet', async () => {
        harness = await startHarness({signedIn: false})
        await seedMira(harness)
        const writeText = vi.fn(async (_address: string) => {})
        const share = vi.fn(async () => {})
        Object.defineProperty(navigator, 'clipboard', {value: {writeText}, configurable: true})
        // A device that has a share sheet of its own: Share still only copies.
        Object.defineProperty(navigator, 'share', {value: share, configurable: true})
        Object.defineProperty(navigator, 'canShare', {value: () => true, configurable: true})
        try {
            openAt(`/library/author/${MIRA.id}`)
            show(AuthorPage)
            await vi.waitFor(() => expect(rows()).toHaveLength(1))
            const menu = field('.author-actions .floating-dropdown')
            expect([...(menu?.querySelectorAll('.floating-dropdown-children button') ?? [])].map(row => text(row))).toEqual(['Share', 'Report'])
            button('Share').click()
            await vi.waitFor(() => expect(toasts()).toEqual(['Profile link copied.']))
            expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/library/author/${MIRA.id}/miralune`)
            expect(share).not.toHaveBeenCalled()
            // A copy that fails says so, and still opens no share sheet.
            logger.clearToasts()
            writeText.mockRejectedValueOnce(new Error('refused'))
            vi.spyOn(console, 'error').mockImplementation(() => {})
            button('Share').click()
            await vi.waitFor(() => expect(toasts()).toEqual(['Couldn\'t copy the profile link.']))
            expect(share).not.toHaveBeenCalled()
        } finally {
            Reflect.deleteProperty(navigator, 'clipboard')
            Reflect.deleteProperty(navigator, 'share')
            Reflect.deleteProperty(navigator, 'canShare')
        }
    })

    it('says on a line of its own, under the row\'s words, why a row of "⋯" cannot be pressed with no connection', async () => {
        harness = await startHarness({signedIn: false})
        await seedMira(harness)
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const menuRows = () => [...target.querySelectorAll<HTMLButtonElement>('.author-menu .floating-dropdown-children button')]
        const report = () => menuRows().find(one => text(one).startsWith('Report'))
        expect(report()?.disabled).toBe(false)
        expect(report()?.querySelector('.song-menu-reason')).toBeNull()
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        window.dispatchEvent(new Event('offline'))
        flushSync()
        expect(report()?.disabled).toBe(true)
        // Its own line, apart from the row's words in its name too; Share, which needs no connection, has none.
        const reason = report()?.querySelector('.song-menu-reason') ?? null
        expect(text(reason)).toBe('You are offline.')
        expect(reason === null ? '' : getComputedStyle(reason).display).toBe('block')
        expect(text(report() ?? null)).toBe('Report You are offline.')
        expect(menuRows().map(row => text(row))).toEqual(['Share', 'Report You are offline.'])
        // Back online, the row can be pressed again and the line goes.
        onLine.mockReturnValue(true)
        window.dispatchEvent(new Event('online'))
        flushSync()
        expect(report()?.disabled).toBe(false)
        expect(report()?.querySelector('.song-menu-reason')).toBeNull()
    })

    it('reports the profile from "⋯", with a reason and a note, and gives the focus back to "⋯"', async () => {
        harness = await startHarness({signedIn: false})
        await seedMira(harness)
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        const note = mount(ReportNote, {target})
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        const opener = field<HTMLButtonElement>('.author-menu .song-button')
        opener?.click()
        flushSync()
        const row = [...target.querySelectorAll<HTMLButtonElement>('.author-menu .floating-dropdown-children button')].find(one => text(one) === 'Report')
        row?.click()
        // One dialog of two steps: the reason, then the note.
        await vi.waitFor(() => expect(target.querySelector('.report-note')).not.toBeNull())
        expect(text(document.getElementById(target.querySelector('.report-note')?.getAttribute('aria-labelledby') ?? ''))).toBe('Why are you reporting Mira Lune?')
        const reason = [...target.querySelectorAll<HTMLButtonElement>('.report-reason')].find(one => text(one) === 'Pretends to be someone else')
        reason?.click()
        flushSync()
        button('Continue').click()
        flushSync()
        type(field<HTMLTextAreaElement>('.report-note textarea'), 'Not the real Mira.')
        button('Send report').click()
        await vi.waitFor(() => expect(harness?.standIn.reports).toEqual([
            {about: 'profile', id: MIRA.id, reason: 'impersonation', note: 'Not the real Mira.'},
        ]))
        await vi.waitFor(() => expect(toasts()).toContain('Report sent.'))
        await vi.waitFor(() => expect(document.activeElement).toBe(opener))
        unmount(note)
    })

    it('says when it does not exist or is not public, for an address that names none too', async () => {
        harness = await startHarness({signedIn: false})
        openAt('/library/author/profile-nobody-00001')
        show(AuthorPage)
        // With the same way back as a song that is not found.
        await vi.waitFor(() => expect(text()).toBe('Author not found 404 This profile is missing or isn\'t public. Back to the Song Library'))
        button('Back to the Song Library').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith('/library'))
        unmount(mounted ?? {})
        mounted = null
        const get = vi.spyOn(harness.standIn.service.public.authors, 'get')
        openAt('/library/author/..%2Faccount')
        show(AuthorPage)
        expect(text()).toBe('Author not found 404 This profile is missing or isn\'t public. Back to the Song Library')
        expect(get).not.toHaveBeenCalled()
    })

    it('says, with no connection, what is true of a profile, not of the library', async () => {
        harness = await startHarness({signedIn: false})
        await seedMira(harness)
        harness.standIn.setOffline(true)
        Object.defineProperty(navigator, 'onLine', {value: false, configurable: true})
        try {
            openAt(`/library/author/${MIRA.id}`)
            show(AuthorPage)
            await vi.waitFor(() => expect(text()).toContain('You\'re offline. Reconnect to view this profile.'))
            expect(text()).not.toContain('You can still play the songs on this device')
        } finally {
            Object.defineProperty(navigator, 'onLine', {value: true, configurable: true})
        }
    })

    it('says a limit with its wait, no answer with Try again, and reads again when asked', async () => {
        harness = await startHarness({signedIn: false})
        await seedMira(harness)
        harness.standIn.limitFor(30)
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(text()).toContain('Too many requests. Try again in 30 seconds.'))
        const get = vi.spyOn(harness.standIn.service.public.authors, 'get').mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        button('Try again').click()
        await vi.waitFor(() => expect(text()).toContain('Couldn\'t reach the Song Library.'))
        get.mockRestore()
        harness.standIn.limitFor(0)
        button('Try again').click()
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
    })

    it('drops an answer for a profile the address no longer names', async () => {
        harness = await startHarness({signedIn: false})
        await seedMira(harness)
        harness.standIn.addAuthor(NEW, 'newcomer')
        harness.standIn.checkAccountName(NEW.id, true)
        let release: () => void = () => {}
        const real = harness.standIn.service.public.authors.get
        vi.spyOn(harness.standIn.service.public.authors, 'get').mockImplementation(async input => {
            if (input.id === MIRA.id) await new Promise<void>(resolve => { release = resolve })
            return real(input)
        })
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        openAt(`/library/author/${NEW.id}`)
        flushSync()
        await vi.waitFor(() => expect(text(field('.author-name'))).toBe('Newcomer'))
        release()
        await new Promise(resolve => setTimeout(resolve, 0))
        flushSync()
        expect(text(field('.author-name'))).toBe('Newcomer')
        expect(testPage.params.id).toBe(NEW.id)
    })
})

describe('one\'s own profile', () => {
    it('has "Edit", which opens the editing page', async () => {
        harness = await startHarness()
        await harness.standIn.addSong({author: ANA.id, title: 'Mine', file: fileOf('Mine')})
        openAt(`/library/author/${ANA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        // Nobody reports their own profile: "⋯" holds Share alone.
        const menu = field('.author-actions .floating-dropdown')
        expect([...(menu?.querySelectorAll('.floating-dropdown-children button') ?? [])].map(row => text(row))).toEqual(['Share'])
        button('Edit').click()
        expect(goto).toHaveBeenCalledWith('/account/profile')
    })

    it('before it is public, says so with "Set up profile"', async () => {
        harness = await startHarness({before: standIn => standIn.signInAs(NEW)})
        openAt(`/library/author/${NEW.id}`)
        show(AuthorPage)
        await vi.waitFor(() =>
            expect(text()).toContain('Publish a song or save your profile here to make it public.')
        )
        button('Set up profile').click()
        expect(goto).toHaveBeenCalledWith('/account/profile')
    })

    it('hidden by the owner, says why', async () => {
        harness = await startHarness()
        await harness.standIn.addSong({author: ANA.id, title: 'Mine', file: fileOf('Mine')})
        harness.standIn.hideProfile(ANA.id, 'impersonation')
        await accountStore.load(0)
        openAt(`/library/author/${ANA.id}`)
        show(AuthorPage)
        // The server answers that there is no such page, as it does for anyone's hidden profile:
        // the person is told why, from their own profile, and not that it does not exist.
        await vi.waitFor(() => expect(text()).toBe('Profile hidden Your profile was hidden from the Song Library. It pretends to be someone else.'))
        expect(rows()).toHaveLength(0)
        expect(field('.author-links')).toBeNull()
        expect(field('.profile-description')).toBeNull()
    })
})

describe('editing one\'s profile', () => {
    async function openEditor(options: Parameters<typeof startHarness>[0] = {}) {
        harness = await startHarness(options)
        openAt('/account/profile')
        show(ProfileEditor)
        await vi.waitFor(() => expect(field('.profile-editor')).not.toBeNull())
        return harness
    }
    const save = () => {
        const found = [...target.querySelectorAll<HTMLButtonElement>('.profile-bar button')].find(candidate => text(candidate) === 'Save')
        if (found === undefined) throw new Error('no Save')
        return found
    }
    const handleInput = () => field<HTMLInputElement>('.profile-handle input')
    const nameInput = () => field<HTMLInputElement>('input[autocomplete="nickname"]')
    const description = () => field<HTMLTextAreaElement>('.profile-textarea')
    const picture = (name: string) => {
        const found = target.querySelector<HTMLInputElement>(`input[type="radio"][aria-label="${name}"]`)
        if (found === null) throw new Error(`no picture "${name}"`)
        return found
    }

    it('starts from the profile, and saves only what changed', async () => {
        const h = await openEditor()
        expect(handleInput()?.value).toBe('ana_plays')
        expect(nameInput()?.value).toBe('')
        expect(nameInput()?.placeholder).toBe('Ana')
        expect(text()).toContain("Leave blank to use your account name.")
        expect(save().disabled).toBe(true)
        const update = vi.spyOn(h.standIn.service.profile, 'update')
        type(nameInput(), 'Ana K.')
        picture('Star').click()
        flushSync()
        expect(picture('Star').checked).toBe(true)
        save().click()
        await vi.waitFor(() => expect(toasts()).toEqual(['Profile saved.']))
        expect(update).toHaveBeenCalledWith({name: 'Ana K.', picture: 'star'})
        expect(accountStore.ownProfile).toMatchObject({name: 'Ana K.', picture: 'star'})
        expect(save().disabled).toBe(true)
        // A name set here can follow the Account's again.
        button("Use account name").click()
        flushSync()
        expect(nameInput()?.value).toBe('')
        save().click()
        await vi.waitFor(() => expect(update).toHaveBeenLastCalledWith({name: null}))
    })

    it('offers the pictures as a named group of radio buttons, the chosen one checked', async () => {
        await openEditor()
        const group = field('[role="radiogroup"]')
        expect(text(document.getElementById(group?.getAttribute('aria-labelledby') ?? ''))).toBe('Picture')
        const radios = [...(group?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? [])]
        // No picture, then the whole set in the Contract's order, each named by what it shows, for a
        // screen reader and its tooltip alike, and each drawn.
        expect(radios).toHaveLength(PROFILE_PICTURES.length + 1)
        expect(radios.map(radio => radio.value)).toEqual(['none', ...PROFILE_PICTURES])
        expect(new Set(radios.map(radio => radio.name)).size).toBe(1)
        expect(radios.map(radio => radio.getAttribute('aria-label'))).toEqual(['No picture', ...PROFILE_PICTURES.map(code => i18n_en.profile.picture_name[code])])
        expect(radios.slice(1).every(radio => radio.closest('label')?.querySelector('.profile-picture svg.profile-drawing') !== null)).toBe(true)
        expect(text(radios[1].closest('label')?.querySelector('.tooltip') ?? null)).toBe('Classical lyre')
        expect(text(radios[18].closest('label')?.querySelector('.tooltip') ?? null)).toBe('Paper boat')
        expect(radios.filter(radio => radio.checked).map(radio => radio.getAttribute('aria-label'))).toEqual(['Classical lyre'])
        // One of the pictures added to the set is chosen and saved as any other.
        picture('Pocket compass').click()
        flushSync()
        expect(radios.filter(radio => radio.checked).map(radio => radio.value)).toEqual(['compass'])
        picture('No picture').click()
        flushSync()
        expect(radios.filter(radio => radio.checked).map(radio => radio.getAttribute('aria-label'))).toEqual(['No picture'])
    })

    it('a profile not public yet says that saving makes it public, and saves with nothing changed', async () => {
        const h = await openEditor({before: standIn => standIn.signInAs(NEW)})
        expect(handleInput()?.value).toBe('')
        expect(text()).toContain('Leave blank to get a handle when you save.')
        expect(text()).toContain('Saving makes your profile and published songs visible')
        const update = vi.spyOn(h.standIn.service.profile, 'update')
        expect(save().disabled).toBe(false)
        // Save may be pressed, yet nothing typed would be lost by leaving.
        expect(navigationGuard.hasHandler).toBe(false)
        save().click()
        await vi.waitFor(() => expect(update).toHaveBeenCalledWith({}))
        await vi.waitFor(() => expect(accountStore.ownProfile?.public).toBe(true))
        expect(handleInput()?.value).toMatch(/^[a-z][a-z0-9_]{2,19}$/)
    })

    it('a handle breaking the rules is said under it as it is typed, and Save cannot be pressed until it is fixed', async () => {
        const h = await openEditor()
        const update = vi.spyOn(h.standIn.service.profile, 'update')
        type(handleInput(), '9lives')
        expect(problems()).toEqual(['Use 3 to 20 characters: lowercase letters (a–z), digits and underscores. Start with a letter.'])
        expect(handleInput()?.getAttribute('aria-invalid')).toBe('true')
        expect(save().disabled).toBe(true)
        save().click()
        expect(update).not.toHaveBeenCalled()
        expect(handleInput()?.value).toBe('9lives')
        // Typing again takes what was said away.
        type(handleInput(), 'lives9')
        expect(problems()).toEqual([])
        expect(save().disabled).toBe(false)
    })

    it('says under each field what the Contract\'s rules of text refuse before anything is sent, a reserved handle too', async () => {
        const h = await openEditor()
        const update = vi.spyOn(h.standIn.service.profile, 'update')
        type(nameInput(), 'Specy Official Team')
        type(handleInput(), 'admln')
        type(description(), 'Hi\u{202E}there')
        expect(problems()).toEqual([
            'Names can\'t include "specy" or similar spellings.',
            'Handles can\'t include "admin" or similar spellings.',
            "Remove any tabs or invisible characters, or retype the text.",
        ])
        expect(save().disabled).toBe(true)
        save().click()
        expect(update).not.toHaveBeenCalled()
        expect(nameInput()?.value).toBe('Specy Official Team')
    })

    it('says a handle taken, reserved, or changed too recently, with when it may change again', async () => {
        const h = await openEditor()
        h.standIn.addAuthor(MIRA, 'miralune')
        type(handleInput(), 'MiraLune')
        save().click()
        await vi.waitFor(() => expect(problems()).toEqual(['This handle is taken.']))
        expect(document.activeElement).toBe(handleInput())
        expect(handleInput()?.value).toBe('MiraLune')
        // Said before it is sent, and by the service alone when its words are newer than the App's.
        type(handleInput(), 'admin')
        expect(problems()).toEqual(['Handles can\'t include "admin" or similar spellings.'])
        vi.spyOn(h.standIn.service.profile, 'update').mockResolvedValueOnce({ok: false, error: {code: 'HANDLE_RESERVED'}})
        type(handleInput(), 'a_newer_word')
        save().click()
        await vi.waitFor(() => expect(problems()).toEqual(['This handle is not available.']))
        type(handleInput(), 'ana_new')
        save().click()
        await vi.waitFor(() => expect(toasts()).toEqual(['Profile saved.']))
        type(handleInput(), 'ana_newer')
        save().click()
        await vi.waitFor(() => expect(problems()).toHaveLength(1))
        const after = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        expect(problems()[0]).toBe(`You can change your handle again on ${new Intl.DateTimeFormat('en', {dateStyle: 'long'}).format(after)}.`)
    })

    it('says which text the service\'s check refuses, under it, and "try again later" when the check does not answer', async () => {
        const h = await openEditor()
        h.standIn.refuseText('rude')
        type(nameInput(), 'Rude Ana')
        type(description(), 'Not rude at all')
        save().click()
        await vi.waitFor(() => expect(problems()).toHaveLength(2))
        expect(problems()).toEqual([
            "This profile text couldn't be published. Change it and try again.",
            "This profile text couldn't be published. Change it and try again.",
        ])
        expect(document.activeElement).toBe(nameInput())
        expect(description()?.value).toBe('Not rude at all')
        const appeal = document.querySelectorAll('.text-check-review a')
        expect(appeal).toHaveLength(1)
        expect(appeal[0]?.getAttribute('href')).toBe('https://specy.app/legal/copyright#contest')

        h.standIn.refuseText(null)
        h.standIn.setTextCheck(false)
        type(nameInput(), 'Ana')
        save().click()
        await vi.waitFor(() => expect(problems()).toEqual(['Couldn\'t check your profile text. Try again later.']))
        expect(nameInput()?.value).toBe('Ana')
        // In the page's flow, the form's last line just before the bar: never drawn over a field.
        const refusal = document.querySelector('.profile-problem[role="alert"]')
        expect(refusal?.parentElement?.classList.contains('profile-editor')).toBe(true)
        expect(refusal?.nextElementSibling?.classList.contains('profile-bar')).toBe(true)
    })

    it('a description holding a link is said under it, and the count of characters left follows it', async () => {
        const h = await openEditor()
        const update = vi.spyOn(h.standIn.service.profile, 'update')
        type(description(), 'Find me at www.example')
        expect(text(field('.profile-left'))).toBe('978 characters left')
        expect(problems()).toEqual(["Remove links, images and web addresses from your description. Add your pages under Links."])
        expect(save().disabled).toBe(true)
        save().click()
        expect(update).not.toHaveBeenCalled()
        type(description(), 'x'.repeat(1001))
        expect(text(field('.profile-left'))).toBe('Use 1,000 characters or fewer.')
        // Said once, by the count, and Save waits.
        expect(problems()).toEqual([])
        expect(description()?.getAttribute('aria-invalid')).toBe('true')
        expect(save().disabled).toBe(true)
    })

    it('counts, previews and saves the same text: the description as it will be saved', async () => {
        const h = await openEditor()
        const update = vi.spyOn(h.standIn.service.profile, 'update')
        // Spaces before a heading would make it a block of code; the service takes them off.
        type(description(), '    ## Requests\n\n- one a week   \n\n')
        expect(text(field('.profile-left'))).toBe(`${1000 - '## Requests\n\n- one a week'.length} characters left`)
        button('Preview').click()
        flushSync()
        expect(field('.profile-preview h4')?.textContent).toBe('Requests')
        expect(field('.profile-preview li')?.textContent).toBe('one a week')
        save().click()
        await vi.waitFor(() => expect(update).toHaveBeenCalledWith({description: '## Requests\n\n- one a week'}))
        await vi.waitFor(() => expect(toasts()).toEqual(['Profile saved.']))
        // A paste far over the limit, quotes inside quotes, is not read for marks: the preview says
        // it is too long, and nothing throws.
        button('Preview').click()
        flushSync()
        type(description(), '>'.repeat(50_000))
        button('Preview').click()
        flushSync()
        expect(text(field('.profile-preview'))).toBe('Use 1,000 characters or fewer.')
        expect(field('.profile-preview blockquote')).toBeNull()
    })

    it('puts the marks in with its buttons, and previews what others will see', async () => {
        await openEditor()
        const area = description()
        if (area === null) throw new Error('no description')
        type(area, 'slow songs')
        area.setSelectionRange(0, 4)
        button('Bold').click()
        await vi.waitFor(() => expect(area.value).toBe('**slow** songs'))
        button('Quote').click()
        await vi.waitFor(() => expect(area.value).toBe('> **slow** songs'))
        button('Preview').click()
        flushSync()
        expect(field('.profile-preview blockquote strong')?.textContent).toBe('slow')
        expect(button('Bold').disabled).toBe(true)
    })

    it('checks each link against its site\'s shape, up to the most, and saves them whole', async () => {
        const h = await openEditor()
        const update = vi.spyOn(h.standIn.service.profile, 'update')
        const inputs = () => [...target.querySelectorAll<HTMLInputElement>('.profile-link-row input')]
        expect(inputs()).toHaveLength(0)
        button('Add link').click()
        await vi.waitFor(() => expect(document.activeElement).toBe(inputs()[0]))
        // A row just added is not refused before anything is typed in it, nor saved.
        expect(problems()).toEqual([])
        expect(save().disabled).toBe(true)
        inputs()[0].dispatchEvent(new FocusEvent('blur'))
        flushSync()
        expect(problems()).toHaveLength(1)
        const linkSelects = () => [...target.querySelectorAll<HTMLButtonElement>('.profile-link-row [role="combobox"]')]
        expect(pickedValue(linkSelects()[0])).toBe('youtube')
        expect(text(target.querySelector('.profile-link-prefix'))).toBe('youtube.com/@')
        type(inputs()[0], '@ana')
        button('Add link').click()
        await vi.waitFor(() => expect(document.activeElement).toBe(inputs()[1]))
        // A site already linked is not offered again.
        expect(optionValues(linkSelects()[1])).not.toContain('youtube')
        const second = linkSelects()[1]
        expect(pickedValue(second)).toBe('bilibili')
        type(inputs()[1], 'space.bilibili.com/42')
        expect(problems()).toEqual(["Check what you entered. Enter only the part after the address shown."])
        expect(save().disabled).toBe(true)
        save().click()
        expect(update).not.toHaveBeenCalled()
        type(inputs()[1], '42')
        pick(second, 'weibo')
        expect(problems()).toHaveLength(1)
        expect(save().disabled).toBe(true)
        pick(second, 'pixiv')
        save().click()
        await vi.waitFor(() => expect(toasts()).toEqual(['Profile saved.']))
        expect(update).toHaveBeenCalledWith({links: [{service: 'youtube', name: 'ana'}, {service: 'pixiv', name: '42'}]})
        button('Remove YouTube link').click()
        flushSync()
        expect(inputs()).toHaveLength(1)
        for (let added = 1; added < 6; added++) button('Add link').click()
        flushSync()
        expect(inputs()).toHaveLength(6)
        expect(button('Add link').disabled).toBe(true)
    })

    it('says a limit or no answer in a toast, and keeps what was typed', async () => {
        const h = await openEditor()
        vi.spyOn(h.standIn.service.profile, 'update').mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        type(nameInput(), 'Ana K.')
        save().click()
        await vi.waitFor(() => expect(toasts()).toEqual(['Couldn\'t reach the service. Check your connection and try again.']))
        expect(nameInput()?.value).toBe('Ana K.')
        expect(problems()).toEqual([])
    })

    it('takes no second press while a save is under way', async () => {
        const h = await openEditor()
        let release: () => void = () => {}
        const real = h.standIn.service.profile.update
        const update = vi.spyOn(h.standIn.service.profile, 'update').mockImplementation(async input => {
            await new Promise<void>(resolve => { release = resolve })
            return real(input)
        })
        type(nameInput(), 'Ana K.')
        button('Add link').click()
        await vi.waitFor(() => expect(target.querySelectorAll('.profile-link-row')).toHaveLength(1))
        type(target.querySelector<HTMLInputElement>('.profile-link-row input'), 'ana')
        save().click()
        flushSync()
        expect(save().disabled).toBe(true)
        expect(save().getAttribute('aria-busy')).toBe('true')
        save().click()
        // While it is under way every field is read-only, and a screen reader is told so: what is
        // sent is what stays on screen.
        expect(nameInput()?.readOnly).toBe(true)
        expect(handleInput()?.readOnly).toBe(true)
        expect(description()?.readOnly).toBe(true)
        expect(target.querySelector<HTMLInputElement>('.profile-link-row input')?.readOnly).toBe(true)
        expect(target.querySelector<HTMLButtonElement>('.profile-link-row [role="combobox"]')?.disabled).toBe(true)
        expect([...target.querySelectorAll<HTMLInputElement>('input[type="radio"]')].every(radio => radio.disabled)).toBe(true)
        for (const name of ['Bold', 'Add link', 'Remove YouTube link']) expect(button(name).disabled).toBe(true)
        expect(text(field('[role="status"]'))).toBe('Saving your profile… You can edit again when it finishes.')
        release()
        await vi.waitFor(() => expect(toasts()).toEqual(['Profile saved.']))
        expect(update).toHaveBeenCalledTimes(1)
        expect(nameInput()?.readOnly).toBe(false)
        expect(nameInput()?.value).toBe('Ana K.')
        expect(text(field('[role="status"]'))).toBe('')
    })

    it('asks before leaving with changes not saved, and the browser asks before the page is left', async () => {
        await openEditor()
        const unload = () => {
            const event = new Event('beforeunload', {cancelable: true})
            window.dispatchEvent(event)
            return event.defaultPrevented
        }
        expect(navigationGuard.hasHandler).toBe(false)
        expect(unload()).toBe(false)
        type(nameInput(), 'Ana K.')
        expect(unload()).toBe(true)
        let leaving = canLeave('/library/author')
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe('Leave without saving your profile changes?')
        expect(asyncPromptStore.confirmState.safe).toBe(true)
        asyncPromptStore.answerConfirm(false)
        expect(await leaving).toBe(false)
        leaving = canLeave('__back__')
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        expect(await leaving).toBe(true)
        // Saved, there is nothing to lose.
        save().click()
        await vi.waitFor(() => expect(toasts()).toEqual(['Profile saved.']))
        expect(navigationGuard.hasHandler).toBe(false)
        expect(unload()).toBe(false)
    })

    it('keeps what is typed when the profile is read again, and sends only what was changed here', async () => {
        const h = await openEditor()
        type(nameInput(), 'Ana K.')
        // Another device changed the picture since the page opened.
        h.standIn.addAuthor(ANA, 'ana_plays', {picture: 'moon'})
        await accountStore.load(0)
        flushSync()
        expect(accountStore.ownProfile?.picture).toBe('moon')
        expect(nameInput()?.value).toBe('Ana K.')
        const update = vi.spyOn(h.standIn.service.profile, 'update')
        save().click()
        await vi.waitFor(() => expect(toasts()).toEqual(['Profile saved.']))
        expect(update).toHaveBeenCalledWith({name: 'Ana K.'})
        expect(accountStore.ownProfile).toMatchObject({name: 'Ana K.', picture: 'moon'})
        expect(picture('Crescent moon').checked).toBe(true)
    })

    it('signed out, the address goes to the account page', async () => {
        harness = await startHarness({signedIn: false})
        openAt('/account/profile')
        show(ProfileEditor)
        await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/account', {replace: true}))
        expect(field('.profile-editor')).toBeNull()
        expect(visits).toEqual(['/account'])
    })
})

describe('the account page\'s card', () => {
    it('shows the picture, name, handle, and "View profile" and "Edit profile", without status-fact footers', async () => {
        harness = await startHarness()
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('View profile'))
        const card = field('.account-identity')
        expect(text(card?.querySelector('.account-who') ?? null)).toBe('Ana @ana_plays')
        expect(card?.querySelector('.account-facts')).toBeNull()
        expect(text()).not.toContain(`Signed in to ${APP_NAME} Music`)
        expect(text()).not.toContain('Public in the Song Library')
        expect(text()).not.toContain('are signed in separately.')
        expect(card?.querySelector('.profile-picture svg')).not.toBeNull()
        // No second card that says it again.
        expect(text()).not.toContain('Your profile')
        button('View profile').click()
        expect(goto).toHaveBeenLastCalledWith(`/library/author/${ANA.id}/ana-plays`)
        button('Edit profile').click()
        expect(goto).toHaveBeenLastCalledWith('/account/profile')
    })

    it('does not show "Not public yet" on the signed-in account card', async () => {
        harness = await startHarness({before: standIn => standIn.signInAs(NEW)})
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('Edit profile'))
        expect(text()).not.toContain('Not public yet')
        expect(text()).not.toContain(`Signed in to ${APP_NAME} Music`)
    })
})


describe('the editor\'s cards and its foot, and an author\'s own rows', () => {
    async function openEditor() {
        harness = await startHarness()
        openAt('/account/profile')
        show(ProfileEditor)
        await vi.waitFor(() => expect(field('.profile-editor')).not.toBeNull())
        return harness
    }

    it('brings the editor together in three cards, each named by its heading, the handle with its name as its placeholder', async () => {
        await openEditor()
        const editor = field('.profile-editor')
        expect(editor?.querySelectorAll(':scope > .profile-card')).toHaveLength(3)
        const [identity, about, linked] = [...(editor?.querySelectorAll(':scope > .profile-card') ?? [])]
        expect([identity, about, linked].map(card => text(document.getElementById(card?.getAttribute('aria-labelledby') ?? '')))).toEqual([
            'Name and picture',
            'Description',
            'Links 0 of 6',
        ])
        expect(identity?.contains(field('input[autocomplete="nickname"]'))).toBe(true)
        expect(identity?.contains(field('.profile-handle input'))).toBe(true)
        expect(identity?.contains(field('[role="radiogroup"]'))).toBe(true)
        expect(about?.contains(field('.profile-textarea'))).toBe(true)
        expect(linked?.contains(button('Add link'))).toBe(true)
        expect(field<HTMLInputElement>('.profile-handle input')?.placeholder).toBe('Handle')
        // The description is named by its card's heading.
        expect(text(document.getElementById(field('.profile-textarea')?.getAttribute('aria-labelledby') ?? ''))).toBe('Description')
        // The links are a group named by their heading, which counts them against the most.
        const links = field('.profile-links')
        expect(text(document.getElementById(links?.getAttribute('aria-labelledby') ?? ''))).toBe('Links 0 of 6')
        button('Add link').click()
        flushSync()
        expect(text(document.getElementById(links?.getAttribute('aria-labelledby') ?? ''))).toBe('Links 1 of 6')
    })

    it('keeps View and Save in a foot that stays in view, last in the order of the focus, with what a save would do', async () => {
        await openEditor()
        const editor = field('.profile-editor')
        const bar = field('.profile-bar')
        if (editor === null || bar === null) throw new Error('no foot')
        expect(editor.lastElementChild).toBe(bar)
        expect(getComputedStyle(bar).position).toBe('sticky')
        const focusable = [...editor.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href]')]
        expect(focusable.slice(-2).map(element => text(element))).toEqual(['View', 'Save'])
        expect(focusable.slice(-2).every(element => bar.contains(element))).toBe(true)
        expect(text(bar.querySelector('.profile-bar-state'))).toBe('Public in the Song Library')
        type(field<HTMLInputElement>('input[autocomplete="nickname"]'), 'Ana K.')
        expect(text(bar.querySelector('.profile-bar-state'))).toBe('Unsaved changes')
    })

    it('says in the foot, before the first save, that saving makes the profile public', async () => {
        harness = await startHarness({before: standIn => standIn.signInAs(NEW)})
        openAt('/account/profile')
        show(ProfileEditor)
        await vi.waitFor(() => expect(field('.profile-bar')).not.toBeNull())
        expect(text(field('.profile-bar .profile-bar-state'))).toBe(
            'Saving makes your profile and published songs visible in the Song Library.'
        )
        // Not public yet: nothing to view, and Save alone.
        expect([...(field('.profile-bar')?.querySelectorAll('button') ?? [])].map(element => text(element))).toEqual(['Save'])
    })

    it('shows an author\'s cards without their name, and the links in the name\'s line', async () => {
        harness = await startHarness()
        await seedMira(harness)
        openAt(`/library/author/${MIRA.id}`)
        show(AuthorPage)
        await vi.waitFor(() => expect(rows()).toHaveLength(1))
        // The cards are a list, one item each.
        expect(rows().every(row => row.parentElement?.tagName === 'LI' && row.parentElement.parentElement?.tagName === 'UL')).toBe(true)
        for (const row of rows()) {
            expect(row.querySelector('.song-card-author')).toBeNull()
            expect(text(row.querySelector('.song-card-meta'))).not.toContain('Mira')
        }
        expect(text(rows()[0].querySelector('.song-card-downloads .song-card-hidden'))).toBe('600 downloads')
        // The links are a list of their own, after the name and the handle, as the header's chips.
        expect(field('.author-links')?.tagName).toBe('UL')
        expect(field('.author-links')?.parentElement?.classList.contains('author-name-line')).toBe(true)
        expect(field('.author-name-line .author-name ~ .author-links')).not.toBeNull()
        // How many songs, beside the list's heading: those of the App's game the page shows.
        expect(text(field('.author-songs-title'))).toBe('Songs 1')
    })
})


describe('the editor\'s refusals in view, clear of its bar', () => {
    async function openEditor() {
        harness = await startHarness()
        openAt('/account/profile')
        show(ProfileEditor)
        await vi.waitFor(() => expect(field('.profile-editor')).not.toBeNull())
        return harness
    }

    /** Each element scrollIntoView is called on, in order. */
    function scrolledInto(): Element[] {
        const scrolled: Element[] = []
        Element.prototype.scrollIntoView = function (this: Element) {
            scrolled.push(this)
        }
        return scrolled
    }

    const room = (element: Element | null) => (element === null ? 'none' : getComputedStyle(element).scrollMarginBottom)
    const kept = 'var(--profile-room)'

    it('brings a field\'s refusal into view after its field takes the focus', async () => {
        const h = await openEditor()
        h.standIn.addAuthor(MIRA, 'miralune')
        const scrolled = scrolledInto()
        const handle = field<HTMLInputElement>('.profile-handle input')
        type(handle, 'miralune')
        button('Save').click()
        await vi.waitFor(() => expect(problems()).toEqual(['This handle is taken.']))
        expect(document.activeElement).toBe(handle)
        const line = document.getElementById(handle?.getAttribute('aria-describedby')?.split(' ').at(-1) ?? '')
        expect(line).not.toBeNull()
        await vi.waitFor(() => expect(scrolled.at(-1)).toBe(line))
    })

    it('ties a link\'s problem, said as it is typed, to its field', async () => {
        await openEditor()
        button('Add link').click()
        const link = () => field<HTMLInputElement>('.profile-link-row input')
        await vi.waitFor(() => expect(document.activeElement).toBe(link()))
        type(link(), 'not a name/at all')
        expect(problems()).toHaveLength(1)
        expect(link()?.getAttribute('aria-invalid')).toBe('true')
        const line = document.getElementById(link()?.getAttribute('aria-describedby') ?? '')
        expect(text(line)).toBe(problems()[0])
    })

    it('keeps room clear of the bar on what is brought into view, and none on the bar\'s own buttons', async () => {
        await openEditor()
        type(field<HTMLInputElement>('.profile-handle input'), '9lives')
        button('Save').click()
        await vi.waitFor(() => expect(problems()).toHaveLength(1))
        for (const one of [field('.profile-handle input'), field('.profile-textarea'), field('.profile-problem'), button('Add link'), button('Preview')])
            expect(room(one)).toBe(kept)
        const bar = field('.profile-bar')
        expect(bar?.querySelectorAll('button')).toHaveLength(2)
        for (const own of bar?.querySelectorAll('button') ?? []) expect(room(own)).toBe('0')
    })
})
