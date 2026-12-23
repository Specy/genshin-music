import {APP_OUT_OF_DATE} from '@specy/specy-client/music'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {eventStream, json, packed, PROFILE, serviceAnswering, twoDevices, type SentPage} from './newerService'
import {APP_OUT_OF_DATE as LOOKED_FOR} from '../src/lib/sync/service'

// Each thing a music App Service newer than this build may add to its answers, as this build reads it
// through its real client and the real sync engine: what it does not know costs itself, never the
// answer around it. The Contract's package holds the rule (@specy/specy-client, music/contract.ts).

const T = '2026-12-01T10:00:00.000Z'
const ID = 'song00000000000001'
const AUTHOR = {id: 'profile0000000001', handle: 'ada_music', displayName: 'Ada', picture: 'lyre'}
const FACTS = {game: 'genshin', kind: 'recorded', instruments: ['Lyre'], lengthMs: 60_000, noteCount: 100, bpm: 220, complexity: 2, keyboardFit: 100}
const SONG = {
    id: ID, version: 1, title: 'T', artist: null, author: AUTHOR, facts: FACTS, downloads: 0,
    reviews: {count: 0, overall: null, accuracy: null, playability: null}, publishedAt: T, updatedAt: T,
}
const dates = (...paths: (string | number)[][]) => paths.flatMap((path) => [['date', ...path, 'publishedAt'], ['date', ...path, 'updatedAt']])

const songPage = (song: object, extra: object = {}) => serviceAnswering(() => json(200, {
    json: {song: {...SONG, description: null, categories: ['pop'], ...song}, reviewSpread: null, editedFrom: null, remixes: {songs: [], count: 0}, ...extra},
    meta: dates(['song']),
})).public.songs.get({id: ID})

const notices = (...sent: object[]) => serviceAnswering(() => json(200, {
    json: {notices: sent.map((notice, i) => ({id: `notice0000000000000${i}`, at: T, read: false, ...notice}))},
    meta: sent.map((_, i) => ['date', 'notices', i, 'at']),
})).notices.list()

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('the pages of the Song Library', () => {
    it("a song's page opens with a category, a picture or a field this build does not know", async () => {
        const known = await songPage({})
        expect(known).toMatchObject({ok: true, value: {song: {categories: ['pop'], author: {picture: 'lyre'}}}})
        expect(await songPage({categories: ['pop', 'lo-fi']})).toEqual(known)
        expect(await songPage({future: 1}, {future: 1})).toEqual(known)
        expect(await songPage({author: {...AUTHOR, picture: 'comet'}})).toMatchObject({ok: true, value: {song: {author: {picture: null}}}})
    })

    it('a list keeps every song when one author has a new picture, and leaves out a song of a new kind alone', async () => {
        const songs = [SONG, {...SONG, author: {...AUTHOR, picture: 'comet'}}, {...SONG, facts: {...FACTS, kind: 'chart'}}]
        const got = await serviceAnswering(() => json(200, {json: {songs, next: 'c2:a-new-form'}, meta: dates(['songs', 0], ['songs', 1], ['songs', 2])}))
            .public.songs.list({game: 'genshin'})
        expect(got.ok && got.value.songs.map((song) => song.author.picture)).toEqual(['lyre', null])
        expect(got.ok && got.value.next).toBe('c2:a-new-form')
    })

    it("an author's page opens with a link to a service this build does not know, left out", async () => {
        const links = [{service: 'bluesky', name: 'ada'}, {service: 'youtube', name: 'ada'}]
        const got = await serviceAnswering(() => json(200, {json: {author: {...AUTHOR, songs: 0, downloads: 0, description: null, links}, songs: [], next: null}}))
            .public.authors.get({id: AUTHOR.id})
        expect(got.ok && got.value.author.links).toEqual([links[1]])
    })
})

describe('the notices', () => {
    it('come without the one of a kind this build does not know, and with a new reason said as "other"', async () => {
        const got = await notices(
            {kind: 'share-link-ended', reason: 'copied'},
            {kind: 'song-hidden', song: {id: ID, title: 'T'}, reason: 'a-new-reason'},
            {kind: 'profile-restored', reason: 'mistake'}
        )
        expect(got.ok && got.value.notices.map(({kind, reason}) => [kind, reason])).toEqual([['song-hidden', 'other'], ['profile-restored', 'mistake']])
    })

    it('keep their statement when it does not say what led to the decision, or says something new, and stay when a song has no title', async () => {
        const statement = {
            restriction: 'song-hidden', facts: 'A copy.', ground: {kind: 'terms', reference: 'https://specy.app/legal/terms#moderation'},
            automated: false, contestUrl: 'https://specy.app/legal/copyright#contest',
        }
        const hidden = {kind: 'song-hidden', song: {id: ID, title: 'T'}, reason: 'other'}
        const got = await notices(
            {...hidden, statement: {...statement, source: 'report'}},
            {...hidden, statement},
            {...hidden, statement: {...statement, source: 'an-authority'}},
            {...hidden, song: {id: ID}}
        )
        expect(got.ok && got.value.notices).toMatchObject([
            {statement: {...statement, source: 'report'}}, {statement}, {statement: {...statement, source: undefined}}, {song: {id: ID, title: ''}},
        ])
    })
})

describe("sync's changes", () => {
    const of = (page: SentPage, id: string, as: (change: SentPage['changes'][number]) => SentPage['changes'][number]): SentPage =>
        ({...page, changes: page.changes.map((change) => change.id === id ? as(change) : change)})

    it('pass over a kind this build does not know, and take every other', async () => {
        const {a, b, newer} = await twoDevices()
        for (const id of ['s1', 's2', 's3']) await a.add(id)
        await a.engine.syncNow()
        newer.rewrite = (page) => of(page, 's2', ({position, id}) => ({kind: 'song-locked', position, id, by: 'owner'}))
        await b.engine.syncNow()
        expect(await b.names()).toEqual(['s1', 's3'])
        expect(b.engine.state.activity).toMatchObject({offline: false, retryAt: null})
    })

    it('take a folder whose name is longer than this build may send, and one sorted a new way', async () => {
        const {a, b, newer, standIn} = await twoDevices()
        await standIn.service.folders.put({id: 'f1', name: 'Mine', sortOrder: 'alphabetical'})
        await a.add('s1', 's1', 'f1')
        await a.engine.syncNow()
        const name = 'x'.repeat(200)
        newer.rewrite = (page) => of(page, 'f1', (change) => ({...change, name, sortOrder: 'by-length'}))
        await b.engine.syncNow()
        expect((await b.library.folders()).map((folder) => folder.name)).toEqual([name])
        expect(await b.names()).toEqual(['s1'])
        expect(b.engine.state.activity.offline).toBe(false)
    })

    it.each([200, 1])('remove no song they name in a way this build does not know, read again from the start, %i to a page', async (limit) => {
        const {a, b, newer, later} = await twoDevices()
        for (const id of ['s1', 's2', 's3', 'gone']) await a.add(id)
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.names()).toEqual(['gone', 's1', 's2', 's3'])
        // One song is no longer in the Account, and the service no longer says so: only that may leave sync.
        Object.assign(newer, {limit, forget: true})
        const kinds = new Map([['s1', 'song-locked'], ['s3', 'song-moved']])
        newer.rewrite = (page) => ({
            ...page,
            changes: page.changes
                .filter(({id}) => id !== 'gone')
                .map((change) => ({...change, kind: kinds.get(change.id) ?? change.kind})),
        })
        later(60_000)
        await b.engine.syncNow()
        // It stays on the device, as a Local Song (rules.ts, unnamedSongEffect).
        expect(await b.names()).toEqual(['gone', 's1', 's2', 's3'])
        expect(await b.memory.song('gone')).toBeUndefined()
        for (const id of ['s1', 's2', 's3']) expect(await b.memory.song(id), id).toBeDefined()
        expect((await b.memory.account(PROFILE.id)).catchUp).toBeNull()
        expect(b.engine.state.activity).toMatchObject({offline: false, retryAt: null})
        // And sync goes on after it.
        newer.rewrite = (page) => page
        await a.add('s4')
        await a.engine.syncNow()
        await b.engine.syncNow()
        expect(await b.names()).toEqual(['gone', 's1', 's2', 's3', 's4'])
    })
})

describe('the download of the music data', () => {
    it('keeps a record, a category and a field this build does not know as they came, and reads the songs beside them', async () => {
        const song = {type: 'recorded', name: 'Prélude', bpm: 220, notes: [[0, 120, 0]]}
        const records = [
            {kind: 'chart', id: 'chart-1', difficulty: 9},
            {kind: 'published-song', id: ID, categories: ['lo-fi'], pinned: true, file: packed(song)},
        ]
        const got = await serviceAnswering(() => eventStream(records)).accountData?.download()
        if (got === undefined || !got.ok) throw new Error('the download failed')
        expect(JSON.parse(await got.value.text())).toMatchObject({records: [records[0], {...records[1], file: {format: 'json', song}}]})
    })
})

describe('the word that this build is too old', () => {
    it('is the one the App looks for', () => {
        expect(LOOKED_FOR).toBe(APP_OUT_OF_DATE)
    })
})
