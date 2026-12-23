import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative} from 'node:path'

// With the switch off (src/lib/music/switch.svelte.ts) nothing of listening is loaded: not the
// Listen button nor the mini player, not the store of what is listened to, and not the playback
// and the audio behind it. Each module below says when it is. The one page that listens with the
// switch off is the Sheet Visualizer, whose songs are the App's own (ListenRequest.local): it
// loads listening with its own route, and no other page loads it.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/ListenButton.svelte', track('ListenButton'))
vi.mock('../src/lib/components/music/MiniPlayer.svelte', track('MiniPlayer'))
vi.mock('../src/lib/stores/ListenStore.svelte', track('ListenStore'))
vi.mock('../src/lib/music/listen/playback', track('playback'))
vi.mock('../src/lib/music/listen/appAudio', track('appAudio'))
vi.mock('../src/lib/music/listen/time', track('time'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))

import MusicOnly from '../src/lib/components/music/MusicOnly.svelte'
import SimpleMenu from '../src/lib/components/shell/SimpleMenu.svelte'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted = mount(component, {target, props})
    flushSync()
}

/** Lets a dynamic import that something started come back. */
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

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
})

/** Every source file under `dir`. */
function sources(dir: string): string[] {
    return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return sources(path)
        return /\.(ts|svelte)$/.test(entry.name) ? [path] : []
    })
}

describe('listening, with the switch off', () => {
    it('a page that places the mini player behind the switch shows and loads nothing of it', async () => {
        show(MusicOnly, {load: () => import('../src/lib/components/music/MiniPlayer.svelte')})
        await settle()
        expect(target.innerHTML.replace(/<!---->/g, '').trim()).toBe('')
        expect(loaded).toEqual(new Set())
    })

    it('the rail of plain pages loads nothing of it', async () => {
        show(SimpleMenu, {})
        await settle()
        expect(loaded).toEqual(new Set())
    })

    it('is imported only by the parts that are shown behind the switch', () => {
        const root = join(__dirname, '..', 'src')
        const importers = sources(root)
            .map(path => relative(root, path).replaceAll('\\', '/'))
            .filter(path => !path.startsWith('lib/music/listen/'))
            .filter(path => /ListenStore\.svelte|music\/listen\/|ListenButton\.svelte|MiniPlayer\.svelte/.test(readFileSync(join(root, path), 'utf8')))
            .sort()
        expect(importers).toContain('lib/components/music/ListenButton.svelte')
        expect(importers).toContain('lib/components/music/MiniPlayer.svelte')
        // The Sheet Visualizer's page and the follower of its sheet, which the Song Library's sheet
        // shares: they listen to the App's own songs, with the switch on or off.
        const sheetVisualizer = ['lib/components/pages/SheetVisualizer/sheetFollow.svelte.ts', 'routes/sheet-visualizer/+page.svelte']
        for (const importer of sheetVisualizer) expect(importers).toContain(importer)
        // The VSRG pages' background song (ADR-0026), the same way: the App's own songs, played by a
        // listen of the page's own, never ListenStore's.
        const vsrg = ['lib/audio/VsrgRunAudio.ts', 'routes/vsrg-player/+page.svelte']
        for (const importer of vsrg) expect(importers).toContain(importer)
        const ownSongs = [...sheetVisualizer, ...vsrg]
        // The music parts, each loaded behind the switch (MusicOnly, which imports none of it), and
        // the store they share.
        for (const importer of importers.filter(importer => !ownSongs.includes(importer))) {
            expect(importer === 'lib/stores/ListenStore.svelte.ts' || importer.startsWith('lib/components/music/'), importer).toBe(true)
            expect(importer).not.toBe('lib/components/music/MusicOnly.svelte')
        }
        // The follower brings the store with it: only that page and the Song Library's sheet, a
        // music part, import it.
        const followers = sources(root)
            .map(path => relative(root, path).replaceAll('\\', '/'))
            .filter(path => /from '[^']*sheetFollow\.svelte'/.test(readFileSync(join(root, path), 'utf8')))
            .sort()
        expect(followers).toEqual(['lib/components/music/library/SongSheet.svelte', 'routes/sheet-visualizer/+page.svelte'])
    })

    it('and the mini player loads, once the switch is on', async () => {
        music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
        try {
            show(MusicOnly, {load: () => import('../src/lib/components/music/MiniPlayer.svelte')})
            await vi.waitFor(() => expect(loaded).toEqual(new Set(['MiniPlayer', 'ListenStore', 'playback', 'appAudio', 'time'])), {timeout: 10000})
            // Nothing is listened to yet, so nothing shows.
            expect(target.querySelector('.mini-player')).toBeNull()
        } finally {
            music.service = null
        }
    })
})
