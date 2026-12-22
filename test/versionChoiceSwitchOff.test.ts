import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative} from 'node:path'

// With the switch off (src/lib/music/switch.svelte.ts) a song is never marked as changed on another
// device: every change to it goes on at once, as it did before sync, and an editor saves as it
// always did. Nothing of the choice of a version (src/lib/music/versions.svelte.ts and its dialog)
// or of an editor's sync (src/lib/music/editorSync.svelte.ts) is loaded. With it on:
// versionChoice.test.ts. Nor is the sync engine, which keeps an editor's save apart once a newer
// build took this tab's memory of sync over.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/music/versions.svelte', track('versions'))
vi.mock('../src/lib/music/editorSync.svelte', track('editorSync'))
vi.mock('../src/lib/components/music/VersionChoice.svelte', track('VersionChoice'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('../src/lib/sync/engine', track('engine'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn(async () => ({type: 'loaded', status: 200, data: {}}))}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))

import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {guarded, mustPickFirst} from '../src/lib/music/songGuard'
import {editorProbe} from './editorProbe.svelte'
import {buildComposedSong} from './builders'
import {writtenAsBegun} from '../src/lib/music/editorSession.svelte'
import {VsrgSong} from './imports'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

beforeEach(async () => {
    target = document.createElement('div')
    document.body.append(target)
    expect(await startMusic()).toBe(false)
    expect(music.on).toBe(false)
    loaded.clear()
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
})

const words = (element: Element) => element.textContent?.replace(/\s+/g, ' ').trim() ?? ''

function sources(dir: string): string[] {
    return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return sources(path)
        return /\.(ts|svelte)$/.test(entry.name) ? [path] : []
    })
}

describe('a changed song, with the switch off', () => {
    it('is never marked: a change goes on at once, in the same turn, loading nothing', () => {
        expect(mustPickFirst('song-1')).toBe(false)
        const changed = vi.fn()
        guarded('song-1', 'Starfall Overture', changed)
        expect(changed).toHaveBeenCalledTimes(1)
        expect(loaded).toEqual(new Set())
    })

    it('a row renames, deletes and edits as it did', async () => {
        const removeSong = vi.fn()
        const renameSong = vi.fn()
        mounted = mount(PlayerSongRow, {
            target,
            props: {
                data: {id: 'song-1', folderId: null, name: 'Starfall Overture', type: 'composed', _thisIsNotASerializedSong: null},
                folders: [],
                currentSongId: null,
                functions: {removeSong, renameSong, toggleMenu: () => {}, downloadSong: () => {}, exportSongAudio: () => {}},
            },
        })
        flushSync()
        const button = (text: string) => [...target.querySelectorAll<HTMLButtonElement>('button')].find(one => words(one) === text)
        if (button('Rename') === undefined) target.querySelector<HTMLButtonElement>('.floating-dropdown > button')?.click()
        flushSync()
        button('Rename')?.click()
        flushSync()
        expect(target.querySelector('.song-rename')).not.toBeNull()
        button('Save')?.click()
        expect(renameSong).toHaveBeenCalledWith('Starfall Overture', 'song-1')
        button('Delete')?.click()
        expect(removeSong).toHaveBeenCalledWith('Starfall Overture', 'song-1')
        // Nothing holds "Edit song" back: the link is followed as it always was.
        const link = target.querySelector<HTMLAnchorElement>('a[href="/composer?songId=song-1"]')
        const click = new MouseEvent('click', {bubbles: true, cancelable: true})
        link?.dispatchEvent(click)
        expect(click.defaultPrevented).toBe(false)
        expect(loaded).toEqual(new Set())
    })

    it('an editor opens and saves as it always did, with no version and nothing loaded', async () => {
        const saved: number[] = []
        const editor = editorProbe(async song => { saved.push(song.bpm) })
        try {
            expect(await editor.session.open('song-1')).toBeNull()
            editor.showRead({...buildComposedSong().serialize(), id: 'song-1', folderId: null})
            editor.session.added(editor.probe.song ?? buildComposedSong())
            expect(editor.session.opened).toBeNull()
            editor.edit(111)
            expect(editor.session.tracks('song-1')).toBe(false)
            expect(await editor.session.save(buildComposedSong())).toBe(false)
            expect(await editor.save()).toBe('before')
            expect(saved).toEqual([111])
            expect(editor.probe.song?.history?.isDirty).toBe(false)
            expect(loaded).toEqual(new Set())
        } finally {
            editor.stop()
        }
    })

    it('an edit made while a save is under way is still unsaved after it, and the next save takes it', async () => {
        // The Composer's save as before sync (Composer.svelte's updateSong): writing takes a moment,
        // and the song is marked saved where its history stood as the write took it.
        const saved: number[] = []
        const writes: (() => void)[] = []
        const editor = editorProbe(song => {
            saved.push(song.bpm)
            return new Promise<void>(resolve => { writes.push(resolve) })
        })
        try {
            editor.showRead({...buildComposedSong().serialize(), id: 'song-1', folderId: null})
            editor.edit(111)
            const first = editor.save()
            await vi.waitFor(() => expect(writes).toHaveLength(1))
            editor.edit(122)
            writes[0]()
            expect(await first).toBe('before')
            expect(saved).toEqual([111])
            // Not written, so not saved: leaving asks about it.
            expect(editor.probe.song?.history?.isDirty).toBe(true)
            const second = editor.save()
            await vi.waitFor(() => expect(writes).toHaveLength(2))
            writes[1]()
            await second
            expect(saved).toEqual([111, 122])
            expect(editor.probe.song?.history?.isDirty).toBe(false)
            expect(loaded).toEqual(new Set())
        } finally {
            editor.stop()
        }
    })

    it('the VSRG Composer counts an edit made while a new chart is first written as unsaved', async () => {
        // Its page's first save of a chart (routes/vsrg-composer/+page.svelte, saveSong): the
        // chart's history of Undo Steps as the save marks where it wrote (ADR-0030).
        const chart = new VsrgSong('Moonlit Chart')
        const edits = chart.attachHistory()
        chart.setBpm(111)
        let write = () => {}
        const saving = writtenAsBegun(edits, () => new Promise<string>(resolve => { write = () => resolve('chart-1') }))
        chart.setBpm(112)
        write()
        expect(await saving).toBe('chart-1')
        expect(edits.isDirty).toBe(true)
        // With nothing done meanwhile, it is all saved.
        const next = writtenAsBegun(edits, async () => 'chart-1')
        await next
        expect(edits.isDirty).toBe(false)
    })

    it('is imported only where it is shown behind the switch, and asks no more than the switch', () => {
        const root = join(__dirname, '..', 'src')
        const statically = /^\s*import\s(?!type\b)[^;]*?from\s+['"][^'"]*(music\/versions\.svelte|music\/editorSync\.svelte|VersionChoice\.svelte)['"]/m
        const importers = sources(root)
            .map(path => relative(root, path).replaceAll('\\', '/'))
            .filter(path => statically.test(readFileSync(join(root, path), 'utf8')))
        // The dialog alone, which MusicShell loads behind the switch for a person signed in.
        expect(importers).toEqual(['lib/components/music/VersionChoice.svelte'])
        expect(readFileSync(join(root, 'lib/components/music/MusicShell.svelte'), 'utf8')).toContain("load={() => import('./VersionChoice.svelte')}")
        const importsOf = (small: string) => [...readFileSync(join(root, small), 'utf8').matchAll(/^import\s(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm)].map(match => match[1])
        expect(importsOf('lib/music/songGuard.ts')).toEqual(['./switch.svelte'])
        // An editor's saves taking turns, which imports nothing, and the save of a song that is gone,
        // which every signed-out save asks: never waited for (savesOnAStalledNetwork.test.ts).
        expect(importsOf('lib/music/editorSession.svelte.ts')).toEqual(['./editorGone', './switch.svelte', './saveTurns'])
        expect(importsOf('lib/music/saveTurns.ts')).toEqual([])
    })
})
