// @vitest-environment node
import {render} from 'svelte/server'
import {describe, expect, it, vi} from 'vite-plus/test'

// The pages of accounts and of the Song Library as the server gives them: rendered for a request,
// or prerendered at build time (/account, /account/profile, /account/published, /library/publish), with
// no browser and so before the music switch can start. They are there only in a build that can turn
// the switch on (src/lib/music/musicPagesBuilt.ts), so the page the server gives draws the shape of what comes,
// and never the App's "page not found": the browser shows that first, until it takes the page over,
// as the return from signing up did once (/account?signin=signed-in showed the 404 for a moment).

vi.mock('$app/env', () => ({browser: false, dev: false, building: true}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/account'), state: {}, status: 200}}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))

import AccountRoute from '../src/routes/[account=account]/+page.svelte'
import ProfileRoute from '../src/routes/[account=account]/profile/+page.svelte'
import SongsRoute from '../src/routes/[account=account]/published/+page.svelte'
import PublishRoute from '../src/routes/[library=library]/publish/+page.svelte'
import {musicStarting, music} from '../src/lib/music/switch.svelte'
import {i18n} from '$i18n/i18n'

const NOT_FOUND = i18n.t('page404:page_not_found')

/** Whether a page the server rendered is the App's "page not found". */
const notFound = (body: string) => body.includes(NOT_FOUND) || />\s*404\s*</.test(body)

describe('a page of accounts or of the Song Library, as the server gives it', () => {
    it('knows the words of "page not found" it looks for', () => {
        expect(NOT_FOUND.length).toBeGreaterThan(3)
        expect(NOT_FOUND).not.toBe('page404:page_not_found')
    })

    it('/account draws the shape of its cards, not "page not found"', () => {
        const {body} = render(AccountRoute, {props: {}})
        expect(notFound(body)).toBe(false)
        expect(body).toContain('account-placeholder')
    })

    for (const [address, route] of [
        ['/account/profile', ProfileRoute],
        ['/account/published', SongsRoute],
        ['/library/publish', PublishRoute],
    ] as const) {
        it(`${address} draws its page, not "page not found"`, () => {
            const {body} = render(route, {props: {}})
            expect(notFound(body)).toBe(false)
            expect(body).toContain('default-page')
        })
    }
})

describe('musicStarting', () => {
    const off = {origin: '', development: false, demo: () => false}
    const service = {origin: 'https://music.example', development: false, demo: () => false}

    it('is so wherever no browser draws the page, whatever the browser will decide', () => {
        expect(musicStarting(false, off)).toBe(true)
        expect(musicStarting(false, service)).toBe(true)
    })

    it('in the browser, is so only while this page load may turn the switch on', () => {
        // musicExpected asks for a window, which this test's environment has not.
        vi.stubGlobal('window', {})
        try {
            expect(musicStarting(true, service)).toBe(true)
            expect(musicStarting(true, off)).toBe(false)
            expect(musicStarting(true, {...off, development: true, demo: () => true})).toBe(true)
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it('is not, once the start has ended', () => {
        music.settled = true
        try {
            expect(musicStarting(false, service)).toBe(false)
            expect(musicStarting(true, service)).toBe(false)
        } finally {
            music.settled = false
        }
    })
})
