import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The Selection of a Songs Panel (CONTEXT.md, "Selection"; docs/superpowers/plans/2026-12-04-song-selection.md):
// the panel mounted with the Player's rows, as the Player places it, with and without `selectable`.
// The ways in, the tick rows, the search and the folders while selecting, the strip, its actions
// and their end, and a song removed meanwhile. Against the stand-in of the music App Service with
// a sync state of the test's own, as test/songPlaces.test.ts.

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: ''}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {ANA, testSync} from './musicHarness.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {SIGNED_OUT_STATE, type SyncState} from '../src/lib/sync/engine'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {folderStore} from '../src/lib/stores/FoldersStore.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {Folder} from '../src/lib/core/Folder'
import SongMenu from '../src/lib/components/SongMenu.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import {buildComposedSong} from './builders'
import {game as currentGame} from '$game'
import {openSelect, pick, shownValue} from './appSelect'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
const ids: Record<string, string> = {}
const FOLDER_ID = 'folder-mine'
const NAMES = ['Above the Clouds', 'Basement Tapes', 'Cold Harbour', 'Deep Water']

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

function panel(selectable: boolean) {
    if (mounted !== null) unmount(mounted)
    target.innerHTML = ''
    const noop = () => {}
    mounted = mount(SongMenu, {
        target,
        props: {
            songs: songsStore.songs,
            exclude: ['vsrg'],
            baseType: 'composed',
            selectable,
            SongComponent: PlayerSongRow,
            componentProps: {
                folders: folderStore.folders,
                currentSongId: null,
                functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop},
            },
        },
    })
    flushSync()
}

/** The song rows of the page, by name, as listed. */
const pageRows = () => [...target.querySelectorAll('.song-row:not(.selection-row)')]
const tickRows = () => [...target.querySelectorAll<HTMLElement>('.selection-row')]
const tickedNames = () => tickRows().filter(row => row.querySelector<HTMLInputElement>('input')?.checked).map(row => text(row.querySelector('.selection-row-name')))
const listedNames = () => tickRows().map(row => text(row.querySelector('.selection-row-name')))
const strip = () => target.querySelector<HTMLElement>('.selection-strip')
const rowOf = (name: string) => pageRows().find(row => text(row).includes(name))
const tickRowOf = (name: string) => tickRows().find(row => text(row.querySelector('.selection-row-name')) === name)
const folderHeader = (name: string) => [...target.querySelectorAll<HTMLElement>('.folder-header')].find(header => text(header.querySelector('.folder-name')) === name)!
const folderTick = (name: string) => folderHeader(name).querySelector<HTMLInputElement>('.folder-tick')

/** Opens the "⋯" of the song `name` and presses its "Select". */
function selectFromMenu(name: string) {
    const row = rowOf(name)
    if (row === undefined) throw new Error(`no row for ${name} in: ${text()}`)
    row.querySelector<HTMLButtonElement>('.floating-dropdown > .song-button')!.click()
    flushSync()
    const select = row.querySelector<HTMLButtonElement>('.select-menu-row')
    if (select === null) throw new Error(`no Select in the menu of ${name}`)
    expect(text(select)).toBe('Select')
    select.click()
    flushSync()
}

/** The row of the strip's "⋯" whose words start with `words`. */
function stripAction(words: string) {
    strip()!.querySelector<HTMLButtonElement>('.floating-dropdown > .song-button')!.click()
    flushSync()
    const rows = [...strip()!.querySelectorAll<HTMLElement>('.floating-dropdown-children > *')]
    return rows.find(row => text(row).startsWith(words)) as HTMLButtonElement | undefined
}

function search(value: string) {
    const input = target.querySelector<HTMLInputElement>('.song-menu-search-row input')!
    input.value = value
    input.dispatchEvent(new Event('input', {bubbles: true}))
    flushSync()
}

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

// jsdom cannot animate: a folder opening runs its slide transition, which asks for one. The stand-in
// never finishes, so the folder's body simply stays as it was inserted.
const realAnimate = Element.prototype.animate

beforeEach(async () => {
    Element.prototype.animate = function () {
        return {cancel() {}, finish() {}, onfinish: null, currentTime: 0} as unknown as Animation
    }
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}})
    }
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    switchOff()
    await songService._clearAll()
    const folder = new Folder('Mine')
    folder.id = FOLDER_ID
    folderStore.folders.splice(0, folderStore.folders.length, folder)
    for (const name of NAMES) {
        const serialized = {...buildComposedSong().serialize(), name}
        // The last two are in the folder "Mine", which starts closed.
        if (name === 'Cold Harbour' || name === 'Deep Water') serialized.folderId = FOLDER_ID
        ids[name] = await songService.addSong(serialized)
    }
    songsStore.songs.splice(0, songsStore.songs.length, ...(await songService.getStorableSongs()))
})

afterEach(async () => {
    Element.prototype.animate = realAnimate
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    switchOff()
    asyncPromptStore.clearAll()
    folderStore.folders.splice(0, folderStore.folders.length)
    songsStore.songs.splice(0, songsStore.songs.length)
    await songService._clearAll()
})

describe('the ways into a Selection', () => {
    it('"Select" in a song\'s menu ticks that song and turns every row into a tick row', () => {
        panel(true)
        expect(tickRows()).toHaveLength(0)
        expect(strip()).toBeNull()
        selectFromMenu('Basement Tapes')
        expect(pageRows()).toHaveLength(0)
        // The open folder of composed songs lists its two; "Mine" is closed.
        expect(listedNames()).toEqual(['Above the Clouds', 'Basement Tapes'])
        expect(tickedNames()).toEqual(['Basement Tapes'])
        expect(target.querySelector('.song-buttons-wrapper')).toBeNull()
        expect(text(strip()!.querySelector('.selection-strip-count'))).toBe('1 selected')
        // The folders' own menus are hidden while selecting.
        expect(folderHeader('Mine').querySelector('.floating-dropdown')).toBeNull()
    })

    it('"Select songs" in a folder\'s menu ticks the songs it lists', () => {
        panel(true)
        const header = folderHeader('Mine')
        header.querySelector<HTMLButtonElement>('.floating-dropdown > .song-button')!.click()
        flushSync()
        const rows = [...header.querySelectorAll<HTMLButtonElement>('.floating-dropdown-children > *')]
        expect(text(rows[0])).toBe('Select songs')
        rows[0].click()
        flushSync()
        expect(text(strip()!.querySelector('.selection-strip-count'))).toBe('2 selected')
        expect(folderTick('Mine')?.checked).toBe(true)
    })

    it('a long press on a row starts it with that song ticked, and its release unticks nothing', () => {
        vi.useFakeTimers()
        try {
            panel(true)
            const name = rowOf('Above the Clouds')!.querySelector<HTMLElement>('.song-name')!
            // jsdom has no PointerEvent: a MouseEvent given the pointer's fields.
            const pointer = (type: string, on: Element) => {
                const event = new MouseEvent(type, {bubbles: true, cancelable: true, button: 0, clientX: 5, clientY: 5})
                Object.defineProperties(event, {pointerId: {value: 1}, isPrimary: {value: true}, pointerType: {value: 'touch'}})
                on.dispatchEvent(event)
            }
            pointer('pointerdown', name)
            vi.advanceTimersByTime(499)
            flushSync()
            expect(tickRows()).toHaveLength(0)
            vi.advanceTimersByTime(1)
            flushSync()
            expect(tickedNames()).toEqual(['Above the Clouds'])
            // The release lands on the tick row that took the page row's place.
            const label = tickRowOf('Above the Clouds')!.querySelector('label')!
            pointer('pointerup', label)
            label.click()
            flushSync()
            expect(tickedNames()).toEqual(['Above the Clouds'])
            // The next press is the person's own.
            pointer('pointerdown', label)
            pointer('pointerup', label)
            label.click()
            flushSync()
            expect(tickedNames()).toEqual([])
        } finally {
            vi.useRealTimers()
        }
    })

    it('is not there without `selectable`: no "Select" and no checkbox anywhere', () => {
        panel(false)
        const row = rowOf('Above the Clouds')!
        row.querySelector<HTMLButtonElement>('.floating-dropdown > .song-button')!.click()
        flushSync()
        expect(row.querySelector('.select-menu-row')).toBeNull()
        expect(text(row.querySelector('.floating-dropdown-children'))).not.toContain('Select')
        const header = folderHeader('Mine')
        expect(text(header.querySelector('.floating-dropdown-children'))).not.toContain('Select songs')
        expect(target.querySelector('input[type="checkbox"]')).toBeNull()
        expect(target.querySelector('[data-song-id]')).toBeNull()
    })
})

describe('the list while selecting', () => {
    it('keeps a ticked song listed under a search it does not match, after the matches', () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        search('Basement')
        expect(listedNames()).toEqual(['Basement Tapes', 'Above the Clouds'])
        expect(tickedNames()).toEqual(['Above the Clouds'])
        search('')
        expect(listedNames()).toEqual(['Above the Clouds', 'Basement Tapes'])
    })

    it('counts a closed folder\'s ticked songs on its header, and its checkbox is all, some or none', () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        const tick = folderTick('Mine')!
        expect(tick.checked).toBe(false)
        expect(tick.indeterminate).toBe(false)
        expect(folderHeader('Mine').querySelector('.folder-tick-count')).toBeNull()

        // Ticking the folder ticks its songs without opening it.
        tick.click()
        flushSync()
        expect(folderTick('Mine')!.checked).toBe(true)
        expect(folderHeader('Mine').querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('false')
        const count = folderHeader('Mine').querySelector('.folder-tick-count')
        expect(text(count)).toBe('2 Selected in this folder: 2')
        expect(text(strip()!.querySelector('.selection-strip-count'))).toBe('3 selected')

        // Opened, its rows show, and a row unticked leaves the folder's checkbox half ticked.
        folderHeader('Mine').querySelector<HTMLElement>('.folder-header-button')!.click()
        flushSync()
        expect(folderHeader('Mine').querySelector('.folder-tick-count')).toBeNull()
        tickRowOf('Deep Water')!.querySelector<HTMLInputElement>('input')!.click()
        flushSync()
        expect(folderTick('Mine')!.checked).toBe(false)
        expect(folderTick('Mine')!.indeterminate).toBe(true)

        // Pressed while half ticked, it ticks every one; pressed again, none.
        folderTick('Mine')!.click()
        flushSync()
        expect(folderTick('Mine')!.checked).toBe(true)
        expect(folderTick('Mine')!.indeterminate).toBe(false)
        folderTick('Mine')!.click()
        flushSync()
        expect(folderTick('Mine')!.checked).toBe(false)
        expect(text(strip()!.querySelector('.selection-strip-count'))).toBe('1 selected')
    })

    it('"Select all" ticks every listed song, those in closed folders too, then reads "Select none"', () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        const all = strip()!.querySelector<HTMLButtonElement>('.selection-strip-all')!
        expect(text(all)).toBe('Select all')
        all.click()
        flushSync()
        expect(text(strip()!.querySelector('.selection-strip-count'))).toBe('4 selected')
        expect(folderTick('Mine')!.checked).toBe(true)
        expect(text(all)).toBe('Select none')
        all.click()
        flushSync()
        expect(text(strip()!.querySelector('.selection-strip-count'))).toBe('0 selected')
        // Unticking the last song does not end the Selection.
        expect(strip()).not.toBeNull()
    })

    it('outlives a song removed meanwhile, which leaves it', () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        tickRowOf('Basement Tapes')!.querySelector<HTMLInputElement>('input')!.click()
        flushSync()
        expect(text(strip()!.querySelector('.selection-strip-count'))).toBe('2 selected')
        const at = songsStore.songs.findIndex(song => song.name === 'Basement Tapes')
        songsStore.songs.splice(at, 1)
        flushSync()
        expect(text(strip()!.querySelector('.selection-strip-count'))).toBe('1 selected')
        expect(listedNames()).toEqual(['Above the Clouds'])
    })

    it('ends with its close button, and the page rows come back', () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        strip()!.querySelector<HTMLButtonElement>('.selection-strip-close')!.click()
        flushSync()
        expect(strip()).toBeNull()
        expect(tickRows()).toHaveLength(0)
        expect(pageRows().length).toBe(2)
    })
})

describe('the actions of a Selection', () => {
    it('has no account and device rows signed out, nor with the switch off', () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        expect(stripAction('Move 1 to my account')).toBeUndefined()
        expect(stripAction('Keep')).toBeUndefined()
        expect(text(strip()!.querySelector('.floating-dropdown-children'))).toContain('Download')

        switchOn(SIGNED_OUT_STATE)
        flushSync()
        expect(stripAction('Move 1')).toBeUndefined()
        expect(stripAction('Keep')).toBeUndefined()
    })

    it('signed in, counts the songs each move applies to, and disables one at 0', () => {
        switchOn({...SIGNED_OUT_STATE, session: {kind: 'signed-in', profile: ANA}, songs: new Map([[ids['Basement Tapes'], {status: 'up-to-date', refusal: null}]])})
        panel(true)
        selectFromMenu('Above the Clouds')
        expect(stripAction('Move 1 to my account')?.disabled).toBe(false)
        expect(stripAction('Keep 0 only on this device')?.disabled).toBe(true)
        tickRowOf('Basement Tapes')!.querySelector<HTMLInputElement>('input')!.click()
        flushSync()
        expect(stripAction('Move 1 to my account')?.disabled).toBe(false)
        expect(stripAction('Keep 1 only on this device')?.disabled).toBe(false)
        tickRowOf('Above the Clouds')!.querySelector<HTMLInputElement>('input')!.click()
        flushSync()
        expect(stripAction('Move 0 to my account')?.disabled).toBe(true)
    })

    it('delete asks once, keeps the Selection when declined, and ends it once done', async () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        tickRowOf('Basement Tapes')!.querySelector<HTMLInputElement>('input')!.click()
        flushSync()

        stripAction('Delete')!.click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe('Delete 2 songs?')
        asyncPromptStore.answerConfirm(false)
        await new Promise(resolve => setTimeout(resolve, 20))
        flushSync()
        expect(strip()).not.toBeNull()
        expect(tickedNames()).toEqual(['Above the Clouds', 'Basement Tapes'])
        expect(await songService.getSongById(ids['Above the Clouds'])).not.toBeNull()

        stripAction('Delete')!.click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(() => expect(strip()).toBeNull())
        expect(await songService.getSongById(ids['Above the Clouds'])).toBeNull()
        expect(await songService.getSongById(ids['Basement Tapes'])).toBeNull()
        expect(await songService.getSongById(ids['Cold Harbour'])).not.toBeNull()
        expect(logger.toasts.map(toast => (toast.text ?? toast.heading))).toContain('Songs deleted: 2')
    })

    it('an action finishing after its Selection was closed leaves a newer Selection open', async () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        stripAction('Delete')!.click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        // While it waits, the person closes this Selection and starts another.
        strip()!.querySelector<HTMLButtonElement>('.selection-strip-close')!.click()
        flushSync()
        expect(strip()).toBeNull()
        selectFromMenu('Basement Tapes')
        expect(tickedNames()).toEqual(['Basement Tapes'])
        // The first action finishes: its song is deleted, and the newer Selection stays.
        asyncPromptStore.answerConfirm(true)
        await vi.waitFor(async () => expect(await songService.getSongById(ids['Above the Clouds'])).toBeNull())
        await new Promise(resolve => setTimeout(resolve, 30))
        flushSync()
        expect(strip()).not.toBeNull()
        expect(text(strip()!.querySelector('.selection-strip-count'))).toBe('1 selected')
        expect(tickedNames()).toEqual(['Basement Tapes'])
    })

    it('asks about one song in the singular', async () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        stripAction('Delete')!.click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe('Delete 1 song?')
        asyncPromptStore.answerConfirm(null)
    })

    it('moving to a folder writes each song\'s folder and ends the Selection', async () => {
        panel(true)
        selectFromMenu('Above the Clouds')
        tickRowOf('Basement Tapes')!.querySelector<HTMLInputElement>('input')!.click()
        flushSync()
        strip()!.querySelector<HTMLButtonElement>('.floating-dropdown > .song-button')!.click()
        flushSync()
        const select = strip()!.querySelector<HTMLButtonElement>('.floating-dropdown-children [role="combobox"]')!
        // The select names its list until a folder is picked; the folders are its options.
        expect(shownValue(select)).toBe('Move to folder')
        openSelect(select)
        expect([...document.getElementById(select.getAttribute('aria-controls')!)!.querySelectorAll('[role="option"]')]
            .map(option => option.textContent?.trim())).toEqual(['None', 'Mine'])
        pick(select, FOLDER_ID)
        await vi.waitFor(() => expect(strip()).toBeNull())
        expect((await songService.getSongById(ids['Above the Clouds']))?.folderId).toBe(FOLDER_ID)
        expect((await songService.getSongById(ids['Basement Tapes']))?.folderId).toBe(FOLDER_ID)
        expect(logger.toasts.map(toast => (toast.text ?? toast.heading))).toContain('Songs moved: 2')
    })
})
