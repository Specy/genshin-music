import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// With the switch off (every build with no music service, src/lib/music/switch.svelte.ts), the
// Player's Library tab is hidden, and nothing of the Song Library's tab, nor of what it keeps,
// is loaded. Each module below says when it is.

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
    it('hides the Library rail item and panel, and loads or fetches nothing of the Song Library', async () => {
        const fetched = vi.spyOn(globalThis, 'fetch')
        showMenu()
        expect(target.querySelector('[aria-label="Open library menu"]')).toBeNull()
        const panel = [...target.querySelectorAll('.menu-panel')].find(one => text(one.querySelector('.menu-title')) === 'Library')
        expect(panel).toBeUndefined()
        expect(target.querySelector('.library-tab')).toBeNull()
        expect(target.querySelector('input.library-search-input')).toBeNull()
        flushSync()
        for (const name of ['PlayerLibraryTab', 'ReaderCheck', 'readerCheck', 'proofWork', 'proof.worker']) {
            expect(loaded.has(name), name).toBe(false)
        }
        expect(fetched).not.toHaveBeenCalled()
    })
})
