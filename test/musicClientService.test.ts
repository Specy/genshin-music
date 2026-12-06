import {describe, expect, it} from 'vite-plus/test'
import {gzipSync} from 'node:zlib'
import {openClientService} from '../src/lib/music/clientService'
import {answersContract, musicPublicContract} from '../src/lib/music/publicReads'

// The music App Service behind the App's interface (src/lib/music/clientService.ts), on the
// Contract's own client: how it calls, and how each answer becomes the App's.

const ORIGIN = 'https://music.example'

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}})

function serviceAnswering(answer: (url: URL, init: RequestInit) => Response | Promise<Response>) {
    const asked: {url: URL; init: RequestInit}[] = []
    const service = openClientService(ORIGIN, async (url, init) => {
        const at = new URL(url)
        asked.push({url: at, init})
        return answer(at, init)
    })
    return {service, asked}
}

describe('the calls', () => {
    it('send the Contract\'s calls with the browser\'s credentials and a request ID, the public reads with none', async () => {
        const {service, asked} = serviceAnswering(() => json(200, {json: {signedIn: false}}))
        await service.signIn.current()
        await service.public.songs.get({id: 'song00000000000001'})
        const [contract, read] = asked
        expect(contract.url.pathname).toBe('/rpc/signIn/current')
        expect(contract.init.method).toBe('POST')
        expect(contract.init.credentials).toBe('include')
        expect(new Headers(contract.init.headers).get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
        expect(read.url.pathname).toBe('/public/songs/get')
        expect(read.init.method).toBe('GET')
        expect(read.init.credentials).toBe('omit')
        expect(new Headers(read.init.headers).get('x-request-id')).toBeNull()
    })
})

describe('the answers', () => {
    it('give the value, its dates put back', async () => {
        const {service} = serviceAnswering(() =>
            json(200, {json: {notices: [{kind: 'profile-restored', id: 'notice00000000000001', at: '2026-12-01T10:00:00.000Z', read: false, reason: 'mistake'}]}, meta: [['date', 'notices', 0, 'at']]})
        )
        const got = await service.notices.list()
        expect(got.ok && got.value.notices[0]?.at).toEqual(new Date('2026-12-01T10:00:00.000Z'))
    })

    it('give an error the Contract declares as its code with its data spread in', async () => {
        const {service} = serviceAnswering(() =>
            json(429, {json: {defined: true, code: 'RATE_LIMITED', message: 'RATE_LIMITED', data: {retryAfterSeconds: 12}}})
        )
        expect(await service.profile.get()).toEqual({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 12}})
        const refused = serviceAnswering(() =>
            json(403, {json: {defined: true, code: 'ACCOUNT_REFUSED', message: 'ACCOUNT_REFUSED', data: {reason: 'suspended'}}})
        )
        expect(await refused.service.signIn.current()).toEqual({ok: false, error: {code: 'ACCOUNT_REFUSED', reason: 'suspended'}})
        const signedOut = serviceAnswering(() => json(401, {json: {defined: true, code: 'SIGNED_OUT', message: 'SIGNED_OUT'}}))
        expect(await signedOut.service.notices.list()).toEqual({ok: false, error: {code: 'SIGNED_OUT'}})
    })

    it('read an input the service refused as INPUT_REFUSED, and anything else as NO_ANSWER', async () => {
        const refused = serviceAnswering(() => json(400, {json: {defined: false, code: 'BAD_REQUEST', message: 'Input validation failed'}}))
        expect(await refused.service.reviews.getOwn({songId: 'x'})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        const failed = serviceAnswering(() => json(500, {json: {defined: false, code: 'INTERNAL_SERVER_ERROR', message: 'x'}}))
        expect(await failed.service.profile.get()).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        const page = serviceAnswering(() => new Response('<html>captive</html>', {status: 200, headers: {'content-type': 'text/html'}}))
        expect(await page.service.profile.get()).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        const offline = serviceAnswering(() => { throw new TypeError('offline') })
        expect(await offline.service.deletedSongs.list()).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
    })
})

describe('an answer the Contract does not allow', () => {
    it('is NO_ANSWER: a date without its mark, a field missing, or an object of another shape', async () => {
        // A pass whose expiry came with no date mark: the client gives it back as a string.
        const undated = serviceAnswering(() => json(200, {json: {pass: 'abc', expiresAt: '2026-12-03T11:00:00Z'}}))
        expect(await undated.service.library.readerPass({})).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        const dated = serviceAnswering(() => json(200, {json: {pass: 'abc', expiresAt: '2026-12-03T11:00:00.000Z'}, meta: [['date', 'expiresAt']]}))
        expect(await dated.service.library.readerPass({})).toEqual({ok: true, value: {pass: 'abc', expiresAt: new Date('2026-12-03T11:00:00.000Z')}})
        const empty = serviceAnswering(() => json(200, {json: {}}))
        expect(await empty.service.public.songs.get({id: 'song00000000000001'})).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        expect(await empty.service.signIn.current()).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        const other = serviceAnswering(() => json(200, {json: {notices: 'none'}}))
        expect(await other.service.notices.list()).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
    })

    it('is not a song\'s file that came as one: the Contract allows it, and an answer with no file', async () => {
        // The client reads the file beside the answer into a File, as the browser's FormData gives it.
        const file = new File([new Uint8Array([31, 139, 8])], 'song.json.gz', {type: 'application/gzip'})
        expect(await answersContract({id: 'song00000000000001', version: 1, file}, musicPublicContract.songs.file)).toBe(true)
        expect(await answersContract({id: 'song00000000000001', version: 1, file: {}}, musicPublicContract.songs.file)).toBe(false)
    })
})

describe('starting a sign-in', () => {
    it('answers the Platform\'s address, a web page\'s only, through the sign-in part', async () => {
        const started = serviceAnswering(() => json(200, {json: {authorizeUrl: 'http://accounts.example/authorize?x=1'}}))
        expect(await started.service.signIn.start({returnTo: 'http://app.example/'})).toEqual({ok: true, value: {authorizeUrl: 'http://accounts.example/authorize?x=1'}})
        const script = serviceAnswering(() => json(200, {json: {authorizeUrl: 'javascript:alert(1)'}}))
        expect(await script.service.signIn.start({returnTo: 'http://app.example/'})).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        const notAllowed = serviceAnswering(() => json(400, {json: {defined: true, code: 'RETURN_NOT_ALLOWED', message: 'RETURN_NOT_ALLOWED'}}))
        expect(await notAllowed.service.signIn.start({returnTo: 'http://elsewhere.example/'})).toEqual({ok: false, error: {code: 'RETURN_NOT_ALLOWED'}})
        const limited = serviceAnswering(() => json(429, {json: {defined: true, code: 'RATE_LIMITED', message: 'RATE_LIMITED', data: {retryAfterSeconds: 30}}}))
        expect(await limited.service.signIn.start({returnTo: 'http://app.example/'})).toEqual({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
    })
})

describe('downloading the music data', () => {
    const SONG = {type: 'recorded', name: 'Prélude in C', bpm: 220, notes: [[0, 120, 0], [3, 480, 1]]}

    const base64Of = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))

    const syncedSong = (id: string, data: string) => ({
        json: {kind: 'synced-song', game: 'sky', id, name: id, version: 1, state: 'synced', changedAt: '2026-12-01T10:00:00.000Z', keptUntil: null, file: {encoding: 'gzip+base64', data}},
        meta: [['date', 'changedAt']],
    })

    /** accountData.download's answer: its records as an event stream, as the service sends them. */
    const eventStream = (records: readonly unknown[]) =>
        new Response(
            [...records.map((record) => `event: message\ndata: ${JSON.stringify(record)}\n\n`), 'event: close\n\n'].join(''),
            {status: 200, headers: {'content-type': 'text/event-stream'}}
        )

    it('writes each song of the archive as readable JSON, and keeps a file it cannot read as it came', async () => {
        const readable = base64Of(gzipSync(new TextEncoder().encode(JSON.stringify(SONG))))
        const {service, asked} = serviceAnswering(() =>
            eventStream([syncedSong('song00000000000001', readable), syncedSong('song00000000000002', 'bm90IGd6aXA=')])
        )
        const got = await service.accountData?.download()
        expect(asked[0]?.url.pathname).toBe('/rpc/accountData/download')
        if (got === undefined || !got.ok) throw new Error('the download failed')
        const archive: unknown = JSON.parse(await got.value.text())
        expect(archive).toMatchObject({
            format: 'specy-music-export-v1',
            records: [
                {kind: 'synced-song', id: 'song00000000000001', changedAt: '2026-12-01T10:00:00.000Z', file: {format: 'json', song: SONG}},
                {kind: 'synced-song', id: 'song00000000000002', file: {format: 'gzip+base64', data: 'bm90IGd6aXA=', unreadable: 'not-compressed'}},
            ],
        })
    })

    it('gives the service\'s refusal of a fourth download in the hour as RATE_LIMITED, with how long to wait', async () => {
        const {service} = serviceAnswering(() =>
            json(429, {json: {defined: true, code: 'RATE_LIMITED', message: 'RATE_LIMITED', data: {retryAfterSeconds: 1200}}})
        )
        expect(await service.accountData?.download()).toEqual({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 1200}})
    })
})
