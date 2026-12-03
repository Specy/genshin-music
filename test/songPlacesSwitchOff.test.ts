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
vi.mock('../src/lib/components/music/SongFilters.svelte', track('SongFilters'))
vi.mock('../src/lib/components/music/PlaceIcon.svelte', track('PlaceIcon'))
vi.mock('../src/lib/components/music/PlaceMenuRow.svelte', track('PlaceMenuRow'))
vi.mock('../src/lib/components/music/BackupPlaceLine.svelte', track('BackupPlaceLine'))
vi.mock('../src/lib/components/music/PlaceChoice.svelte', track('PlaceChoice'))
vi.mock('../src/lib/components/music/MoveSongsList.svelte', track('MoveSongsList'))
vi.mock('../src/lib/components/music/MoveSongsButton.svelte', track('MoveSongsButton'))
vi.mock('../src/lib/music/moveSongs.svelte', track('moveSongs'))
vi.mock('../src/lib/music/songChoice', track('songChoice'))
vi.mock('../src/lib/music/places', track('places'))
vi.mock('../src/lib/music/placeMarks.svelte', track('placeMarks'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn(async () => ({type: 'loaded', status: 200, data: {}}))}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: ''}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/'), state: {}, status: 200}}))

import SongMenu from '../src/lib/components/SongMenu.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {sayWithPlace, remindToBackUp, askSongName} from '../src/lib/music/songPlaces.svelte'
import AsyncPrompt from '../src/lib/components/shell/AsyncPrompt.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'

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
        // No chips, the search as narrow as it was, and its "⋯" as it was: no row set apart, no bound
        // on its height.
        expect(target.querySelector('.song-filters')).toBeNull()
        expect(target.querySelector('.search')?.classList.contains('search-grow')).toBe(false)
        target.querySelector<HTMLButtonElement>('.floating-dropdown > button')?.click()
        flushSync()
        const menu = target.querySelector<HTMLElement>('.floating-dropdown-active .floating-dropdown-children')
        expect(menu).not.toBeNull()
        expect(menu?.querySelector('.music-menu-row')).toBeNull()
        expect(menu?.classList.contains('floating-dropdown-bounded')).toBe(false)
        expect(menu?.style.maxHeight).toBe('')
    })

    it('says a song added as it did, and reminds to back up, at once and loading nothing', () => {
        const said: string[] = []
        sayWithPlace('Imported 7 songs', text => said.push(text), ['song-1'])
        remindToBackUp(() => said.push('Back up'))
        expect(said).toEqual(['Imported 7 songs', 'Back up'])
        expect(loaded).toEqual(new Set())
    })

    it('the question of a new song\'s name asks the name alone, loading nothing', async () => {
        show(AsyncPrompt, {})
        const answer = askSongName("Write the song's name")
        await vi.waitFor(() => expect(asyncPromptStore.promptState.deferred).not.toBeNull())
        flushSync()
        expect(target.querySelector('.prompt-input')).not.toBeNull()
        expect(target.querySelector('.place-choice')).toBeNull()
        const input = target.querySelector<HTMLInputElement>('.prompt-input')
        if (input === null) throw new Error('no prompt')
        input.value = 'Starfall Overture'
        input.dispatchEvent(new Event('input', {bubbles: true}))
        flushSync()
        input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
        expect(await answer).toEqual({name: 'Starfall Overture', place: undefined})
        expect(loaded).toEqual(new Set())
    })

    it('is imported only by the parts that are shown behind the switch', () => {
        const root = join(__dirname, '..', 'src')
        const staticImport = /^\s*import\s[^;]*?from\s+['"][^'"]*(music\/places|music\/placeMarks\.svelte|music\/moveSongs\.svelte|music\/songChoice|(Place(Mark|Status|MenuRow|Choice|Icon)|SongFilters)\.svelte|MoveSongs(List|Button)\.svelte|BackupPlaceLine\.svelte)['"]/m
        const importers = sources(root)
            .map(path => relative(root, path).replaceAll('\\', '/'))
            .filter(path => staticImport.test(readFileSync(join(root, path), 'utf8')))
            .sort()
        expect(importers.length).toBeGreaterThan(0)
        for (const importer of importers)
            expect(importer.startsWith('lib/components/music/'), importer).toBe(true)
        // Moving songs is a signed-in person's alone: what is shown signed out loads it lazily.
        const moving = /^\s*import\s[^;]*?from\s+['"][^'"]*(music\/moveSongs\.svelte|MoveSongs(List|Button)\.svelte)['"]/m
        for (const shown of ['lib/components/music/MusicShell.svelte', 'lib/components/music/AccountPage.svelte'])
            expect(moving.test(readFileSync(join(root, shown), 'utf8')), shown).toBe(false)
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
            for (const part of ['PlaceMark', 'PlaceIcon', 'SongFilters', 'PlaceMenuRow', 'placeMarks', 'BackupPlaceLine', 'PlaceChoice', 'moveSongs'])
                expect(loaded.has(part), part).toBe(false)
            expect(target.querySelector('[data-place-mark], .song-filters')).toBeNull()

            // Nor does the question of a new song's name, which asks the name alone.
            unmount(mounted)
            target.innerHTML = ''
            show(AsyncPrompt, {})
            const answer = askSongName("Write the song's name")
            await vi.waitFor(() => expect(asyncPromptStore.promptState.deferred).not.toBeNull())
            flushSync()
            expect(target.querySelector('.prompt-input')).not.toBeNull()
            expect(target.querySelector('.place-choice')).toBeNull()
            expect(loaded.has('PlaceChoice')).toBe(false)
            const input = target.querySelector<HTMLInputElement>('.prompt-input')
            if (input === null) throw new Error('no prompt')
            input.value = 'Moonlit Path'
            input.dispatchEvent(new Event('input', {bubbles: true}))
            flushSync()
            input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
            // Asked for nobody: were someone signed in before the song is saved, it stays on this device.
            expect(await answer).toEqual({name: 'Moonlit Path', place: {place: 'device', account: null}})

            // Nor the shell on every page and the account page: moving songs is loaded once
            // someone is signed in.
            unmount(mounted)
            target.innerHTML = ''
            // Imported here: what they import would count as loaded with the switch off above.
            const {default: MusicShell} = await import('../src/lib/components/music/MusicShell.svelte')
            const {default: AccountPage} = await import('../src/lib/components/music/AccountPage.svelte')
            show(MusicShell, {})
            const page = mount(AccountPage, {target})
            try {
                flushSync()
                await vi.waitFor(() => expect(target.textContent).toContain('Everything else in'))
                for (const part of ['moveSongs', 'MoveSongsList', 'MoveSongsButton', 'songChoice'])
                    expect(loaded.has(part), part).toBe(false)
            } finally {
                unmount(page)
            }
        } finally {
            music.service = null
            music.ready = false
        }
    })
})
