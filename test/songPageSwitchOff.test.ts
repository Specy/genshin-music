import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative} from 'node:path'

// With the switch off (every build with no music service, src/lib/music/switch.svelte.ts), each
// place a Published Song's page touched behaves as it did before: the address /library/song is
// "page not found" and is prerendered only where /library is, the Songs panels and their rows show
// nothing of the Song Library and ask nothing, no song is handed to the Player, and nothing of the
// page, its Reviews, its reports or its actions is loaded. Each module below says when it is.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/library/SongPage.svelte', track('SongPage'))
vi.mock('../src/lib/components/music/library/SongSheet.svelte', track('SongSheet'))
vi.mock('../src/lib/components/music/library/SongCard.svelte', track('SongCard'))
vi.mock('../src/lib/components/music/library/ReviewsSummary.svelte', track('ReviewsSummary'))
vi.mock('../src/lib/components/music/library/YourReview.svelte', track('YourReview'))
vi.mock('../src/lib/components/music/library/OriginFilter.svelte', track('OriginFilter'))
vi.mock('../src/lib/components/music/library/SongFilterMenu.svelte', track('SongFilterMenu'))
vi.mock('../src/lib/components/music/library/DownloadMark.svelte', track('DownloadMark'))
vi.mock('../src/lib/components/music/library/DownloadMenuRows.svelte', track('DownloadMenuRows'))
vi.mock('../src/lib/components/music/ReportNote.svelte', track('ReportNote'))
vi.mock('../src/lib/music/report.svelte', track('report'))
vi.mock('../src/lib/music/library/review.svelte', track('review'))
vi.mock('../src/lib/music/library/songActions', track('songActions'))
vi.mock('../src/lib/music/library/ownDownloads.svelte', track('ownDownloads'))
vi.mock('../src/lib/music/library/songFacts.svelte', track('songFacts'))
vi.mock('../src/lib/music/library/download', track('download'))
vi.mock('../src/lib/stores/ListenStore.svelte', track('ListenStore'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: ''}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/library/song/song00000000000001'), params: {library: 'library', id: 'song00000000000001'}, state: {}, status: 200}}))
vi.mock('$app/environment', () => ({browser: true, dev: true, building: false}))

import SongRoute from '../src/routes/[library=library]/song/[id]/[[slug]]/+page.svelte'
import * as songRouteOptions from '../src/routes/[library=library]/song/[id]/[[slug]]/+page'
import SongMenu from '../src/lib/components/SongMenu.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import ComposerSongRow from '../src/lib/components/pages/Composer/ComposerSongRow.svelte'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {openInPlayer, playUnsavedInPlayer} from '../src/lib/stores/PlayerSongRoute'
import {RecordedSong} from '../src/lib/core/Songs/RecordedSong'
import {goto} from '$app/navigation'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted = mount(component, {target, props})
    flushSync()
}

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

function sources(dir: string): string[] {
    return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return sources(path)
        return /\.(ts|svelte)$/.test(entry.name) ? [path] : []
    })
}

/**
 * Whether `source` places the part `part` (a pattern of its file's name) through MusicPart: its
 * loader written in the part's `load`, or named once in the file and passed to it.
 */
function placesAsPart(source: string, part: string): boolean {
    if (new RegExp(`<MusicPart\\s[^>]*load=\\{\\(\\) => import\\('[^']*library/${part}\\.svelte'\\)\\}`).test(source)) return true
    const named = new RegExp(`const (\\w+) = \\(\\) => import\\('[^']*library/${part}\\.svelte'\\)`).exec(source)
    return named !== null && new RegExp(`<MusicPart\\s[^>]*load=\\{${named[1]}\\}`).test(source)
}

const noop = () => {}
const download = {id: 'song-1', folderId: null, name: 'Starfall Overture', type: 'composed', _thisIsNotASerializedSong: null} as const

describe('a Published Song\'s page, with the switch off', () => {
    it('/library/song on the development server with the demo off is the App\'s "page not found", and marks no page visited', () => {
        // What the route's load gives where the switch is off: nothing rendered on the server.
        show(SongRoute, {data: {rendered: null}})
        expect(target.textContent).toContain('404')
        expect(target.querySelector('.song-page, .song-placeholder')).toBeNull()
        expect(localStorage.length).toBe(0)
        expect(loaded).toEqual(new Set())
    })

    it('/library/song/<id> is there only where /library is, and rendered for each request, never prerendered: there is one for each song', () => {
        expect(songRouteOptions.prerender).toBe(false)
    })

    it('a Songs panel of the Player and of the composer, a Download among its rows, loads and asks nothing of the Song Library', () => {
        show(SongMenu, {
            songs: [download],
            SongComponent: PlayerSongRow,
            componentProps: {folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop}},
            baseType: 'composed',
        })
        expect(target.textContent).toContain('Starfall Overture')
        expect(target.textContent).not.toContain('Open in the Song Library')
        expect(target.querySelector('.origin-filter, [data-newer-version]')).toBeNull()
        if (mounted !== null) unmount(mounted)
        mounted = null
        show(SongMenu, {
            songs: [download],
            SongComponent: ComposerSongRow,
            componentProps: {folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, loadSong: noop, downloadSong: noop, exportSongAudio: noop}},
            baseType: 'composed',
        })
        expect(target.textContent).toContain('Starfall Overture')
        expect(target.textContent).not.toContain('Open in the Song Library')
        expect(loaded).toEqual(new Set())
    })

    it('hands no song to the Player, to play or to practise', async () => {
        await openInPlayer('song-1', 'practice')
        await playUnsavedInPlayer(new RecordedSong('Starfall Overture'))
        expect(goto).not.toHaveBeenCalled()
    })

    it('is imported only by the parts that are shown behind the switch', () => {
        const root = join(__dirname, '..', 'src')
        // A type alone is erased from the build, so `import type` loads nothing.
        const staticImport = /^\s*import\s(?!type\s)[^;]*?from\s+['"][^'"]*(music\/report\.svelte|library\/review\.svelte|library\/songActions|library\/ownDownloads\.svelte|library\/songFacts\.svelte|SongPage\.svelte|SongSheet\.svelte|SongCard\.svelte|ReviewsSummary\.svelte|YourReview\.svelte|ScoreInput\.svelte|FactPill\.svelte|OriginFilter\.svelte|SongFilterMenu\.svelte|DownloadMark\.svelte|DownloadMenuRows\.svelte|ReportNote\.svelte)['"]/m
        const importers = sources(root)
            .map(path => relative(root, path).replaceAll('\\', '/'))
            .filter(path => staticImport.test(readFileSync(join(root, path), 'utf8')))
            .sort()
        expect(importers.length).toBeGreaterThan(0)
        for (const importer of importers)
            expect(importer.startsWith('lib/components/music/') || importer.startsWith('lib/music/'), importer).toBe(true)
        // The rows and the panel place them as parts loaded behind the switch, never by import.
        for (const shown of ['lib/components/SongMenu.svelte', 'lib/components/pages/Player/PlayerSongRow.svelte', 'lib/components/pages/Composer/ComposerSongRow.svelte']) {
            const source = readFileSync(join(root, shown), 'utf8')
            expect(staticImport.test(source), shown).toBe(false)
            expect(placesAsPart(source, '(?:OriginFilter|DownloadMark)'), shown).toBe(true)
        }
    })
})
