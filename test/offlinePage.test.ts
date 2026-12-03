import {readFileSync} from 'node:fs'
import {JSDOM, VirtualConsole} from 'jsdom'
import {describe, expect, it} from 'vitest'
import {LIBRARY_SHELL, OFFLINE_PAGE_WORDS, answersWithLibraryShell, answersWithOfflinePage, offlinePage, offlinePageHtml, type PageRequest} from '../src/lib/offlinePage'
import {AVAILABLE_LANGUAGES} from '../src/lib/i18n/i18n'
import {i18n_en} from '../src/lib/i18n/locales/en/index'

// With no connection, the service worker answers a top-level navigation of the App that failed,
// from the network and from its cache, with a page it carries (src/service-worker.ts's catch
// handler): the rule, as a function of the request; the answer; its words; and its little script,
// run in a document of its own as a browser runs it.

const SCOPE = 'https://app.example/skyMusic/'
const PLACE = {scope: SCOPE, script: 'https://app.example/skyMusic/service-worker.js'}

function request(url: string, change: Partial<Omit<PageRequest, 'headers'>> & {range?: boolean} = {}): PageRequest {
    const {range = false, ...rest} = change
    return {url, method: 'GET', mode: 'navigate', destination: 'document', headers: new Headers(range ? {Range: 'bytes=0-1'} : {}), ...rest}
}

describe("the worker's own page, once the network and the cache gave nothing", () => {
    it('answers a top-level navigation of the App, by GET', () => {
        expect(answersWithOfflinePage(request('https://app.example/skyMusic/composer'), PLACE)).toBe(true)
        expect(answersWithOfflinePage(request('https://app.example/skyMusic/'), PLACE)).toBe(true)
        expect(answersWithOfflinePage(request('https://app.example/skyMusic/no-such-page?x=1'), PLACE)).toBe(true)
    })

    it('answers nothing else: code, pictures, data, a frame, another method, a Range', () => {
        const page = 'https://app.example/skyMusic/composer'
        for (const mode of ['cors', 'no-cors', 'same-origin']) expect(answersWithOfflinePage(request('https://app.example/skyMusic/_app/immutable/nodes/5.js', {mode, destination: 'script'}), PLACE)).toBe(false)
        expect(answersWithOfflinePage(request(page, {destination: 'iframe'}), PLACE)).toBe(false)
        expect(answersWithOfflinePage(request(page, {method: 'POST'}), PLACE)).toBe(false)
        expect(answersWithOfflinePage(request(page, {range: true}), PLACE)).toBe(false)
    })

    it("answers no other origin, nor the worker's own script, nor the version file", () => {
        expect(answersWithOfflinePage(request('https://elsewhere.example/skyMusic/composer'), PLACE)).toBe(false)
        expect(answersWithOfflinePage(request('https://app.example/skyMusic/service-worker.js'), PLACE)).toBe(false)
        expect(answersWithOfflinePage(request('https://app.example/skyMusic/_app/version.json'), PLACE)).toBe(false)
    })

    it("answers none of the music App Service's addresses", () => {
        const sameOrigin = {scope: 'https://music.example/', script: 'https://music.example/service-worker.js'}
        expect(answersWithOfflinePage(request('https://music.example/v1/session'), sameOrigin, 'https://music.example')).toBe(false)
        expect(answersWithOfflinePage(request('https://music.example/v1/session'), sameOrigin, '')).toBe(true)
    })

    it('is a 503 that nothing keeps, and fetches nothing', async () => {
        const answer = offlinePage({scope: SCOPE, storageId: 'Sky'})
        expect(answer.status).toBe(503)
        expect(answer.ok).toBe(false)
        expect(answer.redirected).toBe(false)
        expect(answer.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
        expect(answer.headers.get('Cache-Control')).toBe('no-store')
        expect(answer.headers.get('Content-Security-Policy')).toContain("default-src 'none'")
        const html = await answer.text()
        expect(html).toBe(offlinePageHtml({scope: SCOPE, storageId: 'Sky'}))
        // No file of the App's, nor any other: the one address is Home's link, the icon is none.
        expect(html).not.toMatch(/\bsrc=|url\(|@import|rel="stylesheet"|fetch\(|import\(/)
        // No file of the App's, nor any other: the addresses are Home's link and "Try again"'s, which is
        // empty, the page's own address; the icon is none.
        expect([...html.matchAll(/href="([^"]*)"/g)].map(match => match[1])).toEqual(['data:,', SCOPE, ''])
    })

    it("carries the App's own words, in each of its twelve languages", () => {
        expect(Object.keys(OFFLINE_PAGE_WORDS).sort()).toEqual([...AVAILABLE_LANGUAGES].sort())
        const fromApp = (account: Record<string, string>) => ({title: account.page_not_loaded, offline: account.page_offline, tryAgain: account.try_again, home: account.go_home, back: account.go_back})
        expect(OFFLINE_PAGE_WORDS.en).toEqual(fromApp(i18n_en.account))
        for (const language of AVAILABLE_LANGUAGES) {
            const locale: {account: Record<string, string>} = JSON.parse(readFileSync(`static/locales/${language}.json`, 'utf8'))
            expect(OFFLINE_PAGE_WORDS[language], language).toEqual(fromApp(locale.account))
        }
    })
})

/** The page as a browser opens it at an address, with what the browser and the App's storage say. */
function open(options: {saved?: [string, string]; languages?: string[]; online?: boolean; before?: boolean; referrer?: string; scripts?: boolean} = {}) {
    const network = {online: options.online ?? false}
    let reloads = 0
    const console = new VirtualConsole()
    console.on('jsdomError', (error) => {
        // jsdom cannot load a document again: what it says when the page asks to is the reload.
        if (error.message.includes('navigation to another Document')) reloads += 1
    })
    const dom = new JSDOM(offlinePageHtml({scope: SCOPE, storageId: 'Sky'}), {
        url: 'https://app.example/skyMusic/composer',
        ...(options.referrer === undefined ? {} : {referrer: options.referrer}),
        ...(options.scripts === false ? {} : {runScripts: 'dangerously' as const}),
        virtualConsole: console,
        beforeParse(window) {
            if (options.saved !== undefined) window.localStorage.setItem(...options.saved)
            if (options.before === true) window.history.pushState({}, '', '/skyMusic/composer')
            Object.defineProperty(window.navigator, 'onLine', {configurable: true, get: () => network.online})
            Object.defineProperty(window.navigator, 'languages', {configurable: true, get: () => options.languages ?? ['en-US']})
        },
    })
    const document = dom.window.document
    const text = (id: string) => document.getElementById(id)?.textContent ?? ''
    return {
        window: dom.window,
        document,
        text,
        reloads: () => reloads,
        visible: () => [...document.querySelectorAll('button, a')].filter(element => !element.hasAttribute('hidden')).map(element => element.textContent),
        set(online: boolean) {
            network.online = online
            dom.window.dispatchEvent(new dom.window.Event(online ? 'online' : 'offline'))
        },
    }
}

describe("the worker's own page, as it opens", () => {
    it("speaks the language chosen in the App, else the browser's, else English", () => {
        const russian = open({saved: ['Sky_Lang', 'ru'], languages: ['ja-JP']})
        expect(russian.document.documentElement.lang).toBe('ru')
        expect(russian.document.title).toBe(OFFLINE_PAGE_WORDS.ru.title)
        expect(russian.text('line')).toBe(OFFLINE_PAGE_WORDS.ru.offline)
        expect(russian.visible()).toEqual([OFFLINE_PAGE_WORDS.ru.home, OFFLINE_PAGE_WORDS.ru.tryAgain])
        // Another App's choice, on the same origin, is not this one's.
        expect(open({saved: ['Genshin_Lang', 'ru'], languages: ['ja-JP']}).document.documentElement.lang).toBe('ja')
        expect(open({languages: ['fr-FR', 'ja-JP']}).document.documentElement.lang).toBe('ja')
        expect(open({languages: ['zh-HK']}).document.documentElement.lang).toBe('zh-HK')
        expect(open({languages: ['zh-CN']}).document.documentElement.lang).toBe('zh')
        expect(open({languages: ['pt-BR']}).document.documentElement.lang).toBe('pt')
        expect(open({languages: ['fr-FR']}).document.documentElement.lang).toBe('en')
    })

    it('offers Home and "Try again", which loads the address again', () => {
        const fresh = open()
        expect(fresh.visible()).toEqual(['Home', 'Try again'])
        expect(fresh.document.getElementById('home')?.getAttribute('href')).toBe(SCOPE)
        const retry = fresh.document.getElementById('retry')
        const click = new fresh.window.MouseEvent('click', {cancelable: true})
        retry?.dispatchEvent(click)
        // The script loads the page again in place, instead of following the link.
        expect(click.defaultPrevented).toBe(true)
        expect(fresh.reloads()).toBe(1)
    })

    it('without JavaScript, "Try again" is a link to the same address, and Home one to the App', () => {
        const plain = open({scripts: false})
        const retry = plain.document.getElementById('retry')
        expect(retry?.tagName).toBe('A')
        expect(retry?.getAttribute('href')).toBe('')
        expect(retry instanceof plain.window.HTMLAnchorElement && retry.href).toBe('https://app.example/skyMusic/composer')
        expect(plain.visible()).toEqual(['Home', 'Try again'])
    })

    it("offers the way back only when the page that led here is the App's own, inside the worker's scope", () => {
        const fromApp = open({before: true, referrer: 'https://app.example/skyMusic/player'})
        expect(fromApp.visible()).toEqual(['Go back', 'Home', 'Try again'])
        expect(open({before: true, referrer: SCOPE}).visible()).toEqual(['Go back', 'Home', 'Try again'])
        // An entry before, but of another site, of another App on the same origin, or not told.
        expect(open({before: true, referrer: 'https://elsewhere.example/skyMusic/player'}).visible()).toEqual(['Home', 'Try again'])
        expect(open({before: true, referrer: 'https://app.example/genshinMusic/player'}).visible()).toEqual(['Home', 'Try again'])
        expect(open({before: true}).visible()).toEqual(['Home', 'Try again'])
        // From the App, but no entry before to go back to.
        expect(open({referrer: 'https://app.example/skyMusic/player'}).visible()).toEqual(['Home', 'Try again'])
    })

    it('loads the address again by itself when the connection is back, once', () => {
        const page = open({online: false})
        expect(page.text('line')).toBe(OFFLINE_PAGE_WORDS.en.offline)
        page.set(true)
        expect(page.reloads()).toBe(1)
        page.set(false)
        page.set(true)
        expect(page.reloads()).toBe(1)
    })

    it('never loads again by itself on an online that is no change, nor while the page is being left', () => {
        // Chromium tells an online, with navigator.onLine still false, as the page is left.
        const leaving = open({online: false})
        leaving.window.dispatchEvent(new leaving.window.Event('online'))
        expect(leaving.reloads()).toBe(0)
        leaving.window.dispatchEvent(new leaving.window.Event('beforeunload'))
        leaving.set(true)
        expect(leaving.reloads()).toBe(0)
    })

    it('never loads again by itself on no change from offline that it saw', () => {
        // Opened while the browser says it is online (the host could not be reached): no loop.
        const page = open({online: true})
        expect(page.text('line')).toBe(OFFLINE_PAGE_WORDS.en.title)
        page.set(true)
        expect(page.reloads()).toBe(0)
        page.set(false)
        expect(page.text('line')).toBe(OFFLINE_PAGE_WORDS.en.offline)
        page.set(true)
        expect(page.reloads()).toBe(1)
    })
})

describe("the Song Library's shell, in place of the worker's own page", () => {
    const MUSIC = 'https://music.example'

    it('answers a page of the library that failed, where there is a library: the App draws it from what it kept', () => {
        for (const path of ['library', 'library?q=moon', 'library/song/song00000000000001/moonlit-path', 'library/author/profile-ana-00000001', 'library/publish'])
            expect(answersWithLibraryShell(request(SCOPE + path), PLACE, MUSIC), path).toBe(true)
        expect(new URL(LIBRARY_SHELL, SCOPE).pathname).toBe('/skyMusic/library/shell')
    })

    it('answers no other page, not the shell itself, nothing the worker\'s own page would not, and nothing with no music service', () => {
        expect(answersWithLibraryShell(request(SCOPE + 'composer'), PLACE, MUSIC)).toBe(false)
        expect(answersWithLibraryShell(request(SCOPE + 'libraryx'), PLACE, MUSIC)).toBe(false)
        expect(answersWithLibraryShell(request(SCOPE + 'library/shell'), PLACE, MUSIC)).toBe(false)
        expect(answersWithLibraryShell(request(SCOPE + 'library/song/x', {destination: 'iframe'}), PLACE, MUSIC)).toBe(false)
        expect(answersWithLibraryShell(request('https://elsewhere.example/skyMusic/library'), PLACE, MUSIC)).toBe(false)
        expect(answersWithLibraryShell(request(SCOPE + 'library'), PLACE, '')).toBe(false)
    })
})
