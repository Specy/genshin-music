import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// A song changed on another device (the interface study, 3.3; decision 0037 of specy-services):
// the choice between its two versions, in each of its states; the guard that every change to a
// marked song goes through first, at each place that changes one; the status line's link; and an
// editor that holds a song open, as the Composer and the VSRG Composer do, in its four cases. Each
// against the stand-in of the music App Service (test/musicHarness.svelte.ts), with another
// device of the same Account making the other version. With the switch off:
// versionChoiceSwitchOff.test.ts. The engine's side: syncEngine.test.ts.

const navigation = vi.hoisted(() => ({goto: vi.fn(async (_to: string) => {})}))
vi.mock('$app/navigation', () => ({goto: navigation.goto, afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {ANA, startHarness, testSync, type Harness} from './musicHarness.svelte'
import {editorProbe, sessionFor} from './editorProbe.svelte'
import {addressNaming} from '../src/lib/music/editorSession.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice, type DeviceLibrary} from '../src/lib/sync/device'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {indexedDbSyncMemory} from '../src/lib/sync/indexedDbMemory'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import {chooseVersion, summarize, versionChoice} from '../src/lib/music/versions.svelte'
import {report, reportDialog} from '../src/lib/music/report.svelte'
import {chooseSongs, moveList} from '../src/lib/music/moveSongs.svelte'
import {mustPickFirst} from '../src/lib/music/songGuard'
import {songTime} from '../src/lib/music/listen/time'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {asyncConfirm, asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import type {SerializedSong, SongStorable} from '../src/lib/core/Songs/Song.svelte'
import {Folder} from '../src/lib/core/Folder'
import VersionChoice from '../src/lib/components/music/VersionChoice.svelte'
import AsyncPrompt from '../src/lib/components/shell/AsyncPrompt.svelte'
import PlaceStatus from '../src/lib/components/music/PlaceStatus.svelte'
import PlaceMenuRow from '../src/lib/components/music/PlaceMenuRow.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import ComposerSongRow from '../src/lib/components/pages/Composer/ComposerSongRow.svelte'
import VsrgComposerSongRow from '../src/lib/components/pages/VsrgComposer/VsrgComposerSongRow.svelte'
import VsrgPlayerSongRow from '../src/lib/components/pages/VsrgPlayer/VsrgPlayerSongRow.svelte'
import SongFolder from '../src/lib/components/SongFolder.svelte'
import ErrorPage from '../src/routes/error/+page.svelte'
import {folderStore} from '../src/lib/stores/FoldersStore.svelte'
import {playerStore} from '../src/lib/stores/PlayerStore.svelte'
import {KeyboardProvider} from '../src/lib/providers/KeyboardProvider'
import {BROWSER_DIALOGS} from '../src/lib/music/noticeDialogs.svelte'
import {backgroundCounts} from '../src/lib/components/pages/VsrgComposer/chartChanges'
import {buildComposedSong} from './builders'
import {VsrgSong} from './imports'
import {pick, shownValue} from './appSelect'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount>[] = []
let harness: Harness | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted.push(mount(component, {target, props}))
    flushSync()
}

const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))
const words = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const dialog = () => target.querySelector<HTMLElement>('[role="dialog"]')
const cards = () => [...target.querySelectorAll('.version-card')].map(words)
// The answers: "Keep this" in each version's card, this device's and then the account's, and "Keep both" under them.
const answers = () => [...target.querySelectorAll<HTMLButtonElement>('.version-keep-device, .version-keep-held, .version-keep-both')]
const ANSWERS: Record<string, string> = {'Keep this device\'s': '.version-keep-device', 'Keep the account\'s': '.version-keep-held', 'Keep both': '.version-keep-both'}
const answer = (text: string) => {
    const button = target.querySelector<HTMLButtonElement>(ANSWERS[text] ?? '')
    if (button === null) throw new Error(`no answer ${text}`)
    button.click()
}
/** A button by its words, opening the row's "⋯" menu first when it is in it. */
const button = (text: string) => {
    const find = () => [...target.querySelectorAll<HTMLButtonElement>('button')].find(one => words(one) === text)
    if (find() === undefined) {
        target.querySelector<HTMLButtonElement>('.floating-dropdown > button')?.click()
        flushSync()
    }
    return find()
}
// The frame's close button, in its corner.
const close = () => target.querySelector<HTMLButtonElement>('.version-dialog .prompt-close')?.click()

const CLOCK: SyncClock = {now: () => Date.now(), after: () => () => {}}

function storable(id: string, name: string, type: SongStorable['type'] = 'composed'): SongStorable {
    return {id, folderId: null, name, type, _thisIsNotASerializedSong: null}
}

/** Another device of the same Account: an engine with songs and memory of its own. */
function otherDevice(h: Harness, tabs?: ReturnType<typeof inMemoryTabs>) {
    const device = inMemoryDevice()
    const engine = new SyncEngine({service: h.standIn.service, memory: inMemorySyncMemory(), device, lock: inTabLock(), clock: CLOCK, tabs: tabs?.channel()})
    return {device, engine}
}

async function change(device: DeviceLibrary, engine: SyncEngine, id: string, patch: Partial<SerializedSong>) {
    const song = await device.song(id)
    if (song === null) throw new Error(`no song ${id}`)
    await device.writeSong({...song, ...patch})
    await engine.songSaved(id)
}

/**
 * The song `id` in the Account, changed on the other device (`theirs`) and here (`ours`) since: it is
 * marked, the other device's version held beside this one's.
 */
async function marked(h: Harness, id = 'song-1', name = 'Starfall Overture', options: {theirs?: Partial<SerializedSong>, ours?: Partial<SerializedSong>, song?: SerializedSong} = {}) {
    await h.device.writeSong({...(options.song ?? buildComposedSong().serialize()), id, name, folderId: null})
    await h.engine.moveToAccount([id])
    const other = otherDevice(h)
    await other.engine.start()
    await other.engine.syncNow()
    await change(other.device, other.engine, id, options.theirs ?? {bpm: 300})
    await other.engine.syncNow()
    await change(h.device, h.engine, id, options.ours ?? {bpm: 90})
    await h.engine.syncNow()
    expect(testSync.state.changedElsewhere).toEqual([id])
    expect(mustPickFirst(id)).toBe(true)
    return other
}

const noop = () => {}

beforeEach(() => {
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    songsStore.songs.splice(0, songsStore.songs.length)
    navigation.goto.mockClear()
})

afterEach(() => {
    versionChoice.open?.close('closed')
    for (const one of mounted) unmount(one)
    mounted = []
    target.remove()
    harness?.stop()
    harness = null
    asyncPromptStore.clearAll()
    // clearAll answers each open question, and leaves it marked open: none is, after a test.
    for (const state of [asyncPromptStore.promptState, asyncPromptStore.confirmState, asyncPromptStore.selectState]) state.deferred = null
    vi.restoreAllMocks()
})

/** The choice, with the song's row whose mark opens it. */
async function openFromMark(id = 'song-1', name = 'Starfall Overture') {
    show(VersionChoice, {})
    show(PlayerSongRow, {data: storable(id, name), folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop}})
    await vi.waitFor(() => expect(target.querySelector('.place-mark-changed')).not.toBeNull())
    target.querySelector<HTMLButtonElement>('.place-mark-changed')?.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
}

describe('the choice between the two versions', () => {
    it('shows the song, and its two versions side by side, each with its time, length, notes, tracks and a Listen button', async () => {
        harness = await startHarness()
        await marked(harness)
        await openFromMark()
        const versions = await harness.engine.versions('song-1')
        if (versions === null) throw new Error('not marked')
        expect(dialog()?.getAttribute('aria-modal')).toBe('true')
        expect(words(document.getElementById(dialog()?.getAttribute('aria-labelledby') ?? ''))).toBe('"Starfall Overture" changed on another device.')
        expect(words(document.getElementById(dialog()?.getAttribute('aria-describedby') ?? ''))).toBe('Choose which version to keep.')
        const dates = new Intl.DateTimeFormat('en', {dateStyle: 'medium', timeStyle: 'short'})
        const details = (song: SerializedSong) => {
            const summary = summarize(song)
            if (summary === null) throw new Error('no summary')
            const many = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`
            return [songTime(summary.lengthS, 'en'), many(summary.notes, 'note'), many(summary.tracks, 'track')]
        }
        const {changedAt} = versions.device
        if (changedAt === null || versions.held.changedAt === null) throw new Error('no time')
        // The device's own time and the service's, each only shown.
        expect(cards()).toEqual([
            `On this device Changed: ${dates.format(changedAt)} ${details(versions.device.song).join(' ')} Listen Keep this`,
            `In your account Saved: ${dates.format(versions.held.changedAt)} ${details(versions.held.song).join(' ')} Listen Keep this`,
        ])
        // The length, notes and tracks, each a small pill of its own.
        expect([...target.querySelectorAll('.version-card')].map(card => [...card.querySelectorAll('.version-card-fact')].map(words))).toEqual([
            details(versions.device.song),
            details(versions.held.song),
        ])
        // The two differ in length: worked out on the device, from each version.
        expect(details(versions.device.song)[0]).not.toBe(details(versions.held.song)[0])
        // "Keep this" in each card, and "Keep both", the safe answer, in the accent colour, its explanation beside it.
        expect(answers().map(words)).toEqual(['Keep this', 'Keep this', 'Keep both'])
        expect(answers()[2].style.backgroundColor).toBe('var(--accent)')
        expect(words(dialog()?.querySelector('.prompt-footer'))).toBe('Save this device\'s version as a separate song, only on this device.')
        expect(dialog()?.contains(document.activeElement)).toBe(true)
    })

    it('keep this device\'s: it replaces the Account\'s, and is said', async () => {
        harness = await startHarness()
        await marked(harness)
        await openFromMark()
        answer('Keep this device\'s')
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect(toasts()).toContain('Kept this device\'s version of "Starfall Overture".')
        await harness.engine.syncNow()
        expect(harness.standIn.song('song-1')?.song?.bpm).toBe(90)
        expect(mustPickFirst('song-1')).toBe(false)
    })

    it('keep the account\'s: this device takes it, and it is said', async () => {
        harness = await startHarness()
        await marked(harness)
        await openFromMark()
        answer('Keep the account\'s')
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect(toasts()).toContain('Kept your account\'s version of "Starfall Overture".')
        expect((await harness.device.song('song-1'))?.bpm).toBe(300)
    })

    it('keep both: this device\'s becomes a separate song, only on this device, named as the study has it', async () => {
        harness = await startHarness()
        await marked(harness)
        await openFromMark()
        answer('Keep both')
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect(toasts()).toContain('Kept both versions. "Starfall Overture" is in your account. "Starfall Overture (this device)" is only on this device.')
        const copy = [...harness.device.songsById.values()].find(song => song.id !== 'song-1')
        expect(copy).toMatchObject({name: 'Starfall Overture (this device)', bpm: 90})
        expect(testSync.state.songs.has(copy?.id ?? '')).toBe(false)
    })

    it('names each version where the two are named apart, and says when one changed while it was open', async () => {
        harness = await startHarness()
        const other = await marked(harness)
        await openFromMark()
        expect(target.querySelector('.version-card-name')).toBeNull()
        expect(target.querySelector('.version-changed')).toBeNull()
        await change(other.device, other.engine, 'song-1', {name: 'Starfall Overture, longer'})
        await other.engine.syncNow()
        await harness.engine.syncNow()
        await vi.waitFor(() => expect(words(target.querySelector('.version-changed'))).toBe('A version changed while you were deciding. Review both versions and choose again.'))
        expect([...target.querySelectorAll('.version-card-name')].map(words)).toEqual(['Starfall Overture', 'Starfall Overture, longer'])
        // The pick is for the versions shown now.
        answer('Keep the account\'s')
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect((await harness.device.song('song-1'))?.name).toBe('Starfall Overture, longer')
    })

    it('picks nothing for versions that changed under the pick, and shows them again', async () => {
        harness = await startHarness()
        await marked(harness)
        await openFromMark()
        // An edit here that the choice has not read yet when the pick is made.
        const versions = harness.engine.versions.bind(harness.engine)
        vi.spyOn(harness.engine, 'versions').mockImplementation(async id => versions(id))
        const resolve = harness.engine.resolveConflict.bind(harness.engine)
        vi.spyOn(harness.engine, 'resolveConflict').mockImplementationOnce(async (...args) => {
            await harness?.memory.changeSong('song-1', stored => stored && {...stored, edit: stored.edit + 1})
            return resolve(...args)
        })
        answer('Keep the account\'s')
        await vi.waitFor(() => expect(target.querySelector('.version-changed')).not.toBeNull())
        expect(dialog()).not.toBeNull()
        expect((await harness.device.song('song-1'))?.bpm).toBe(90)
        answer('Keep the account\'s')
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect((await harness.device.song('song-1'))?.bpm).toBe(300)
    })

    it('picks nothing over a song an older build in another tab wrote meanwhile, and shows it', async () => {
        harness = await startHarness()
        await marked(harness)
        await openFromMark()
        const song = await harness.device.song('song-1')
        if (song === null) throw new Error('no song')
        // Sync hears nothing of it.
        await harness.device.writeSong({...song, bpm: 77})
        answer('Keep the account\'s')
        await vi.waitFor(() => expect(target.querySelector('.version-changed')).not.toBeNull())
        expect((await harness.device.song('song-1'))?.bpm).toBe(77)
        answer('Keep the account\'s')
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect((await harness.device.song('song-1'))?.bpm).toBe(300)
    })

    it('goes away, saying so, when the versions were picked in another tab meanwhile', async () => {
        const tabs = inMemoryTabs()
        harness = await startHarness({tabs: tabs.channel()})
        await marked(harness)
        await openFromMark()
        const tab = harness.anotherTab(tabs.channel())
        await tab.start()
        await tab.resolveConflict('song-1', 'device', name => `${name} (this device)`)
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect(toasts()).toContain('"Starfall Overture" no longer has two versions.')
    })

    it('closes on Escape only while it is the topmost dialog, and gives the focus back', async () => {
        harness = await startHarness()
        await marked(harness)
        show(AsyncPrompt, {})
        await openFromMark()
        const mark = target.querySelector('.place-mark-changed')
        const question = asyncConfirm('Something else?')
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
        expect(await question).toBeNull()
        expect(dialog()).not.toBeNull()
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect(mustPickFirst('song-1')).toBe(true)
        // The mark opened it as a button; focus is back on it, or nowhere, never lost in the page.
        expect(document.activeElement === mark || document.activeElement === document.body).toBe(true)
    })

    it('a chart shows no Listen button, and a time the device does not know is said so', async () => {
        harness = await startHarness()
        const chart = new VsrgSong('Moonlit Chart')
        chart.addTrack()
        await marked(harness, 'chart-1', 'Moonlit Chart', {song: {...chart.serialize(), id: null}, theirs: {bpm: 150}, ours: {bpm: 140}})
        await harness.memory.changeSong('chart-1', stored => stored && {...stored, editedAt: 0})
        show(VersionChoice, {})
        show(VsrgPlayerSongRow, {data: storable('chart-1', 'Moonlit Chart', 'vsrg'), folders: [], currentSongId: null, functions: {onSongSelect: noop, setMenuVisible: noop}})
        await vi.waitFor(() => expect(target.querySelector('.place-mark-changed')).not.toBeNull())
        target.querySelector<HTMLButtonElement>('.place-mark-changed')?.click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        expect(target.querySelectorAll('.version-listen')).toHaveLength(0)
        expect(cards()[0]).toContain('Change date unknown')
        expect(cards()[1]).toContain('Saved: ')
    })
})

describe('the guard before any change to a marked song', () => {
    /** Each kind of row that changes a song, with what its changes call. */
    function rows() {
        const calls = {renameSong: vi.fn(), removeSong: vi.fn(), onClick: vi.fn()}
        const folders = [new Folder('Festival')]
        folders[0].id = 'folder-1'
        return {
            calls,
            kinds: [
                {name: 'PlayerSongRow', type: 'composed' as const, render: (song: SongStorable) => show(PlayerSongRow, {data: song, folders, currentSongId: null, functions: {removeSong: calls.removeSong, renameSong: calls.renameSong, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop}})},
                {name: 'ComposerSongRow', type: 'composed' as const, render: (song: SongStorable) => show(ComposerSongRow, {data: song, folders, currentSongId: null, functions: {removeSong: calls.removeSong, renameSong: calls.renameSong, toggleMenu: noop, loadSong: noop, downloadSong: noop, exportSongAudio: noop}})},
                {name: 'VsrgComposerSongRow', type: 'vsrg' as const, render: (song: SongStorable) => show(VsrgComposerSongRow, {data: song, folders, currentSongId: null, functions: {onClick: calls.onClick, toggleMenu: noop}})},
                {name: 'VsrgPlayerSongRow', type: 'vsrg' as const, render: (song: SongStorable) => show(VsrgPlayerSongRow, {data: song, folders, currentSongId: null, functions: {onSongSelect: noop, setMenuVisible: noop}})},
            ],
        }
    }

    for (const index of [0, 1, 2, 3]) {
        it(`${rows().kinds[index].name}: renaming, moving to a folder and deleting wait for the pick`, async () => {
            harness = await startHarness()
            await marked(harness)
            const {calls, kinds} = rows()
            const kind = kinds[index]
            const renamed = vi.spyOn(songsStore, 'renameSong').mockResolvedValue(undefined)
            const removed = vi.spyOn(songsStore, 'removeAsked').mockResolvedValue(true)
            const foldered = vi.spyOn(songsStore, 'addSongToFolder').mockResolvedValue(undefined)
            vi.spyOn(songService, 'getOneSerializedFromStorable').mockResolvedValue({...buildComposedSong().serialize(), id: 'song-1', folderId: null})
            show(VersionChoice, {})
            show(AsyncPrompt, {})
            kind.render(storable('song-1', 'Starfall Overture', kind.type))
            await vi.waitFor(() => expect(target.querySelector('.place-mark-changed')).not.toBeNull())

            // Rename: the choice first; closed, no rename begins (looked at once the next choice is open).
            button('Rename')?.click()
            await vi.waitFor(() => expect(dialog()).not.toBeNull())
            expect(target.querySelector('.song-rename')).toBeNull()
            close()
            await vi.waitFor(() => expect(dialog()).toBeNull())

            // A folder: the choice first; closed, the song stays where it is, and the menu says so.
            const select = target.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Folder"]')
            if (select === null) throw new Error('no folder select')
            const shownBefore = shownValue(select)
            pick(select, 'folder-1')
            await vi.waitFor(() => expect(dialog()).not.toBeNull())
            expect(target.querySelector('.song-rename')).toBeNull()
            close()
            await vi.waitFor(() => expect(dialog()).toBeNull())
            expect(shownValue(select)).toBe(shownBefore)
            expect(foldered).not.toHaveBeenCalled()

            // Delete: the choice first; closed, nothing is deleted or asked.
            button('Delete')?.click()
            await vi.waitFor(() => expect(dialog()).not.toBeNull())
            close()
            await vi.waitFor(() => expect(dialog()).toBeNull())

            // Picked: the rename the person asked for goes on.
            button('Rename')?.click()
            await vi.waitFor(() => expect(dialog()).not.toBeNull())
            expect(calls.removeSong).not.toHaveBeenCalled()
            expect(removed).not.toHaveBeenCalled()
            expect(asyncPromptStore.confirmState.deferred).toBeNull()
            answer('Keep this device\'s')
            await vi.waitFor(() => expect(target.querySelector('.song-rename')).not.toBeNull())
            expect(mustPickFirst('song-1')).toBe(false)
            // Not marked any more: the next change goes on at once.
            button('Save')?.click()
            flushSync()
            if (index < 2) expect(calls.renameSong).toHaveBeenCalledWith('Starfall Overture', 'song-1')
            else expect(renamed).toHaveBeenCalledWith('song-1', 'Starfall Overture')
            button('Delete')?.click()
            // Deleted as the person is asked about it (songsStore.removeAsked): the page's own
            // question for the Player's and the Composer's rows, the row's for the charts'.
            if (index < 2) expect(calls.removeSong).toHaveBeenCalledWith('Starfall Overture', 'song-1')
            else await vi.waitFor(() => expect(removed).toHaveBeenCalledWith('song-1', 'Starfall Overture', expect.any(Function)))
        })
    }

    it('PlayerSongRow: "Edit song" opens the Composer on it only once the person picked', async () => {
        harness = await startHarness()
        await marked(harness)
        show(VersionChoice, {})
        rows().kinds[0].render(storable('song-1', 'Starfall Overture'))
        await vi.waitFor(() => expect(target.querySelector('.place-mark-changed')).not.toBeNull())
        const link = target.querySelector<HTMLAnchorElement>('a[href="/composer?songId=song-1"]')
        if (link === null) throw new Error('no link')
        const click = new MouseEvent('click', {bubbles: true, cancelable: true})
        link.dispatchEvent(click)
        expect(click.defaultPrevented).toBe(true)
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        answer('Keep the account\'s')
        await vi.waitFor(() => expect(navigation.goto).toHaveBeenCalledWith('/composer?songId=song-1'))
    })

    it('VsrgComposerSongRow: opening the chart to edit it waits for the pick', async () => {
        harness = await startHarness()
        await marked(harness)
        const {calls, kinds} = rows()
        vi.spyOn(songService, 'fromStorableSong').mockResolvedValue(new VsrgSong('Starfall Overture'))
        show(VersionChoice, {})
        kinds[2].render(storable('song-1', 'Starfall Overture', 'vsrg'))
        await vi.waitFor(() => expect(target.querySelector('.place-mark-changed')).not.toBeNull())
        target.querySelector<HTMLElement>('.song-name')?.click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        expect(calls.onClick).not.toHaveBeenCalled()
        answer('Keep both')
        await vi.waitFor(() => expect(calls.onClick).toHaveBeenCalledTimes(1))
    })

    it('moving it to this device waits for the pick, then asks as it always does', async () => {
        harness = await startHarness()
        await marked(harness)
        show(VersionChoice, {})
        show(PlaceMenuRow, {id: 'song-1', name: 'Starfall Overture'})
        const ask = vi.spyOn(harness.engine, 'askToDevice')
        button('Keep only on this device')?.click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        expect(ask).not.toHaveBeenCalled()
        answer('Keep this device\'s')
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe('Keep "Starfall Overture" only on this device?\n\nThis removes it from your account and stops sync. Other devices with a copy keep it, only on that device.')
    })

    it('the status line\'s link opens the choice of the first such song', async () => {
        harness = await startHarness()
        await marked(harness)
        songsStore.songs.push(storable('song-1', 'Starfall Overture'))
        const reveal = vi.fn()
        show(VersionChoice, {})
        show(PlaceStatus, {shows: () => true, reveal})
        await vi.waitFor(() => expect(target.querySelector('.place-status-changed')).not.toBeNull())
        expect(words(target.querySelector('.place-status-changed'))).toBe('Songs changed on another device: 1')
        target.querySelector<HTMLButtonElement>('.place-status-changed')?.click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        expect(reveal).toHaveBeenCalledWith('song-1')
        expect(words(document.getElementById(dialog()?.getAttribute('aria-labelledby') ?? ''))).toBe('"Starfall Overture" changed on another device.')
    })

    it('a song not marked is changed at once, as before, and plays as it is while marked', async () => {
        harness = await startHarness()
        await harness.device.writeSong({...buildComposedSong().serialize(), id: 'song-2', name: 'Moonlit Path', folderId: null})
        const {calls, kinds} = rows()
        show(VersionChoice, {})
        kinds[0].render(storable('song-2', 'Moonlit Path'))
        button('Rename')?.click()
        flushSync()
        expect(target.querySelector('.song-rename')).not.toBeNull()
        button('Delete')?.click()
        expect(calls.removeSong).toHaveBeenCalledWith('Moonlit Path', 'song-2')
        expect(dialog()).toBeNull()
    })

    it('a marked song plays as it is on this device, asking nothing', async () => {
        harness = await startHarness()
        await marked(harness)
        const play = vi.spyOn(playerStore, 'play').mockImplementation(() => {})
        vi.spyOn(songService, 'fromStorableSong').mockResolvedValue(buildComposedSong())
        show(VersionChoice, {})
        rows().kinds[0].render(storable('song-1', 'Starfall Overture'))
        await vi.waitFor(() => expect(target.querySelector('.place-mark-changed')).not.toBeNull())
        target.querySelector<HTMLElement>('.song-name')?.click()
        await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
        expect(dialog()).toBeNull()
    })
})

describe('an editor that holds a song open, as the Composer does', () => {
    async function inAccount(h: Harness, id = 'song-1', name = 'Starfall Overture') {
        await h.device.writeSong({...buildComposedSong().serialize(), id, name, folderId: null})
        await h.engine.moveToAccount([id])
        const other = otherDevice(h)
        await other.engine.start()
        await other.engine.syncNow()
        return other
    }

    it('saves through sync, from the version it opened, and marks what it saved', async () => {
        harness = await startHarness()
        await inAccount(harness)
        const fallback = vi.fn(async () => {})
        const editor = editorProbe(fallback)
        try {
            await editor.open('song-1')
            editor.edit(111)
            expect(editor.session.opened?.id).toBe('song-1')
            expect(await editor.save()).toBe('sync')
            expect(fallback).not.toHaveBeenCalled()
            expect((await harness.device.song('song-1'))?.bpm).toBe(111)
            expect(editor.probe.song?.history?.isDirty).toBe(false)
            expect(testSync.state.songs.get('song-1')?.status).toBe('waiting')
            expect(toasts()).toEqual([])
        } finally {
            editor.stop()
        }
    })

    it('an edit made while the save is under way stays unsaved', async () => {
        harness = await startHarness()
        await inAccount(harness)
        const editor = editorProbe(async () => {})
        try {
            await editor.open('song-1')
            editor.edit(111)
            // The save waits at its write; an edit is made meanwhile.
            const write = harness.device.writeSong.bind(harness.device)
            let reached = false
            let open = () => {}
            const held = new Promise<void>(resolve => { open = resolve })
            harness.device.writeSong = async song => {
                if (song.bpm === 111 && !reached) {
                    reached = true
                    await held
                }
                return write(song)
            }
            const saving = editor.save()
            await vi.waitFor(() => expect(reached).toBe(true))
            editor.edit(112)
            open()
            expect(await saving).toBe('sync')
            expect((await harness.device.song('song-1'))?.bpm).toBe(111)
            // What was saved is marked: the later edit is still to be saved.
            expect(editor.probe.song?.history?.isDirty).toBe(true)
            await editor.save()
            expect((await harness.device.song('song-1'))?.bpm).toBe(112)
            expect(editor.probe.song?.history?.isDirty).toBe(false)
        } finally {
            editor.stop()
        }
    })

    it('two saves asked at once take turns: the second writes the newest edit over the first, never as a separate song', async () => {
        harness = await startHarness()
        await inAccount(harness)
        const editor = editorProbe(async () => {})
        try {
            await editor.open('song-1')
            editor.edit(111)
            const write = harness.device.writeSong.bind(harness.device)
            let reached = false
            let open = () => {}
            const held = new Promise<void>(resolve => { open = resolve })
            harness.device.writeSong = async song => {
                if (song.bpm === 111 && !reached) {
                    reached = true
                    await held
                }
                return write(song)
            }
            const first = editor.save()
            await vi.waitFor(() => expect(reached).toBe(true))
            editor.edit(112)
            const second = editor.save()
            editor.edit(113)
            open()
            expect(await first).toBe('sync')
            expect(await second).toBe('sync')
            expect((await harness.device.song('song-1'))?.bpm).toBe(113)
            expect(editor.probe.song?.id).toBe('song-1')
            expect(editor.probe.song?.history?.isDirty).toBe(false)
            expect(toasts()).toEqual([])
        } finally {
            editor.stop()
        }
    })

    it('a version taken while it held unsaved work: the save is kept as this device\'s, and the person picks', async () => {
        harness = await startHarness()
        const other = await inAccount(harness)
        const editor = editorProbe(async () => {})
        try {
            await editor.open('song-1')
            editor.edit(111)
            await change(other.device, other.engine, 'song-1', {bpm: 233})
            await other.engine.syncNow()
            await harness.engine.syncNow()
            // Taken, since nothing was saved here; the editor, with unsaved work, keeps it.
            expect((await harness.device.song('song-1'))?.bpm).toBe(233)
            expect(editor.probe.song?.bpm).toBe(111)
            expect(await editor.save()).toBe('sync')
            expect(toasts()).toContain('"Starfall Overture" changed on another device while you were editing. Your edits are saved here. Choose which version to keep.')
            expect((await harness.device.song('song-1'))?.bpm).toBe(111)
            expect((await harness.engine.heldVersion('song-1'))?.bpm).toBe(233)
            expect(mustPickFirst('song-1')).toBe(true)
            expect(harness.standIn.song('song-1')?.song?.bpm).toBe(233)
        } finally {
            editor.stop()
        }
    })

    it('written in another tab meanwhile: the save goes to a separate song, which the editor holds from then on, and it is said', async () => {
        harness = await startHarness()
        await inAccount(harness)
        const editor = editorProbe(async () => {})
        try {
            await editor.open('song-1')
            editor.edit(111)
            const tab = harness.anotherTab(inMemoryTabs().channel())
            const there = await tab.openSong('song-1')
            if (there === null) throw new Error('no song')
            await tab.saveEdited({...there.song, bpm: 122}, there.opened, name => `${name} (this device)`)
            expect(await editor.save()).toBe('sync')
            expect((await harness.device.song('song-1'))?.bpm).toBe(122)
            const copy = editor.probe.song
            expect(copy?.id).not.toBe('song-1')
            expect(copy?.name).toBe('Starfall Overture (this device)')
            expect((await harness.device.song(copy?.id ?? ''))?.bpm).toBe(111)
            expect(toasts()).toContain('"Starfall Overture" changed while you were editing. Your edits are now open as a separate song on this device, "Starfall Overture (this device)".')
            expect(mustPickFirst('song-1')).toBe(false)
            // The page's address names the copy from then on.
            expect(editor.probe.moves).toEqual([['song-1', copy?.id]])
        } finally {
            editor.stop()
        }
    })

    describe('once a newer build of the App took this tab\'s memory of sync over', () => {
        /** Opens the database `name` as a later build would, at a later version. */
        function openLater(name: string, version: number) {
            return new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open(name, version)
                request.onupgradeneeded = () => request.result.createObjectStore('later')
                request.onsuccess = () => resolve(request.result)
                request.onerror = () => reject(request.error)
            })
        }

        it('the editor\'s unsaved work is saved as a new song only on this device, which it goes on with, and said; the next save goes into it', async () => {
            const name = `sync-memory-${Math.random()}`
            const tabs = inMemoryTabs()
            harness = await startHarness({memory: indexedDbSyncMemory(name), tabs: tabs.channel()})
            await inAccount(harness)
            const heard = vi.fn()
            tabs.channel().listen(heard)
            const editor = editorProbe(async () => {})
            let later: IDBDatabase | null = null
            try {
                await editor.open('song-1')
                const before = await harness.device.song('song-1')
                const songs = (await harness.device.songs()).length
                editor.edit(111)
                later = await openLater(name, 4)
                expect(await editor.save()).toBe('sync')
                const copy = editor.probe.song?.id ?? ''
                expect(copy).not.toBe('song-1')
                expect(editor.probe.song?.name).toBe('Starfall Overture (this device)')
                expect(editor.probe.song?.history?.isDirty).toBe(false)
                expect(editor.session.opened?.id).toBe(copy)
                expect(await harness.device.song(copy)).toMatchObject({name: 'Starfall Overture (this device)', bpm: 111})
                // Nothing else on the device changed.
                expect(await harness.device.song('song-1')).toEqual(before)
                expect((await harness.device.songs()).length).toBe(songs + 1)
                // The page's address names the new song from then on; the other tabs heard of it.
                expect(editor.probe.moves).toEqual([['song-1', copy]])
                expect(heard).toHaveBeenCalled()
                expect(toasts()).toEqual(['A newer version of the app is open in another tab. Your edits are now open as a separate song on this device, "Starfall Overture (this device)". Reload this tab to update.'])
                // The next save goes into that same song, not into a third.
                editor.edit(112)
                expect(await editor.save()).toBe('sync')
                expect(editor.probe.song?.id).toBe(copy)
                expect(await harness.device.song(copy)).toMatchObject({name: 'Starfall Overture (this device)', bpm: 112})
                expect((await harness.device.songs()).length).toBe(songs + 1)
                expect(await harness.device.song('song-1')).toEqual(before)
                expect(editor.probe.moves).toEqual([['song-1', copy]])
                expect(editor.probe.song?.history?.isDirty).toBe(false)
            } finally {
                editor.stop()
                later?.close()
            }
        })

        it('a song it opened that the Song Library published is saved apart as a copy: the next save does not put back what the original was published as', async () => {
            const name = `sync-memory-${Math.random()}`
            harness = await startHarness({memory: indexedDbSyncMemory(name)})
            await inAccount(harness)
            const published = {publishedAs: {id: 'published-song-0001'}, downloadedFrom: {id: 'published-song-0002', version: 3}}
            const stored = await harness.device.song('song-1')
            if (stored === null) throw new Error('no song')
            await harness.device.writeSong({...stored, library: published})
            const editor = editorProbe(async () => {})
            let later: IDBDatabase | null = null
            try {
                await editor.open('song-1')
                editor.edit(111)
                later = await openLater(name, 4)
                expect(await editor.save()).toBe('sync')
                const copy = editor.probe.song?.id ?? ''
                expect(editor.probe.song?.library).toEqual({downloadedFrom: published.downloadedFrom})
                editor.edit(112)
                expect(await editor.save()).toBe('sync')
                expect((await harness.device.song(copy))?.library).toEqual({downloadedFrom: published.downloadedFrom})
                expect((await harness.device.song('song-1'))?.library).toEqual(published)
            } finally {
                editor.stop()
                later?.close()
            }
        })
    })

    it('goes on with the copy as it was saved: what the original was published as is not put back by the next save', async () => {
        harness = await startHarness()
        await inAccount(harness)
        const published = {publishedAs: {id: 'published-song-0001'}, downloadedFrom: {id: 'published-song-0002', version: 3}}
        const stored = await harness.device.song('song-1')
        if (stored === null) throw new Error('no song')
        await harness.device.writeSong({...stored, library: published})
        const editor = editorProbe(async () => {})
        try {
            await editor.open('song-1')
            expect(editor.probe.song?.library).toEqual(published)
            editor.edit(111)
            const tab = harness.anotherTab(inMemoryTabs().channel())
            const there = await tab.openSong('song-1')
            if (there === null) throw new Error('no song')
            await tab.saveEdited({...there.song, bpm: 122}, there.opened, name => `${name} (this device)`)
            expect(await editor.save()).toBe('sync')
            const copy = editor.probe.song?.id ?? ''
            expect(copy).not.toBe('song-1')
            expect(editor.probe.song?.library).toEqual({downloadedFrom: published.downloadedFrom})
            editor.edit(112)
            expect(await editor.save()).toBe('sync')
            expect((await harness.device.song(copy))?.library).toEqual({downloadedFrom: published.downloadedFrom})
            expect((await harness.device.song('song-1'))?.library).toEqual(published)
        } finally {
            editor.stop()
        }
    })

    it('the Composer\'s address follows the song it goes on with, and only an address that named the song it left', () => {
        const address = new URL('http://localhost/composer?songId=song-1&showMidi=')
        expect(addressNaming(address, 'song-1', 'copy-1')?.searchParams.get('songId')).toBe('copy-1')
        expect(addressNaming(address, 'song-1', 'copy-1')?.searchParams.has('showMidi')).toBe(true)
        expect(addressNaming(address, 'song-2', 'copy-1')).toBeNull()
        expect(addressNaming(new URL('http://localhost/composer'), 'song-1', 'copy-1')).toBeNull()
    })

    it('with no unsaved change, a newer version is opened in its place, and said', async () => {
        harness = await startHarness()
        const other = await inAccount(harness)
        const editor = editorProbe(async () => {})
        try {
            await editor.open('song-1')
            await change(other.device, other.engine, 'song-1', {bpm: 233, name: 'From the other device'})
            await other.engine.syncNow()
            await harness.engine.syncNow()
            await vi.waitFor(() => expect(editor.probe.song?.bpm).toBe(233))
            expect(editor.probe.reloads).toBe(1)
            expect(toasts()).toContain('"From the other device" changed in another tab or on another device. The newer version is now open.')
            // Opened at the new version: its next save is an edit as any other.
            editor.edit(111)
            await editor.save()
            expect(mustPickFirst('song-1')).toBe(false)
        } finally {
            editor.stop()
        }
    })

    it('a song deleted on another device while it was open is kept as a song only on this device by the next save, which says so', async () => {
        harness = await startHarness()
        const other = await inAccount(harness)
        const editor = editorProbe(async () => {})
        try {
            await editor.open('song-1')
            editor.edit(111)
            await other.device.removeSong('song-1')
            await other.engine.songRemoved('song-1')
            await other.engine.syncNow()
            await harness.engine.syncNow()
            expect(await harness.device.song('song-1')).toBeNull()
            expect(await editor.save()).toBe('sync')
            expect(toasts()).toContain('"Starfall Overture" was deleted from your account on another device. Your version is now open as a song only on this device.')
            const kept = editor.probe.song?.id ?? ''
            expect(await harness.device.song(kept)).toMatchObject({name: 'Starfall Overture', bpm: 111})
            expect(testSync.state.songs.has(kept)).toBe(false)
        } finally {
            editor.stop()
        }
    })

    it('after a sign-out took the song off the device, the save is kept as a new song only on this device, and said', async () => {
        harness = await startHarness()
        await inAccount(harness)
        const editor = editorProbe(async () => {})
        try {
            await editor.open('song-1')
            editor.edit(111)
            expect(await harness.engine.signOut()).toEqual({kind: 'signed-out', kept: []})
            expect(await harness.device.song('song-1')).toBeNull()
            expect(await editor.save()).toBe('sync')
            expect(toasts()).toContain('"Starfall Overture" is no longer on this device. Your version is now open as a new song only on this device.')
            expect((await harness.device.song(editor.probe.song?.id ?? ''))?.bpm).toBe(111)
        } finally {
            editor.stop()
        }
    })

    it('a song opened before sync could say its version is given the one the device holds when it holds that very song', async () => {
        harness = await startHarness()
        const other = await inAccount(harness)
        const editor = editorProbe(async () => {})
        try {
            const read = await harness.device.song('song-1')
            if (read === null) throw new Error('no song')
            editor.showRead(read)
            // The next word from sync gives it the version the device holds, asking nothing.
            await harness.engine.syncNow()
            await vi.waitFor(() => expect(editor.session.opened?.id).toBe('song-1'))
            expect(editor.session.opened?.content).toBe((await harness.memory.writes('song-1'))?.content ?? null)
            // And it is followed from there: with unsaved work, a version taken since is kept apart.
            editor.edit(111)
            await change(other.device, other.engine, 'song-1', {bpm: 233})
            await other.engine.syncNow()
            await harness.engine.syncNow()
            await editor.save()
            expect(mustPickFirst('song-1')).toBe(true)
        } finally {
            editor.stop()
        }
    })

    it('a save made before its version is found waits for it, and never goes round it', async () => {
        harness = await startHarness()
        const other = await inAccount(harness)
        const fallback = vi.fn(async () => {})
        const editor = editorProbe(fallback)
        try {
            const read = await harness.device.song('song-1')
            if (read === null) throw new Error('no song')
            // Opened with no version, and a version from the Account taken before sync said one.
            editor.showRead(read)
            await change(other.device, other.engine, 'song-1', {bpm: 233})
            await other.engine.syncNow()
            await harness.engine.syncNow()
            editor.edit(111)
            expect(await editor.save()).toBe('sync')
            expect(fallback).not.toHaveBeenCalled()
            // What the editor read is not what the device holds: the save is kept apart from it.
            expect((await harness.engine.heldVersion('song-1'))?.bpm).toBe(233)
            expect((await harness.device.song('song-1'))?.bpm).toBe(111)
            expect(mustPickFirst('song-1')).toBe(true)
        } finally {
            editor.stop()
        }
    })

    it('a save waits while sync has not said who is signed in', async () => {
        harness = await startHarness()
        await inAccount(harness)
        const fallback = vi.fn(async () => {})
        const editor = editorProbe(fallback)
        try {
            await editor.open('song-1')
            editor.edit(111)
            music.sessionRead = false
            let done = false
            const saving = editor.save().finally(() => { done = true })
            // Sync says once more who is signed in: the save goes on through it.
            await harness.engine.nudge()
            await vi.waitFor(() => expect(done).toBe(true))
            expect(await saving).toBe('sync')
            expect(fallback).not.toHaveBeenCalled()
        } finally {
            editor.stop()
        }
    })
})

describe('the VSRG Composer counts as an edit only what changes the chart', () => {
    const shape = {audioSongId: 'tune', duration: 4000}

    it('with the switch on, loading a chart\'s background song is no edit, unless it changes the chart', () => {
        expect(backgroundCounts(shape, shape, true, true)).toBe(false)
        expect(backgroundCounts(shape, {...shape, duration: 5000}, true, true)).toBe(true)
        expect(backgroundCounts(shape, {...shape, audioSongId: null}, true, true)).toBe(true)
        // Setting one is an edit.
        expect(backgroundCounts(shape, shape, false, true)).toBe(true)
    })

    it('with the switch off, or nobody signed in, it counts as it always did', () => {
        expect(backgroundCounts(shape, shape, true, false)).toBe(true)
    })

    it('two saves asked at once take turns, and each marks saved only the edits it wrote: an edit made after both stays unsaved', async () => {
        harness = await startHarness()
        const chart = new VsrgSong('Moonlit Chart')
        chart.addTrack()
        await harness.device.writeSong({...chart.serialize(), id: 'chart-1', folderId: null})
        // The chart's own history of Undo Steps, as its page hands it to a save (ADR-0030): the
        // chart is unsaved while it does not stand where the last save wrote it.
        const edits = chart.attachHistory()
        const {session, stop} = sessionFor({songId: () => chart.id, clean: () => !edits.isDirty, reload: () => {}})
        try {
            const opened = await session.open('chart-1')
            if (opened === null) throw new Error('no chart')
            chart.set({id: 'chart-1'})
            session.hold(opened.opened)
            // The first save waits at its write.
            const write = harness.device.writeSong.bind(harness.device)
            let reached = false
            let open = () => {}
            const held = new Promise<void>(resolve => { open = resolve })
            harness.device.writeSong = async song => {
                if (song.bpm === 111 && !reached) {
                    reached = true
                    await held
                }
                return write(song)
            }
            chart.setBpm(111)
            const first = session.save(chart, edits)
            await vi.waitFor(() => expect(reached).toBe(true))
            chart.setBpm(112)
            const second = session.save(chart, edits)
            // Made after both were asked for, before the second began: the second writes it.
            chart.setBpm(113)
            open()
            expect(await first).toBe(true)
            expect(await second).toBe(true)
            expect((await harness.device.song('chart-1'))?.bpm).toBe(113)
            expect(edits.isDirty).toBe(false)
            expect(chart.id).toBe('chart-1')
            // An edit made while a save is under way stays unsaved.
            harness.device.writeSong = async song => {
                if (song.bpm === 114) chart.setBpm(115)
                return write(song)
            }
            chart.setBpm(114)
            expect(await session.save(chart, edits)).toBe(true)
            expect(edits.isDirty).toBe(true)
        } finally {
            stop()
        }
    })
})

describe('the choice and who is signed in', () => {
    it('closes when the person signs out, and the change waiting on it does not go on', async () => {
        harness = await startHarness()
        await marked(harness)
        const renamed = vi.spyOn(songsStore, 'renameSong').mockResolvedValue(undefined)
        show(VersionChoice, {})
        show(PlayerSongRow, {data: storable('song-1', 'Starfall Overture'), folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop}})
        await vi.waitFor(() => expect(target.querySelector('.place-mark-changed')).not.toBeNull())
        button('Rename')?.click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        // The song waits to be sent: the person is asked, and keeps it on this device.
        expect(await harness.engine.signOut()).toMatchObject({kind: 'waiting'})
        expect(await harness.engine.finishSignOut(true)).toMatchObject({kind: 'signed-out'})
        await vi.waitFor(() => expect(dialog()).toBeNull())
        // Signed out, the row shows no mark: by then the change waiting on the choice has ended.
        await vi.waitFor(() => expect(target.querySelector('.place-mark-changed')).toBeNull())
        expect(target.querySelector('.song-rename')).toBeNull()
        expect(renamed).not.toHaveBeenCalled()
    })
})

describe('the choice is a modal of its own', () => {
    afterEach(() => KeyboardProvider.destroy())

    it('keys pressed in it, or aimed at the page behind it, reach none of the App\'s keys', async () => {
        harness = await startHarness()
        await marked(harness)
        KeyboardProvider.create()
        const pressed = vi.fn()
        KeyboardProvider.listen(pressed)
        await openFromMark()
        const keep = answers()[0]
        keep.focus()
        keep.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', code: 'KeyA', bubbles: true}))
        document.body.dispatchEvent(new KeyboardEvent('keydown', {key: ' ', code: 'Space', bubbles: true}))
        expect(pressed).not.toHaveBeenCalled()
        expect(dialog()?.contains(document.activeElement)).toBe(true)
        close()
        await vi.waitFor(() => expect(dialog()).toBeNull())
        document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', code: 'KeyA', bubbles: true}))
        expect(pressed).toHaveBeenCalledTimes(1)
    })

    it('names each Listen button by its version, also where the two are named the same', async () => {
        harness = await startHarness()
        await marked(harness)
        await openFromMark()
        expect([...target.querySelectorAll('.version-listen')].map(listen => listen.getAttribute('aria-label'))).toEqual([
            'Listen to "Starfall Overture, on this device"',
            'Listen to "Starfall Overture, in your account"',
        ])
    })

    it('names each "Keep this" by the version it keeps, beginning with the words it shows, for a screen reader and voice control', async () => {
        harness = await startHarness()
        await marked(harness)
        await openFromMark()
        const [device, held] = answers()
        expect([words(device), words(held)]).toEqual(['Keep this', 'Keep this'])
        expect([device.getAttribute('aria-label'), held.getAttribute('aria-label')]).toEqual(['Keep this version from this device', 'Keep this version from your account'])
        for (const keep of [device, held]) expect(keep.getAttribute('aria-label')?.startsWith(words(keep))).toBe(true)
    })

    it('waits its turn behind a report and the list for moving songs: it opens once they close', async () => {
        harness = await startHarness()
        await marked(harness)
        show(VersionChoice, {})
        void report({about: 'song', id: 'published-1', title: 'Remix', remix: false}, null)
        await vi.waitFor(() => expect(reportDialog.open).not.toBeNull())
        const choosing = chooseVersion('song-1', 'Starfall Overture')
        // Longer than the turn is looked at again.
        await new Promise(resolve => setTimeout(resolve, 700))
        expect(versionChoice.open).toBeNull()
        expect(dialog()).toBeNull()
        reportDialog.open?.close(null)
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        close()
        expect(await choosing).toBe('closed')

        const songs = {songs: ['song-1'], together: new Map(), room: null}
        const listed = chooseSongs(songs, {read: async () => songs, gone: () => false})
        expect(moveList.open).not.toBeNull()
        const again = chooseVersion('song-1', 'Starfall Overture')
        await new Promise(resolve => setTimeout(resolve, 700))
        expect(versionChoice.open).toBeNull()
        moveList.open?.close(null)
        expect(await listed).toBeNull()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        close()
        expect(await again).toBe('closed')
    })

    it('waiting its turn, it does not open for someone who signed out meanwhile', async () => {
        harness = await startHarness()
        await marked(harness)
        show(VersionChoice, {})
        void report({about: 'song', id: 'published-1', title: 'Remix', remix: false}, null)
        await vi.waitFor(() => expect(reportDialog.open).not.toBeNull())
        const choosing = chooseVersion('song-1', 'Starfall Overture')
        await harness.engine.signOut()
        await harness.engine.finishSignOut(true)
        expect(await choosing).toBe('gone')
        reportDialog.open?.close(null)
        await new Promise(resolve => setTimeout(resolve, 100))
        expect(versionChoice.open).toBeNull()
    })

    it('takes its turn with the App\'s own dialogs: none opens over it, and one showing steps aside', async () => {
        harness = await startHarness()
        await marked(harness)
        show(AsyncPrompt, {})
        const notice = BROWSER_DIALOGS.show('A notice of the service.', () => false)
        await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
        expect(BROWSER_DIALOGS.questionOpen()).toBe(true)
        await openFromMark()
        expect(await notice).toBe('withdrawn')
        expect(asyncPromptStore.selectState.deferred).toBeNull()
        expect(BROWSER_DIALOGS.questionOpen()).toBe(true)
        close()
        await vi.waitFor(() => expect(dialog()).toBeNull())
        expect(BROWSER_DIALOGS.questionOpen()).toBe(false)
    })
})

describe('the guard before removing a folder and on the page of songs that could not be read', () => {
    it('a folder with a marked song in it is removed only once the person picked', async () => {
        harness = await startHarness()
        await marked(harness)
        const folder = new Folder('Festival')
        folder.id = 'folder-1'
        songsStore.songs.push({...storable('song-1', 'Starfall Overture'), folderId: 'folder-1'})
        const removed = vi.spyOn(folderStore, 'removeFolder').mockResolvedValue(undefined)
        show(VersionChoice, {})
        show(AsyncPrompt, {})
        show(SongFolder, {data: folder, backgroundColor: 'black', headerColor: 'black', color: 'white'})
        const remove = () => {
            const find = () => [...target.querySelectorAll<HTMLButtonElement>('button')].find(one => words(one) === 'Delete')
            if (find() === undefined) {
                target.querySelector<HTMLButtonElement>('.floating-dropdown > button')?.click()
                flushSync()
            }
            find()?.click()
        }
        remove()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        close()
        await vi.waitFor(() => expect(dialog()).toBeNull())
        remove()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        expect(asyncPromptStore.confirmState.deferred).toBeNull()
        expect(removed).not.toHaveBeenCalled()
        answer('Keep this device\'s')
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(removed).toHaveBeenCalledTimes(1))
    })

    it('the page of songs that could not be read deletes a marked song only once the person picked', async () => {
        harness = await startHarness()
        await marked(harness)
        // A recorded song, in the list the page opens on.
        songsStore.songs.push(storable('song-1', 'Starfall Overture', 'recorded'))
        const removedAsked = vi.spyOn(songsStore, 'removeAsked').mockResolvedValue(true)
        show(VersionChoice, {})
        show(ErrorPage, {})
        const deleteButton = () => [...target.querySelectorAll<HTMLButtonElement>('button')].find(one => one.getAttribute('aria-label') === 'Delete song Starfall Overture')
        // jsdom has no Web Animations, which a folder's slide uses: one that ends at once.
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
                queueMicrotask(() => animation.onfinish?.())
                return animation
            },
        })
        // The folders of the list open as the person opens them.
        for (const folder of target.querySelectorAll<HTMLElement>('.folder-header-button[aria-expanded="false"]')) folder.click()
        await vi.waitFor(() => expect(deleteButton()).toBeDefined())
        deleteButton()?.click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        close()
        await vi.waitFor(() => expect(dialog()).toBeNull())
        deleteButton()?.click()
        await vi.waitFor(() => expect(dialog()).not.toBeNull())
        expect(removedAsked).not.toHaveBeenCalled()
        answer('Keep the account\'s')
        await vi.waitFor(() => expect(removedAsked).toHaveBeenCalledWith('song-1', 'Starfall Overture', expect.any(Function)))
    })
})

it('the harness hears the marks as SyncStore does', () => {
    expect(music.changedElsewhere.size).toBe(0)
    expect(ANA.id).toBeTruthy()
})
