import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

// What the person's own songs show of the Song Library (the interface study, 3.8, and the
// additions A6 and A17): in a Songs panel, a Download's "⋯" opens the song it came from in the
// Song Library, a Download whose author published a newer version carries a mark and offers the
// new version as a new song, the panel asks the service once for all its Downloads, and its
// search can keep only the person's own songs or only their Downloads. Against the stand-in of the
// music App Service (test/musicHarness.svelte.ts).

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({
    resolve: (path: string, params: Record<string, string> = {}) => path.replace(/\[(\w+)=\w+\]/g, (_found, key: string) => params[key] ?? ''),
    base: '',
}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {ANA, startHarness, type Harness} from './musicHarness.svelte'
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
import {buildComposedSong} from './builders'

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let harness: Harness | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted = mount(component, {target, props})
    flushSync()
}

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const toasts = () => logger.toasts.map(toast => toast.text)
const fileOf = (name: string) => new File([encodeSongFile({...buildComposedSong().serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
const noop = () => {}
/** A row's name, without its tooltip. */
const nameOf = (row: Element) => text(row.querySelector('.song-name > div'))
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
    const again = await h.standIn.service.library.publishAgain({id: first, title: 'Starfall Overture', categories: [], file})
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
    it('asks the service once for the panel\'s Downloads, and marks the one with a newer version', async () => {
        harness = await startHarness({signedIn: false})
        const {first, second} = await library(harness)
        const songs = await ownSongs([
            {name: 'Old Starfall', from: {id: first, version: 1}},
            {name: 'My Moonlit Path', from: {id: second, version: 1}},
            {name: 'My Own Tune'},
        ])
        const versions = vi.spyOn(harness.standIn.service.public.songs, 'versions')
        showPanel(songs)
        await vi.waitFor(() => expect(rowOf('Old Starfall').querySelector('[data-newer-version]')).not.toBeNull())
        expect(versions).toHaveBeenCalledTimes(1)
        expect(versions.mock.calls[0][0].ids).toEqual(expect.arrayContaining([first, second]))
        expect(versions.mock.calls[0][0].ids).toHaveLength(2)
        expect(rowOf('Old Starfall').querySelector('[data-newer-version]')?.getAttribute('aria-label')).toBe('A newer version is in the Song Library')
        expect(rowOf('My Moonlit Path').querySelector('[data-newer-version]')).toBeNull()
        expect(rowOf('My Own Tune').querySelector('[data-newer-version]')).toBeNull()
        await vi.waitFor(() => expect(menuOf('Old Starfall')).toEqual(expect.arrayContaining(['Open in the Song Library', 'Download the new version'])))
        expect(menuOf('My Moonlit Path')).toContain('Open in the Song Library')
        expect(menuOf('My Moonlit Path')).not.toContain('Download the new version')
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
        expect(goto).toHaveBeenLastCalledWith(`/library/song?id=${second}`)
    })

    it('downloads the new version as a new song beside the old one, and the mark goes', async () => {
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        const songs = await ownSongs([{name: 'Old Starfall', from: {id: first, version: 1}}])
        showPanel(songs, 'composer')
        await vi.waitFor(() => expect(menuOf('Old Starfall')).toContain('Download the new version'))
        menuRow('Old Starfall', 'Download the new version').click()
        await vi.waitFor(() => expect(toasts()).toContain('The new version of "Starfall Overture" is in your songs now.'))
        const copies = (await songService.getSongs()).filter(song => song.library?.downloadedFrom?.id === first)
        expect(copies.map(copy => copy.library?.downloadedFrom?.version).sort()).toEqual([1, 2])
        await vi.waitFor(() => expect(rowOf('Old Starfall').querySelector('[data-newer-version]')).toBeNull())
    })

    it('asks nothing, and shows no filter, in a panel with no Download', async () => {
        harness = await startHarness({signedIn: false})
        await library(harness)
        const versions = vi.spyOn(harness.standIn.service.public.songs, 'versions')
        const songs = await ownSongs([{name: 'My Own Tune'}])
        showPanel(songs)
        await vi.waitFor(() => expect(rowNames()).toEqual(['My Own Tune']))
        await vi.waitFor(() => expect(menuOf('My Own Tune')).toContain('Rename'))
        expect(target.querySelector('.origin-filter')).toBeNull()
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
        await vi.waitFor(() => expect(target.querySelector('.origin-filter')).not.toBeNull())
        const option = (name: string) => {
            const found = target.querySelector<HTMLButtonElement>(`.origin-filter button[aria-label="${name}"]`)
            if (found === null) throw new Error(`no option "${name}"`)
            return found
        }
        expect(target.querySelector('.origin-filter [role="radiogroup"], .origin-filter [aria-label="Show songs by where they came from"]')).not.toBeNull()
        option('Downloaded from the Song Library').click()
        flushSync()
        expect(rowNames().sort()).toEqual(['My Moonlit Path', 'Old Starfall'])
        option('Songs you made').click()
        flushSync()
        expect(rowNames()).toEqual(['My Own Tune'])
        option('All songs').click()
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
        const chip = (value: string) => {
            const found = target.querySelector<HTMLButtonElement>(`.song-filters button[data-value="${value}"]`)
            if (found === null) throw new Error(`no chip "${value}" in: ${text()}`)
            return found
        }
        await vi.waitFor(() => expect(chip('downloads').textContent?.trim()).toBe('Downloads'))
        expect([...target.querySelectorAll('.song-filters button')].map(one => text(one))).toEqual(['All', 'Account', 'Device', 'Yours', 'Downloads'])
        // The slider of before is not shown signed in.
        expect(target.querySelector('.origin-filter')).toBeNull()
        const press = (value: string) => {
            chip(value).click()
            flushSync()
        }
        press('mine')
        expect(rowNames().sort()).toEqual(['Another Tune', 'My Own Tune'])
        press('device')
        expect(rowNames()).toEqual(['Another Tune'])
        expect(['all', 'account', 'device', 'mine', 'downloads'].map(value => chip(value).getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'true', 'false'])
        press('downloads')
        expect(rowNames()).toEqual(['Old Starfall'])
        press('account')
        expect(rowNames()).toEqual([])
        press('downloads')
        expect(rowNames()).toEqual(['My Own Tune'])
        press('all')
        expect(rowNames()).toHaveLength(3)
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
        await vi.waitFor(() => expect(target.querySelector('.song-filters')).not.toBeNull())
        expect([...target.querySelectorAll('.song-filters button')].map(one => text(one))).toEqual(['All', 'Account', 'Device'])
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
        await vi.waitFor(() => expect(menuOf('Old Starfall')).toContain('Download the new version'))
        // A copy of the new version came meanwhile, synced from another device, before the panel read its songs again.
        await songService.addSong({...buildComposedSong().serialize(), name: 'Starfall Overture', library: {downloadedFrom: {id: first, version: 2}}})
        menuRow('Old Starfall', 'Download the new version').click()
        await vi.waitFor(() => expect(toasts()).toContain('The new version of "Starfall Overture" is already in your songs.'))
        const copies = (await songService.getSongs()).filter(song => song.library?.downloadedFrom?.id === first)
        expect(copies.map(copy => copy.library?.downloadedFrom?.version).sort()).toEqual([1, 2])
        expect(harness.standIn.calls).not.toContain('library.countDownload')
    })

    it('keeps no song by its choice once the switch is off', async () => {
        harness = await startHarness({signedIn: false})
        const {first} = await library(harness)
        const songs = await ownSongs([{name: 'Old Starfall', from: {id: first, version: 1}}, {name: 'My Own Tune'}])
        showPanel(songs)
        await vi.waitFor(() => expect(target.querySelector('.origin-filter')).not.toBeNull())
        target.querySelector<HTMLButtonElement>('.origin-filter button[aria-label="Songs you made"]')?.click()
        flushSync()
        expect(rowNames()).toEqual(['My Own Tune'])
        harness.stop()
        harness = null
        flushSync()
        await vi.waitFor(() => expect(rowNames().sort()).toEqual(['My Own Tune', 'Old Starfall']))
        expect(target.querySelector('.origin-filter')).toBeNull()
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
