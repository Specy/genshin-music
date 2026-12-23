import {flushSync, mount, unmount, type Component} from 'svelte'
import {rememberedOf} from './remembered'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// What the person's own songs show of the Song Library (the interface study, 3.8, and the
// additions A6 and A17): in a Songs panel, a Download's "⋯" opens the song it came from in the
// Song Library, a Download whose author published a newer version offers the new version as a new
// song (a button on the line under its name, and its "⋯"), the panel asks the service once for all
// its Downloads, and its
// search can keep only the person's own songs or only their Downloads. Against the stand-in of the
// music App Service (test/musicHarness.svelte.ts).

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn(async () => ({type: 'loaded', status: 200, data: {}}))}))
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

import {ANA, clearLibraryKept, startHarness, type Harness} from './musicHarness.svelte'
import SongMenu from '../src/lib/components/SongMenu.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import ComposerSongRow from '../src/lib/components/pages/Composer/ComposerSongRow.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import type {SongStorable} from '../src/lib/core/Songs/Song.svelte'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {goto} from '$app/navigation'
import {askVersions, versionsShown} from '../src/lib/music/library/ownDownloads.svelte'
import {askUnedited, uneditedDownload} from '../src/lib/music/library/unedited.svelte'
import {readSongFile} from '../src/lib/music/library/kept'
import {buildComposedSong} from './builders'
import MusicShell from '../src/lib/components/music/MusicShell.svelte'
import {RIGHTS} from './rights'

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let harness: Harness | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted = mount(component, {target, props})
    flushSync()
}

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))
const fileOf = (name: string) => new File([encodeSongFile({...buildComposedSong().serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
const noop = () => {}
/** A row's name, without its tooltip. */
const nameOf = (row: Element) => text(row.querySelector('.song-name-text'))
const rowNames = () => [...target.querySelectorAll('.song-row')].map(nameOf)
const rowOf = (name: string) => {
    const found = [...target.querySelectorAll('.song-row')].find(row => nameOf(row) === name)
    if (found === undefined) throw new Error(`no row "${name}" in: ${text()}`)
    return found
}
/** The rows of the "⋯" of the row `name`, by their words. */
const menuOf = (name: string) => [...rowOf(name).querySelectorAll('.floating-dropdown-children button')].map(row => text(row))
const menuRow = (name: string, words: string) => {
    const found = [...rowOf(name).querySelectorAll<HTMLButtonElement>('.floating-dropdown-children button')].find(row => text(row) === words)
    if (found === undefined) throw new Error(`no "${words}" in the menu of "${name}"`)
    return found
}

/** Opens the Filters at the end of the panel's search. */
async function openFilters() {
    // The panel's part of the Song Library comes in behind the switch, the first time of the file
    // as the test runner first reads it.
    await vi.waitFor(() => expect(target.querySelector('.song-filters-button')).not.toBeNull(), {timeout: 10000})
    if (target.querySelector('.song-filter-menu') === null) target.querySelector<HTMLButtonElement>('.song-filters-button')?.click()
    flushSync()
}
/** The names of the Filters' groups, as a screen reader hears each group named. */
const groupNames = () => [...target.querySelectorAll('.song-filter-menu .song-filter-group')]
    .map(group => text(document.getElementById(group.getAttribute('aria-labelledby') ?? '')))
/** The chips of the Filters' group `name`. */
const chipsOf = (name: string) => {
    const group = [...target.querySelectorAll('.song-filter-menu .song-filter-group')]
        .find(one => text(document.getElementById(one.getAttribute('aria-labelledby') ?? '')) === name)
    return [...(group?.querySelectorAll<HTMLButtonElement>('.chip') ?? [])]
}
const chipOf = (name: string, words: string) => {
    const found = chipsOf(name).find(one => text(one) === words)
    if (found === undefined) throw new Error(`no chip "${words}" in "${name}": ${text()}`)
    return found
}

/** Adds songs to the person's own, as stored and as the panel lists them. */
async function ownSongs(songs: readonly {name: string; from?: {id: string; version: number}}[]): Promise<SongStorable[]> {
    const listed: SongStorable[] = []
    for (const song of songs) {
        const id = await songService.addSong({...buildComposedSong().serialize(), name: song.name, ...(song.from && {library: {downloadedFrom: song.from}})})
        listed.push({id, folderId: null, name: song.name, type: 'composed', _thisIsNotASerializedSong: null})
    }
    return listed
}

function showPanel(songs: SongStorable[], row: 'player' | 'composer' = 'player') {
    if (row === 'player')
        show(SongMenu, {songs, SongComponent: PlayerSongRow, componentProps: {folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop}}, baseType: 'composed'})
    else
        show(SongMenu, {songs, SongComponent: ComposerSongRow, componentProps: {folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, loadSong: noop, downloadSong: noop, exportSongAudio: noop}}, baseType: 'composed'})
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    localStorage.clear()
})

afterEach(async () => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    harness?.stop()
    harness = null
    await songService._clearAll()
    songsStore.songs.splice(0, songsStore.songs.length)
    vi.restoreAllMocks()
    vi.mocked(goto).mockClear()
})

/** Two Published Songs by Ben; the first published again since, so at version 2. */
async function library(h: Harness) {
    h.standIn.addAuthor(BEN, 'ben_plays')
    const first = await h.standIn.addSong({author: BEN.id, title: 'Starfall Overture', file: fileOf('Starfall Overture')})
    const second = await h.standIn.addSong({author: BEN.id, title: 'Moonlit Path', file: fileOf('Moonlit Path')})
    h.standIn.signInAs(BEN)
    // A new version must be long enough to publish: the first column's notes, over and over.
    const longer = buildComposedSong()
    for (let column = 4; column < 40; column += 2) longer.columns[column] = longer.columns[0].clone()
    const file = new File([encodeSongFile({...longer.serialize(), name: 'Starfall Overture'})], 'song.json.gz', {type: 'application/gzip'})
    const again = await h.standIn.service.library.publishAgain({rights: RIGHTS, id: first, title: 'Starfall Overture', categories: [], file})
    h.standIn.endSignIn()
    if (!again.ok || again.value.song.version !== 2) throw new Error(`not published again: ${JSON.stringify(again)}`)
    return {first, second}
}

/** Signs Ana in, after library() ended the author's sign-in. */
async function signInAna(h: Harness) {
    h.standIn.signInAs(ANA)
    await h.engine.refreshSignIn()
    await h.engine.syncNow()
}

/** jsdom has no media queries; a row's mark asks one whether this is a desktop. */
function signedInMarks() {
    window.matchMedia = (query: string) => {
        const list = new EventTarget()
        return Object.assign(list, {matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: list.addEventListener.bind(list), removeEventListener: list.removeEventListener.bind(list), dispatchEvent: list.dispatchEvent.bind(list)})
    }
}

describe('a Download among the person\'s songs', () => {
    it('asks the service once for the panel\'s Downloads, and offers the new version on the row of the one with a newer version', async () => {
        harness = await startHarness({signedIn: false})
        const {first, second} = await library(harness)
        const songs = await ownSongs([
            {name: 'Old Starfall', from: {id: first, version: 1}},
            {name: 'My Moonlit Path', from: {id: second, version: 1}},
            {name: 'My Own Tune'},
        ])
        const versions = vi.spyOn(harness.standIn.service.public.songs, 'versions')
        showPanel(songs)
        // The panel's part of the Song Library comes in behind the switch, the first time of the
        // file as the test runner first reads it.
        await vi.waitFor(() => expect(rowOf('Old Starfall').querySelector('[data-newer-version]')).not.toBeNull(), {timeout: 10000})
        expect(versions).toHaveBeenCalledTimes(1)
        expect(versions.mock.calls[0][0].ids).toEqual(expect.arrayContaining([first, second]))
        expect(versions.mock.calls[0][0].ids).toHaveLength(2)
        expect(text(rowOf('Old Starfall').querySelector('button[data-newer-version]'))).toBe('Download new version')
        // Under the name, outside the title's own button, which opens the song.
        expect(rowOf('Old Starfall').querySelector('[data-newer-version]')?.closest('.song-row-title')).toBeNull()
        expect(rowOf('Old Starfall').querySelector('.song-credits [data-newer-version]')).not.toBeNull()
        expect(rowOf('My Moonlit Path').querySelector('[data-newer-version]')).toBeNull()
        expect(rowOf('My Own Tune').querySelector('[data-newer-version]')).toBeNull()
        await vi.waitFor(() => expect(menuOf('Old Starfall')).toEqual(expect.arrayContaining(['Open in the Song Library', 'Download new version'])))
        expect(menuOf('My Moonlit Path')).toContain('Open in the Song Library')
        expect(menuOf('My Moonlit Path')).not.toContain('Download new version')
        expect(menuOf('My Own Tune')).not.toContain('Open in the Song Library')
        // The rows ask nothing of their own.
        expect(versions).toHaveBeenCalledTimes(1)
    })

    it('opens the song it came from in the Song Library', async () => {
        harness = await startHarness({signedIn: false})
        const {second} = await library(harness)
        const songs = await ownSongs([{name: 'My Moonlit Path', from: {id: second, version: 1}}])
        showPanel(songs)
        await vi.waitFor(() => expect(menuOf('My Moonlit Path')).toContain('Open in the Song Library'))
        menuRow('My Moonlit Path', 'Open in the Song Library').click()
        await vi.waitFor(() => expect(goto).toHaveBeenLastCalledWith(`/library/song/${second}`))
    })

    it('downloads the new version as a new song beside the old one, and the mark goes', async () => {
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        const songs = await ownSongs([{name: 'Old Starfall', from: {id: first, version: 1}}])
        showPanel(songs, 'composer')
        await vi.waitFor(() => expect(menuOf('Old Starfall')).toContain('Download new version'))
        menuRow('Old Starfall', 'Download new version').click()
        await vi.waitFor(() => expect(toasts()).toContain('Added the new version of "Starfall Overture" to your songs.'))
        const copies = (await songService.getSongs()).filter(song => rememberedOf(song.library)?.downloadedFrom?.id === first)
        expect(copies.map(copy => rememberedOf(copy.library)?.downloadedFrom?.version).sort()).toEqual([1, 2])
        await vi.waitFor(() => expect(rowOf('Old Starfall').querySelector('[data-newer-version]')).toBeNull())
    })

    it('downloads the new version from the button under the row\'s name, as its "⋯" does, and the button goes', async () => {
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        const songs = await ownSongs([{name: 'Old Starfall', from: {id: first, version: 1}}])
        const opened = vi.fn()
        show(SongMenu, {songs, SongComponent: PlayerSongRow, componentProps: {folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop, open: opened}}, baseType: 'composed'})
        await vi.waitFor(() => expect(rowOf('Old Starfall').querySelector('button[data-newer-version]')).not.toBeNull(), {timeout: 10000})
        rowOf('Old Starfall').querySelector<HTMLButtonElement>('button[data-newer-version]')?.click()
        await vi.waitFor(() => expect(toasts()).toContain('Added the new version of "Starfall Overture" to your songs.'))
        const copies = (await songService.getSongs()).filter(song => rememberedOf(song.library)?.downloadedFrom?.id === first)
        expect(copies.map(copy => rememberedOf(copy.library)?.downloadedFrom?.version).sort()).toEqual([1, 2])
        await vi.waitFor(() => expect(rowOf('Old Starfall').querySelector('[data-newer-version]')).toBeNull())
        // The press was the button's: the song was not opened, as a press on its name opens it.
        expect(opened).not.toHaveBeenCalled()
        rowOf('Old Starfall').querySelector<HTMLButtonElement>('button.song-row-title')?.click()
        expect(opened).toHaveBeenCalledTimes(1)
        // A press on a pill that only says something, or between the pills, opens it too.
        rowOf('Old Starfall').querySelector<HTMLElement>('.song-credits-source')?.click()
        expect(opened).toHaveBeenCalledTimes(2)
        rowOf('Old Starfall').querySelector<HTMLElement>('.song-credits')?.click()
        expect(opened).toHaveBeenCalledTimes(3)
    })

    it('downloads the new version with a Reader Pass signed out: the check every page has runs for it', async () => {
        // No copy kept by a test before: the file is read from the service.
        await clearLibraryKept()
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        const songs = await ownSongs([{name: 'Old Starfall', from: {id: first, version: 1}}])
        const shellPlace = document.createElement('div')
        document.body.append(shellPlace)
        const shell = mount(MusicShell, {target: shellPlace})
        try {
            await vi.waitFor(() => expect(shellPlace.querySelector('.reader-check')).not.toBeNull(), {timeout: 10000})
            // It asks for no pass as the page opens: only a file read with none to read it with runs it.
            expect(harness.standIn.calls).not.toContain('library.readerPass')
            showPanel(songs, 'composer')
            await vi.waitFor(() => expect(menuOf('Old Starfall')).toContain('Download new version'))
            menuRow('Old Starfall', 'Download new version').click()
            await vi.waitFor(() => expect(toasts()).toContain('Added the new version of "Starfall Overture" to your songs.'))
            expect(harness.standIn.fileReads).toHaveLength(1)
            expect(harness.standIn.fileReads[0]?.pass).toMatch(/^stand-in-pass-/)
        } finally {
            unmount(shell)
            shellPlace.remove()
        }
    })

    it('asks nothing, and shows no filter, in a panel with no Download', async () => {
        harness = await startHarness({signedIn: false})
        await library(harness)
        const versions = vi.spyOn(harness.standIn.service.public.songs, 'versions')
        const songs = await ownSongs([{name: 'My Own Tune'}])
        showPanel(songs)
        await vi.waitFor(() => expect(rowNames()).toEqual(['My Own Tune']))
        await vi.waitFor(() => expect(menuOf('My Own Tune')).toContain('Rename'))
        await openFilters()
        expect(groupNames()).toEqual(['Complexity', 'Length', 'Playable'])
        expect(versions).not.toHaveBeenCalled()
    })

    it('filters the person\'s own songs from their Downloads', async () => {
        harness = await startHarness({signedIn: false})
        const {first, second} = await library(harness)
        const songs = await ownSongs([
            {name: 'Old Starfall', from: {id: first, version: 1}},
            {name: 'My Moonlit Path', from: {id: second, version: 1}},
            {name: 'My Own Tune'},
        ])
        showPanel(songs)
        await openFilters()
        // A group of the Filters, named "Origin", while the panel lists a Download; each chip says
        // whether it is pressed, and with none pressed every song shows.
        await vi.waitFor(() => expect(groupNames()).toEqual(['Source', 'Complexity', 'Length', 'Playable']))
        expect(chipsOf('Source').map(one => text(one))).toEqual(['Yours', 'Downloads'])
        expect(chipsOf('Source').map(one => one.getAttribute('aria-pressed'))).toEqual(['false', 'false'])
        chipOf('Source', 'Downloads').click()
        flushSync()
        expect(rowNames().sort()).toEqual(['My Moonlit Path', 'Old Starfall'])
        chipOf('Source', 'Yours').click()
        flushSync()
        expect(rowNames()).toEqual(['My Own Tune'])
        expect(chipsOf('Source').map(one => one.getAttribute('aria-pressed'))).toEqual(['true', 'false'])
        // Pressed again, a chip lets its filter go.
        chipOf('Source', 'Yours').click()
        flushSync()
        expect(rowNames()).toHaveLength(3)
    })

    it('signed in, filters by place and by origin together, as chips under the search, asking once', async () => {
        signedInMarks()
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        await signInAna(harness)
        const versions = vi.spyOn(harness.standIn.service.public.songs, 'versions')
        const songs = await ownSongs([
            {name: 'Old Starfall', from: {id: first, version: 1}},
            {name: 'My Own Tune'},
            {name: 'Another Tune'},
        ])
        // My Own Tune is kept in the account; the other two only on this device.
        const kept = songs[1].id
        if (kept === null) throw new Error('no id')
        await harness.device.writeSong({...buildComposedSong().serialize(), id: kept, name: 'My Own Tune', folderId: null})
        await harness.engine.moveToAccount([kept])
        showPanel(songs)
        await openFilters()
        // Both in the one panel of Filters, each a group of chips.
        await vi.waitFor(() => expect(groupNames()).toEqual(['Saved in', 'Source', 'Complexity', 'Length', 'Playable']), {timeout: 10000})
        expect(chipsOf('Saved in').map(one => text(one))).toEqual(['Account', 'Device'])
        expect(chipsOf('Source').map(one => text(one))).toEqual(['Yours', 'Downloads'])
        const chip = (value: string) => value === 'account' || value === 'device'
            ? chipOf('Saved in', value === 'account' ? 'Account' : 'Device')
            : chipOf('Source', value === 'mine' ? 'Yours' : 'Downloads')
        const press = (value: string) => {
            chip(value).click()
            flushSync()
        }
        press('mine')
        expect(rowNames().sort()).toEqual(['Another Tune', 'My Own Tune'])
        press('device')
        expect(rowNames()).toEqual(['Another Tune'])
        expect(['account', 'device', 'mine', 'downloads'].map(value => chip(value).getAttribute('aria-pressed'))).toEqual(['false', 'true', 'true', 'false'])
        press('downloads')
        expect(rowNames()).toEqual(['Old Starfall'])
        press('account')
        expect(rowNames()).toEqual([])
        press('downloads')
        expect(rowNames()).toEqual(['My Own Tune'])
        // Pressed again, the place lets its filter go too: every song shows.
        press('account')
        expect(rowNames()).toHaveLength(3)
        expect(['account', 'device', 'mine', 'downloads'].map(value => chip(value).getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'false'])
        // One request for the versions of the panel's Downloads, as before.
        await vi.waitFor(() => expect(rowOf('Old Starfall').querySelector('[data-newer-version]')).not.toBeNull())
        expect(versions).toHaveBeenCalledTimes(1)
    })

    it('signed in with no Download, shows no chip by origin', async () => {
        signedInMarks()
        harness = await startHarness({signedIn: false})
        await library(harness)
        await signInAna(harness)
        const songs = await ownSongs([{name: 'My Own Tune'}])
        showPanel(songs)
        await openFilters()
        await vi.waitFor(() => expect(target.querySelector('.song-filters')).not.toBeNull(), {timeout: 10000})
        expect(groupNames()).toEqual(['Saved in', 'Complexity', 'Length', 'Playable'])
        expect(chipsOf('Saved in').map(one => text(one))).toEqual(['Account', 'Device'])
    })

    it('asks only about the Downloads the panel lists', async () => {
        harness = await startHarness({signedIn: false})
        const {first, second} = await library(harness)
        const songs = await ownSongs([
            {name: 'Old Starfall', from: {id: first, version: 1}},
            {name: 'My Moonlit Path', from: {id: second, version: 1}},
        ])
        const versions = vi.spyOn(harness.standIn.service.public.songs, 'versions')
        showPanel([songs[0]])
        await vi.waitFor(() => expect(rowOf('Old Starfall').querySelector('[data-newer-version]')).not.toBeNull())
        expect(versions).toHaveBeenCalledTimes(1)
        expect(versions.mock.calls[0][0].ids).toEqual([first])
    })

    it('asks again, as the person\'s songs next change, about the Downloads no answer came for', async () => {
        harness = await startHarness({signedIn: false})
        const {first, second} = await library(harness)
        const songs = await ownSongs([{name: 'Old Starfall', from: {id: first, version: 1}}])
        const versions = vi.spyOn(harness.standIn.service.public.songs, 'versions').mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
        showPanel(songs)
        await vi.waitFor(() => expect(versions).toHaveBeenCalledTimes(1))
        // Another Download is added, which this panel does not list.
        songsStore.songs.push(...(await ownSongs([{name: 'Elsewhere', from: {id: second, version: 1}}])))
        await vi.waitFor(() => expect(versions).toHaveBeenCalledTimes(2))
        expect(versions.mock.calls[1][0].ids).toEqual([first])
        await vi.waitFor(() => expect(rowOf('Old Starfall').querySelector('[data-newer-version]')).not.toBeNull())
    })

    it('takes a copy of the new version the person has already, rather than making another', async () => {
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        const songs = await ownSongs([{name: 'Old Starfall', from: {id: first, version: 1}}])
        showPanel(songs)
        await vi.waitFor(() => expect(menuOf('Old Starfall')).toContain('Download new version'))
        // A copy of the new version came meanwhile, synced from another device, before the panel read its songs again.
        await songService.addSong({...buildComposedSong().serialize(), name: 'Starfall Overture', library: {downloadedFrom: {id: first, version: 2}}})
        menuRow('Old Starfall', 'Download new version').click()
        await vi.waitFor(() => expect(toasts()).toContain('The new version of "Starfall Overture" is already in your songs.'))
        const copies = (await songService.getSongs()).filter(song => rememberedOf(song.library)?.downloadedFrom?.id === first)
        expect(copies.map(copy => rememberedOf(copy.library)?.downloadedFrom?.version).sort()).toEqual([1, 2])
        expect(harness.standIn.calls).not.toContain('library.countDownload')
    })

    it('keeps no song by its choice once the switch is off', async () => {
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        const songs = await ownSongs([{name: 'Old Starfall', from: {id: first, version: 1}}, {name: 'My Own Tune'}])
        showPanel(songs)
        await openFilters()
        await vi.waitFor(() => expect(groupNames()).toContain('Source'))
        chipOf('Source', 'Yours').click()
        flushSync()
        expect(rowNames()).toEqual(['My Own Tune'])
        harness.stop()
        harness = null
        flushSync()
        await vi.waitFor(() => expect(rowNames().sort()).toEqual(['My Own Tune', 'Old Starfall']))
        expect(target.querySelector('.song-filters-button, .song-filter-menu')).toBeNull()
    })
})

describe('"Publish to the Song Library" in the "⋯" of a Download', () => {
    /** Lists the person's songs as the store does, which the panel finds its Downloads among. */
    async function listed() {
        songsStore.songs.splice(0, songsStore.songs.length, ...(await songService.getStorableSongs()))
    }

    it('is not offered for a Download as it was Downloaded, and is once it is edited', async () => {
        harness = await startHarness({signedIn: false})
        const {second} = await library(harness)
        // The notes of the version it came from, as it was Downloaded (Moonlit Path's only version:
        // the stand-in keeps no file of a version since published again, which the next test is).
        const songs = await ownSongs([{name: 'Old Starfall', from: {id: second, version: 1}}, {name: 'My Own Tune'}])
        const id = songs[0].id
        if (id === null) throw new Error('no id')
        // The file of the version, kept as a Download keeps it: the panel reads only that.
        expect((await readSongFile(harness.standIn.service, {id: second, version: 1})).ok).toBe(true)
        const reads = harness.standIn.fileReads.length
        await listed()
        showPanel(songs)
        await vi.waitFor(() => expect(uneditedDownload(id)).toBe(true))
        expect(harness.standIn.fileReads).toHaveLength(reads)
        await vi.waitFor(() => expect(menuOf('Old Starfall')).toContain('Open in the Song Library'))
        expect(menuOf('Old Starfall')).not.toContain('Publish to the Song Library')
        // The person's own song offers it.
        expect(menuOf('My Own Tune')).toContain('Publish to the Song Library')

        // A column of notes more: it is the person's song now, and the row comes.
        const stored = await songService.getSongById(id)
        if (stored === null) throw new Error('not stored')
        const edited = buildComposedSong()
        edited.columns[5] = edited.columns[0].clone()
        await songService.updateSong(id, {...edited.serialize(), id, name: 'Old Starfall', library: stored.library})
        await listed()
        await vi.waitFor(() => expect(menuOf('Old Starfall')).toContain('Publish to the Song Library'))
        expect(uneditedDownload(id)).toBe(false)
    })

    it('is offered for a Download whose file is not kept on the device: the panel fetches no file under the Listening Limit', async () => {
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        // Starfall's newer version, which nothing read here: its file is on no device.
        const songs = await ownSongs([{name: 'Old Moonlit', from: {id: first, version: 2}}])
        const id = songs[0].id
        if (id === null) throw new Error('no id')
        await listed()
        showPanel(songs)
        await vi.waitFor(() => expect(uneditedDownload(id)).toBe(false))
        await vi.waitFor(() => expect(menuOf('Old Moonlit')).toContain('Publish to the Song Library'))
        expect(harness.standIn.fileReads).toEqual([])
    })

    it('is offered for a Download whose song is gone, as for an edited one; one of an older version is told by the receipt the library still gives for it', async () => {
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        // A Published Song that is gone, and a version the stand-in no longer has the file of.
        const [gone, old] = await ownSongs([
            {name: 'Long Gone', from: {id: 'gone-song-0000000001', version: 1}},
            {name: 'Old Starfall', from: {id: first, version: 1}},
        ])
        await listed()
        showPanel([gone, old])
        if (gone.id === null || old.id === null) throw new Error('no id')
        const [goneId, oldId] = [gone.id, old.id]
        // Nothing of the song that is gone can be read: its Download keeps its row.
        await vi.waitFor(() => expect(uneditedDownload(goneId)).toBe(false))
        await vi.waitFor(() => expect(menuOf(gone.name)).toContain('Publish to the Song Library'))
        // The library keeps what a receipt of the older version is made of (ADR 0027): the Download
        // gets its receipt, which holds that version's Notes Fingerprint, with no file read.
        await vi.waitFor(async () => expect((await songService.getSongById(oldId))?.library).toHaveProperty('receipt'))
        // Its notes are that version's, so it is told as it was Downloaded, and is not offered.
        await vi.waitFor(() => expect(uneditedDownload(oldId)).toBe(true))
        await vi.waitFor(() => expect(menuOf(old.name)).not.toContain('Publish to the Song Library'))
        expect(harness.standIn.fileReads).toEqual([])
    })

    it('is told from the receipt a Download holds, with no file kept and no call to the service', async () => {
        harness = await startHarness({signedIn: false})
        const {second} = await library(harness)
        const answer = await harness.standIn.service.public.songs.receipts({songs: [{id: second, version: 1}]})
        if (!answer.ok || answer.value.receipts.length !== 1) throw new Error('no receipt')
        const [receipt] = answer.value.receipts
        const same = await songService.addSong({...buildComposedSong().serialize(), name: 'As Downloaded', library: {receipt}})
        const edited = buildComposedSong()
        edited.columns[5] = edited.columns[0].clone()
        const changed = await songService.addSong({...edited.serialize(), name: 'Edited since', library: {receipt}})
        const calls = harness.standIn.calls.length
        // No service at all: the receipt says what the notes were.
        expect(await askUnedited(null, same)).toBe(true)
        expect(await askUnedited(null, changed)).toBe(false)
        expect(harness.standIn.calls).toHaveLength(calls)
        expect(harness.standIn.fileReads).toEqual([])
    })
})

describe('asking which versions the library shows', () => {
    const idsFrom = (start: number, count: number) => Array.from({length: count}, (_, at) => `asked${String(start + at).padStart(13, '0')}`)

    it('asks fifty at a time, goes on after a call that got no answer, and answers the songs left unanswered', async () => {
        harness = await startHarness({signedIn: false})
        const ids = idsFrom(0, 51)
        const versions = vi.spyOn(harness.standIn.service.public.songs, 'versions')
            .mockResolvedValueOnce({ok: false, error: {code: 'NO_ANSWER'}})
            .mockImplementationOnce(async input => ({ok: true, value: {songs: input.ids.map(id => ({id, version: 3}))}}))
        expect(await askVersions(harness.standIn.service, ids)).toEqual(ids.slice(0, 50))
        expect(versions.mock.calls.map(([input]) => input.ids.length)).toEqual([50, 1])
        expect(versionsShown.get(ids[50])).toBe(3)
        expect(versionsShown.has(ids[0])).toBe(false)
    })

    it('keeps the newer answer when an older one comes back after it', async () => {
        harness = await startHarness({signedIn: false})
        const [id] = idsFrom(100, 1)
        let release: () => void = () => {}
        vi.spyOn(harness.standIn.service.public.songs, 'versions')
            .mockImplementationOnce(async input => {
                await new Promise<void>(resolve => { release = resolve })
                return {ok: true, value: {songs: input.ids.map(one => ({id: one, version: 1}))}}
            })
            .mockImplementationOnce(async input => ({ok: true, value: {songs: input.ids.map(one => ({id: one, version: 2}))}}))
        const older = askVersions(harness.standIn.service, [id])
        await askVersions(harness.standIn.service, [id])
        expect(versionsShown.get(id)).toBe(2)
        release()
        await older
        expect(versionsShown.get(id)).toBe(2)
    })
})
