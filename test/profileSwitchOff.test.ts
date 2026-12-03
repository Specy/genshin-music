import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative} from 'node:path'

// With the switch off (every build with no music service, src/lib/music/switch.svelte.ts), each
// place this phase touched looks and behaves as it did before: the addresses /library/author and
// /account/profile are "page not found", neither matched in a build for people nor prerendered
// there, nothing of a profile is loaded, and the two new pages mark nothing new on Home. Each
// module below says when it is loaded.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/profile/AuthorPage.svelte', track('AuthorPage'))
vi.mock('../src/lib/components/music/profile/ProfileEditor.svelte', track('ProfileEditor'))
vi.mock('../src/lib/components/music/profile/ProfileDescription.svelte', track('ProfileDescription'))
vi.mock('../src/lib/components/music/profile/LinkServiceIcon.svelte', track('LinkServiceIcon'))
vi.mock('../src/lib/components/music/profile/AuthorPlaceholder.svelte', track('AuthorPlaceholder'))
vi.mock('../src/lib/components/music/AccountPlaceholder.svelte', track('AccountPlaceholder'))
vi.mock('../src/lib/components/music/ProfilePicture.svelte', track('ProfilePicture'))
vi.mock('../src/lib/components/music/pictures/Lyre.svelte', track('Lyre'))
vi.mock('../src/lib/components/music/pictures/Harp.svelte', track('Harp'))
vi.mock('../src/lib/components/music/pictures/Flute.svelte', track('Flute'))
vi.mock('../src/lib/components/music/pictures/Horn.svelte', track('Horn'))
vi.mock('../src/lib/components/music/pictures/Drum.svelte', track('Drum'))
vi.mock('../src/lib/components/music/pictures/Bell.svelte', track('Bell'))
vi.mock('../src/lib/components/music/pictures/Piano.svelte', track('Piano'))
vi.mock('../src/lib/components/music/pictures/Violin.svelte', track('Violin'))
vi.mock('../src/lib/components/music/pictures/Star.svelte', track('Star'))
vi.mock('../src/lib/components/music/pictures/Moon.svelte', track('Moon'))
vi.mock('../src/lib/components/music/pictures/Sun.svelte', track('Sun'))
vi.mock('../src/lib/components/music/pictures/Cloud.svelte', track('Cloud'))
vi.mock('../src/lib/components/music/pictures/Lantern.svelte', track('Lantern'))
vi.mock('../src/lib/components/music/pictures/Bird.svelte', track('Bird'))
vi.mock('../src/lib/components/music/pictures/Candle.svelte', track('Candle'))
vi.mock('../src/lib/components/music/pictures/Compass.svelte', track('Compass'))
vi.mock('../src/lib/components/music/pictures/Lute.svelte', track('Lute'))
vi.mock('../src/lib/components/music/pictures/Boat.svelte', track('Boat'))
vi.mock('../src/lib/music/profile', track('profile'))
vi.mock('../src/lib/components/music/library/LibrarySongRow.svelte', track('LibrarySongRow'))
vi.mock('../src/lib/components/music/library/SongCard.svelte', track('SongCard'))
vi.mock('../src/lib/stores/AccountStore.svelte', track('AccountStore'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('../src/lib/stores/ListenStore.svelte', track('ListenStore'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: ''}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/library/author/profile-ana-00000001'), params: {library: 'library', id: 'profile-ana-00000001'}, state: {}, status: 200}}))
vi.mock('$app/environment', () => ({browser: true, dev: true, building: false}))

import AuthorRoute from '../src/routes/[library=library]/author/[id]/[[slug]]/+page.svelte'
import * as authorRouteOptions from '../src/routes/[library=library]/author/[id]/[[slug]]/+page'
import EditRoute from '../src/routes/[account=account]/profile/+page.svelte'
import * as editRouteOptions from '../src/routes/[account=account]/profile/+page'
import {musicPagesBuilt} from '../src/params/account'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {hasVisitedPage} from '../src/lib/stores/PageVisitStore.svelte'
import {PAGES_VERSIONS} from '../src/lib/core/PagesVersions'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

function show(component: Component<{data?: {rendered: null}}>) {
    // The author's route is given what its load gives where the switch is off: nothing rendered on the server.
    mounted = mount(component, {target, props: {data: {rendered: null}}})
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

describe('profiles, with the switch off', () => {
    it.each([
        ['/library/author', AuthorRoute],
        ['/account/profile', EditRoute],
    ] as const)('%s on the development server with the demo off is the App\'s "page not found", loads nothing and marks no page visited', async (_address, route) => {
        show(route)
        // Any import the page started has come back before what it loaded is looked for.
        await vi.dynamicImportSettled()
        expect(target.textContent).toContain('404')
        expect(target.querySelector('.author-page, .author-placeholder, .profile-editor, .profile-bar, .account-placeholder')).toBeNull()
        expect(localStorage.length).toBe(0)
        expect(loaded).toEqual(new Set())
    })

    it('both addresses are there only where /library and /account are: the editor of a profile prerendered here, as the development server keeps it for the demo, and neither in a build for people with no service', () => {
        expect(musicPagesBuilt('', false)).toBe(false)
        // An author's page is rendered for each request, never prerendered: there is one for each author.
        expect(authorRouteOptions.prerender).toBe(false)
        expect(editRouteOptions.prerender).toBe(true)
        expect(editRouteOptions.entries()).toEqual([{account: 'account'}])
    })

    it('the pictures of profiles are drawn only by ProfilePicture.svelte, which only the parts behind the switch import', () => {
        const root = join(__dirname, '..', 'src')
        const sources = (dir: string): string[] => readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
            const path = join(dir, entry.name)
            if (entry.isDirectory()) return sources(path)
            return /\.(ts|svelte)$/.test(entry.name) ? [relative(root, path).replaceAll('\\', '/')] : []
        })
        const importing = (pattern: RegExp) => sources(root).filter(path => pattern.test(readFileSync(join(root, path), 'utf8')))
        expect(importing(/from\s+['"][^'"]*\/pictures\/\w+\.svelte['"]/)).toEqual(['lib/components/music/ProfilePicture.svelte'])
        const users = importing(/from\s+['"][^'"]*ProfilePicture\.svelte['"]/)
        expect(users.length).toBeGreaterThan(0)
        expect(users.every(path => path.startsWith('lib/components/music/'))).toBe(true)
    })

    it('the two pages mark nothing "New!" on Home', () => {
        expect(PAGES_VERSIONS.author.version).toBe(0)
        expect(PAGES_VERSIONS.profile.version).toBe(0)
        expect(hasVisitedPage('author')).toBe(true)
        expect(hasVisitedPage('profile')).toBe(true)
    })
})
