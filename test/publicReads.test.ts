import {describe, expect, it} from 'vite-plus/test'
import {clientReadsHeader, MUSIC_OFF, musicPublicContract, pagesReader, readPublic} from '../src/lib/music/publicReads'
import {encodeRpc} from '../src/lib/music/demoPages'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {buildComposedSong} from './builders'

// The public reads for the pages rendered on the server (src/lib/music/publicReads.ts), through the
// Contract's own client: the address it sends, the answers it reads, and what a page is drawn from
// when the read gave no value. The development server's demo answers on the same wire
// (src/lib/music/demoPages.ts, encodeRpc), read here by the same client.

const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}

/** A song file of this game, as an author published it (test/songPage.test.ts's own). */
function longSong(name: string): File {
    const song = buildComposedSong()
    for (let column = 0; column < 60; column++) song.columns[column] = song.columns[0].clone()
    return new File([encodeSongFile({...song.serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
}

async function standIn() {
    const world = musicAppStandIn({clock: {now: () => Date.parse('2026-12-01T10:00:00Z')}, game: 'genshin'})
    world.addAuthor(ANA, 'ana_plays', {picture: 'lyre', description: 'Hello', links: [{service: 'youtube', name: 'ana'}]})
    world.checkAccountName(ANA.id, true)
    const id = await world.addSong({author: ANA.id, title: 'Moonlit Path', file: longSong('Moonlit Path'), description: 'Slow.', categories: ['game']})
    return {world, id}
}

/** A fetch that answers every request with `answer`, and keeps what was asked. */
function fetchAnswering(answer: () => Response) {
    const asked: {url: string; init: RequestInit | undefined}[] = []
    const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        asked.push({url: String(input), init})
        return answer()
    }
    return {fetch, asked}
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json', ...headers}})

/** An error as the service sends one. */
const error = (_status: number, code: string, data?: unknown) =>
    ({json: {defined: true, code, message: code, ...(data !== undefined && {data})}})

describe('the address of a public read', () => {
    it('is a plain GET at /public/<procedure>, its input as oRPC\'s data, with no credentials', async () => {
        const {fetch, asked} = fetchAnswering(() => json(200, encodeRpc({songs: [], next: null})))
        await readPublic(pagesReader(fetch).songs.list({game: 'sky', search: 'a b'}), musicPublicContract.songs.list)
        await readPublic(pagesReader(fetch).songs.get({id: 'song00000000000001'}), musicPublicContract.songs.get)
        const [list, song] = asked.map(({url}) => new URL(url))
        expect(list.origin).toBe('https://music.internal')
        expect(list.pathname).toBe('/public/songs/list')
        expect(JSON.parse(list.searchParams.get('data') ?? '')).toEqual({json: {game: 'sky', search: 'a b'}})
        expect(song.pathname).toBe('/public/songs/get')
        expect(song.searchParams.get('data')).toBe('{"json":{"id":"song00000000000001"}}')
        for (const {init} of asked) {
            expect(init?.method).toBe('GET')
            expect(init?.credentials).toBe('omit')
            expect(new Headers(init?.headers).get('x-request-id')).toBeNull()
        }
    })
})

describe('a public read', () => {
    it('gives the value as the service answered it, its dates put back, on the wire the demo writes too', async () => {
        const {world, id} = await standIn()
        const song = await world.service.public.songs.get({id})
        const list = await world.service.public.songs.list({game: 'genshin'})
        const author = await world.service.public.authors.get({id: ANA.id})
        if (!song.ok || !list.ok || !author.ok) throw new Error('the stand-in did not answer')
        const reading = (value: unknown) => pagesReader(fetchAnswering(() => json(200, encodeRpc(value))).fetch)
        expect(await readPublic(reading(song.value).songs.get({id}), musicPublicContract.songs.get)).toEqual({kind: 'found', value: song.value})
        expect(await readPublic(reading(list.value).songs.list({game: 'genshin'}), musicPublicContract.songs.list)).toEqual({kind: 'found', value: list.value})
        expect(await readPublic(reading(author.value).authors.get({id: ANA.id}), musicPublicContract.authors.get)).toEqual({kind: 'found', value: author.value})
        const read = await readPublic(reading(song.value).songs.get({id}), musicPublicContract.songs.get)
        expect(read.kind === 'found' && read.value.song.publishedAt).toBeInstanceOf(Date)
    })

    it('tells apart a song or author not there, a limit, no service and no answer', async () => {
        const read = (answer: () => Response) =>
            readPublic(pagesReader(fetchAnswering(answer).fetch).songs.get({id: 'song00000000000001'}), musicPublicContract.songs.get)
        expect(await read(() => json(404, error(404, 'PUBLISHED_SONG_NOT_FOUND')))).toEqual({kind: 'not-found'})
        expect(await read(() => json(404, error(404, 'AUTHOR_NOT_FOUND')))).toEqual({kind: 'not-found'})
        expect(await read(() => json(429, error(429, 'RATE_LIMITED', {retryAfterSeconds: 30}), {'retry-after': '30'}))).toEqual({kind: 'limited', retryAfterSeconds: 30})
        expect(await read(() => json(429, error(429, 'RATE_LIMITED')))).toEqual({kind: 'limited', retryAfterSeconds: null})
        expect(await read(() => json(503, {json: {defined: false, code: MUSIC_OFF, message: MUSIC_OFF}}))).toEqual({kind: 'off'})
        expect(await read(() => json(500, error(500, 'INTERNAL_SERVER_ERROR')))).toEqual({kind: 'unavailable'})
        // AppPages' own answer to an address that is not a public read: no song is named, so no 404 page.
        expect(await read(() => json(404, {json: {defined: false, code: 'NOT_FOUND', message: 'NOT_FOUND'}}))).toEqual({kind: 'unavailable'})
        expect(await read(() => new Response('<html>', {status: 502}))).toEqual({kind: 'unavailable'})
        // An answer the Contract does not allow is none: a field missing, or a date without its mark.
        expect(await read(() => json(200, {json: {}}))).toEqual({kind: 'unavailable'})
        const {world, id} = await standIn()
        const song = await world.service.public.songs.get({id})
        if (!song.ok) throw new Error('the stand-in did not answer')
        const {meta: _meta, ...undated} = encodeRpc(song.value)
        expect(await read(() => json(200, undated))).toEqual({kind: 'unavailable'})
        const offline = pagesReader(async () => { throw new TypeError('offline') })
        expect(await readPublic(offline.songs.get({id: 'song00000000000001'}), musicPublicContract.songs.get)).toEqual({kind: 'unavailable'})
    })
})

describe('a public read through SvelteKit\'s fetch in a load', () => {
    /**
     * The answer as SvelteKit's fetch in a load gives it on the server: reading by name a header the
     * page does not keep (src/hooks.server.ts, filterSerializedResponseHeaders) throws.
     */
    function guarded(answer: Response): Response {
        const get = answer.headers.get.bind(answer.headers)
        answer.headers.get = (name: string) => {
            const value = get(name)
            if (value !== null && !clientReadsHeader(name)) throw new Error(`Failed to get response header "${name.toLowerCase()}"`)
            return value
        }
        return answer
    }

    it('reads a limit with its Retry-After and other headers present, from the error\'s data alone', async () => {
        const headers = {'retry-after': '30', 'cache-control': 'no-store', 'x-request-id': 'req-1', 'ratelimit-reset': '30'}
        const read = (answer: () => Response) =>
            readPublic(pagesReader(fetchAnswering(() => guarded(answer())).fetch).songs.get({id: 'song00000000000001'}), musicPublicContract.songs.get)
        expect(await read(() => json(429, error(429, 'RATE_LIMITED', {retryAfterSeconds: 30}), headers))).toEqual({kind: 'limited', retryAfterSeconds: 30})
        expect(await read(() => json(404, error(404, 'PUBLISHED_SONG_NOT_FOUND'), headers))).toEqual({kind: 'not-found'})
        const {world, id} = await standIn()
        const song = await world.service.public.songs.get({id})
        if (!song.ok) throw new Error('the stand-in did not answer')
        expect(await read(() => json(200, encodeRpc(song.value), headers))).toEqual({kind: 'found', value: song.value})
    })
})

describe('the demo\'s wire', () => {
    it('writes the dates to the meta, and leaves out what is undefined, as the service does', () => {
        const at = new Date('2026-12-01T10:00:00.000Z')
        expect(encodeRpc({a: at, list: [{b: at, gone: undefined}], c: 1})).toEqual({
            json: {a: at.toISOString(), list: [{b: at.toISOString()}], c: 1},
            meta: [['date', 'a'], ['date', 'list', 0, 'b']],
        })
    })
})
