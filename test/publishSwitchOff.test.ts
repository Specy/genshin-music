import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative} from 'node:path'

// With the switch off (every build with no music service, src/lib/music/switch.svelte.ts), each
// place publishing touched behaves as it did before: the address /library/publish is "page not
// found" and is prerendered only where /library is; the Songs panels' rows of the Player and the
// composer offer no publishing, and the composer's Songs panel no button for the open song; and
// nothing of publishing is loaded. Each module below says when it is.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/library/PublishPage.svelte', track('PublishPage'))
vi.mock('../src/lib/components/music/library/PublishMenuRow.svelte', track('PublishMenuRow'))
vi.mock('../src/lib/components/music/library/PublishOpenSong.svelte', track('PublishOpenSong'))
vi.mock('../src/lib/music/library/publish.svelte', track('publish'))
vi.mock('../src/lib/music/library/publishFacts', track('publishFacts'))
vi.mock('../src/lib/music/library/rowDownloads.svelte', track('rowDownloads'))
vi.mock('../src/lib/music/library/unedited.svelte', track('unedited'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: ''}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/library/publish?song=song-1'), state: {}, status: 200}}))
vi.mock('$app/environment', () => ({browser: true, dev: true, building: false}))

import PublishRoute from '../src/routes/[library=library]/publish/+page.svelte'
import * as publishRouteOptions from '../src/routes/[library=library]/publish/+page'
import SongMenu from '../src/lib/components/SongMenu.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import ComposerSongRow from '../src/lib/components/pages/Composer/ComposerSongRow.svelte'
import {music, startMusic} from '../src/lib/music/switch.svelte'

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
const song = {id: 'song-1', folderId: null, name: 'Starfall Overture', type: 'composed', _thisIsNotASerializedSong: null} as const

describe('publishing, with the switch off', () => {
    it('/library/publish on the development server with the demo off is the App\'s "page not found", and marks no page visited', () => {
        show(PublishRoute, {})
        expect(target.textContent).toContain('404')
        expect(target.querySelector('.publish-page, .publish-end')).toBeNull()
        expect(localStorage.length).toBe(0)
        expect(loaded).toEqual(new Set())
    })

    it('/library/publish is there only where /library is: prerendered here, as the development server keeps it for the demo', () => {
        expect(publishRouteOptions.prerender).toBe(true)
        expect(publishRouteOptions.entries()).toEqual([{library: 'library'}])
    })

    it('the rows of the Player and the composer offer no publishing, and load nothing of it', () => {
        for (const SongComponent of [PlayerSongRow, ComposerSongRow]) {
            show(SongMenu, {
                songs: [song],
                SongComponent,
                componentProps: {folders: [], currentSongId: 'song-1', functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, loadSong: noop, downloadSong: noop, exportSongAudio: noop}},
                baseType: 'composed',
            })
            expect(target.textContent).toContain('Starfall Overture')
            expect(target.textContent).not.toContain('Publish')
            if (mounted !== null) unmount(mounted)
            mounted = null
        }
        expect(loaded).toEqual(new Set())
    })

    it('is imported only by the parts that are shown behind the switch, and placed by the rows and the composer\'s panel as parts', () => {
        const root = join(__dirname, '..', 'src')
        // A type alone is erased from the build, so `import type` loads nothing.
        const staticImport = /^\s*import\s(?!type\s)[^;]*?from\s+['"][^'"]*(library\/publish\.svelte|library\/publishFacts|library\/rowDownloads\.svelte|library\/unedited\.svelte|PublishPage\.svelte|PublishMenuRow\.svelte|PublishOpenSong\.svelte)['"]/m
        const importers = sources(root)
            .map(path => relative(root, path).replaceAll('\\', '/'))
            .filter(path => staticImport.test(readFileSync(join(root, path), 'utf8')))
            .sort()
        expect(importers.length).toBeGreaterThan(0)
        for (const importer of importers)
            expect(importer.startsWith('lib/components/music/') || importer.startsWith('lib/music/'), importer).toBe(true)
        for (const [shown, part] of [
            ['lib/components/pages/Player/PlayerSongRow.svelte', 'PublishMenuRow'],
            ['lib/components/pages/Composer/ComposerSongRow.svelte', 'PublishMenuRow'],
            ['lib/components/pages/Composer/ComposerMenu.svelte', 'PublishOpenSong'],
        ] as const) {
            const source = readFileSync(join(root, shown), 'utf8')
            expect(staticImport.test(source), shown).toBe(false)
            expect(placesAsPart(source, part), shown).toBe(true)
        }
    })
})
