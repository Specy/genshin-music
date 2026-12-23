import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative} from 'node:path'

// With the switch off (every build with no music service, src/lib/music/switch.svelte.ts), each
// place this phase touched looks and behaves as it did before: the address /account/published is "page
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
vi.mock('../src/lib/components/music/library/OwnSongsPlaceholder.svelte', track('OwnSongsPlaceholder'))
vi.mock('../src/lib/music/library/figures.svelte', track('figures'))
vi.mock('../src/lib/music/library/publish.svelte', track('publish'))
vi.mock('../src/lib/stores/AccountStore.svelte', track('AccountStore'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/account/published'), state: {}, status: 200}}))
vi.mock('$app/env', () => ({browser: true, dev: true, building: false}))

import SongsRoute from '../src/routes/[account=account]/published/+page.svelte'
import * as songsRouteOptions from '../src/routes/[account=account]/published/+page'
import {musicPagesBuilt} from '../src/lib/music/musicPagesBuilt'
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
    it('/account/published on the development server with the demo off is the App\'s "page not found" and marks no page visited', async () => {
        show(SongsRoute)
        await vi.dynamicImportSettled()
        expect(target.textContent).toContain('404')
        expect(target.querySelector('.own-figures, .own-figures-placeholder, .own-figures-more-songs, .downloads-chart, .account-placeholder')).toBeNull()
        expect(localStorage.length).toBe(0)
    })

    it('in a release build with no music service, nothing matches the address and nothing of it is prerendered or listed', async () => {
        // What a build for people evaluates: import.meta.env.DEV is false there, and the origin empty.
        vi.stubEnv('DEV', false)
        vi.resetModules()
        try {
            const params = await import('../src/lib/music/musicPagesBuilt')
            const options = await import('../src/routes/[account=account]/published/+page')
            expect(params.musicPagesBuilt()).toBe(false)
            expect(params.matchAccount('account')).toBe(false)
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

    it('is imported only by music components and its route, gated behind the switch and sign-in', () => {
        const root = join(__dirname, '..', 'src')
        // A type alone is erased from the build, so `import type` loads nothing.
        const staticImport = /^\s*import\s(?!type\s)[^;]*?from\s+['"][^'"]*(library\/figures\.svelte|OwnSongsPage\.svelte|OwnSongsCard\.svelte|OwnSongMenu\.svelte|DownloadsChart\.svelte)['"]/m
        const importers = sources(root)
            .map(path => relative(root, path).replaceAll('\\', '/'))
            .filter(path => staticImport.test(readFileSync(join(root, path), 'utf8')))
            .sort()
        expect(importers.length).toBeGreaterThan(0)
        for (const importer of importers)
            expect(
                importer.startsWith('lib/components/music/') || importer === 'routes/[account=account]/published/+page.svelte',
                importer
            ).toBe(true)
        const accountPage = readFileSync(join(root, 'lib/components/music/AccountPage.svelte'), 'utf8')
        expect(accountPage).toMatch(/\{#if[^}]*music\.on && music\.signedIn\}[\s\S]*?<OwnSongsCard\s*\/>/)
        const route = readFileSync(join(root, 'routes/[account=account]/published/+page.svelte'), 'utf8')
        expect(route).toMatch(/\{#if music\.on\}[\s\S]*?<OwnSongsPage\s*\/>/)
    })
})
