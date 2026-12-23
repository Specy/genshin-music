import {readFileSync} from 'node:fs'
import {JSDOM, VirtualConsole} from 'jsdom'
import {describe, expect, it} from 'vite-plus/test'
import {LIBRARY_SHELL, LIBRARY_SHELL_FILES, OFFLINE_PAGE_WORDS, answersWithLibraryShell, answersWithOfflinePage, filesNamedBy, isLibraryRenderedPage, isSharedLinkPage, keepShell, keptShell, listedFiles, offlinePage, offlinePageHtml, type PageRequest} from '../src/lib/offlinePage'
// @ts-expect-error -- a script of the repository, in plain JavaScript with no types
import {libraryShellFiles} from '../scripts/libraryShellFiles.js'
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

describe("the Song Library's pages rendered on the server", () => {
    const MUSIC = 'https://music.example'

    it('are kept by no cache of the worker: its home, a song\'s page and an author\'s, as navigations', () => {
        for (const path of ['library', 'library/', 'library/song/song00000000000001/moonlit-path', 'library/author/profile-ana-00000001'])
            expect(isLibraryRenderedPage(request(SCOPE + path + '?q=moon'), PLACE, MUSIC), path).toBe(true)
        // The pages prerendered are kept as every other page is.
        expect(isLibraryRenderedPage(request(SCOPE + 'library/publish'), PLACE, MUSIC)).toBe(false)
        expect(isLibraryRenderedPage(request(SCOPE + 'library/shell'), PLACE, MUSIC)).toBe(false)
        expect(isLibraryRenderedPage(request(SCOPE + 'composer'), PLACE, MUSIC)).toBe(false)
        expect(isLibraryRenderedPage(request(SCOPE + 'library/song/x', {mode: 'cors', destination: 'script'}), PLACE, MUSIC)).toBe(false)
        expect(isLibraryRenderedPage(request(SCOPE + 'library'), PLACE, '')).toBe(false)
    })
})

describe("a Share Link's pages", () => {
    it('are kept by no cache of the worker, the page and its data alike, and nothing else is taken for one', () => {
        for (const path of ['shared', 'shared/AbCdEfGhIjKlMnOpQrStUv', 'shared/AbCdEfGhIjKlMnOpQrStUv/moonlit-path', 'shared/AbCdEfGhIjKlMnOpQrStUv/__data.json'])
            expect(isSharedLinkPage(new URL(SCOPE + path), PLACE), path).toBe(true)
        expect(isSharedLinkPage(new URL(SCOPE + 'sharedsongs'), PLACE)).toBe(false)
        expect(isSharedLinkPage(new URL(SCOPE + 'library/song/x'), PLACE)).toBe(false)
        expect(isSharedLinkPage(new URL('https://elsewhere.example/skyMusic/shared/x'), PLACE)).toBe(false)
    })
})

describe("the Song Library's shell, kept with what it needs to start", () => {
    const SHELL_HTML = [
        '<link href="/skyMusic/_app/immutable/entry/start.A.js" rel="modulepreload">',
        '<link href="/skyMusic/_app/immutable/nodes/0.B.js" rel="modulepreload">',
        '<link href="/skyMusic/_app/immutable/assets/0.C.css" rel="stylesheet">',
        '<link rel="icon" href="/skyMusic/favicon.ico" />',
        '<script>Promise.all([import("/skyMusic/_app/immutable/entry/start.A.js"), import("/skyMusic/_app/immutable/entry/app.D.js")])</script>',
        '<a href="https://elsewhere.example/_app/x.js">x</a>',
    ].join('\n')
    const app = (file: string) => `${SCOPE}_app/immutable/${file}`

    it('needs the files its page names, the App\'s own only, each once', () => {
        expect(filesNamedBy(SHELL_HTML, SCOPE).sort()).toEqual([app('assets/0.C.css'), app('entry/app.D.js'), app('entry/start.A.js'), app('nodes/0.B.js')])
    })

    it('needs the files the build listed beside it, and takes no list with anything else in it', () => {
        expect(listedFiles(['_app/immutable/chunks/E.js', '_app/immutable/nodes/12.F.js'], SCOPE)).toEqual([app('chunks/E.js'), app('nodes/12.F.js')])
        expect(listedFiles(['_app/immutable/chunks/E.js', 'https://elsewhere.example/_app/x.js'], SCOPE)).toEqual([])
        expect(listedFiles(['../other/_app/x.js'], SCOPE)).toEqual([])
        expect(listedFiles({files: []}, SCOPE)).toEqual([])
        expect(listedFiles([3], SCOPE)).toEqual([])
    })

    /** A cache in memory, and a network that answers `files` (address to body), or 404. */
    function world(files: Record<string, string>) {
        const kept = new Map<string, Response>()
        const cache = {
            put: async (address: string, answer: Response) => { kept.set(address, answer.clone()) },
            delete: async (address: string) => kept.delete(address),
        }
        const fetcher = async (asked: Request) => {
            const body = files[asked.url]
            return body === undefined ? new Response('', {status: 404}) : new Response(body, {status: 200})
        }
        const match = async (address: string) => kept.get(address)?.clone()
        return {kept, cache, fetcher, match}
    }

    const LISTED = ['_app/immutable/nodes/12.F.js', '_app/immutable/chunks/SongPage.G.js']
    const NETWORK = {
        [SCOPE + LIBRARY_SHELL]: SHELL_HTML,
        [SCOPE + LIBRARY_SHELL_FILES]: JSON.stringify(LISTED),
        [app('entry/start.A.js')]: 'start', [app('entry/app.D.js')]: 'app', [app('nodes/0.B.js')]: 'layout', [app('assets/0.C.css')]: 'css',
        [app('nodes/12.F.js')]: 'song', [app('chunks/SongPage.G.js')]: 'page',
    }

    it('is kept with every file it needs, and answers a page of the library with no connection from the cache alone', async () => {
        const w = world(NETWORK)
        await keepShell(w.cache, w.fetcher, SCOPE)
        expect([...w.kept.keys()].sort()).toEqual([...Object.keys(NETWORK)].sort())
        const shell = await keptShell(w.match, SCOPE)
        expect(await shell?.text()).toBe(SHELL_HTML)
    })

    it('is not kept when a file it needs did not come: the worker\'s own page answers instead of a blank one', async () => {
        const w = world({...NETWORK, [app('chunks/SongPage.G.js')]: undefined})
        await expect(keepShell(w.cache, w.fetcher, SCOPE)).rejects.toThrow()
        expect(w.kept.has(SCOPE + LIBRARY_SHELL)).toBe(false)
        expect(await keptShell(w.match, SCOPE)).toBeNull()
    })

    it('kept, is not answered once a file it needs is gone from the cache', async () => {
        const w = world(NETWORK)
        await keepShell(w.cache, w.fetcher, SCOPE)
        w.kept.delete(app('entry/start.A.js'))
        expect(await keptShell(w.match, SCOPE)).toBeNull()
    })

    it('with no list beside it (a build that wrote none), is kept with the files its page names', async () => {
        const w = world({...NETWORK, [SCOPE + LIBRARY_SHELL_FILES]: undefined})
        await keepShell(w.cache, w.fetcher, SCOPE)
        expect(await keptShell(w.match, SCOPE)).not.toBeNull()
        expect(w.kept.has(app('nodes/12.F.js'))).toBe(false)
    })

    it('lists, from the build\'s manifest, the start\'s files, and the library\'s pages and the music switch with all they load', () => {
        const node = (n: number) => `.svelte-kit/generated/build/client-optimized/nodes/${n}.js`
        const manifest = {
            // As pnpm installs it: in a folder of node_modules/.pnpm named after its version.
            'node_modules/.pnpm/@sveltejs+kit@3.4.1_abc/node_modules/@sveltejs/kit/src/runtime/client/entry.js': {file: '_app/immutable/entry/start.A.js', imports: ['_shared']},
            '.svelte-kit/generated/build/client-optimized/app.js': {file: '_app/immutable/entry/app.D.js', dynamicImports: [node(5)]},
            _shared: {file: '_app/immutable/chunks/S.js'},
            [node(0)]: {file: '_app/immutable/nodes/0.B.js', css: ['_app/immutable/assets/0.C.css'], dynamicImports: ['src/lib/components/music/MusicShell.svelte']},
            [node(1)]: {file: '_app/immutable/nodes/1.E.js'},
            [node(5)]: {file: '_app/immutable/nodes/5.Composer.js'},
            [node(12)]: {file: '_app/immutable/nodes/12.F.js', imports: ['_shared'], dynamicImports: ['src/lib/components/music/library/SongPage.svelte']},
            'src/lib/components/music/library/SongPage.svelte': {file: '_app/immutable/chunks/SongPage.G.js', css: ['_app/immutable/assets/SongPage.H.css']},
            'src/lib/music/start.ts': {file: '_app/immutable/chunks/start.I.js', dynamicImports: ['src/lib/music/clientService.ts']},
            'src/lib/music/clientService.ts': {file: '_app/immutable/chunks/clientService.J.js'},
            'src/lib/components/music/MusicShell.svelte': {file: '_app/immutable/chunks/MusicShell.K.js'},
        }
        const nodes = [
            {name: '5.js', source: 'export { default as component } from "../../../../src/routes/composer/+page.svelte";'},
            {name: '12.js', source: 'export { default as component } from "../../../../src/routes/[library=library]/song/[id]/[[slug]]/+page.svelte";'},
        ]
        expect(libraryShellFiles(manifest, nodes)).toEqual([
            '_app/immutable/assets/0.C.css',
            '_app/immutable/assets/SongPage.H.css',
            '_app/immutable/chunks/MusicShell.K.js',
            '_app/immutable/chunks/S.js',
            '_app/immutable/chunks/SongPage.G.js',
            '_app/immutable/chunks/clientService.J.js',
            '_app/immutable/chunks/start.I.js',
            '_app/immutable/entry/app.D.js',
            '_app/immutable/entry/start.A.js',
            '_app/immutable/nodes/0.B.js',
            '_app/immutable/nodes/1.E.js',
            '_app/immutable/nodes/12.F.js',
        ])
    })
})
