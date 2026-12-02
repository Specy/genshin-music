import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative} from 'node:path'

// With the switch off (src/lib/music/switch.svelte.ts) nothing of where songs are kept is loaded:
// not the marks, the status line, the filter or the menu rows, and not the logic behind them
// (src/lib/music/places.ts), which reads sync. The rows and panels that place them import no more
// than the switch. With it on and nobody signed in, only the status line's one line is.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/PlaceMark.svelte', track('PlaceMark'))
vi.mock('../src/lib/components/music/PlaceStatus.svelte', track('PlaceStatus'))
vi.mock('../src/lib/components/music/PlaceFilter.svelte', track('PlaceFilter'))
vi.mock('../src/lib/components/music/PlaceMenuRow.svelte', track('PlaceMenuRow'))
vi.mock('../src/lib/components/music/BackupPlaceLine.svelte', track('BackupPlaceLine'))
vi.mock('../src/lib/music/places', track('places'))
vi.mock('../src/lib/music/placeMarks.svelte', track('placeMarks'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: ''}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))

import SongMenu from '../src/lib/components/SongMenu.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {sayWithPlace, remindToBackUp} from '../src/lib/music/songPlaces.svelte'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted = mount(component, {target, props})
    flushSync()
}

const settle = () => new Promise(resolve => setTimeout(resolve, 30))

beforeEach(async () => {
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

describe('where songs are kept, with the switch off', () => {
    it('a Songs panel full of rows loads nothing of it', async () => {
        const noop = () => {}
        show(SongMenu, {
            songs: [{id: 'song-1', folderId: null, name: 'Starfall Overture', type: 'composed', _thisIsNotASerializedSong: null}],
            SongComponent: PlayerSongRow,
            componentProps: {folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop}},
            baseType: 'composed',
        })
        await settle()
        expect(target.textContent).toContain('Starfall Overture')
        expect(loaded).toEqual(new Set())
    })

    it('says a song added as it did, and reminds to back up, at once and loading nothing', () => {
        const said: string[] = []
        sayWithPlace('Imported 7 songs', text => said.push(text), ['song-1'])
        remindToBackUp(() => said.push('Back up'))
        expect(said).toEqual(['Imported 7 songs', 'Back up'])
        expect(loaded).toEqual(new Set())
    })

    it('is imported only by the parts that are shown behind the switch', () => {
        const root = join(__dirname, '..', 'src')
        const staticImport = /^\s*import\s[^;]*?from\s+['"][^'"]*(music\/places|music\/placeMarks\.svelte|Place(Mark|Status|Filter|MenuRow)\.svelte|BackupPlaceLine\.svelte)['"]/m
        const importers = sources(root)
            .map(path => relative(root, path).replaceAll('\\', '/'))
            .filter(path => staticImport.test(readFileSync(join(root, path), 'utf8')))
            .sort()
        expect(importers.length).toBeGreaterThan(0)
        for (const importer of importers)
            expect(importer.startsWith('lib/components/music/'), importer).toBe(true)
    })
})

describe('where songs are kept, with the switch on and nobody signed in', () => {
    it('a Songs panel full of rows loads only the status line, for its one line', async () => {
        loaded.clear()
        const {musicAppStandIn} = await import('../src/lib/music/standIn')
        music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
        music.ready = true
        music.signedIn = false
        try {
            const noop = () => {}
            show(SongMenu, {
                songs: [{id: 'song-1', folderId: null, name: 'Starfall Overture', type: 'composed', _thisIsNotASerializedSong: null}],
                SongComponent: PlayerSongRow,
                componentProps: {folders: [], currentSongId: null, functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop}},
                baseType: 'composed',
            })
            await settle()
            expect(target.textContent).toContain('Starfall Overture')
            expect(loaded.has('PlaceStatus')).toBe(true)
            for (const part of ['PlaceMark', 'PlaceFilter', 'PlaceMenuRow', 'placeMarks', 'BackupPlaceLine'])
                expect(loaded.has(part), part).toBe(false)
            expect(target.querySelector('[data-place-mark], .place-filter')).toBeNull()
        } finally {
            music.service = null
            music.ready = false
        }
    })
})
