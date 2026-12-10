import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {isHttpError, isRedirect} from '@sveltejs/kit'

// The Song Library's three pages rendered on the server (src/lib/music/library/serverPages.ts, their
// loads, and src/lib/server/musicPages.ts, which hands their reads to the music service's binding):
// what is read and how, the canonical address, the errors on the server and none in the browser,
// and what goes to the service with a read.

const where = vi.hoisted(() => ({browser: false}))
vi.mock('$app/env', () => ({
    get browser() {
        return where.browser
    },
    dev: true,
    building: false,
}))
vi.mock('$app/paths', () => ({asset: (file: string) => `/${file}`, resolve: (path: string) => path}))

import {loadAuthorPage, loadLibraryPage, loadSharePage, loadSongPage} from '../src/lib/music/library/serverPages'
import {NOT_RENDERED, readsForServer} from '../src/lib/music/library/pageLoads'
import {markAppStarted} from '../src/lib/appStarted'
import {MUSIC_PAGES_ORIGIN} from '../src/lib/music/publicReads'
import {encodeRpc} from '../src/lib/music/demoPages'
import {queryOf, readLibraryAddress} from '../src/lib/music/library/view'
import {LIBRARY_PAGE_DEFAULT} from '../src/lib/music/contract'
import {moreByInput} from '../src/lib/music/library/moreBy'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {
    answerPagesRead,
    forwardedRead,
    isMusicPagesRead,
    MUSIC_BINDING_ORIGIN,
    type PagesReadPlace,
} from '../src/lib/server/musicPages'
import {demoAskedOfServer} from '../src/lib/music/demoChoice'
import {buildComposedSong} from './builders'
import {game} from '$game'
import {musicGameOf} from '../src/lib/music/accountView'

const JSON_TYPE = {'content-type': 'application/json'}

/** The App's game, as the Contract names it: the library's home reads its songs. */
const APP_GAME = musicGameOf(game.id) ?? 'genshin'

const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}

function songFile(name: string): File {
    const song = buildComposedSong()
    for (let column = 0; column < 60; column++) song.columns[column] = song.columns[0].clone()
    return new File([encodeSongFile({...song.serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
}

/** The service as a fetch: the stand-in's public reads, answered on the wire, and every address asked. */
async function service() {
    const world = musicAppStandIn({clock: {now: () => Date.parse('2026-12-01T10:00:00Z')}, game: APP_GAME})
    world.addAuthor(ANA, 'ana_plays', {picture: 'lyre'})
    world.checkAccountName(ANA.id, true)
    const id = await world.addSong({author: ANA.id, title: 'Moonlit Path', file: songFile('Moonlit Path'), categories: ['game']})
    const asked: string[] = []
    const fetch = async (input: RequestInfo | URL) => {
        const url = new URL(String(input))
        asked.push(String(input))
        const data: unknown = JSON.parse(url.searchParams.get('data') ?? 'null')
        const input_ = typeof data === 'object' && data !== null && 'json' in data ? data.json : null
        const procedure = url.pathname.replace('/public/', '')
        const got =
            procedure === 'songs/get' ? await world.service.public.songs.get(input_ as {id: string})
            : procedure === 'shares/get' ? await world.service.public.shares.get(input_ as {id: string})
            : procedure === 'authors/get' ? await world.service.public.authors.get(input_ as {id: string})
            : await world.service.public.songs.list(input_ as {game: typeof APP_GAME})
        if (got.ok) return new Response(JSON.stringify(encodeRpc(got.value)), {status: 200, headers: JSON_TYPE})
        const status = got.error.code.endsWith('NOT_FOUND') ? 404 : 503
        return new Response(JSON.stringify({json: {defined: true, code: got.error.code, message: got.error.code}}), {status, headers: JSON_TYPE})
    }
    return {world, id, fetch, asked}
}

/** The address the Contract's client reads a public read at: GET /public/<procedure>, its input as oRPC's data. */
function publicReadAddress(procedure: string, input: unknown): string {
    const query = new URLSearchParams()
    query.append('data', JSON.stringify({json: input}))
    return `${MUSIC_PAGES_ORIGIN}/public/${procedure}?${query}`
}

async function thrown(run: () => Promise<unknown>): Promise<unknown> {
    try {
        await run()
    } catch (error) {
        return error
    }
    throw new Error('nothing was thrown')
}

const failing = (status: number, code: string) => async () =>
    new Response(JSON.stringify({json: {defined: code !== 'MUSIC_OFF' && code !== 'NO_ANSWER', code, message: code}}), {status, headers: JSON_TYPE})

beforeEach(() => {
    where.browser = false
})

afterEach(() => {
    localStorage.clear()
})

describe('a song\'s page on the server', () => {
    it('reads the song as the page reads it, never its file, and "More by" as the page reads it, and is drawn from both at its canonical address', async () => {
        const {world, id, fetch, asked} = await service()
        const other = await world.addSong({author: ANA.id, title: 'Starlit Road', file: songFile('Starlit Road')})
        const url = new URL(`http://app.example/library/song/${id}/moonlit-path`)
        const got = await loadSongPage({params: {id, slug: 'moonlit-path'}, url, fetch})
        expect(got.rendered?.page.song.title).toBe('Moonlit Path')
        expect(got.rendered?.Page).toBeTypeOf('function')
        // The page's own song left out of "More by".
        expect(got.rendered?.moreBy?.song).toBe(id)
        expect(got.rendered?.moreBy?.songs.map(song => song.id)).toEqual([other])
        expect(asked).toEqual([publicReadAddress('songs/get', {id}), publicReadAddress('authors/get', moreByInput(ANA.id))])
        expect(asked.some(address => address.includes('/songs/file'))).toBe(false)
    })

    it('is drawn with no "More by" when the author\'s page did not come: the page reads it itself', async () => {
        const {id, fetch} = await service()
        const url = new URL(`http://app.example/library/song/${id}/moonlit-path`)
        const withoutAuthor = async (input: RequestInfo | URL) =>
            String(input).includes('/authors/get') ? failing(503, 'NO_ANSWER')() : fetch(input)
        const got = await loadSongPage({params: {id, slug: 'moonlit-path'}, url, fetch: withoutAuthor})
        expect(got.rendered?.page.song.title).toBe('Moonlit Path')
        expect(got.rendered?.moreBy).toBeNull()
    })

    it('sends a missing or outdated slug to the canonical address, keeping the query', async () => {
        const {id, fetch} = await service()
        for (const slug of [undefined, 'old-title', 'MOONLIT-PATH']) {
            const url = new URL(`http://app.example/library/song/${id}${slug === undefined ? '' : `/${slug}`}?signin=signed-in`)
            const error = await thrown(() => loadSongPage({params: {id, slug}, url, fetch}))
            if (!isRedirect(error)) throw new Error('no redirect')
            expect(error.status).toBe(301)
            expect(error.location).toBe(`/library/song/${id}/moonlit-path?signin=signed-in`)
        }
    })

    it('is 503 for an answer the Contract does not allow, never 500', async () => {
        const malformed = async () => new Response(JSON.stringify({json: {}}), {status: 200, headers: JSON_TYPE})
        const url = new URL('http://app.example/library/song/song00000000000001')
        const error = await thrown(() => loadSongPage({params: {id: 'song00000000000001'}, url, fetch: malformed}))
        if (!isHttpError(error)) throw new Error('no error page')
        expect(error.status).toBe(503)
    })

    it('says that no one may keep the redirect: a title changed and changed back would go round', async () => {
        const {id, fetch} = await service()
        const setHeaders = vi.fn()
        const toNew = await thrown(() => loadSongPage({params: {id, slug: 'moonlit-path-old'}, url: new URL(`http://app.example/library/song/${id}/moonlit-path-old`), fetch, setHeaders}))
        if (!isRedirect(toNew)) throw new Error('no redirect')
        expect(setHeaders).toHaveBeenCalledWith({'cache-control': 'no-store'})
        setHeaders.mockClear()
        const author = await thrown(() => loadAuthorPage({params: {id: ANA.id, slug: 'someone-else'}, url: new URL(`http://app.example/library/author/${ANA.id}/someone-else`), fetch, setHeaders}))
        if (!isRedirect(author)) throw new Error('no redirect')
        expect(setHeaders).toHaveBeenCalledWith({'cache-control': 'no-store'})
    })

    it('writes a slug of any script as an address writes it', async () => {
        const {world, fetch} = await service()
        const id = await world.addSong({author: ANA.id, title: '月光 Serenade', file: songFile('月光 Serenade')})
        const error = await thrown(() => loadSongPage({params: {id}, url: new URL(`http://app.example/library/song/${id}`), fetch}))
        if (!isRedirect(error)) throw new Error('no redirect')
        expect(error.location).toBe(`/library/song/${id}/${encodeURIComponent('月光')}-serenade`)
        const got = await loadSongPage({params: {id, slug: '月光-serenade'}, url: new URL(`http://app.example/library/song/${id}`), fetch})
        expect(got.rendered?.page.song.id).toBe(id)
    })

    it('is 404 for a song not there, hidden or an ID the service could not know; 429 at the limit; 503 with no answer', async () => {
        const {world, id, fetch} = await service()
        const url = new URL('http://app.example/library/song/x')
        const status = async (params: {id: string}, with_ = fetch) => {
            const error = await thrown(() => loadSongPage({params, url, fetch: with_}))
            return isHttpError(error) ? error.status : 'not an error'
        }
        expect(await status({id: 'song00000000009999'})).toBe(404)
        expect(await status({id: 'short'})).toBe(404)
        world.hideSong(id, 'misleading')
        expect(await status({id})).toBe(404)
        expect(await status({id}, failing(429, 'RATE_LIMITED'))).toBe(429)
        expect(await status({id}, failing(503, 'NO_ANSWER'))).toBe(503)
        expect(await status({id}, async () => { throw new TypeError('no answer') })).toBe(503)
    })

    it('is drawn as with the switch off where no service is there for the request, on the server too', async () => {
        const got = await loadSongPage({params: {id: 'song00000000000001'}, url: new URL('http://app.example/'), fetch: failing(503, 'MUSIC_OFF')})
        expect(got).toEqual(NOT_RENDERED)
    })
})

describe('the same loads in the browser', () => {
    it('never answer with an error: what did not come is left to the page, which reads it itself or shows what it kept', async () => {
        where.browser = true
        const url = new URL('http://app.example/library/song/song00000000000001')
        for (const answer of [failing(404, 'PUBLISHED_SONG_NOT_FOUND'), failing(503, 'NO_ANSWER'), async () => { throw new TypeError('offline') }])
            expect(await loadSongPage({params: {id: 'song00000000000001'}, url, fetch: answer})).toEqual(NOT_RENDERED)
    })

    it('read for the page the server sent only before the App started, and only where the switch can be on', () => {
        where.browser = false
        expect(readsForServer()).toBe(true)
        where.browser = true
        // The development server with the demo not chosen: the switch stays off.
        expect(readsForServer()).toBe(false)
        localStorage.setItem('music-demo', 'on')
        // The choice is read once for the page load (demoChoice.ts): the load after it asks the same.
        markAppStarted()
        expect(readsForServer()).toBe(false)
    })
})

describe('a Share Link\'s page on the server', () => {
    /** A Synced Song of Ana's, shared: its link's ID. */
    async function shared(world: Awaited<ReturnType<typeof service>>['world'], name: string) {
        world.signInAs(ANA)
        const put = await world.service.songs.put({id: 's1', startedFrom: 0, file: songFile(name)})
        if (!put.ok) throw new Error(put.error.code)
        const made = await world.service.shares.create({songId: 's1'})
        if (!made.ok) throw new Error(made.error.code)
        world.endSignIn()
        return made.value.id
    }

    it('reads the link as the page reads it, never its file, at the canonical address made from the title answered', async () => {
        const {world, fetch, asked} = await service()
        const id = await shared(world, 'Moonlit Path')
        asked.length = 0
        const url = new URL(`http://app.example/shared/${id}/moonlit-path`)
        const got = await loadSharePage({params: {id, slug: 'moonlit-path'}, url, fetch})
        expect(got.rendered?.page).toMatchObject({id, title: 'Moonlit Path', version: 1})
        expect(got.rendered?.Page).toBeTypeOf('function')
        expect(asked).toEqual([publicReadAddress('shares/get', {id})])
        const error = await thrown(() => loadSharePage({params: {id, slug: 'old-name'}, url: new URL(`http://app.example/shared/${id}/old-name?x=1`), fetch}))
        if (!isRedirect(error)) throw new Error('no redirect')
        expect(error.location).toBe(`/shared/${id}/moonlit-path?x=1`)
    })

    it('is kept by no cache, set once for every answer, the redirect and the 410 included', async () => {
        const {world, fetch} = await service()
        const id = await shared(world, 'Moonlit Path')
        const headers: Record<string, string>[] = []
        const setHeaders = (set: Record<string, string>) => { headers.push(set) }
        await loadSharePage({params: {id, slug: 'moonlit-path'}, url: new URL(`http://app.example/shared/${id}/moonlit-path`), fetch, setHeaders})
        await thrown(() => loadSharePage({params: {id, slug: 'old-name'}, url: new URL(`http://app.example/shared/${id}/old-name`), fetch, setHeaders}))
        await thrown(() => loadSharePage({params: {id: 'AAAAAAAAAAAAAAAAAAAAAA', slug: undefined}, url: new URL('http://app.example/shared/AAAAAAAAAAAAAAAAAAAAAA'), fetch, setHeaders}))
        expect(headers).toEqual([{'cache-control': 'no-store'}, {'cache-control': 'no-store'}, {'cache-control': 'no-store'}])
    })

    it('has no slug for a title the check did not let through, never the name inside the file', async () => {
        const {world, fetch} = await service()
        const id = await shared(world, 'Moonlit Path')
        world.refuseText('moonlit')
        const error = await thrown(() => loadSharePage({params: {id, slug: 'moonlit-path'}, url: new URL(`http://app.example/shared/${id}/moonlit-path`), fetch}))
        if (!isRedirect(error)) throw new Error('no redirect')
        expect(error.location).toBe(`/shared/${id}`)
        const got = await loadSharePage({params: {id}, url: new URL(`http://app.example/shared/${id}`), fetch})
        expect(got.rendered?.page.title).toBeNull()
    })

    it('is 410 Gone once the link no longer works, 404 for an ID no link could have, and nothing of the kind in the browser', async () => {
        const {world, fetch} = await service()
        const id = await shared(world, 'Moonlit Path')
        world.signInAs(ANA)
        expect(await world.service.shares.end({songId: 's1'})).toEqual({ok: true, value: {ended: true}})
        const url = new URL(`http://app.example/shared/${id}`)
        const gone = await thrown(() => loadSharePage({params: {id}, url, fetch}))
        expect(isHttpError(gone) && gone.status).toBe(410)
        const never = await thrown(() => loadSharePage({params: {id: 'library'}, url, fetch}))
        expect(isHttpError(never) && never.status).toBe(404)
        where.browser = true
        expect(await loadSharePage({params: {id}, url, fetch})).toEqual(NOT_RENDERED)
    })
})

describe('an author\'s profile on the server', () => {
    it('reads the profile with its first page as the page asks it, at the canonical address made from the handle', async () => {
        const {fetch, asked} = await service()
        const url = new URL(`http://app.example/library/author/${ANA.id}/ana-plays`)
        const got = await loadAuthorPage({params: {id: ANA.id, slug: 'ana-plays'}, url, fetch})
        expect(got.rendered?.page.author.handle).toBe('ana_plays')
        expect(asked).toEqual([publicReadAddress('authors/get', {id: ANA.id, game: APP_GAME, order: 'best', limit: LIBRARY_PAGE_DEFAULT})])
        const error = await thrown(() => loadAuthorPage({params: {id: ANA.id}, url: new URL(`http://app.example/library/author/${ANA.id}`), fetch}))
        if (!isRedirect(error)) throw new Error('no redirect')
        expect(error.location).toBe(`/library/author/${ANA.id}/ana-plays`)
        const missing = await thrown(() => loadAuthorPage({params: {id: 'profile-nobody-00001'}, url, fetch}))
        expect(isHttpError(missing) && missing.status).toBe(404)
    })
})

describe('the library\'s home on the server', () => {
    it('reads the view its address asks for, as the page reads it: the first page, and the newest songs beside it while the sections show', async () => {
        const {fetch, asked} = await service()
        const url = new URL('http://app.example/library')
        const got = await loadLibraryPage({url, fetch})
        const view = readLibraryAddress(url.searchParams)
        expect(asked).toEqual([
            publicReadAddress('songs/list', queryOf(view, APP_GAME)),
            publicReadAddress('songs/list', queryOf({...view, order: 'newest'}, APP_GAME)),
        ])
        expect(got.rendered?.initial.key).toBe('')
        expect(got.rendered?.initial.first.songs.map(song => song.title)).toEqual(['Moonlit Path'])
        expect(got.rendered?.initial.newest?.songs.map(song => song.title)).toEqual(['Moonlit Path'])
    })

    it('with a search, reads that one list', async () => {
        const {fetch, asked} = await service()
        const url = new URL('http://app.example/library?q=moon&sort=newest')
        const got = await loadLibraryPage({url, fetch})
        expect(asked).toEqual([publicReadAddress('songs/list', queryOf(readLibraryAddress(url.searchParams), APP_GAME))])
        expect(got.rendered?.initial.key).toBe('q=moon&sort=newest')
        expect(got.rendered?.initial.newest).toBeNull()
    })
})

describe('a read handed to the music service', () => {
    const read = new Request(publicReadAddress('songs/get', {id: 'song00000000000001'}), {headers: {cookie: 'session=1', authorization: 'Bearer x'}})
    const place = (more: Partial<PagesReadPlace>): PagesReadPlace => ({
        env: null,
        pageUrl: new URL('https://sky-music.specy.app/library/song/song00000000000001'),
        visitor: () => '198.51.100.7',
        cookie: () => undefined,
        demo: null,
        requestId: () => 'req-0001',
        ...more,
    })

    it('is one of the pages\' reads only at the pages\' origin, under /public/', () => {
        expect(isMusicPagesRead(new URL(publicReadAddress('songs/list', {game: 'sky'})))).toBe(true)
        expect(isMusicPagesRead(new URL('https://music.internal/rpc/x'))).toBe(false)
        expect(isMusicPagesRead(new URL('https://example.com/public/songs/list'))).toBe(false)
    })

    it('goes through the binding with the visitor\'s address and a request ID, and nothing of the visitor\'s request', async () => {
        const seen: Request[] = []
        const binding = {
            async fetch(request: Request) {
                seen.push(request)
                return new Response('{"json":{}}', {status: 200, headers: {'set-cookie': 'x=1', 'content-type': 'application/json'}})
            },
        }
        const answer = await answerPagesRead(read, place({env: {MUSIC: binding}}))
        expect(seen).toHaveLength(1)
        const [sent] = seen
        expect(sent.url).toBe(`${MUSIC_BINDING_ORIGIN}${new URL(read.url).pathname}${new URL(read.url).search}`)
        expect(sent.method).toBe('GET')
        expect(sent.headers.get('cf-connecting-ip')).toBe('198.51.100.7')
        expect(sent.headers.get('x-request-id')).toBe('req-0001')
        expect(sent.headers.get('cookie')).toBeNull()
        expect(sent.headers.get('authorization')).toBeNull()
        // SvelteKit's fetch checks a read at another origin as a browser would: the page's own is allowed.
        expect(answer.headers.get('access-control-allow-origin')).toBe('https://sky-music.specy.app')
        expect(answer.headers.get('set-cookie')).toBeNull()
        expect(answer.status).toBe(200)
    })

    it('with no visitor\'s address sends none, and the service counts it as it counts one with none', () => {
        expect(forwardedRead(new URL('https://music.internal/public/songs/list'), null, 'r').headers.get('cf-connecting-ip')).toBeNull()
    })

    it('says the service did not answer when the binding fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const binding = {fetch: async () => { throw new Error('down') }}
        const answer = await answerPagesRead(read, place({env: {MUSIC: binding}}))
        expect(answer.status).toBe(503)
        expect(await answer.json()).toMatchObject({json: {code: 'NO_ANSWER'}})
    })

    it('on the development server, goes to the demo only when the page asks for it or its cookie says so', async () => {
        const demo = vi.fn(async () => new Response('{"json":{}}'))
        const off = await answerPagesRead(read, place({demo}))
        expect(await off.json()).toMatchObject({json: {code: 'MUSIC_OFF'}})
        expect(demo).not.toHaveBeenCalled()
        await answerPagesRead(read, place({demo, cookie: () => 'on'}))
        await answerPagesRead(read, place({demo, pageUrl: new URL('http://localhost:5173/library?music-demo')}))
        expect(demo).toHaveBeenCalledTimes(2)
        expect(demoAskedOfServer(new URL('http://localhost/library?music-demo=off'), 'on')).toBe(false)
        expect(demoAskedOfServer(new URL('http://localhost/library'), undefined)).toBe(false)
    })
})
