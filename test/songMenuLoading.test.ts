import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// A Songs Panel while the songs are not read yet (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.7, "Lists show loading"): the folders are
// read before the songs (step A of the move before step B), so a folder of the player's own can be
// listed while its songs are still loading. It must not say it is empty then, as the three default
// folders do not.

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: '', asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))

import {songsStore} from '$stores/SongsStore.svelte'
import {folderStore} from '$stores/FoldersStore.svelte'
import {Folder} from '$core/Folder'
import SongMenu from '../src/lib/components/SongMenu.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
const kept = {songsLoaded: songsStore.loaded, foldersLoaded: folderStore.loaded}

const text = () => target.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const noop = () => {}

// jsdom cannot animate: a folder opening runs its slide transition, which asks for one.
const realAnimate = Element.prototype.animate

beforeEach(() => {
    Element.prototype.animate = function () {
        return {cancel() {}, finish() {}, onfinish: null, currentTime: 0} as unknown as Animation
    }
    target = document.createElement('div')
    document.body.append(target)
    songsStore.songs.splice(0, songsStore.songs.length)
    const folder = new Folder('Favorites')
    folder.id = 'folder-favorites'
    folderStore.folders.splice(0, folderStore.folders.length, folder)
    folderStore.loaded = true
})

afterEach(() => {
    Element.prototype.animate = realAnimate
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    folderStore.folders.splice(0, folderStore.folders.length)
    songsStore.loaded = kept.songsLoaded
    folderStore.loaded = kept.foldersLoaded
})

/** The Player's Songs panel, with the folder "Favorites" opened. */
function panelWithFolderOpen() {
    mounted = mount(SongMenu, {
        target,
        props: {
            songs: songsStore.songs,
            exclude: ['vsrg'],
            baseType: 'composed',
            SongComponent: PlayerSongRow,
            componentProps: {
                folders: folderStore.folders,
                currentSongId: null,
                functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop},
            },
        },
    })
    flushSync()
    const header = [...target.querySelectorAll<HTMLElement>('.folder-header-button')]
        .find(button => button.textContent?.includes('Favorites'))
    if (header === undefined) throw new Error(`no folder "Favorites" in: ${text()}`)
    header.click()
    flushSync()
}

describe('a folder of the player\'s own while the songs load', () => {
    it('does not say it is empty while the songs have not been read', () => {
        songsStore.loaded = false
        panelWithFolderOpen()
        expect(text()).toContain('Loading your songs…')
        expect(text()).not.toContain('The folder is empty')
    })

    it('says it is empty once the songs were read and none is in it', () => {
        songsStore.loaded = true
        panelWithFolderOpen()
        expect(text()).not.toContain('Loading your songs…')
        expect(text()).toContain('The folder is empty')
    })
})
