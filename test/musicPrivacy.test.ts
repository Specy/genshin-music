import {flushSync, mount, unmount} from 'svelte'
import {expect, it, vi} from 'vite-plus/test'

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/privacy'), state: {}, status: 200}}))

import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'

import Privacy from '../src/routes/privacy/+page.svelte'
import {telemetryConsent} from '../src/lib/telemetry/consent.svelte'

it('keeps the deletion instructions, Music policies and device choice available without signing in', () => {
    const target = document.body.appendChild(document.createElement('div'))
    const page = mount(Privacy, {target})
    try {
        flushSync()
        expect(target.querySelector('a[href="#delete-data"]')).not.toBeNull()
        expect(target.querySelector('#delete-data')?.textContent).toContain('Delete your data')
        expect(target.querySelector('a[href="https://specy.app/legal/music/privacy"]')).not.toBeNull()
        expect(target.querySelector('a[href="https://specy.app/legal/music/terms"]')).not.toBeNull()
        expect(target.querySelector('.privacy-notice a[href^="/account"]')).toBeNull()
        expect(target.querySelector('a[href="mailto:privacy@specy.app"]')).not.toBeNull()
        expect(target.textContent).not.toContain('Google Analytics')
        music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
        flushSync()
        expect(target.querySelector('.privacy-notice a[href="/account#account-data"]')).not.toBeNull()
        const checkboxes = target.querySelectorAll<HTMLInputElement>('.choice input[type="checkbox"]')
        expect(checkboxes).toHaveLength(1)
        const device = checkboxes[0]
        if (!device) throw new Error('Missing remember-device choice')
        expect(device.checked).toBe(false)
        device.click()
        flushSync()
        expect(telemetryConsent.state).toBe('granted')
        device.click()
        flushSync()
        expect(telemetryConsent.device()).toBeNull()
    } finally {
        unmount(page)
        music.service = null
        target.remove()
        localStorage.clear()
    }
})
