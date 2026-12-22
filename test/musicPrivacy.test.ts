import {flushSync, mount, unmount} from 'svelte'
import {expect, it, vi} from 'vite-plus/test'

vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/privacy'), state: {}, status: 200}}))

import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'

import Privacy from '../src/routes/privacy/+page.svelte'
import LibraryFooter from '../src/lib/components/music/library/LibraryFooter.svelte'
import {telemetryConsent} from '../src/lib/telemetry/consent.svelte'

it('keeps the deletion instructions, Music policies and device choice available without signing in', () => {
    const target = document.body.appendChild(document.createElement('div'))
    const page = mount(Privacy, {target})
    try {
        flushSync()
        expect(target.querySelector('a[href="#delete-data"]')).not.toBeNull()
        expect(target.querySelector('#delete-data')?.textContent).toContain('Delete your data')
        expect(target.querySelector('a[href="https://specy.app/legal/music/privacy"]')).not.toBeNull()
        expect(target.querySelector('a[href="https://specy.app/legal/music/terms"]')?.textContent).toBe('Music Terms')
        expect(target.querySelector('.privacy-notice a[href^="/account"]')).toBeNull()
        expect(target.querySelector('a[href="mailto:privacy@specy.app"]')).not.toBeNull()
        expect(target.textContent).not.toContain('Google Analytics')
        music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
        flushSync()
        expect(target.querySelector('.privacy-notice a[href="/account#account-data"]')).not.toBeNull()
        const choices = [...target.querySelectorAll<HTMLLabelElement>('.choice')]
        // The Hub's Music Privacy Policy names both switches by these labels.
        expect(choices.map(choice => choice.textContent?.trim())).toEqual(['Send usage counts', 'Remember this device'])
        const [counts, device] = choices.map(choice => choice.control)
        if (!(counts instanceof HTMLInputElement) || !(device instanceof HTMLInputElement)) throw new Error('Missing choice')
        expect(counts.checked).toBe(true)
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

it('names the Music Terms in the line readers of the Song Library accept, and on the link to them', () => {
    const target = document.body.appendChild(document.createElement('div'))
    const footer = mount(LibraryFooter, {target})
    try {
        flushSync()
        expect(target.querySelector('a[href="https://specy.app/legal/music/terms"]')?.textContent).toBe('Music Terms')
        expect(target.querySelector('.terms-apply')?.textContent).toBe('By using the Song Library, you agree to the Music Terms.')
    } finally {
        unmount(footer)
        target.remove()
    }
})
