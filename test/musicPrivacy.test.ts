import {flushSync, mount, unmount} from 'svelte'
import {expect, it, vi} from 'vite-plus/test'

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/privacy'), state: {}, status: 200}}))

import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'

import Privacy from '../src/routes/privacy/+page.svelte'
import {googleAnalyticsConsent} from '../src/lib/telemetry/googleAnalyticsConsent.svelte'
import {telemetryConsent} from '../src/lib/telemetry/consent.svelte'

it('keeps the deletion instructions, Music policies and separate choices available without signing in', () => {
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
        music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
        flushSync()
        expect(target.querySelector('.privacy-notice a[href="/account#account-data"]')).not.toBeNull()
        const [analytics, device] = target.querySelectorAll<HTMLInputElement>('.choice input[type="checkbox"]')
        if (!analytics || !device) throw new Error('Missing privacy choices')
        expect(analytics.checked).toBe(false)
        expect(device.checked).toBe(false)
        device.click()
        flushSync()
        expect(telemetryConsent.state).toBe('granted')
        expect(analytics.checked).toBe(false)
        analytics.click()
        flushSync()
        expect(googleAnalyticsConsent.state).toBe('granted')
        device.click()
        flushSync()
        expect(telemetryConsent.device()).toBeNull()
        expect(analytics.checked).toBe(true)
        analytics.click()
        flushSync()
        expect(googleAnalyticsConsent.state).toBe('denied')
    } finally {
        unmount(page)
        music.service = null
        target.remove()
        localStorage.clear()
    }
})
