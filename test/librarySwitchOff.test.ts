import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// With the switch off (every build with no music service, src/lib/music/switch.svelte.ts), each
// place the Song Library's page touched behaves as it did before: the address /library is "page not
// found" and is neither prerendered nor matched in a build for people, the Player opens no song
// handed over, and nothing of the library is loaded. Each module below says when it is.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/library/LibraryPage.svelte', track('LibraryPage'))
vi.mock('../src/lib/components/music/library/LibrarySongRow.svelte', track('LibrarySongRow'))
vi.mock('../src/lib/components/music/library/SongCard.svelte', track('SongCard'))
vi.mock('../src/lib/components/music/library/LibraryFilters.svelte', track('LibraryFilters'))
vi.mock('../src/lib/music/library/download', track('download'))
vi.mock('../src/lib/music/library/view', track('view'))
// The Listening Limit's part [0042]: the pass, the check (Turnstile's script) and its questions.
vi.mock('../src/lib/music/library/readerPass', track('readerPass'))
vi.mock('../src/lib/music/library/readerCheck', track('readerCheck'))
vi.mock('../src/lib/music/library/listeningPrompts', track('listeningPrompts'))
vi.mock('../src/lib/stores/ListenStore.svelte', track('ListenStore'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/library'), state: {}, status: 200}}))
vi.mock('$app/env', () => ({browser: true, dev: true, building: false}))

import LibraryRoute from '../src/routes/[library=library]/+page.svelte'
import * as libraryRouteOptions from '../src/routes/[library=library]/+page'
import {matchLibrary as match} from '../src/lib/music/musicPagesBuilt'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {openInPlayer} from '../src/lib/stores/PlayerSongRoute'
import {goto} from '$app/navigation'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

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

describe('the Song Library, with the switch off', () => {
    it('/library on the development server with the demo off is the App\'s "page not found", and marks no page visited', () => {
        // What the route's load gives where the switch is off: nothing rendered on the server.
        mounted = mount(LibraryRoute, {target, props: {data: {rendered: null}}})
        flushSync()
        expect(target.textContent).toContain('404')
        expect(target.querySelector('.library-page, .library-placeholder')).toBeNull()
        // No check of a reader is drawn, nor Turnstile's script asked for.
        expect(document.querySelector('.reader-check, script[src*="challenges.cloudflare.com"]')).toBeNull()
        expect(localStorage.length).toBe(0)
    })

    it('/library is there only where /account is, rendered on the server for each request, never prerendered', () => {
        expect(match('library')).toBe(true)
        expect(match('libraries')).toBe(false)
        expect(match('account')).toBe(false)
        expect(libraryRouteOptions.prerender).toBe(false)
    })

    it('hands no song to the Player, which neither loads nor calls any of the hand-over: it only asks the switch', async () => {
        await openInPlayer('song-1')
        expect(goto).not.toHaveBeenCalled()
        // The Player cannot be mounted here (test/playerDisplayInstrument.test.ts says why), so its
        // source is read: no import of the hand-over at its top, and the one way to it is loaded
        // behind the switch, outside the Theme page's preview.
        const player = readFileSync(join(__dirname, '..', 'src', 'lib', 'components', 'pages', 'Player', 'Player.svelte'), 'utf8')
        expect(player).not.toMatch(/^\s*import\s[^;]*PlayerSongRoute/m)
        expect(player.match(/PlayerSongRoute/g)).toHaveLength(2)
        expect(player).toContain("const handedSong = music.on && !inPreview ? (page.state.handedSong ?? null) : null;")
        const guarded = player.slice(player.indexOf('if (handedSong !== null) {'))
        expect(guarded.indexOf("import('$stores/PlayerSongRoute')")).toBeGreaterThan(0)
        expect(player.indexOf("import('$stores/PlayerSongRoute')")).toBeGreaterThan(player.indexOf('if (handedSong !== null) {'))
    })
})
