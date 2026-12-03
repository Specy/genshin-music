import {describe, expect, it} from 'vitest'
import {
    decodeRpc,
    encodeRpc,
    MUSIC_OFF,
    publicReadAddress,
    readAuthorPage,
    readLibraryPage,
    readPublic,
    readSongPage,
} from '../src/lib/music/publicReads'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {buildComposedSong} from './builders'

// The public reads as they travel (src/lib/music/publicReads.ts): the address the Contract's client
// sends, the answer's RPC form with its dates in the meta, and each answer read into the Contract's
// shapes field by field, so that one of another shape is no answer, never a page.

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

/** A fetch that answers every address with `answer`, and keeps the addresses asked. */
function fetchAnswering(answer: () => Response) {
    const asked: string[] = []
    const fetch = async (input: RequestInfo | URL) => {
        asked.push(String(input))
        return answer()
    }
    return {fetch, asked}
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json', ...headers}})

describe('the address of a public read', () => {
    it('is the one the Contract\'s client sends: GET /public/<procedure>, its input as oRPC\'s data', () => {
        const address = new URL(publicReadAddress('songs/get', {id: 'song00000000000001'}, 'https://music.example'))
        expect(address.origin).toBe('https://music.example')
        expect(address.pathname).toBe('/public/songs/get')
        expect(address.searchParams.get('data')).toBe('{"json":{"id":"song00000000000001"}}')
        expect(address.search).toBe('?data=%7B%22json%22%3A%7B%22id%22%3A%22song00000000000001%22%7D%7D')
        expect(publicReadAddress('songs/list', {game: 'sky', search: 'a b'}, 'https://m')).toBe(
            'https://m/public/songs/list?data=%7B%22json%22%3A%7B%22game%22%3A%22sky%22%2C%22search%22%3A%22a+b%22%7D%7D'
        )
    })
})

describe('the RPC form', () => {
    it('puts the dates back from the meta, and refuses a body of another form', () => {
        const at = new Date('2026-12-01T10:00:00.000Z')
        const encoded = encodeRpc({a: at, list: [{b: at, gone: undefined}], c: 1})
        expect(encoded).toEqual({json: {a: at.toISOString(), list: [{b: at.toISOString()}], c: 1}, meta: [['date', 'a'], ['date', 'list', 0, 'b']]})
        expect(decodeRpc(JSON.parse(JSON.stringify(encoded)))).toEqual({value: {a: at, list: [{b: at}], c: 1}})
        expect(decodeRpc({json: {a: 1}})).toEqual({value: {a: 1}})
        expect(decodeRpc({nope: 1})).toBeNull()
        expect(decodeRpc('text')).toBeNull()
        expect(decodeRpc({json: {a: '1'}, meta: [['bigint', 'a']]})).toBeNull()
        expect(decodeRpc({json: {a: '1'}, meta: [['date', 'missing']]})).toBeNull()
        expect(decodeRpc({json: {a: '1'}, meta: 'x'})).toBeNull()
    })
})

describe('the answers, read into the Contract\'s shapes', () => {
    it('read a song\'s page, a page of the library and an author\'s page as the service gives them', async () => {
        const {world, id} = await standIn()
        const wire = (value: unknown) => decodeRpc(JSON.parse(JSON.stringify(encodeRpc(value))))?.value
        const song = await world.service.public.songs.get({id})
        const list = await world.service.public.songs.list({game: 'genshin'})
        const author = await world.service.public.authors.get({id: ANA.id})
        if (!song.ok || !list.ok || !author.ok) throw new Error('the stand-in did not answer')
        expect(readSongPage(wire(song.value))).toEqual(song.value)
        expect(readLibraryPage(wire(list.value))).toEqual(list.value)
        expect(readAuthorPage(wire(author.value))).toEqual(author.value)
        expect(readSongPage(wire(song.value))?.song.publishedAt).toBeInstanceOf(Date)
    })

    it('are no answer when a field is not of its shape', async () => {
        const {world, id} = await standIn()
        const song = await world.service.public.songs.get({id})
        if (!song.ok) throw new Error('the stand-in did not answer')
        const plain = JSON.parse(JSON.stringify(encodeRpc(song.value)))
        const wrong = (change: (page: {json: {song: Record<string, unknown>}}) => void) => {
            const copy = structuredClone(plain)
            change(copy)
            return readSongPage(decodeRpc(copy)?.value)
        }
        expect(wrong(() => {})).not.toBeNull()
        expect(wrong(page => { page.json.song['title'] = 5 })).toBeNull()
        expect(wrong(page => { delete page.json.song['facts'] })).toBeNull()
        expect(wrong(page => { page.json.song['categories'] = ['not-a-category'] })).toBeNull()
        expect(wrong(page => { page.json.song['downloads'] = -1 })).toBeNull()
        // A date the meta does not name stays a string: not a date, so no page.
        expect(readSongPage({...song.value, song: {...song.value.song, publishedAt: '2026-12-01'}})).toBeNull()
        expect(readLibraryPage({songs: 'none', next: null})).toBeNull()
        expect(readAuthorPage({songs: [], next: null})).toBeNull()
    })
})

describe('a public read', () => {
    it('gives the value of a good answer, and the address asked is the one given', async () => {
        const {world, id} = await standIn()
        const song = await world.service.public.songs.get({id})
        if (!song.ok) throw new Error('the stand-in did not answer')
        const {fetch, asked} = fetchAnswering(() => json(200, encodeRpc(song.value)))
        const address = publicReadAddress('songs/get', {id})
        expect(await readPublic(fetch, address, readSongPage)).toEqual({kind: 'found', value: song.value})
        expect(asked).toEqual([address])
    })

    it('tells apart a song or author not there, a limit, no service and no answer', async () => {
        const address = publicReadAddress('songs/get', {id: 'song00000000000001'})
        const read = (answer: () => Response) => readPublic(fetchAnswering(answer).fetch, address, readSongPage)
        const error = (status: number, code: string) => ({json: {defined: true, code, status, message: code}})
        expect(await read(() => json(404, error(404, 'PUBLISHED_SONG_NOT_FOUND')))).toEqual({kind: 'not-found'})
        expect(await read(() => json(404, error(404, 'AUTHOR_NOT_FOUND')))).toEqual({kind: 'not-found'})
        // AppPages' own answer to an address that is not a public read.
        expect(await read(() => json(404, {code: 'NOT_FOUND'}))).toEqual({kind: 'not-found'})
        expect(await read(() => json(429, error(429, 'RATE_LIMITED'), {'retry-after': '30'}))).toEqual({kind: 'limited', retryAfterSeconds: 30})
        expect(await read(() => json(429, error(429, 'RATE_LIMITED')))).toEqual({kind: 'limited', retryAfterSeconds: null})
        expect(await read(() => json(503, error(503, MUSIC_OFF)))).toEqual({kind: 'off'})
        expect(await read(() => json(500, error(500, 'INTERNAL_SERVER_ERROR')))).toEqual({kind: 'unavailable'})
        expect(await read(() => json(404, error(404, 'SOMETHING_ELSE')))).toEqual({kind: 'unavailable'})
        expect(await read(() => new Response('<html>', {status: 502}))).toEqual({kind: 'unavailable'})
        expect(await read(() => json(200, {json: {song: 'not a page'}}))).toEqual({kind: 'unavailable'})
        expect(await readPublic(async () => { throw new TypeError('offline') }, address, readSongPage)).toEqual({kind: 'unavailable'})
    })
})
