import {beforeEach, describe, expect, it} from 'vite-plus/test'
import {forgetPublicReads, PUBLIC_EDGE_MS, PUBLIC_READ_KEEP_MS, withPublicReadCache} from '../src/lib/music/publicReadCache'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {buildComposedSong} from './builders'
import {hearTabs} from '../src/lib/music/library/publishedChanges.svelte'
import {game} from '$game'
import {musicGameOf} from '../src/lib/music/accountView'
import {RIGHTS} from './rights'

// The public reads of the Song Library's pages kept in memory for a page opened again
// (src/lib/music/publicReadCache.ts): a song, an author's page and a first page of the library, kept
// for two minutes; reads asked together go as one; never a refusal, a page after the first, a
// file, versions or a Share Link; and everything forgotten as the person changes what they show.

/** The App's game, as the Contract names it: its songs are the library's. */
const APP_GAME = musicGameOf(game.id) ?? 'genshin'

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}

let now = Date.parse('2026-12-09T10:00:00Z')

function songFile(name: string): File {
    const song = buildComposedSong()
    return new File([encodeSongFile({...song.serialize(), name})], 'song.json.gz', {type: 'application/gzip'})
}

async function world() {
    const standIn = musicAppStandIn({clock: {now: () => now}, game: APP_GAME})
    standIn.addAuthor(BEN, 'ben_plays')
    const songs: string[] = []
    for (const title of ['One', 'Two', 'Three']) songs.push(await standIn.addSong({author: BEN.id, title, file: songFile(title)}))
    const service = withPublicReadCache(standIn.service, {now: () => now})
    const asked = (name: string) => standIn.calls.filter(call => call === name).length
    return {standIn, songs, service, asked}
}

beforeEach(() => {
    now = Date.parse('2026-12-09T10:00:00Z')
})

describe('a public read of a page', () => {
    it('is kept for two minutes: a song, an author\'s page and a first page of the library opened again ask the service nothing', async () => {
        const w = await world()
        for (let time = 0; time < 2; time++) {
            expect((await w.service.public.songs.get({id: w.songs[0]})).ok).toBe(true)
            expect((await w.service.public.authors.get({id: BEN.id, limit: 5})).ok).toBe(true)
            expect((await w.service.public.songs.list({game: APP_GAME})).ok).toBe(true)
        }
        expect([w.asked('public.songs.get'), w.asked('public.authors.get'), w.asked('public.songs.list')]).toEqual([1, 1, 1])
        // Another input is another read.
        await w.service.public.songs.get({id: w.songs[1]})
        await w.service.public.authors.get({id: BEN.id, limit: 20})
        expect([w.asked('public.songs.get'), w.asked('public.authors.get')]).toEqual([2, 2])
        now += PUBLIC_READ_KEEP_MS - 1
        await w.service.public.songs.get({id: w.songs[0]})
        expect(w.asked('public.songs.get')).toBe(2)
        now += 1
        await w.service.public.songs.get({id: w.songs[0]})
        expect(w.asked('public.songs.get')).toBe(3)
    })

    it('asked twice together goes once, and each taker has its own copy', async () => {
        const w = await world()
        const [first, second] = await Promise.all([w.service.public.songs.get({id: w.songs[0]}), w.service.public.songs.get({id: w.songs[0]})])
        expect(w.asked('public.songs.get')).toBe(1)
        if (!first.ok || !second.ok) throw new Error('no song')
        expect(first.value).toEqual(second.value)
        expect(first.value).not.toBe(second.value)
        ;(first.value.song as {title: string}).title = 'Changed'
        const third = await w.service.public.songs.get({id: w.songs[0]})
        expect(third.ok && third.value.song.title).toBe('One')
    })

    it('is not kept when it was refused or did not come', async () => {
        const w = await world()
        expect((await w.service.public.songs.get({id: 'song00000000009999'})).ok).toBe(false)
        await w.service.public.songs.get({id: 'song00000000009999'})
        expect(w.asked('public.songs.get')).toBe(2)
        w.standIn.setOffline(true)
        expect(await w.service.public.authors.get({id: BEN.id})).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        w.standIn.setOffline(false)
        expect((await w.service.public.authors.get({id: BEN.id})).ok).toBe(true)
        expect(w.asked('public.authors.get')).toBe(2)
    })

    it('is never kept for a page after the first, a file, versions or a Share Link', async () => {
        const w = await world()
        const first = await w.service.public.songs.list({game: APP_GAME, limit: 1})
        if (!first.ok || first.value.next === null) throw new Error('no next page')
        for (let time = 0; time < 2; time++) {
            await w.service.public.songs.list({game: APP_GAME, limit: 1, cursor: first.value.next})
            await w.service.public.songs.file({id: w.songs[0], version: 1})
            await w.service.public.songs.versions({ids: [w.songs[0]]})
            await w.service.public.shares.get({id: 'Ab3_-xY9Ab3_-xY9Ab3_-x'})
        }
        expect(w.asked('public.songs.list')).toBe(3)
        expect(w.asked('public.songs.file')).toBe(2)
        expect(w.asked('public.songs.versions')).toBe(2)
        expect(w.asked('public.shares.get')).toBe(2)
    })
})

describe('what is kept is forgotten', () => {
    it('once the person changes what the public reads show: a Review, publishing again, the profile', async () => {
        const w = await world()
        w.standIn.signInAs(ANA)
        await w.service.public.songs.get({id: w.songs[0]})
        expect((await w.service.reviews.put({songId: w.songs[0], overall: 4})).ok).toBe(true)
        const read = await w.service.public.songs.get({id: w.songs[0]})
        expect(w.asked('public.songs.get')).toBe(2)
        expect(read.ok && read.value.song.reviews.count).toBe(1)

        w.standIn.signInAs(BEN)
        await w.service.public.authors.get({id: BEN.id})
        expect((await w.service.library.publishAgain({rights: RIGHTS, id: w.songs[0], title: 'One again', categories: []})).ok).toBe(true)
        const again = await w.service.public.songs.get({id: w.songs[0]})
        expect(again.ok && again.value.song.title).toBe('One again')
        await w.service.public.authors.get({id: BEN.id})
        expect(w.asked('public.authors.get')).toBe(2)
    })

    it('keeps nothing read for a minute after such a change, the edge\'s answer being maybe from before it, while reads asked together still go once', async () => {
        const w = await world()
        w.standIn.signInAs(ANA)
        await w.service.reviews.put({songId: w.songs[0], overall: 4})
        await w.service.public.songs.get({id: w.songs[0]})
        now += PUBLIC_EDGE_MS - 1
        const [first, second] = await Promise.all([w.service.public.songs.get({id: w.songs[0]}), w.service.public.songs.get({id: w.songs[0]})])
        expect(first).toEqual(second)
        expect(w.asked('public.songs.get')).toBe(2)
        now += 1
        await w.service.public.songs.get({id: w.songs[0]})
        await w.service.public.songs.get({id: w.songs[0]})
        expect(w.asked('public.songs.get')).toBe(3)
        // As after anything that forgets everything: another tab's publishing, a newer version.
        forgetPublicReads()
        await w.service.public.authors.get({id: BEN.id})
        await w.service.public.authors.get({id: BEN.id})
        expect(w.asked('public.authors.get')).toBe(2)
    })

    it('a read asked before such a change is not kept when it comes after it', async () => {
        const w = await world()
        w.standIn.signInAs(ANA)
        const reading = w.service.public.songs.get({id: w.songs[0]})
        await w.service.reviews.put({songId: w.songs[0], overall: 4})
        await reading
        await w.service.public.songs.get({id: w.songs[0]})
        expect(w.asked('public.songs.get')).toBe(2)
    })

    it('when a page after the first is refused as the order moved on under its cursor: the first page read again is new', async () => {
        const w = await world()
        await w.service.public.songs.list({game: APP_GAME, limit: 1})
        expect(await w.service.public.songs.list({game: APP_GAME, limit: 1, cursor: 'not-a-cursor'})).toEqual({ok: false, error: {code: 'CURSOR_NOT_VALID'}})
        await w.service.public.songs.list({game: APP_GAME, limit: 1})
        expect(w.asked('public.songs.list')).toBe(3)
    })

    it('when another tab publishes or takes down', async () => {
        const w = await world()
        let heard: (account: string) => void = () => {}
        const stop = hearTabs({tell: () => {}, listen: (on) => { heard = on; return () => {} }})
        await w.service.public.authors.get({id: BEN.id})
        heard(BEN.id)
        await w.service.public.authors.get({id: BEN.id})
        expect(w.asked('public.authors.get')).toBe(2)
        stop()
    })

    it('when a file is refused as of a version no longer there, and when the newer version is asked for', async () => {
        const w = await world()
        await w.service.public.songs.get({id: w.songs[0]})
        expect((await w.service.public.songs.file({id: w.songs[0], version: 7})).ok).toBe(false)
        await w.service.public.songs.get({id: w.songs[0]})
        expect(w.asked('public.songs.get')).toBe(2)
        forgetPublicReads()
        await w.service.public.songs.get({id: w.songs[0]})
        expect(w.asked('public.songs.get')).toBe(3)
    })
})
