import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative} from 'node:path'

// With the switch off (every build with no music service, src/lib/music/switch.svelte.ts), each
// place this phase touched looks and behaves as it did before: the address /account/songs is "page
// not found", neither matched in a build for people nor prerendered there, nothing of one's figures
// is loaded, the new page marks nothing new on Home, and the account page's card is placed only as
// a part. Each module below says when it is loaded.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/library/OwnSongsPage.svelte', track('OwnSongsPage'))
vi.mock('../src/lib/components/music/library/OwnSongsCard.svelte', track('OwnSongsCard'))
vi.mock('../src/lib/components/music/library/OwnSongMenu.svelte', track('OwnSongMenu'))
vi.mock('../src/lib/components/music/library/DownloadsChart.svelte', track('DownloadsChart'))
vi.mock('../src/lib/components/music/AccountPlaceholder.svelte', track('AccountPlaceholder'))
vi.mock('../src/lib/music/library/figures.svelte', track('figures'))
vi.mock('../src/lib/music/library/publish.svelte', track('publish'))
vi.mock('../src/lib/stores/AccountStore.svelte', track('AccountStore'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: ''}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/account/songs'), state: {}, status: 200}}))
vi.mock('$app/environment', () => ({browser: true, dev: true, building: false}))

import SongsRoute from '../src/routes/[account=account]/songs/+page.svelte'
import * as songsRouteOptions from '../src/routes/[account=account]/songs/+page'
import {musicPagesBuilt} from '../src/params/account'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {hasVisitedPage} from '../src/lib/stores/PageVisitStore.svelte'
import {PAGES_VERSIONS} from '../src/lib/core/PagesVersions'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

function show(component: Component) {
    mounted = mount(component, {target, props: {}})
    flushSync()
}

function sources(dir: string): string[] {
    return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return sources(path)
        return /\.(ts|svelte)$/.test(entry.name) ? [path] : []
    })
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

describe('one\'s published songs and their figures, with the switch off', () => {
    it('/account/songs on the development server with the demo off is the App\'s "page not found", loads nothing and marks no page visited', async () => {
        show(SongsRoute)
        // Any import the page started has come back before what it loaded is looked for.
        await vi.dynamicImportSettled()
        expect(target.textContent).toContain('404')
        expect(target.querySelector('.own-figures, .own-figures-placeholder, .own-figures-more, .downloads-chart, .account-placeholder')).toBeNull()
        expect(localStorage.length).toBe(0)
        expect(loaded).toEqual(new Set())
    })

    it('in a release build with no music service, nothing matches the address and nothing of it is prerendered or listed', async () => {
        // What a build for people evaluates: import.meta.env.DEV is false there, and the origin empty.
        vi.stubEnv('DEV', false)
        vi.resetModules()
        try {
            const params = await import('../src/params/account')
            const options = await import('../src/routes/[account=account]/songs/+page')
            expect(params.musicPagesBuilt()).toBe(false)
            expect(params.match('account')).toBe(false)
            expect(options.prerender).toBe(false)
            expect(options.entries()).toEqual([])
        } finally {
            vi.unstubAllEnvs()
            vi.resetModules()
        }
        // And on the development server, where the demo can turn the switch on, it is there.
        expect(musicPagesBuilt('', true)).toBe(true)
        expect(songsRouteOptions.prerender).toBe(true)
    })

    it('the page marks nothing "New!" on Home', () => {
        expect(PAGES_VERSIONS.ownSongs.version).toBe(0)
        expect(hasVisitedPage('ownSongs')).toBe(true)
    })

    it('is imported only by the parts shown behind the switch, and the account page places its card as a part for who is signed in', () => {
        const root = join(__dirname, '..', 'src')
        // A type alone is erased from the build, so `import type` loads nothing.
        const staticImport = /^\s*import\s(?!type\s)[^;]*?from\s+['"][^'"]*(library\/figures\.svelte|OwnSongsPage\.svelte|OwnSongsCard\.svelte|OwnSongMenu\.svelte|DownloadsChart\.svelte)['"]/m
        const importers = sources(root)
            .map(path => relative(root, path).replaceAll('\\', '/'))
            .filter(path => staticImport.test(readFileSync(join(root, path), 'utf8')))
            .sort()
        expect(importers.length).toBeGreaterThan(0)
        for (const importer of importers) expect(importer.startsWith('lib/components/music/'), importer).toBe(true)
        const accountPage = readFileSync(join(root, 'lib/components/music/AccountPage.svelte'), 'utf8')
        expect(staticImport.test(accountPage)).toBe(false)
        expect(accountPage).toMatch(/<MusicPart signedIn load=\{\(\) => import\('\.\/library\/OwnSongsCard\.svelte'\)\}/)
        const route = readFileSync(join(root, 'routes/[account=account]/songs/+page.svelte'), 'utf8')
        expect(staticImport.test(route)).toBe(false)
        expect(route).toMatch(/<MusicOnly whole load=\{\(\) => import\('\$cmp\/music\/library\/OwnSongsPage\.svelte'\)\}/)
    })
})
