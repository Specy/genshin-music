import {describe, expect, it, vi} from 'vite-plus/test'
import {
    answerPreview,
    PREVIEW_KEPT_SECONDS,
    type CardRead,
    type PreviewPlace,
    type ShareFactsRead,
    type StoredPreview,
} from '../src/lib/server/previewAnswer'
import {cardHash, previewPath, type CardFacts, type PreviewCard} from '../src/lib/music/library/previewCard'

// The answer to a fetch of a link preview's picture (src/lib/server/previewAnswer.ts): what it
// reads, keeps and draws, with Cloudflare's cache, the bucket, the service and the drawing stood in.

const SONG_ID = 'song00000000000001'
const LINK_ID = 'AAAAAAAAAAAAAAAAAAAAAA'
const song: PreviewCard = {
    kind: 'song',
    title: 'Moonlit Path',
    artist: null,
    author: {name: 'Ana', handle: 'ana_plays', picture: 'lyre'},
    instruments: ['Lyre'],
    moreInstruments: 0,
    lengthS: 60,
    complexity: 3,
}
const share: PreviewCard = {kind: 'share', title: 'Paper Boats', handle: 'ana_plays', version: 3}
const FACTS: CardFacts = {instruments: ['Lyre'], moreInstruments: 0, lengthS: 60, complexity: 3}
const DRAWN = new Uint8Array([0xff, 0xd8, 1, 2, 3])
const FALLBACK = '/_app/immutable/assets/library.abc.jpg'

const addressOf = (card: PreviewCard, id: string) => `https://app.example/base${previewPath(card, id)}`
const paramsOf = (card: PreviewCard, id: string, hash = cardHash(card)) => ({kind: card.kind, id, hash: `${hash}.jpg`})

/** A place whose every part answers as told, and remembers what it was asked. */
function place(over: {
    read?: CardRead
    facts?: ShareFactsRead
    whole?: boolean
    kept?: Map<string, Response> | null
    stored?: Map<string, StoredPreview> | null
    drawFails?: boolean
    bucketFails?: boolean
} = {}) {
    const kept = over.kept === undefined ? new Map<string, Response>() : over.kept
    const stored = over.stored === undefined ? new Map<string, StoredPreview>() : over.stored
    const later: Promise<unknown>[] = []
    const lines: Record<string, unknown>[] = []
    const draw = vi.fn(async () => {
        if (over.drawFails) throw new Error('no drawing')
        return {bytes: DRAWN, whole: over.whole ?? true}
    })
    const readCard = vi.fn(async (): Promise<CardRead> => over.read ?? {kind: 'found', card: song})
    const readShareFacts = vi.fn(async (): Promise<ShareFactsRead> => over.facts ?? {facts: FACTS, read: true})
    const made: PreviewPlace = {
        kept: kept === null ? null : {
            match: async (address) => kept.get(address)?.clone(),
            put: async (address, answer) => void kept.set(address, answer),
        },
        bucket: stored === null ? null : {
            get: async (key) => {
                if (over.bucketFails) throw new Error('no bucket')
                return stored.get(key) ?? null
            },
            put: async (key, bytes, hash) => {
                if (over.bucketFails) throw new Error('no bucket')
                stored.set(key, {hash, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer})
            },
            delete: async (key) => void stored.delete(key),
        },
        readCard,
        readShareFacts,
        draw,
        addressOf: (path) => `/base${path}`,
        fallback: FALLBACK,
        later: (work) => void later.push(work),
        log: (line) => void lines.push({...line}),
    }
    return {made, kept, stored, draw, readCard, readShareFacts, lines, settled: () => Promise.all(later)}
}

const bytesOf = async (answer: Response) => [...new Uint8Array(await answer.arrayBuffer())]

describe('an address that names no picture', () => {
    it('is 404, kept by nothing, and reads nothing: another kind, an ID or a hash of another form', async () => {
        const p = place()
        const wrong = [
            {kind: 'songs', id: SONG_ID, hash: `${cardHash(song)}.jpg`},
            {kind: 'song', id: 'x', hash: `${cardHash(song)}.jpg`},
            {kind: 'song', id: LINK_ID + '!', hash: `${cardHash(song)}.jpg`},
            {kind: 'share', id: SONG_ID, hash: `${cardHash(song)}.jpg`},
            {kind: 'song', id: SONG_ID, hash: 'short.jpg'},
            {kind: 'song', id: SONG_ID, hash: `${cardHash(song)}.png`},
            {},
        ]
        for (const params of wrong) {
            const answer = await answerPreview(params, 'https://app.example/x', p.made)
            expect(answer.status, JSON.stringify(params)).toBe(404)
            expect(answer.headers.get('cache-control')).toBe('no-store')
        }
        expect(p.readCard).not.toHaveBeenCalled()
        expect(p.draw).not.toHaveBeenCalled()
    })
})

describe('a picture not drawn yet', () => {
    it('is drawn, answered as a JPEG a week may be kept, stored in the bucket with its hash, and handed to the cache', async () => {
        const p = place()
        const address = addressOf(song, SONG_ID)
        const answer = await answerPreview(paramsOf(song, SONG_ID), address, p.made)
        expect(answer.status).toBe(200)
        expect(answer.headers.get('content-type')).toBe('image/jpeg')
        expect(answer.headers.get('cache-control')).toBe(`public, max-age=${PREVIEW_KEPT_SECONDS}`)
        expect(PREVIEW_KEPT_SECONDS).toBe(604800)
        expect(await bytesOf(answer)).toEqual([...DRAWN])
        await p.settled()
        expect(p.stored?.get(`song/${SONG_ID}.jpg`)?.hash).toBe(cardHash(song))
        expect(p.kept?.has(address)).toBe(true)
        expect(p.draw).toHaveBeenCalledWith(song, null)
        expect(p.lines).toEqual([{kind: 'song', id: SONG_ID, answer: 'drawn', whole: true, bytes: DRAWN.length}])
    })

    it('is drawn once: the next fetch is answered by the cache, and reads neither the service nor the bucket', async () => {
        const p = place()
        const address = addressOf(song, SONG_ID)
        await answerPreview(paramsOf(song, SONG_ID), address, p.made)
        await p.settled()
        const again = await answerPreview(paramsOf(song, SONG_ID), address, p.made)
        expect(await bytesOf(again)).toEqual([...DRAWN])
        expect(p.readCard).toHaveBeenCalledTimes(1)
        expect(p.draw).toHaveBeenCalledTimes(1)
    })

    it('is drawn once for every location: where the cache has none, the bucket\'s is answered, after the service said the card is still this one', async () => {
        const first = place()
        await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), first.made)
        await first.settled()
        const elsewhere = place({stored: first.stored})
        const answer = await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), elsewhere.made)
        expect(await bytesOf(answer)).toEqual([...DRAWN])
        expect(answer.headers.get('cache-control')).toBe(`public, max-age=${PREVIEW_KEPT_SECONDS}`)
        expect(elsewhere.readCard).toHaveBeenCalledTimes(1)
        expect(elsewhere.draw).not.toHaveBeenCalled()
        await elsewhere.settled()
        expect(elsewhere.kept?.has(addressOf(song, SONG_ID))).toBe(true)
        expect(elsewhere.lines).toEqual([{kind: 'song', id: SONG_ID, answer: 'stored', bytes: DRAWN.length}])
    })

    it('is drawn with no cache and no bucket too, each time', async () => {
        const p = place({kept: null, stored: null})
        for (let time = 0; time < 2; time++) {
            const answer = await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), p.made)
            expect(await bytesOf(answer)).toEqual([...DRAWN])
        }
        expect(p.draw).toHaveBeenCalledTimes(2)
    })

    it('is drawn and answered when the bucket does not answer', async () => {
        const p = place({bucketFails: true})
        const answer = await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), p.made)
        expect(await bytesOf(answer)).toEqual([...DRAWN])
        await p.settled()
        expect(p.stored?.size).toBe(0)
    })
})

describe('a card that changed', () => {
    const renamed: PreviewCard = {...song, title: 'Moonlit Paths'}

    it('redirects its old address to the new one, kept by nothing, and draws nothing for the old', async () => {
        const p = place({read: {kind: 'found', card: renamed}})
        const answer = await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), p.made)
        expect(answer.status).toBe(302)
        expect(answer.headers.get('location')).toBe(`/base${previewPath(renamed, SONG_ID)}`)
        expect(answer.headers.get('cache-control')).toBe('no-store')
        expect(p.draw).not.toHaveBeenCalled()
    })

    it('is drawn again at its new address, over the picture the bucket had', async () => {
        const first = place()
        await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), first.made)
        await first.settled()
        const after = place({read: {kind: 'found', card: renamed}, stored: first.stored})
        const answer = await answerPreview(paramsOf(renamed, SONG_ID), addressOf(renamed, SONG_ID), after.made)
        expect(answer.status).toBe(200)
        expect(after.draw).toHaveBeenCalledTimes(1)
        await after.settled()
        expect(after.stored?.size).toBe(1)
        expect(after.stored?.get(`song/${SONG_ID}.jpg`)?.hash).toBe(cardHash(renamed))
    })
})

describe('what is no longer there', () => {
    it('is 404, kept by nothing, and its picture is deleted from the bucket', async () => {
        const first = place()
        await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), first.made)
        await first.settled()
        const gone = place({read: {kind: 'not-found'}, stored: first.stored})
        const answer = await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), gone.made)
        expect(answer.status).toBe(404)
        expect(answer.headers.get('cache-control')).toBe('no-store')
        await gone.settled()
        expect(gone.stored?.size).toBe(0)
        expect(gone.draw).not.toHaveBeenCalled()
    })
})

describe('a picture that cannot be made now', () => {
    it('redirects to the Song Library\'s picture, kept by nothing, when the service gives no answer: nothing is drawn, nothing deleted', async () => {
        const first = place()
        await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), first.made)
        await first.settled()
        const down = place({read: {kind: 'failed'}, stored: first.stored})
        const answer = await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), down.made)
        expect(answer.status).toBe(302)
        expect(answer.headers.get('location')).toBe(FALLBACK)
        expect(answer.headers.get('cache-control')).toBe('no-store')
        await down.settled()
        expect(down.stored?.size).toBe(1)
        expect(down.draw).not.toHaveBeenCalled()
    })

    it('redirects to the Song Library\'s picture when the drawing throws, and keeps nothing', async () => {
        const p = place({drawFails: true})
        const answer = await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), p.made)
        expect(answer.status).toBe(302)
        expect(answer.headers.get('location')).toBe(FALLBACK)
        await p.settled()
        expect(p.stored?.size).toBe(0)
        expect(p.kept?.size).toBe(0)
    })

    it('is answered as it came out and kept nowhere when it is not whole, so the next fetch draws it again', async () => {
        const p = place({whole: false})
        const answer = await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), p.made)
        expect(answer.status).toBe(200)
        expect(answer.headers.get('cache-control')).toBe('no-store')
        expect(await bytesOf(answer)).toEqual([...DRAWN])
        await p.settled()
        expect(p.stored?.size).toBe(0)
        expect(p.kept?.size).toBe(0)
        await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), p.made)
        expect(p.draw).toHaveBeenCalledTimes(2)
    })
})

describe('a Share Link\'s picture', () => {
    it('is drawn with its song\'s facts, read from the file at the link\'s version only when it is drawn', async () => {
        const p = place({read: {kind: 'found', card: share}})
        const answer = await answerPreview(paramsOf(share, LINK_ID), addressOf(share, LINK_ID), p.made)
        expect(answer.status).toBe(200)
        expect(p.readShareFacts).toHaveBeenCalledWith(LINK_ID, 3)
        expect(p.draw).toHaveBeenCalledWith(share, FACTS)
        await p.settled()
        expect(p.stored?.get(`share/${LINK_ID}.jpg`)?.hash).toBe(cardHash(share))
        const elsewhere = place({read: {kind: 'found', card: share}, stored: p.stored})
        await answerPreview(paramsOf(share, LINK_ID), addressOf(share, LINK_ID), elsewhere.made)
        expect(elsewhere.readShareFacts).not.toHaveBeenCalled()
    })

    it('with no facts is whole when the file was read and is no song the App shares, and kept', async () => {
        const p = place({read: {kind: 'found', card: share}, facts: {facts: null, read: true}})
        const answer = await answerPreview(paramsOf(share, LINK_ID), addressOf(share, LINK_ID), p.made)
        expect(answer.headers.get('cache-control')).toBe(`public, max-age=${PREVIEW_KEPT_SECONDS}`)
        expect(p.draw).toHaveBeenCalledWith(share, null)
        await p.settled()
        expect(p.stored?.size).toBe(1)
    })

    it('with no facts is not whole when the file could not be read, and kept nowhere', async () => {
        const p = place({read: {kind: 'found', card: share}, facts: {facts: null, read: false}})
        const answer = await answerPreview(paramsOf(share, LINK_ID), addressOf(share, LINK_ID), p.made)
        expect(answer.status).toBe(200)
        expect(answer.headers.get('cache-control')).toBe('no-store')
        await p.settled()
        expect(p.stored?.size).toBe(0)
        expect(p.kept?.size).toBe(0)
        expect(p.lines.at(-1)).toMatchObject({answer: 'drawn', whole: false})
    })

    it('never reads a song\'s file for a Published Song or an author', async () => {
        const p = place()
        await answerPreview(paramsOf(song, SONG_ID), addressOf(song, SONG_ID), p.made)
        expect(p.readShareFacts).not.toHaveBeenCalled()
    })
})
