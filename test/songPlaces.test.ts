import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {readFileSync} from 'node:fs'

// Where each of a person's songs is kept (the interface study, 3.3, and addition A16): the mark on
// every kind of song row, the status line of the Songs panel, moving a song both ways, the filter by
// place, the Composer's song info, the Backup page's line, the reminder to back up and the toasts of
// songs added with no question. Each against the stand-in of the music App Service
// (test/musicHarness.svelte.ts), or a sync state of the test's own, and each place also with the
// switch off and with it on but signed out, where the App looks as it does without any of it.

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {ANA, startHarness, testSync, type Harness} from './musicHarness.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {SIGNED_OUT_STATE, type SyncState} from '../src/lib/sync/engine'
import type {SongMark} from '../src/lib/sync/rules'
import {saveText, statusLines, withPlaces} from '../src/lib/music/places'
import {placeMarkOf} from '../src/lib/music/placeMarks.svelte'
import {listenToLibrary, syncHooks} from '../src/lib/sync/hooks'
import {observeSignal, flushEffects} from './signals.svelte'
import {remindToBackUp, sayWithPlace} from '../src/lib/music/songPlaces.svelte'
import {chooseVersion} from '../src/lib/music/versions.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {folderStore} from '../src/lib/stores/FoldersStore.svelte'
import {Folder} from '../src/lib/core/Folder'
import {songService} from '../src/lib/core/Services/SongService'
import type {SongStorable} from '../src/lib/core/Songs/Song.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import ComposerSongRow from '../src/lib/components/pages/Composer/ComposerSongRow.svelte'
import SheetVisualizerSongRow from '../src/lib/components/pages/SheetVisualizer/SheetVisualizerSongRow.svelte'
import VsrgComposerSongRow from '../src/lib/components/pages/VsrgComposer/VsrgComposerSongRow.svelte'
import VsrgPlayerSongRow from '../src/lib/components/pages/VsrgPlayer/VsrgPlayerSongRow.svelte'
import SongMenu from '../src/lib/components/SongMenu.svelte'
import PlaceStatus from '../src/lib/components/music/PlaceStatus.svelte'
import PlaceMenuRow from '../src/lib/components/music/PlaceMenuRow.svelte'
import MusicPart from '../src/lib/components/music/MusicPart.svelte'
import {globalConfigStore} from '../src/lib/stores/GlobalConfigStore.svelte'
import IconCloud from '~icons/fa6-solid/cloud'
import IconDesktop from '~icons/fa6-solid/desktop'
import IconMobileScreen from '~icons/fa6-solid/mobile-screen'
import {buildComposedSong} from './builders'
import {VsrgSong} from './imports'
import {game as currentGame} from '$game'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let harness: Harness | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    if (mounted !== null) unmount(mounted)
    target.innerHTML = ''
    mounted = mount(component, {target, props})
    flushSync()
}

/** Lets the parts loaded behind the switch come in. */
const settle = () => new Promise(resolve => setTimeout(resolve, 30))
const text = () => target.textContent?.replace(/\s+/g, ' ').trim() ?? ''
/** The markup, without the empty comments Svelte leaves where a block shows nothing. */
const markup = () => target.innerHTML.replace(/<!--[^>]*-->/g, '')
const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))
const marks = () => [...target.querySelectorAll<HTMLElement>('[data-place-mark]')]

function storable(id: string, name: string, type: SongStorable['type'] = 'composed'): SongStorable {
    return {id, folderId: null, name, type, _thisIsNotASerializedSong: null}
}

/** The switch on, with no engine: the sync state is the test's own. */
function switchOn(state: SyncState) {
    music.service = musicAppStandIn({clock: Date, game: currentGame.id === 'sky' ? 'sky' : 'genshin'}).service
    music.ready = true
    testSync.engine = null
    testSync.state = state
}

function switchOff() {
    music.service = null
    music.ready = false
    testSync.engine = null
    testSync.state = SIGNED_OUT_STATE
}

function signedIn(more: Partial<SyncState> = {}): SyncState {
    return {...SIGNED_OUT_STATE, session: {kind: 'signed-in', profile: ANA}, allowance: {allowed: 50, used: 12}, ...more}
}

const UP_TO_DATE: SongMark = {status: 'up-to-date', refusal: null}
const WAITING: SongMark = {status: 'waiting', refusal: null}
const CHANGED: SongMark = {status: 'changed-elsewhere', refusal: null}

/** The five kinds of song row, each with the props its page gives it. */
function rowKinds(): {name: string, type: SongStorable['type'], render: (song: SongStorable) => void}[] {
    const noop = () => {}
    return [
        {name: 'PlayerSongRow', type: 'composed', render: song => show(PlayerSongRow, {data: song, folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop}})},
        {name: 'ComposerSongRow', type: 'composed', render: song => show(ComposerSongRow, {data: song, folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, loadSong: noop, downloadSong: noop, exportSongAudio: noop}})},
        {name: 'SheetVisualizerSongRow', type: 'composed', render: song => show(SheetVisualizerSongRow, {data: song, current: null, onClick: noop})},
        {name: 'VsrgComposerSongRow', type: 'vsrg', render: song => show(VsrgComposerSongRow, {data: song, folders: [], currentSongId: null, functions: {onClick: noop, toggleMenu: noop}})},
        {name: 'VsrgPlayerSongRow', type: 'vsrg', render: song => show(VsrgPlayerSongRow, {data: song, folders: [], currentSongId: null, functions: {onSongSelect: noop, setMenuVisible: noop}})},
    ]
}

beforeEach(() => {
    // jsdom has no media queries; the mark asks one for a phone's icon or a desktop's.
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    songsStore.songs.splice(0, songsStore.songs.length)
    localStorage.clear()
    switchOff()
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    harness?.stop()
    harness = null
    switchOff()
    asyncPromptStore.clearAll()
    localStorage.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
    globalConfigStore.setState({IS_MOBILE: false})
})

describe('the mark on each kind of song row', () => {
    for (const kind of rowKinds()) {
        it(`${kind.name} carries the four marks while signed in, and none signed out`, async () => {
            const song = storable('song-1', 'Starfall Overture', kind.type)
            const cases: [SongMark | undefined, string, string][] = [
                [UP_TO_DATE, 'in-account', 'In your account'],
                [WAITING, 'waiting', 'Waiting to sync'],
                [undefined, 'on-device', 'Only on this device'],
            ]
            for (const [mark, place, label] of cases) {
                switchOn(signedIn({songs: new Map(mark === undefined ? [] : [['song-1', mark]])}))
                kind.render(song)
                await vi.waitFor(() => expect(marks()).toHaveLength(1))
                expect(marks()[0].dataset.place).toBe(place)
                expect(marks()[0].getAttribute('aria-label')).toBe(label)
                // Waiting is still, a cloud with an arrow: the spinner is only for a song being sent.
                expect(marks()[0].querySelector('[data-glyph]')?.getAttribute('data-glyph')).toBe(place)
                expect(marks()[0].querySelector('.place-glyph-spinner')).toBeNull()
                const button = target.querySelector('button.song-name')
                const name = button?.querySelector('.song-name-text')
                expect(name?.textContent).toContain('Starfall Overture')
                expect(marks()[0].closest('button')).toBe(button)
                expect(marks()[0].compareDocumentPosition(name!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
            }

            switchOn(signedIn({songs: new Map([['song-1', CHANGED]]), changedElsewhere: ['song-1']}))
            kind.render(song)
            await vi.waitFor(() => expect(marks()).toHaveLength(1))
            const changed = marks()[0]
            expect(changed.tagName).toBe('BUTTON')
            expect(changed.classList.contains('place-mark-changed')).toBe(true)
            expect(changed.getAttribute('aria-label')).toBe('Changed on another device. Choose which version to keep.')
            // A button of its own, inside no other: a press opens the choice of a version (test/
            // versionChoice.test.ts), which this state, with no engine, has none of; it does not
            // open or play the song.
            expect(changed.parentElement?.closest('button, [role="button"]')).toBeNull()
            expect(changed.getAttribute('aria-haspopup')).toBe('dialog')
            changed.click()
            // The choice it asked for ends with nothing to show: waited for as a second ask joins it.
            expect(await chooseVersion('song-1', 'Starfall Overture')).toBe('gone')
            expect(toasts()).toEqual([])

            switchOn(SIGNED_OUT_STATE)
            kind.render(song)
            await settle()
            expect(marks()).toHaveLength(0)
        })

        it(`${kind.name} looks as it does today with the switch off, and on but signed out`, async () => {
            const song = storable('song-1', 'Starfall Overture', kind.type)
            kind.render(song)
            await settle()
            const today = markup()
            expect(today).toContain('Starfall Overture')
            expect(marks()).toHaveLength(0)

            switchOn(SIGNED_OUT_STATE)
            kind.render(song)
            await settle()
            // Publishing and sharing are offered signed out for songs the library accepts.
            if (kind.type !== 'vsrg') {
                const publishRow = () => [...target.querySelectorAll('.floating-dropdown-children button')]
                    .find(one => one.textContent?.includes('Publish to the Song Library'))
                const shareRow = () => [...target.querySelectorAll('.floating-dropdown-children button')]
                    .find(one => one.textContent?.trim() === 'Share')
                await vi.waitFor(() => expect(publishRow()).toBeDefined())
                await vi.waitFor(() => expect(shareRow()).toBeDefined())
                publishRow()?.remove()
                shareRow()?.remove()
            }
            // The white space between the rows is not drawn in the menu, which lays them out as a
            // column: what the rows taken out leave of it is no difference.
            // The ids Svelte makes ($props.id(), AppSelect's) count up with each mount: not a difference.
            const rows = (html: string) => html.replace(/>\s+</g, '> <').replace(/"c\d+(?=[-"])/g, '"c#')
            expect(rows(markup())).toBe(rows(today))
        })
    }

    for (const kind of rowKinds().slice(0, 2)) {
        it(`${kind.name} keeps the mark's room from its first paint while signed in, and has none signed out`, async () => {
            const song = storable('song-1', 'Starfall Overture', kind.type)
            // The room before the name: the mark comes in behind the switch a moment after its row,
            // and the mark of another place may be wider; neither moves the name.
            const room = () => target.querySelector('.song-name > .song-place-slot')
            switchOn(signedIn({songs: new Map([['song-1', UP_TO_DATE]])}))
            kind.render(song)
            const first = room()
            expect(first).not.toBeNull()
            expect(first?.classList.contains('song-place-slot')).toBe(true)
            await vi.waitFor(() => expect(marks()).toHaveLength(1))
            expect(room()).toBe(first)
            expect(first?.contains(marks()[0])).toBe(true)
            // The song leaves the account: another icon, in the same room.
            testSync.state = signedIn()
            await vi.waitFor(() => expect(marks()[0]?.dataset.place).toBe('on-device'))
            expect(room()).toBe(first)
            expect(first?.contains(marks()[0])).toBe(true)

            // Signed out, and with the switch off, the name starts the row, as it did.
            for (const state of [SIGNED_OUT_STATE, null]) {
                if (state === null) switchOff()
                else switchOn(state)
                kind.render(song)
                expect(room()).toBeNull()
                await settle()
                expect(room()).toBeNull()
            }
        })
    }

    it('a song the full account refused says so with the numbers', async () => {
        switchOn(signedIn({
            allowance: {allowed: 50, used: 50},
            songs: new Map([['song-1', {status: 'refused', refusal: {code: 'ALLOWANCE_FULL'}}]]),
        }))
        rowKinds()[0].render(storable('song-1', 'Starfall Overture'))
        await vi.waitFor(() => expect(marks()).toHaveLength(1))
        expect(marks()[0].dataset.place).toBe('waiting')
        expect(marks()[0].querySelector('[data-glyph]')?.getAttribute('data-glyph')).toBe('not-taken')
        expect(marks()[0].getAttribute('aria-label')).toBe('Your account is full. Songs from Genshin Music and Sky Music count toward the same limit (50 of 50). In either app, you can delete a song from your account or keep it only on this device.')
    })

    it('a song being sent spins, and only while its call is on its way (ADR-0025)', async () => {
        switchOn(signedIn({songs: new Map([['song-1', WAITING]]), sending: new Set(['song-1'])}))
        rowKinds()[0].render(storable('song-1', 'Starfall Overture'))
        await vi.waitFor(() => expect(marks()).toHaveLength(1))
        expect(marks()[0].dataset.place).toBe('sending')
        expect(marks()[0].getAttribute('aria-label')).toBe('Syncing')
        expect(marks()[0].querySelector('.place-glyph-spinner')).not.toBeNull()
        testSync.state = signedIn({songs: new Map([['song-1', WAITING]])})
        await vi.waitFor(() => expect(marks()[0].dataset.place).toBe('waiting'))
        expect(marks()[0].querySelector('.place-glyph-spinner')).toBeNull()
    })
})

describe('the marks, many at once', () => {
    it('ask one media query between them, and each follows only its own song', async () => {
        const songs = [storable('song-1', 'Above the Clouds'), storable('song-2', 'Basement Tapes'), storable('song-3', 'Cold Harbour')]
        songsStore.songs.push(...songs)
        const queries = vi.fn(window.matchMedia)
        window.matchMedia = queries
        switchOn(signedIn({songs: new Map([['song-1', UP_TO_DATE], ['song-2', WAITING]])}))
        show(SongMenu, {songs, SongComponent: SheetVisualizerSongRow, componentProps: {current: null, onClick: () => {}}, baseType: 'composed'})
        await vi.waitFor(() => expect(marks()).toHaveLength(3))
        expect(queries.mock.calls.length).toBeLessThanOrEqual(1)

        await flushEffects()
        const first = observeSignal(() => placeMarkOf('song-1'))
        await flushEffects()
        const baseline = first.runs()
        // Another song's state changes, and the whole state with it: the first song's mark does not.
        testSync.state = signedIn({songs: new Map([['song-1', {...UP_TO_DATE}], ['song-2', UP_TO_DATE]])})
        await flushEffects()
        await flushEffects()
        expect(first.runs()).toBe(baseline)
        expect(target.querySelector('[data-place-mark="song-2"]')?.getAttribute('data-place')).toBe('in-account')
        // Its own does.
        testSync.state = signedIn({songs: new Map([['song-1', WAITING], ['song-2', UP_TO_DATE]])})
        await flushEffects()
        await flushEffects()
        expect(first.runs()).toBe(baseline + 1)
        expect(placeMarkOf('song-1')?.kind).toBe('waiting')
        first.dispose()
    })

    it('marks a folder while a song inside it waits to sync, spins it only while one is sent, and hides it once saved', async () => {
        const favourites = new Folder('Favourites', 'folder-1', [])
        folderStore.folders.push(favourites)
        try {
            const songs = [
                {...storable('song-1', 'Above the Clouds'), folderId: 'folder-1'},
                storable('song-2', 'Basement Tapes'),
            ]
            songsStore.songs.push(...songs)
            switchOn(signedIn({songs: new Map([['song-1', WAITING], ['song-2', UP_TO_DATE]])}))
            show(SongMenu, {
                songs,
                SongComponent: SheetVisualizerSongRow,
                componentProps: {current: null, onClick: () => {}},
            })
            const folderMark = (name: string) =>
                [...target.querySelectorAll('.folder-header-button')]
                    .find(header => header.textContent?.includes(name))
                    ?.querySelector<HTMLElement>('[data-folder-sync]') ?? null
            await vi.waitFor(() => expect(folderMark('Favourites')?.dataset.folderSync).toBe('waiting'))
            expect(folderMark('Favourites')?.querySelector('.place-glyph-spinner')).toBeNull()
            expect(folderMark('Composed')).toBeNull()

            // While the song is being sent, the folder spins.
            testSync.state = signedIn({songs: new Map([['song-1', WAITING], ['song-2', UP_TO_DATE]]), sending: new Set(['song-1'])})
            await vi.waitFor(() => expect(folderMark('Favourites')?.dataset.folderSync).toBe('sending'))
            expect(folderMark('Favourites')?.querySelector('.place-glyph-spinner')).not.toBeNull()

            // Once saved, the folder's mark goes away.
            testSync.state = signedIn({songs: new Map([['song-1', UP_TO_DATE], ['song-2', UP_TO_DATE]])})
            await vi.waitFor(() => expect(folderMark('Favourites')).toBeNull())

            // A refused song does not mark the folder either.
            testSync.state = signedIn({
                songs: new Map([['song-1', {status: 'refused', refusal: {code: 'ALLOWANCE_FULL'}}], ['song-2', UP_TO_DATE]]),
            })
            await settle()
            expect(folderMark('Favourites')).toBeNull()
        } finally {
            folderStore.folders.splice(0, folderStore.folders.length)
        }
    })
})

describe('the status line', () => {
    const reveal = vi.fn((_id: string) => {})
    const shows = (id: string) => id === 'song-2'

    /** The status line's lines as they are now, each in its words. */
    const said = () => [...target.querySelectorAll('.place-status-line')].map(line =>
        (line.querySelector('.place-status-words, span') ?? line).textContent?.replace(/\s+/g, ' ').trim()).join(' | ')

    /** The status line's lines, each in its words. */
    async function status(state: SyncState) {
        switchOn(state)
        show(PlaceStatus, {shows, reveal})
        await settle()
        return said()
    }

    /** The status line's lines as it is shown, before any time passes (the test's own clock). */
    function statusAtOnce(state: SyncState) {
        switchOn(state)
        show(PlaceStatus, {shows, reveal})
        return said()
    }

    /** Lets `ms` go by on the test's own clock. */
    function wait(ms: number) {
        vi.advanceTimersByTime(ms)
        flushSync()
    }

    it('says nothing once all is saved while online, as the Account page counts the Allowance, and that all is saved offline', async () => {
        expect(await status(signedIn())).toBe('')
        expect(await status(signedIn({allowance: null}))).toBe('')
        const offline = {busy: false, offline: true, retryAt: null}
        expect(await status(signedIn({activity: offline}))).toBe('Offline. All changes saved.')
    })

    it('leaves online waiting songs to the row and folder spinners, and says so offline at once', () => {
        vi.useFakeTimers()
        const two = new Map([['song-1', WAITING], ['song-2', WAITING]])
        expect(statusAtOnce(signedIn({waiting: 2, songs: two}))).toBe('')
        wait(2500)
        expect(said()).toBe('')
        const offline = {busy: false, offline: true, retryAt: null}
        expect(statusAtOnce(signedIn({waiting: 2, songs: two, activity: offline}))).toBe('Offline. Songs waiting to sync: 2')
        expect(statusAtOnce(signedIn({activity: offline}))).toBe('Offline. All changes saved.')
    })

    it('never shows a leaving wait that the account ends in a moment, so that the list under it does not move', () => {
        vi.useFakeTimers()
        expect(statusAtOnce(signedIn({waiting: 1, leaving: 1}))).toBe('')
        wait(1500)
        testSync.state = signedIn()
        flushSync()
        wait(2000)
        expect(said()).toBe('')
        // A new wait waits its own moment.
        testSync.state = signedIn({waiting: 1, leaving: 1})
        flushSync()
        wait(1999)
        expect(said()).toBe('')
        wait(1)
        expect(said()).toBe('Songs waiting for removal from your account: 1')
    })

    it('counts each kind for what it is: songs leaving, and songs the account did not take', () => {
        vi.useFakeTimers()
        // Two songs deleted or kept on this device, whose leaving the account waits, and one the
        // account would not take as too large: none of them waits to be saved. The songs the
        // account did not take are said at once; the songs leaving once they have waited a moment.
        const songs = new Map<string, SongMark>([['song-1', UP_TO_DATE], ['song-3', {status: 'refused', refusal: {code: 'FILE_TOO_LARGE', edit: 1}}]])
        expect(statusAtOnce(signedIn({waiting: 3, leaving: 2, songs}))).toBe('Songs kept on this device after sync failed: 1')
        wait(2000)
        expect(said()).toBe('Songs kept on this device after sync failed: 1 | Songs waiting for removal from your account: 2')
        const offline = {busy: false, offline: true, retryAt: null}
        expect(statusAtOnce(signedIn({waiting: 2, leaving: 2, activity: offline}))).toBe('Offline. Songs waiting for removal from your account: 2')
    })

    it('links the songs changed on another device to the first such row the panel lists', async () => {
        reveal.mockClear()
        const said = await status(signedIn({waiting: 2, changedElsewhere: ['song-9', 'song-2'], songs: new Map([['song-9', CHANGED], ['song-2', CHANGED]])}))
        // The two songs that wait for a pick are not counted again as waiting.
        expect(said).toBe('Songs changed on another device: 2')
        const link = target.querySelector<HTMLButtonElement>('button.place-status-changed')
        link?.click()
        expect(reveal.mock.calls.map(call => call[0])).toEqual(['song-2'])
    })

    it('is a link still when the panel lists none of the songs changed on another device, and shows no row', async () => {
        reveal.mockClear()
        const said = await status(signedIn({changedElsewhere: ['song-9'], songs: new Map([['song-9', CHANGED]])}))
        expect(said).toBe('Songs changed on another device: 1')
        const link = target.querySelector<HTMLButtonElement>('button.place-status-changed')
        expect(link?.getAttribute('aria-haspopup')).toBe('dialog')
        link?.click()
        expect(reveal).not.toHaveBeenCalled()
        // Opens the choice for that song (test/versionChoice.test.ts); this state has no engine, so
        // it ends with nothing to show: waited for as a second ask joins it.
        expect(await chooseVersion('song-9', '')).toBe('gone')
        expect(toasts()).toEqual([])
    })

    it('says a full account with its numbers, and does not count its refused songs as waiting', async () => {
        const said = await status(signedIn({
            waiting: 1,
            allowance: {allowed: 50, used: 50},
            songs: new Map([['song-1', {status: 'refused', refusal: {code: 'ALLOWANCE_FULL'}}]]),
        }))
        expect(said).toBe('Your account is full. Songs from Genshin Music and Sky Music count toward the same limit (50 of 50). In either app, you can delete a song from your account or keep it only on this device.')
    })

    it('says when a limit on calls holds sync back, and when it goes on, beside what waits', async () => {
        const at = Date.now()
        const limited = (retryAt: number) => signedIn({
            waiting: 1,
            songs: new Map([['song-1', WAITING]]),
            activity: {busy: false, offline: false, limited: true, outOfDate: false, retryAt},
        })
        expect(statusLines(limited(at + 90_000), 3, false)).toEqual([
            {kind: 'limited', retryAt: at + 90_000},
            {kind: 'waiting', number: 1, offline: false},
        ])
        const said = await status(limited(at + 90_000))
        expect(said).toContain('Sync paused after too many requests. It resumes in 2 minutes.')
        // Nothing waits: nothing to say.
        expect(statusLines({...limited(at + 90_000), waiting: 0, songs: new Map()}, 3, false)).toEqual([{kind: 'saved', allowance: {allowed: 50, used: 12}}])
    })

    it('says that this version is out of date once the service serves it no more, and never that all is saved', async () => {
        const activity = {busy: false, offline: false, limited: false, outOfDate: true, retryAt: null}
        expect(statusLines(signedIn({activity}), 3, false)).toEqual([{kind: 'out-of-date'}])
        const said = await status(signedIn({waiting: 1, songs: new Map([['song-1', WAITING]]), activity}))
        expect(said).toContain('This version of the app is out of date')
        expect(said).toContain('Update the app')
        const waiting = {kind: 'waiting', refusal: null, used: 0, allowed: 0} as const
        expect(saveText(waiting, 'Starfall', activity)).toContain('out of date')
    })

    it('signed out, says once the person has songs that they are on this device only, until crossed out for good', async () => {
        expect(await status(SIGNED_OUT_STATE)).toBe('')
        songsStore.songs.push(storable('song-1', 'Starfall Overture'))
        expect(await status(SIGNED_OUT_STATE)).toBe('Songs are saved only on this device.')
        expect(target.querySelector('.place-status-signed-out button')?.textContent?.trim()).toBe('Sign in')
        target.querySelector<HTMLButtonElement>('button[aria-label="Don\'t show again"]')?.click()
        flushSync()
        expect(text()).toBe('')
        expect(await status(SIGNED_OUT_STATE)).toBe('')
    })

    it('a sign-in that ended says so, with Sign in and no cross', async () => {
        expect(await status({...SIGNED_OUT_STATE, session: {kind: 'ended', profile: ANA}})).toBe('You are signed out.')
        expect(target.querySelector('.place-status-signed-out button')?.textContent?.trim()).toBe('Sign in')
        expect(target.querySelector('button[aria-label="Don\'t show again"]')).toBeNull()
    })

    it('words the counts in every language without a plural', () => {
        expect(statusLines(signedIn({waiting: 1, songs: new Map([['song-1', WAITING]])}), 3, false)).toEqual([{kind: 'waiting', number: 1, offline: false}])
        expect(statusLines(SIGNED_OUT_STATE, 3, true)).toEqual([])
        const english = readFileSync('src/lib/i18n/locales/en/index.ts', 'utf8')
        for (const key of ['waiting_count', 'offline_waiting', 'changed_count', 'leaving_count', 'offline_leaving', 'not_taken_count'])
            expect(english).toMatch(new RegExp(`${key}:[^}]*: \\{\\{number\\}\\}',`))
    })
})

describe('moving a song', () => {
    async function onDevice(h: Harness, id: string, name: string) {
        const song = buildComposedSong().serialize()
        await h.device.writeSong({...song, id, name})
    }

    function menu(id: string, name: string) {
        show(PlaceMenuRow, {id, name})
        return target.querySelector('button')?.textContent?.trim() ?? ''
    }

    const press = () => target.querySelector('button')?.click()

    it('to the account and back to this device, asking first with the safe answer focused', async () => {
        harness = await startHarness()
        await onDevice(harness, 'song-1', 'Starfall Overture')
        expect(menu('song-1', 'Starfall Overture')).toBe('Move to my account')
        press()
        await vi.waitFor(() => expect(toasts()).toContain('Moved "Starfall Overture" to your account.'))
        // Said once the service took it, not before.
        expect(testSync.state.songs.get('song-1')?.status).toBe('up-to-date')
        expect(harness.standIn.song('song-1')?.state).toBe('synced')

        expect(menu('song-1', 'Starfall Overture')).toBe('Keep only on this device')
        press()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe('Keep "Starfall Overture" only on this device?\n\nThis removes it from your account and stops sync. Other devices with a copy keep it, only on that device.')
        expect(asyncPromptStore.confirmState.safe).toBe(true)
        // No leaves it where it is.
        asyncPromptStore.answerConfirm(false)
        await settle()
        expect(testSync.state.songs.has('song-1')).toBe(true)

        press()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(toasts()).toContain('"Starfall Overture" is now only on this device.'))
        expect(testSync.state.songs.has('song-1')).toBe(false)
        expect(testSync.state.leaving).toBe(0)
        expect(harness.standIn.song('song-1')?.state).not.toBe('synced')
        expect(harness.device.songsById.has('song-1')).toBe(true)
    })

    it('says a move the service has not answered for as waiting, both ways', async () => {
        harness = await startHarness()
        await onDevice(harness, 'song-1', 'Starfall Overture')
        harness.standIn.setOffline(true)
        menu('song-1', 'Starfall Overture')
        press()
        await vi.waitFor(() => expect(toasts()).toContain('"Starfall Overture" will move to your account when sync resumes.'))
        expect(toasts()).not.toContain('Moved "Starfall Overture" to your account.')
        expect(testSync.state.songs.get('song-1')?.status).toBe('waiting')

        harness.stop()
        harness = await startHarness()
        await onDevice(harness, 'song-1', 'Starfall Overture')
        await harness.engine.moveToAccount(['song-1'])
        expect(testSync.state.songs.get('song-1')?.status).toBe('up-to-date')
        logger.clearToasts()
        harness.standIn.setOffline(true)
        menu('song-1', 'Starfall Overture')
        press()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(toasts()).toContain('"Starfall Overture" will be removed from your account when sync resumes.'))
        expect(toasts()).not.toContain('"Starfall Overture" is now only on this device.')
        // Still in the account until the service is told.
        expect(harness.standIn.song('song-1')?.state).toBe('synced')
        expect(testSync.state.leaving).toBe(1)
    })

    it('a full account refuses the move with its numbers, and nothing moves', async () => {
        harness = await startHarness({before: standIn => standIn.setAllowed(1)})
        await onDevice(harness, 'song-1', 'Starfall Overture')
        await onDevice(harness, 'song-2', 'Moonlit Path')
        await harness.engine.moveToAccount(['song-1'])
        await harness.engine.syncNow()
        expect(testSync.state.allowance).toEqual({allowed: 1, used: 1})

        menu('song-2', 'Moonlit Path')
        press()
        await vi.waitFor(() => expect(toasts()).toContain('Your account is full. Songs from Genshin Music and Sky Music count toward the same limit (1 of 1). In either app, you can delete a song from your account or keep it only on this device.'))
        expect(testSync.state.songs.has('song-2')).toBe(false)
    })

    it('counts the room for everything that moves together: a chart and the song it is played over', async () => {
        harness = await startHarness({before: standIn => standIn.setAllowed(1)})
        await harness.engine.syncNow()
        expect(testSync.state.allowance).toEqual({allowed: 1, used: 0})
        await onDevice(harness, 'song-1', 'Moonlit Path')
        const chart = new VsrgSong('Moonlit Chart')
        chart.audioSongId = 'song-1'
        await harness.device.writeSong({...chart.serialize(), id: 'chart-1', folderId: null})
        menu('chart-1', 'Moonlit Chart')
        press()
        await vi.waitFor(() => expect(toasts()).toContain('Not enough room in your account. Songs to move: 2. Space for: 1.'))
        expect(testSync.state.songs.size).toBe(0)
    })

    it('says a song the account would not take for itself as not taken', async () => {
        harness = await startHarness()
        // A song from before the service's IDs, which it does not take.
        await onDevice(harness, 'old song', 'Old Song')
        menu('old song', 'Old Song')
        press()
        await vi.waitFor(() => expect(toasts()).toContain('Couldn\'t save "Old Song" to your account. It stays on this device.'))
    })

    it('a song changed on another device waits for the pick of a version', async () => {
        harness = await startHarness()
        await onDevice(harness, 'song-1', 'Starfall Overture')
        await harness.engine.moveToAccount(['song-1'])
        // Marked as the interface reads it, with nothing for the engine to choose between: the
        // choice says so, and the move does not go on (the choice itself: test/versionChoice.test.ts).
        switchOn(signedIn({songs: new Map([['song-1', CHANGED]]), changedElsewhere: ['song-1']}))
        testSync.engine = harness.engine
        const ask = vi.spyOn(harness.engine, 'askToDevice')
        menu('song-1', 'Starfall Overture')
        press()
        await vi.waitFor(() => expect(toasts()).toContain('"Starfall Overture" no longer has two versions.'))
        expect(ask).not.toHaveBeenCalled()
        expect(asyncPromptStore.confirmState.deferred).toBeNull()

        // Not marked, and the engine still says to pick first: it is said, and nothing is asked.
        testSync.state = signedIn({songs: new Map([['song-1', UP_TO_DATE]])})
        logger.clearToasts()
        ask.mockResolvedValue({kind: 'choose-first', songs: ['song-1']})
        menu('song-1', 'Starfall Overture')
        press()
        await vi.waitFor(() => expect(toasts()).toContain('"Starfall Overture" changed on another device. Choose which version to keep first.'))
        expect(asyncPromptStore.confirmState.deferred).toBeNull()
    })

    it('the answer holds only for the account it was asked for, and the song as it was', async () => {
        harness = await startHarness()
        await onDevice(harness, 'song-1', 'Starfall Overture')
        await harness.engine.moveToAccount(['song-1'])
        expect(testSync.state.songs.get('song-1')?.status).toBe('up-to-date')

        // The song is edited while the question is open.
        menu('song-1', 'Starfall Overture')
        press()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        await harness.engine.songSaved('song-1')
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(toasts()).toContain('"Starfall Overture" changed before it could move. Try again.'))
        expect(testSync.state.songs.has('song-1')).toBe(true)
        await harness.engine.syncNow()

        // Another tab signs another person in while the question is open.
        logger.clearToasts()
        menu('song-1', 'Starfall Overture')
        press()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        const bo = {id: 'profile-bo-000000002', displayName: 'Bo'}
        harness.standIn.addAuthor(bo, 'bo_plays', {})
        harness.standIn.signInAs(bo)
        await harness.engine.refreshSignIn()
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(toasts()).toContain('Move canceled because the account changed.'))
        expect(testSync.state.leaving).toBe(0)
        expect(harness.standIn.calls).not.toContain('songs.makeLocal')
    })

    it('says why a song did not move once the Account was found to hold a newer version', async () => {
        harness = await startHarness()
        await onDevice(harness, 'song-1', 'Starfall Overture')
        await harness.engine.moveToAccount(['song-1'])
        const move = vi.spyOn(harness.engine, 'moveToDevice')
        const none = {kind: 'moved', songs: ['song-1'], done: [], waiting: [], refused: []} as const
        const said = [
            [{kind: 'choose-first', songs: ['song-1']}, '"Starfall Overture" changed on another device. Choose which version to keep first.'],
            [{...none, refused: [{id: 'song-1', refusal: {code: 'VERSION_NOT_READ', version: 2, tries: 1, until: 0}}]}, 'A newer version of the app saved "Starfall Overture"'],
            [none, '"Starfall Overture" changed before it could move. Try again.'],
        ] as const
        for (const [outcome, words] of said) {
            logger.clearToasts()
            move.mockResolvedValueOnce(outcome)
            menu('song-1', 'Starfall Overture')
            press()
            await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
            asyncPromptStore.answerConfirm(true)
            await vi.waitFor(() => expect(toasts().join('\n')).toContain(words))
        }
    })

    it('closes its menu when pressed, and takes no second press until the first has settled', async () => {
        harness = await startHarness()
        await onDevice(harness, 'song-1', 'Starfall Overture')
        await harness.engine.moveToAccount(['song-1'])
        const ask = vi.spyOn(harness.engine, 'askToDevice')
        rowKinds()[0].render(storable('song-1', 'Starfall Overture'))
        const toggle = () => target.querySelector<HTMLButtonElement>('.floating-dropdown > button')
        const row = () => [...target.querySelectorAll<HTMLButtonElement>('.floating-dropdown-children button')]
            .find(button => button.textContent?.trim() === 'Keep only on this device')
        await vi.waitFor(() => expect(row()).toBeDefined())
        // Set apart from the App's own rows by a line (FloatingDropdown's styles, by this class; the
        // line itself is seen in the pictures): the rows that carry it come together, between the
        // App's own rows, each of which goes on without it.
        expect(row()?.classList.contains('music-menu-row')).toBe(true)
        const kinds = [...(target.querySelector('.floating-dropdown-children')?.children ?? [])]
            .map(one => (one.classList.contains('music-menu-row') ? 'music' : 'app'))
        expect(kinds.join(' ')).toMatch(/^(app )+(music )+app( app)*$/)
        toggle()?.click()
        flushSync()
        expect(target.querySelector('.floating-dropdown-active')).not.toBeNull()
        row()?.click()
        flushSync()
        expect(target.querySelector('.floating-dropdown-active')).toBeNull()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        // Opened again and pressed again while the question is open: nothing more is asked.
        toggle()?.click()
        flushSync()
        expect(row()?.disabled).toBe(true)
        row()?.click()
        await settle()
        expect(ask).toHaveBeenCalledTimes(1)
        asyncPromptStore.answerConfirm(false)
        await vi.waitFor(() => expect(row()?.disabled).toBe(false))
    })

    it('is in no menu while signed out', async () => {
        harness = await startHarness({signedIn: false})
        menu('song-1', 'Starfall Overture')
        expect(markup().trim()).toBe('')
    })
})

describe('the filter by place, in the Songs panel search', () => {
    const songs = [storable('song-a', 'Above the Clouds'), storable('song-b', 'Basement Tapes')]

    function panel() {
        show(SongMenu, {songs, SongComponent: SheetVisualizerSongRow, componentProps: {current: null, onClick: () => {}}, baseType: 'composed'})
    }
    // Each row's name, without its mark's tooltip.
    const names = () => [...target.querySelectorAll('.song-row')].map(row =>
        row.querySelector('.song-name-text')?.textContent?.trim()
    )

    const filtersButton = () => target.querySelector<HTMLButtonElement>('.song-filters-button')
    /** The chips of the filter by place, in the Filters. */
    const chips = () => [...target.querySelectorAll<HTMLButtonElement>('.song-filters .chip')]
    const chip = (word: string) => chips().find(one => one.textContent?.trim() === word)
    const pressed = () => chips().map(one => one.getAttribute('aria-pressed'))

    it('shows those in my account, or those on this device, as chips in the Filters at the end of the search', async () => {
        switchOn(signedIn({songs: new Map([['song-a', UP_TO_DATE]])}))
        panel()
        await vi.waitFor(() => expect(filtersButton()).not.toBeNull(), {timeout: 10000})
        // In the search field (which always takes the row's free width); the Filters are closed to
        // begin with.
        expect(filtersButton()?.closest('.search')).not.toBeNull()
        expect(target.querySelector('.song-filters')).toBeNull()
        filtersButton()?.click()
        flushSync()
        // The group by place is a part of its own, which a signed-in person alone loads.
        await vi.waitFor(() => expect(target.querySelector('.song-filters')).not.toBeNull(), {timeout: 10000})
        // An icon and a word each; the chips are one group named by its heading, each saying whether
        // it is pressed. With none pressed every song shows: no chip stands for all of them.
        const group = target.querySelector('.song-filters')
        expect(group?.getAttribute('role')).toBe('group')
        expect(document.getElementById(group?.getAttribute('aria-labelledby') ?? '')?.textContent?.trim()).toBe('Saved in')
        expect(chips().map(one => one.textContent?.trim())).toEqual(['Account', 'Device'])
        expect(chip('Account')?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
        expect(pressed()).toEqual(['false', 'false'])
        expect(names()).toEqual(['Above the Clouds', 'Basement Tapes'])
        chip('Account')?.click()
        flushSync()
        expect(names()).toEqual(['Above the Clouds'])
        expect(pressed()).toEqual(['true', 'false'])
        // One place at a time: Device takes the place of Account.
        chip('Device')?.click()
        flushSync()
        expect(names()).toEqual(['Basement Tapes'])
        expect(pressed()).toEqual(['false', 'true'])
        // The filter follows a song as it moves.
        testSync.state = signedIn({songs: new Map([['song-a', UP_TO_DATE], ['song-b', WAITING]])})
        flushSync()
        expect(names()).toEqual([])
        // Pressed again, a chip lets its filter go.
        chip('Device')?.click()
        flushSync()
        expect(names()).toEqual(['Above the Clouds', 'Basement Tapes'])
        expect(pressed()).toEqual(['false', 'false'])
    })

    it('is not there signed out, and the panel looks as it does today, apart from the one line and the Filters', async () => {
        panel()
        await settle()
        const today = markup()
        expect(target.querySelector('.song-filters, .place-status, .song-filters-button')).toBeNull()

        switchOn(SIGNED_OUT_STATE)
        panel()
        // The Filters by Complexity and length are for every song, signed in or not (test/
        // songFilters.test.ts): taken out, the panel is as it was.
        await vi.waitFor(() => expect(filtersButton()).not.toBeNull(), {timeout: 10000})
        await settle()
        target.querySelector('.song-filters-at')?.remove()
        // Publishing and sharing are offered signed out inside each song's menu.
        const publishRows = () => [...target.querySelectorAll('.floating-dropdown-children button')]
            .filter(one => one.textContent?.includes('Publish to the Song Library'))
        const shareRows = () => [...target.querySelectorAll('.floating-dropdown-children button')]
            .filter(one => one.textContent?.trim() === 'Share')
        await vi.waitFor(() => expect(publishRows()).toHaveLength(songs.length))
        await vi.waitFor(() => expect(shareRows()).toHaveLength(songs.length))
        for (const row of [...publishRows(), ...shareRows()]) row.remove()
        // Apart from the space the field leaves before where they were.
        const spaced = (html: string) => html.replace(/\s+/g, ' ').replace(/>\s+</g, '> <')
            .replace(/"c\d+(?=[-"])/g, '"c#')
        expect(spaced(markup())).toBe(spaced(today))
        expect(target.querySelector('.search-grow')).toBeNull()

        songsStore.songs.push(...songs)
        panel()
        await vi.waitFor(() => expect(filtersButton()).not.toBeNull(), {timeout: 10000})
        await settle()
        // Their panel has no filter by place.
        filtersButton()?.click()
        flushSync()
        await settle()
        expect(target.querySelector('.song-filter-menu')).not.toBeNull()
        expect(target.querySelector('.song-filters')).toBeNull()
        filtersButton()?.click()
        flushSync()
        await vi.waitFor(() => expect(target.querySelector('.song-filter-menu')).toBeNull())
        const line = target.querySelector('.place-status')
        expect(line?.textContent).toContain('Songs are saved only on this device.')
        line?.remove()
        target.querySelector('.song-filters-at')?.remove()
        await vi.waitFor(() => expect(publishRows()).toHaveLength(songs.length))
        await vi.waitFor(() => expect(shareRows()).toHaveLength(songs.length))
        for (const row of [...publishRows(), ...shareRows()]) row.remove()
        expect(spaced(markup())).toBe(spaced(today))
    })

    it('the status line shows the first changed song\'s row, its folder opened', async () => {
        const scrolled = vi.fn()
        Element.prototype.scrollIntoView = scrolled
        // jsdom has no Web Animations, which the folder's slide uses: one that ends at once.
        Object.defineProperty(Element.prototype, 'animate', {
            configurable: true,
            value: () => {
                const animation: {onfinish: (() => void) | null, cancel: () => void, finished: Promise<void>, currentTime: number, effect: null} = {
                    onfinish: null,
                    cancel: () => {},
                    finished: Promise.resolve(),
                    currentTime: 0,
                    effect: null,
                }
                setTimeout(() => animation.onfinish?.(), 0)
                return animation
            },
        })
        switchOn(signedIn({songs: new Map([['song-b', CHANGED]]), changedElsewhere: ['song-b']}))
        show(SongMenu, {songs, SongComponent: SheetVisualizerSongRow, componentProps: {current: null, onClick: () => {}}})
        await settle()
        // No folder is open to begin with.
        expect(target.querySelectorAll('.song-row')).toHaveLength(0)
        target.querySelector<HTMLButtonElement>('button.place-status-changed')?.click()
        flushSync()
        await vi.waitFor(() => expect(scrolled).toHaveBeenCalled())
        expect(document.activeElement?.getAttribute('data-place-mark')).toBe('song-b')

        // The person closes the folder, and the line opens it again.
        const header = [...target.querySelectorAll<HTMLElement>('.folder-header-button')].find(button => button.getAttribute('aria-expanded') === 'true')
        header?.click()
        flushSync()
        await vi.waitFor(() => expect(target.querySelectorAll('.song-row')).toHaveLength(0))
        scrolled.mockClear()
        target.querySelector<HTMLButtonElement>('button.place-status-changed')?.click()
        flushSync()
        await vi.waitFor(() => expect(target.querySelectorAll('.song-row')).toHaveLength(2))
        await vi.waitFor(() => expect(scrolled).toHaveBeenCalled())
    })
})

describe('the icon of this device', () => {
    /** The shape an icon draws, which tells one icon from another. */
    const shapeOf = (icon: Element | null | undefined) => icon?.querySelector('path')?.getAttribute('d') ?? null
    function shapeOfIcon(icon: Component) {
        const host = document.createElement('div')
        const drawn = mount(icon, {target: host})
        flushSync()
        const shape = shapeOf(host.querySelector('svg'))
        unmount(drawn)
        return shape
    }

    it('is a screen on a desktop and a phone on a phone, the same on the rows, in the "⋯" menu and in the Filters', async () => {
        const screen = shapeOfIcon(IconDesktop)
        const phone = shapeOfIcon(IconMobileScreen)
        const cloud = shapeOfIcon(IconCloud)
        expect(new Set([screen, phone, cloud]).size).toBe(3)
        const songs = [storable('song-a', 'Above the Clouds'), storable('song-b', 'Basement Tapes')]
        switchOn(signedIn({songs: new Map([['song-a', UP_TO_DATE]])}))
        // As the App tells a phone from a desktop (GlobalConfigStore's IS_MOBILE).
        for (const [mobile, device] of [[false, screen], [true, phone]] as const) {
            globalConfigStore.setState({IS_MOBILE: mobile})
            // The mark of a song only on this device.
            rowKinds()[0].render(songs[1])
            await vi.waitFor(() => expect(marks()).toHaveLength(1))
            expect(marks()[0].dataset.place).toBe('on-device')
            expect(shapeOf(marks()[0])).toBe(device)
            // A song in the account: its mark the cloud, and its "⋯" keeps it only on this device.
            rowKinds()[0].render(songs[0])
            const keep = () => [...target.querySelectorAll('.floating-dropdown-children button')]
                .find(row => row.textContent?.trim() === 'Keep only on this device')
            await vi.waitFor(() => expect(keep()).toBeDefined())
            await vi.waitFor(() => expect(marks()).toHaveLength(1))
            expect(shapeOf(marks()[0])).toBe(cloud)
            expect(shapeOf(keep())).toBe(device)
            // The Filters' chips of the same two places.
            show(SongMenu, {songs, SongComponent: SheetVisualizerSongRow, componentProps: {current: null, onClick: () => {}}, baseType: 'composed'})
            await vi.waitFor(() => expect(target.querySelector('.song-filters-button')).not.toBeNull(), {timeout: 10000})
            target.querySelector<HTMLButtonElement>('.song-filters-button')?.click()
            flushSync()
            const chip = (word: string) => [...target.querySelectorAll('.song-filters .chip')].find(one => one.textContent?.trim() === word)
            await vi.waitFor(() => expect(chip('Device')).toBeDefined(), {timeout: 10000})
            expect(shapeOf(chip('Device'))).toBe(device)
            expect(shapeOf(chip('Account'))).toBe(cloud)
        }
    })
})

describe('the Composer\'s song info', () => {
    it('shows the same mark after the song\'s name, behind the switch', () => {
        const composer = readFileSync('src/lib/components/pages/Composer/Composer.svelte', 'utf8')
        const info = composer.slice(composer.indexOf("<div class={['song-info'"))
        const nameDiv = info.slice(0, info.indexOf('</div>'))
        expect(nameDiv).toMatch(/\{song\.name\}\{#if music\.on && music\.signedIn\}<PlaceMark\b/)
        expect(nameDiv).toContain('id={song.id}')
        expect(nameDiv).toContain('name={song.name}')
        expect(nameDiv).toContain('tooltipPosition="top"')
    })
})

describe('the Backup page', () => {
    it('says what a backup holds now, only while signed in', async () => {
        const load = () => import('../src/lib/components/music/BackupPlaceLine.svelte')
        show(MusicPart, {load, props: {}, signedIn: true})
        await settle()
        expect(text()).toBe('')
        switchOn(SIGNED_OUT_STATE)
        show(MusicPart, {load, props: {}, signedIn: true})
        await settle()
        expect(text()).toBe('')
        switchOn(signedIn())
        show(MusicPart, {load, props: {}, signedIn: true})
        // Waits for the line itself, which comes in behind a dynamic import.
        await vi.waitFor(() => expect(text()).toBe('When you back up songs, the file includes songs kept only on this device and songs in your account. The songs in your account stay available if this browser’s data is cleared.'))
        const page = readFileSync('src/routes/backup/+page.svelte', 'utf8')
        expect(page).toMatch(/\{#if music\.on && music\.signedIn\}[\s\S]*?<BackupPlaceLine\s*\/>/)
    })

    it('reminds at once with the switch off, and not a person whose songs are all in their account', async () => {
        const remind = vi.fn()
        remindToBackUp(remind, false)
        expect(remind).toHaveBeenCalledTimes(1)

        vi.spyOn(songService, 'getStorableSongs').mockResolvedValue([storable('song-1', 'A'), storable('song-2', 'B')])
        switchOn(signedIn({songs: new Map([['song-1', UP_TO_DATE], ['song-2', UP_TO_DATE]])}))
        music.settled = true
        remind.mockClear()
        remindToBackUp(remind, true)
        await settle()
        expect(remind).not.toHaveBeenCalled()

        // A song on its way to the account, or changed since it was saved there, or refused, or
        // changed on another device, has its only copy as it is on this device: the reminder stays.
        const notThereYet: SongMark[] = [WAITING, CHANGED, {status: 'refused', refusal: {code: 'ALLOWANCE_FULL'}}]
        for (const [index, mark] of notThereYet.entries()) {
            testSync.state = signedIn({songs: new Map([['song-1', UP_TO_DATE], ['song-2', mark]])})
            remindToBackUp(remind, true)
            await vi.waitFor(() => expect(remind).toHaveBeenCalledTimes(index + 1))
        }

        testSync.state = signedIn({songs: new Map([['song-1', UP_TO_DATE]])})
        remindToBackUp(remind, true)
        await vi.waitFor(() => expect(remind).toHaveBeenCalledTimes(4))

        testSync.state = SIGNED_OUT_STATE
        remindToBackUp(remind, true)
        await vi.waitFor(() => expect(remind).toHaveBeenCalledTimes(5))
    })
})

describe('a song added with no question', () => {
    /** Adds songs to the device as the library does, telling sync as it does (sync/hooks.ts). */
    async function add(h: Harness, ...names: string[]): Promise<string[]> {
        const ids: string[] = []
        for (const [index, name] of names.entries()) {
            const id = `song-new-${index}`
            await h.device.writeSong({...buildComposedSong().serialize(), id, name})
            syncHooks.songAdded(id)
            ids.push(id)
        }
        return ids
    }

    it('is said as before with the switch off, and with the place sync put it in while signed in', async () => {
        const said: string[] = []
        sayWithPlace('Cloned song: "A"', text => said.push(text), ['song-x'])
        expect(said).toEqual(['Cloned song: "A"'])

        harness = await startHarness()
        const stop = listenToLibrary(harness.engine)
        try {
            const [id] = await add(harness, 'Paper Boats')
            sayWithPlace('Cloned song: "A"', text => said.push(text), [id])
            await vi.waitFor(() => expect(said).toHaveLength(2))
            expect(said[1]).toBe('Cloned song: "A"\nSyncing to your account.')
            expect(testSync.state.songs.has(id)).toBe(true)
        } finally {
            stop()
        }
    })

    it('names where each song really went, even once the rule for the next song has changed', async () => {
        harness = await startHarness({before: standIn => standIn.setAllowed(1)})
        await harness.engine.syncNow()
        const stop = listenToLibrary(harness.engine)
        try {
            const [id] = await add(harness, 'Paper Boats')
            // The account is full now, so the next song would stay on the device; this one did not.
            await harness.engine.syncNow()
            expect(harness.engine.placeForNewSong(false).place).toBe('device')
            const said: string[] = []
            sayWithPlace('Added', text => said.push(text), [id])
            await vi.waitFor(() => expect(said).toEqual(['Added\nSyncing to your account.']))
        } finally {
            stop()
        }
    })

    it('says a mixed import truly, as the Allowance fills during it', async () => {
        harness = await startHarness({before: standIn => standIn.setAllowed(2)})
        await harness.engine.syncNow()
        const stop = listenToLibrary(harness.engine)
        try {
            const ids = await add(harness, 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven')
            const said: string[] = []
            sayWithPlace('Imported 7 songs', text => said.push(text), ids)
            await vi.waitFor(() => expect(said).toEqual(['Imported 7 songs\nSyncing to your account: 2. Only on this device: 5.']))
            expect([...testSync.state.songs.keys()].sort()).toEqual(['song-new-0', 'song-new-1'])
        } finally {
            stop()
        }
        expect(withPlaces('Imported 7 songs', [null, null])).toBe('Imported 7 songs')
        expect(withPlaces('Imported 2 songs', ['device', 'device'])).toBe('Imported 2 songs\nSaved only on this device.')
    })

    it('signed out, is said as before', async () => {
        harness = await startHarness({signedIn: false})
        const stop = listenToLibrary(harness.engine)
        try {
            const ids = await add(harness, 'Paper Boats')
            const said: string[] = []
            sayWithPlace('Added', text => said.push(text), ids)
            expect(said).toEqual(['Added'])
        } finally {
            stop()
        }
    })
})
