import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// "View in my songs" from the Song Library: navigates to /player with a reveal hand-over
// (src/lib/stores/PlayerSongRoute.ts), opens the Songs panel and the folder holding the song,
// centers its `.song-row` in the list, focuses its title, and never starts playback.

vi.mock('$app/navigation', async () => {
    const {goTo} = await import('./libraryAddress.svelte')
    return {goto: vi.fn(goTo), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}
})
vi.mock('$app/paths', () => ({
    resolve: (path: string) => path,
    asset: (file: string) => `/${file}`,
}))
vi.mock('$app/state', async () => ({page: (await import('./libraryAddress.svelte')).testPage}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {openAt, testPage} from './libraryAddress.svelte'
import {reactiveProps, startHarness, type Harness} from './musicHarness.svelte'
import {goto} from '$app/navigation'
import {playHandedSong, revealInPlayer} from '../src/lib/stores/PlayerSongRoute'
import PlayerMenu from '../src/lib/components/pages/Player/PlayerMenu.svelte'
import {settingsService} from '../src/lib/core/Services/SettingsService'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {folderStore} from '../src/lib/stores/FoldersStore.svelte'
import {playerStore} from '../src/lib/stores/PlayerStore.svelte'
import {_folderService} from '../src/lib/core/Services/FolderService'
import {Folder} from '../src/lib/core/Folder'
import type {SongStorable} from '../src/lib/core/Songs/Song.svelte'

let harness: Harness | null = null
let mounted: ReturnType<typeof mount> | null = null
let target: HTMLDivElement

function storable(id: string, name: string, type: SongStorable['type'] = 'composed', folderId: string | null = null): SongStorable {
    return {id, folderId, name, type, _thisIsNotASerializedSong: null}
}

const text = (element: Element | null = target) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

const folderButton = (name: string) => {
    const found = [...target.querySelectorAll<HTMLElement>('.folder-header-button')].find(
        el => text(el.querySelector('.folder-name')) === name
    )
    if (found === undefined) throw new Error(`no folder "${name}" in: ${text()}`)
    return found
}

const folderExpanded = (name: string) => folderButton(name).getAttribute('aria-expanded') === 'true'

function mountPlayerMenu(initialReveal: {readonly id: string} | null = null) {
    const functions = {
        addSong: vi.fn(),
        removeSong: vi.fn(),
        renameSong: vi.fn(),
        handleSettingChange: vi.fn(),
        changeVolume: vi.fn(),
        changeInstrumentSettings: vi.fn(),
        exportSongAudio: vi.fn(),
    }
    const props = reactiveProps({
        functions,
        data: {settings: settingsService.getDefaultPlayerSettings()},
        recording: false,
        revealSong: initialReveal,
    })
    mounted = mount(PlayerMenu, {target, props})
    flushSync()
    return props
}

const realAnimate = Element.prototype.animate

beforeEach(() => {
    Element.prototype.animate = function () {
        return {cancel() {}, finish() {}, onfinish: null, currentTime: 0} as unknown as Animation
    }
    target = document.createElement('div')
    document.body.append(target)
    songsStore.songs.splice(0, songsStore.songs.length)
    folderStore.folders.splice(0, folderStore.folders.length)
    playerStore.resetSong()
    openAt('/player')
})

afterEach(() => {
    Element.prototype.animate = realAnimate
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    harness?.stop()
    harness = null
    songsStore.songs.splice(0, songsStore.songs.length)
    folderStore.folders.splice(0, folderStore.folders.length)
    playerStore.resetSong()
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    vi.restoreAllMocks()
    vi.mocked(goto).mockClear()
})

describe('PlayerSongRoute reveal hand-over', () => {
    it('navigates to /player with a reveal state, clears only handedSong, and reveals immediately without waiting for audio or playing', async () => {
        harness = await startHarness({signedIn: false})
        await revealInPlayer('song-42')
        expect(goto).toHaveBeenLastCalledWith('/player', {state: {handedSong: {reveal: 'song-42'}}})

        // Preserves any unrelated keys on page.state (such as closesOnBack layers) when clearing handedSong.
        testPage.state = {handedSong: {reveal: 'song-42'}, layers: ['layer-a']}
        const handed = testPage.state.handedSong!
        // `ready` never resolves — reveal must not block on instrument sample loading.
        const neverReady = new Promise<void>(() => {})
        const play = vi.fn()
        const reveal = vi.fn()

        const done = await playHandedSong(handed, {
            ready: neverReady,
            untouched: () => true,
            play,
            reveal,
        })
        expect(done).toBe(true)
        expect(goto).toHaveBeenLastCalledWith('', {shallow: true, replace: true, state: {layers: ['layer-a']}})
        expect(reveal).toHaveBeenCalledWith('song-42')
        expect(play).not.toHaveBeenCalled()
    })

    it('does nothing if the person already interacted with the Player before the hand-over settled', async () => {
        harness = await startHarness({signedIn: false})
        testPage.state = {handedSong: {reveal: 'song-42'}}
        const reveal = vi.fn()
        const play = vi.fn()

        const done = await playHandedSong(testPage.state.handedSong!, {
            ready: Promise.resolve(),
            untouched: () => false,
            play,
            reveal,
        })
        expect(done).toBe(false)
        expect(reveal).not.toHaveBeenCalled()
        expect(play).not.toHaveBeenCalled()
        // History state is still cleared so Back/Forward does not retry it.
        expect(goto).toHaveBeenLastCalledWith('', {shallow: true, replace: true, state: {}})
    })
})

describe('PlayerMenu and SongMenu reveal', () => {
    it('opens the Songs panel, expands only the folder containing a custom-folder song, centers its row, focuses it, highlights it, and does not play it', async () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        try {
            const scrolled: {el: Element; arg: unknown}[] = []
            Element.prototype.scrollIntoView = function (this: Element, arg?: unknown) {
                scrolled.push({el: this, arg})
            }

            folderStore.folders.push(
                new Folder('Favorites', 'folder-fav'),
                new Folder('Other', 'folder-other')
            )
            songsStore.songs.push(
                storable('song-comp', 'Loose Composed', 'composed', null),
                storable('song-rec', 'Loose Recorded', 'recorded', null),
                storable('song-fav', 'Starfall Overture', 'composed', 'folder-fav'),
                storable('song-other', 'Other Song', 'composed', 'folder-other')
            )

            mountPlayerMenu({id: 'song-fav'})

            // Menu starts open on the Songs panel; no song is played.
            expect(target.querySelector('.side-menu')?.classList.contains('side-menu-open')).toBe(true)
            expect(playerStore.song).toBeNull()
            expect(playerStore.eventType).toBe('stop')

            // Only the song's own folder is expanded.
            expect(folderExpanded('Favorites')).toBe(true)
            expect(folderExpanded('Other')).toBe(false)
            expect(folderExpanded('Composed')).toBe(false)
            expect(folderExpanded('Recorded')).toBe(false)

            await vi.waitFor(() => expect(scrolled).toHaveLength(1))
            const row = target.querySelector<HTMLElement>('[data-song-row="song-fav"]')
            expect(row).not.toBeNull()
            // Scrolls the laid-out `.song-row` element, never the `display: contents` `.song-press` wrapper.
            expect(scrolled[0].el).toBe(row)
            expect(scrolled[0].el.classList.contains('song-row')).toBe(true)
            expect(scrolled[0].arg).toEqual({block: 'center', inline: 'nearest'})
            // Focus lands on the song's title button.
            expect(document.activeElement).toBe(row?.querySelector('.song-row-title'))
            // Highlight class is applied and clears after 2 seconds.
            expect(row?.parentElement?.classList.contains('song-row-revealed')).toBe(true)
            vi.advanceTimersByTime(2000)
            flushSync()
            expect(row?.parentElement?.classList.contains('song-row-revealed')).toBe(false)
        } finally {
            vi.useRealTimers()
        }
    })

    it('opens the default Composed or Recorded folder for an unfoldered song', async () => {
        const scrolled: Element[] = []
        Element.prototype.scrollIntoView = function (this: Element) {
            scrolled.push(this)
        }

        folderStore.folders.push(new Folder('Favorites', 'folder-fav'))
        songsStore.songs.push(
            storable('song-comp', 'Unfoldered Composed', 'composed', null),
            storable('song-rec', 'Unfoldered Recorded', 'recorded', null),
            storable('song-fav', 'Foldered Song', 'composed', 'folder-fav')
        )

        mountPlayerMenu({id: 'song-rec'})
        expect(folderExpanded('Recorded')).toBe(true)
        expect(folderExpanded('Composed')).toBe(false)
        expect(folderExpanded('Favorites')).toBe(false)
        await vi.waitFor(() => expect(scrolled).toHaveLength(1))
        expect(scrolled[0]).toBe(target.querySelector('[data-song-row="song-rec"]'))
    })

    it('does not reopen the folder if the user collapses it and later searches and clears the search', async () => {
        const scrolled: Element[] = []
        Element.prototype.scrollIntoView = function (this: Element) {
            scrolled.push(this)
        }

        songsStore.songs.push(
            storable('song-1', 'Moonlit Path', 'composed', null),
            storable('song-2', 'River Song', 'composed', null)
        )

        mountPlayerMenu({id: 'song-1'})
        await vi.waitFor(() => expect(scrolled).toHaveLength(1))
        expect(folderExpanded('Composed')).toBe(true)

        // Collapse Composed manually.
        folderButton('Composed').click()
        flushSync()
        expect(folderExpanded('Composed')).toBe(false)

        // Filter out the song, then clear the search: Composed must stay collapsed.
        const input = target.querySelector<HTMLInputElement>('.song-menu-search-row input')!
        input.value = 'River'
        input.dispatchEvent(new Event('input', {bubbles: true}))
        flushSync()
        input.value = ''
        input.dispatchEvent(new Event('input', {bubbles: true}))
        flushSync()
        expect(folderExpanded('Composed')).toBe(false)
    })

    it('waits for songs and in-flight folder sync before opening and centering', async () => {
        const scrolled: Element[] = []
        Element.prototype.scrollIntoView = function (this: Element) {
            scrolled.push(this)
        }

        let releaseFolders: () => void = () => {}
        vi.spyOn(_folderService, 'getFolders').mockImplementation(
            () =>
                new Promise(resolve => {
                    releaseFolders = () =>
                        resolve([new Folder('Anime', 'folder-anime').serialize()])
                })
        )
        const folderSync = folderStore.sync()
        expect(folderStore.syncing).toBe(true)

        // Mount with songs not loaded yet.
        mountPlayerMenu({id: 'song-anime'})
        expect(folderExpanded('Composed')).toBe(false)
        expect(scrolled).toHaveLength(0)

        // Song arrives while folderStore.sync() is still in flight: must NOT fall back to Composed.
        songsStore.songs.push(storable('song-anime', 'Gurenge', 'composed', 'folder-anime'))
        flushSync()
        expect(folderExpanded('Composed')).toBe(false)
        expect(scrolled).toHaveLength(0)

        // Folder metadata finishes loading: Anime opens and the row centers.
        releaseFolders()
        await folderSync
        flushSync()
        expect(folderExpanded('Anime')).toBe(true)
        expect(folderExpanded('Composed')).toBe(false)
        await vi.waitFor(() => expect(scrolled).toHaveLength(1))
        expect(scrolled[0]).toBe(target.querySelector('[data-song-row="song-anime"]'))
    })

    it('cancels a pending reveal when the user closes the menu before songs load', async () => {
        const scrolled: Element[] = []
        Element.prototype.scrollIntoView = function (this: Element) {
            scrolled.push(this)
        }

        mountPlayerMenu({id: 'song-late'})
        // Close the menu before the song arrives.
        target.querySelector<HTMLButtonElement>('.close-menu')?.click()
        flushSync()
        expect(target.querySelector('.side-menu')?.classList.contains('side-menu-open')).toBe(false)

        songsStore.songs.push(storable('song-late', 'Late Song', 'composed', null))
        flushSync()
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(folderExpanded('Composed')).toBe(false)
        expect(scrolled).toHaveLength(0)
    })

    it('switches back to Songs, clears search, and centers when a new revealSong arrives later', async () => {
        const scrolled: Element[] = []
        Element.prototype.scrollIntoView = function (this: Element) {
            scrolled.push(this)
        }

        folderStore.folders.push(new Folder('Practice', 'folder-practice'))
        songsStore.songs.push(
            storable('song-1', 'Moonlit Path', 'composed', null),
            storable('song-2', 'Starfall Overture', 'composed', 'folder-practice')
        )

        const props = mountPlayerMenu(null)
        expect(target.querySelector('.side-menu')?.classList.contains('side-menu-open')).toBe(false)

        // Open Settings and leave a search query in Songs.
        target.querySelector<HTMLButtonElement>('[aria-label="Open songs menu"]')?.click()
        flushSync()
        const input = target.querySelector<HTMLInputElement>('.song-menu-search-row input')!
        input.value = 'Moonlit'
        input.dispatchEvent(new Event('input', {bubbles: true}))
        flushSync()
        target.querySelector<HTMLButtonElement>('[aria-label="Open settings menu"]')?.click()
        flushSync()

        // New reveal request arrives: switches to Songs, clears search, opens Practice, centers song-2.
        props.revealSong = {id: 'song-2'}
        flushSync()
        expect(target.querySelector('.side-menu')?.classList.contains('side-menu-open')).toBe(true)
        expect(input.value).toBe('')
        expect(folderExpanded('Practice')).toBe(true)
        await vi.waitFor(() => expect(scrolled).toHaveLength(1))
        expect(scrolled[0]).toBe(target.querySelector('[data-song-row="song-2"]'))
    })

    it('does not throw or open folders when the requested song is no longer on this device', async () => {
        const scrolled: Element[] = []
        Element.prototype.scrollIntoView = function (this: Element) {
            scrolled.push(this)
        }

        songsStore.songs.push(storable('song-other', 'Other Song', 'composed', null))
        mountPlayerMenu({id: 'song-deleted'})
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(folderExpanded('Composed')).toBe(false)
        expect(folderExpanded('Recorded')).toBe(false)
        expect(scrolled).toHaveLength(0)
        expect(playerStore.song).toBeNull()
    })
})
