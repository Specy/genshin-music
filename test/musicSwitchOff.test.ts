import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// With the switch off (every build with no music service, src/lib/music/switch.svelte.ts), each
// place this phase touched looks and behaves as it did before: the rail of plain pages, the top of
// every Settings panel, the root layout, and the address /account, which stays "page not found".
// The root layout's MusicShell and start stay dynamically loaded only when the switch turns on.

const {loaded, track} = vi.hoisted(() => {
    const loaded = new Set<string>()
    const track = (name: string) => async (importOriginal: () => Promise<unknown>) => {
        loaded.add(name)
        return importOriginal()
    }
    return {loaded, track}
})
vi.mock('../src/lib/components/music/AccountButton.svelte', track('AccountButton'))
vi.mock('../src/lib/components/music/AccountRow.svelte', track('AccountRow'))
vi.mock('../src/lib/components/music/AccountPage.svelte', track('AccountPage'))
vi.mock('../src/lib/components/music/MusicShell.svelte', track('MusicShell'))
vi.mock('../src/lib/components/music/ProfilePicture.svelte', track('ProfilePicture'))
vi.mock('../src/lib/stores/AccountStore.svelte', track('AccountStore'))
vi.mock('../src/lib/stores/SyncStore.svelte', track('SyncStore'))
vi.mock('../src/lib/sync/engine', track('engine'))
vi.mock('../src/lib/music/start', track('start'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn(async () => ({type: 'loaded', status: 200, data: {}}))}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/account'), state: {}, status: 200}}))
vi.mock('$app/env', () => ({browser: true, dev: true, building: false}))

import SimpleMenu from '../src/lib/components/shell/SimpleMenu.svelte'
import SettingsPane from '../src/lib/components/settings/SettingsPane.svelte'
import MusicOnly from '../src/lib/components/music/MusicOnly.svelte'
import AccountRoute from '../src/routes/[account=account]/+page.svelte'
import {matchAccount as match, musicPagesBuilt} from '../src/lib/music/musicPagesBuilt'
import * as accountRouteOptions from '../src/routes/[account=account]/+page'
import {music, startMusic} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted = mount(component, {target, props})
    flushSync()
}

/** Lets a dynamic import that something started come back. */
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

beforeEach(async () => {
    localStorage.clear()
    target = document.createElement('div')
    document.body.append(target)
    // What the App does when it opens: with no service and the demo not chosen, it stays off.
    expect(await startMusic()).toBe(false)
    expect(music.on).toBe(false)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
})

describe('with the switch off', () => {
    it('the rail of plain pages has Discord and Home only, as before', async () => {
        show(SimpleMenu, {})
        await settle()
        const labels = [...target.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))
        expect(labels).toEqual(['Discord', 'Open home menu'])
        expect(loaded.has('MusicShell')).toBe(false)
        expect(loaded.has('start')).toBe(false)
    })

    it('a Settings panel starts with its settings, with no account row', async () => {
        show(SettingsPane, {settings: {}, onUpdate: () => {}})
        await settle()
        expect(target.querySelector('.account-row')).toBeNull()
        // With no settings of its own, only the App's Privacy section is left.
        expect(target.querySelector('.settings-pane')?.firstElementChild?.querySelector('.remember-device-row')).not.toBeNull()
        expect(loaded.has('MusicShell')).toBe(false)
        expect(loaded.has('start')).toBe(false)
    })

    it('the root layout mounts nothing of accounts', async () => {
        show(MusicOnly, {load: () => import('../src/lib/components/music/MusicShell.svelte')})
        await settle()
        expect(target.innerHTML.replace(/<!---->/g, '').trim()).toBe('')
        expect(loaded.has('MusicShell')).toBe(false)
        expect(loaded.has('start')).toBe(false)
    })

    it('/account is no address in a build with no music service: nothing is prerendered for it, and nothing matches it', () => {
        // What a build for people is: not a development one, and no service configured.
        expect(musicPagesBuilt('', false)).toBe(false)
        expect(musicPagesBuilt('https://music.example', false)).toBe(true)
        expect(musicPagesBuilt('', true)).toBe(true)
        // This test runs as the development server does, where the address is kept for the demo.
        expect(match('account')).toBe(true)
        expect(match('accounts')).toBe(false)
        expect(accountRouteOptions.prerender).toBe(true)
        expect(accountRouteOptions.entries()).toEqual([{account: 'account'}])
    })

    it('/account on the development server with the demo off is the App\'s "page not found", and marks no page visited', async () => {
        show(AccountRoute, {})
        await settle()
        expect(target.textContent).toContain('404')
        expect(target.querySelector('.account-page, .account-identity, .account-notices, .account-columns')).toBeNull()
        expect(localStorage.length).toBe(0)
        expect(loaded.has('MusicShell')).toBe(false)
        expect(loaded.has('start')).toBe(false)
    })

    it('and a part shows once the switch is on', async () => {
        music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
        try {
            show(MusicOnly, {load: () => import('../src/lib/components/music/AccountDashboardPlaceholder.svelte')})
            await settle()
            flushSync()
            expect(target.querySelector('.account-placeholder')).not.toBeNull()
        } finally {
            music.service = null
        }
    })
})
