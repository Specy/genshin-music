import {describe, expect, it, vi} from 'vite-plus/test'
import {loadServerLanguage, staticReader} from '../src/lib/server/serverLanguage'
import {i18n, isLanguageLoaded} from '../src/lib/i18n/i18n'

// The strings of a page rendered on the server in another language than English
// (src/lib/server/serverLanguage.ts): on the Worker they are read through its ASSETS binding, which
// has the static files; SvelteKit's fetch would ask for them over the internet, at the Worker's own
// address. With no binding, as on the development server, SvelteKit's fetch reads them.

const ORIGIN = 'https://sky-music.example'

const locale = (words: string) => new Response(JSON.stringify({common: {cancel: words}}), {status: 200, headers: {'content-type': 'application/json'}})

describe('a language read on the server', () => {
    it('on the Worker, comes through the ASSETS binding at the page\'s origin, with no fetch', async () => {
        const asked: string[] = []
        const assets = {fetch: async (request: Request) => { asked.push(request.url); return locale('Annulla') }}
        const fetch = vi.fn(async () => { throw new TypeError('no fetch to the Worker\'s own address') })
        expect(isLanguageLoaded('it')).toBe(false)
        expect(await loadServerLanguage(staticReader(() => assets, ORIGIN, fetch), 'it')).toBe(true)
        expect(asked).toEqual([`${ORIGIN}/locales/it.json`])
        expect(fetch).not.toHaveBeenCalled()
        expect(i18n.getResource('it', 'common', 'cancel')).toBe('Annulla')
    })

    it('with no binding, or one that does not have the file, comes through SvelteKit\'s fetch', async () => {
        const fetch = vi.fn(async (_input: RequestInfo | URL) => locale('キャンセル'))
        expect(await loadServerLanguage(staticReader(() => null, ORIGIN, fetch), 'ja')).toBe(true)
        expect(fetch).toHaveBeenCalledWith('/locales/ja.json')
        const missing = {fetch: async () => new Response('Not Found', {status: 404})}
        const fetch2 = vi.fn(async (_input: RequestInfo | URL) => locale('취소'))
        expect(await loadServerLanguage(staticReader(() => missing, ORIGIN, fetch2), 'ko')).toBe(true)
        expect(fetch2).toHaveBeenCalledWith('/locales/ko.json')
        expect(i18n.getResource('ko', 'common', 'cancel')).toBe('취소')
    })

    it('that cannot be read is English, and is tried again with the next page', async () => {
        const failing = {fetch: async () => new Response('', {status: 500})}
        const none = vi.fn(async (_input: RequestInfo | URL) => new Response('', {status: 503}))
        expect(await loadServerLanguage(staticReader(() => failing, ORIGIN, none), 'tr')).toBe(false)
        await Promise.resolve()
        const working = {fetch: async () => locale('İptal')}
        expect(await loadServerLanguage(staticReader(() => working, ORIGIN, none), 'tr')).toBe(true)
    })
})
