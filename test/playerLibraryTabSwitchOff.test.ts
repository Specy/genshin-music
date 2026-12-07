import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// With the switch off (every build with no music service, src/lib/music/switch.svelte.ts), the
// Player's Library tab is the old one, exactly: the search of the old library and its rows, and
// nothing of the Song Library's tab, nor of what it keeps, is loaded. Each module below says when it is.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/library/PlayerLibraryTab.svelte', track('PlayerLibraryTab'))
vi.mock('../src/lib/components/music/library/ReaderCheck.svelte', track('ReaderCheck'))
vi.mock('../src/lib/music/library/readerCheck', track('readerCheck'))
vi.mock('../src/lib/music/library/proofWork', track('proofWork'))
vi.mock('../src/lib/music/library/proof.worker?worker', track('proof.worker'))
vi.mock('../src/lib/components/music/library/LibrarySongRow.svelte', track('LibrarySongRow'))
vi.mock('../src/lib/music/library/kept', track('kept'))
vi.mock('../src/lib/stores/ListenStore.svelte', track('ListenStore'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))

import PlayerMenu from '../src/lib/components/pages/Player/PlayerMenu.svelte'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {settingsService} from '../src/lib/core/Services/SettingsService'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

beforeEach(async () => {
    localStorage.clear()
    target = document.createElement('div')
    document.body.append(target)
    expect(await startMusic()).toBe(false)
    expect(music.on).toBe(false)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    vi.restoreAllMocks()
})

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
    mounted = mount(PlayerMenu, {target, props: {functions, data: {settings: settingsService.getDefaultPlayerSettings()}}})
    flushSync()
}

describe("the Player's Library tab, with the switch off", () => {
    it('is the old library: its words, its search box and buttons, and nothing of the Song Library renders or fetches', async () => {
        const fetched = vi.spyOn(globalThis, 'fetch')
        showMenu()
        target.querySelector<HTMLButtonElement>('[aria-label="Open library menu"]')?.click()
        flushSync()
        const panel = [...target.querySelectorAll('.menu-panel')].find(one => text(one.querySelector('.menu-title')) === 'Library')
        if (panel === undefined) throw new Error('no Library panel')
        expect(panel.classList.contains('menu-panel-visible')).toBe(true)
        const input = panel.querySelector<HTMLInputElement>('input.library-search-input')
        expect(input?.placeholder).toBe('Song name')
        expect(panel.querySelectorAll('button.library-search-btn')).toHaveLength(2)
        expect(text(panel)).toContain('Here you can find songs to learn')
        expect(panel.querySelector('.library-tab')).toBeNull()
        // The panel's own title, as before: the Song Library's compact head is not there.
        expect(panel.querySelector('.library-tab-head')).toBeNull()
        expect(text(panel)).not.toContain('Open Song Library')
        // Nothing waits to load: what the tab would load starts as its effects run, and they have.
        flushSync()
        for (const name of ['PlayerLibraryTab', 'ReaderCheck', 'readerCheck', 'proofWork', 'proof.worker']) {
            expect(loaded.has(name), name).toBe(false)
        }
        expect(fetched).not.toHaveBeenCalled()
    })

    it('searches the old library as it did, and lists what it answers', async () => {
        const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify([{name: 'Old Song', file: 'old-song', error: ''}])))
        showMenu()
        target.querySelector<HTMLButtonElement>('[aria-label="Open library menu"]')?.click()
        flushSync()
        const input = target.querySelector<HTMLInputElement>('input.library-search-input')
        if (input === null) throw new Error('no search box')
        input.value = 'moon'
        input.dispatchEvent(new Event('input', {bubbles: true}))
        input.dispatchEvent(new KeyboardEvent('keydown', {code: 'Enter', bubbles: true}))
        await vi.waitFor(() => expect(text(target.querySelector('.library-search-songs-wrapper'))).toBe('Old Song'))
        expect(fetched).toHaveBeenCalledWith('https://sky-music.herokuapp.com/api/songs?search=moon')
    })
})
