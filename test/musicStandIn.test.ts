import {describe, expect, it} from 'vite-plus/test'
import {gzipSync, strToU8} from 'fflate'
import {musicAppStandIn, STAND_IN_PUBLISHING_LIMIT} from '../src/lib/music/standIn'
import {HANDLE_PATTERN, REVIEW_AVERAGE_MIN, type Game, type PublishInput} from '../src/lib/music/contract'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {inTabLock} from '../src/lib/sync/tabs'
import {INSTRUMENTS, INSTRUMENTS_DATA, RecordedNote, RecordedSong} from './imports'
import {nominalToNumber} from '$core/Songs/noteIds'
import type {SerializedRecordedSong} from '$core/Songs/RecordedSong'
import {game as currentGame} from '$game'
import {RIGHTS} from './rights'

// The music App Service's stand-in (src/lib/music/standIn.ts): the rules of the server that the
// pages are built on, run in the game of the build like every test.

const GAME: Game = currentGame.id === 'sky' ? 'sky' : 'genshin'
const OTHER: Game = GAME === 'sky' ? 'genshin' : 'sky'
const DAY = 24 * 60 * 60 * 1000

const ANA = {id: 'profile-ana-00000001', displayName: 'Ana Lima'}
const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
const CAI = {id: 'profile-cai-00000001', displayName: 'Cai'}
const DEV = {id: 'profile-dev-00000001', displayName: 'Dev'}

const fileOf = (song: unknown) => new File([gzipSync(strToU8(JSON.stringify(song)))], 'song.json.gz')

/** A recorded song of `notes` notes, whose notes differ with `seed`. */
function tuneSong(seed: number, notes = 12): SerializedRecordedSong {
    const instrument = INSTRUMENTS[0]
    const song = new RecordedSong(`Tune ${seed}`, [], [instrument])
    const buttons = INSTRUMENTS_DATA[instrument].notes
    song.notes = Array.from({length: notes}, (_, at) => new RecordedNote(
        nominalToNumber(instrument, song.pitch, buttons[(at * 3 + seed) % buttons.length].nominal),
        100 + at * (300 + seed), 0, 0,
    ))
    return song.serialize()
}

const tune = (seed: number, notes = 12) => new File([encodeSongFile(tuneSong(seed, notes))], 'song.json.gz')

const OTHER_INSTRUMENT = OTHER === 'sky' ? 'Piano' : 'Lyre'

function asOtherGame(song: SerializedRecordedSong): SerializedRecordedSong {
    const appName = OTHER === 'sky' ? 'Sky' : 'Genshin'
    return {
        ...song,
        data: {...song.data, appName},
        tracks: song.tracks.map(track => ({...track, instrument: {...track.instrument, name: OTHER_INSTRUMENT}})),
    }
}

function otherGameTune(seed: number): File {
    return new File([encodeSongFile(asOtherGame(tuneSong(seed)))], 'song.json.gz')
}

function world() {
    let now = Date.UTC(2026, 11, 1, 12)
    const clock = {now: () => now}
    const standIn = musicAppStandIn({clock, game: GAME})
    const {service} = standIn
    async function publish(by: typeof ANA, seed: number, text: Partial<PublishInput> = {}) {
        standIn.signInAs(by)
        const answer = await service.library.publish({rights: RIGHTS, file: tune(seed), title: `Song ${seed}`, categories: [], ...text})
        if (!answer.ok) throw new Error(answer.error.code)
        return answer.value.song.id
    }
    async function listed(query: Partial<Parameters<typeof service.public.songs.list>[0]> = {}) {
        const answer = await service.public.songs.list({game: GAME, ...query})
        if (!answer.ok) throw new Error(answer.error.code)
        return answer.value
    }
    return {standIn, service, publish, listed, clock, later: (ms: number) => { now += ms }}
}

describe('publishing', () => {
    it('puts the song in the library at once, and gives its author a public profile with a handle', async () => {
        const {service, standIn, publish, listed} = world()
        standIn.signInAs(ANA)
        expect(await service.profile.get()).toMatchObject({ok: true, value: {public: false, handle: null}})
        const id = await publish(ANA, 1, {title: '  Starfall  ', artist: 'Someone', categories: ['game', 'anime']})
        const profile = await service.profile.get()
        if (!profile.ok) throw new Error('no profile')
        expect(profile.value.public).toBe(true)
        expect(profile.value.handle).toMatch(HANDLE_PATTERN)
        const own = await service.library.getOwn({id})
        expect(own).toMatchObject({ok: true, value: {version: 1, state: 'public', title: 'Starfall', categories: ['anime', 'game']}})
        if (!own.ok) throw new Error('not own')
        expect(own.value.facts).toMatchObject({game: GAME, kind: 'recorded', noteCount: 12})
        expect((await listed()).songs.map(song => song.id)).toEqual([id])
    })

    it('refuses a file that is no song, for its reason', async () => {
        const {service, standIn} = world()
        standIn.signInAs(ANA)
        const publish = (file: File) => service.library.publish({rights: RIGHTS, file, title: 'x', categories: []})
        expect(await publish(new File(['hello'], 'x'))).toEqual({ok: false, error: {code: 'NOT_A_SONG', reason: 'not-compressed'}})
        expect(await publish(new File([gzipSync(strToU8('{nope'))], 'x'))).toEqual({ok: false, error: {code: 'NOT_A_SONG', reason: 'not-json'}})
        expect(await publish(fileOf({type: 'theme'}))).toMatchObject({ok: false, error: {code: 'NOT_A_SONG'}})
    })

    it('refuses a file that remembers the Song Library, first or again, before its game', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(ANA, 2)
        const remembering = (library: object, other = false) => {
            const base = tuneSong(3)
            const song = other ? asOtherGame(base) : base
            return new File([encodeSongFile({...song, library})], 'song.json.gz')
        }
        standIn.signInAs(ANA)
        expect(await service.library.publish({rights: RIGHTS, file: remembering({publishedAs: {id}}), title: 'x', categories: []}))
            .toEqual({ok: false, error: {code: 'FILE_REMEMBERS_LIBRARY'}})
        expect(await service.library.publish({rights: RIGHTS, file: remembering({downloadedFrom: {id, version: 1}}, true), title: 'x', categories: []}))
            .toEqual({ok: false, error: {code: 'FILE_REMEMBERS_LIBRARY'}})
        expect(await service.library.publishAgain({rights: RIGHTS, id, file: remembering({publishedAs: {id}}), title: 'x', categories: []}))
            .toEqual({ok: false, error: {code: 'FILE_REMEMBERS_LIBRARY'}})
        // The text alone sends no file, and goes.
        expect((await service.library.publishAgain({rights: RIGHTS, id, title: 'x', categories: []})).ok).toBe(true)
    })

    it('refuses an empty song, a song of the other game, and a file too large', async () => {
        const {service, standIn} = world()
        standIn.signInAs(ANA)
        const publish = (file: File) => service.library.publish({rights: RIGHTS, file, title: 'x', categories: []})
        expect(await publish(tune(1, 3))).toEqual({ok: false, error: {code: 'EMPTY_SONG', minNotes: 10, minLengthMs: 2000}})
        expect(await publish(otherGameTune(1))).toEqual({ok: false, error: {code: 'WRONG_GAME', game: OTHER}})
        const large = new File([new Uint8Array(1024 * 1024 + 1)], 'x')
        expect(await publish(large)).toEqual({ok: false, error: {code: 'FILE_TOO_LARGE', maxBytes: 1024 * 1024}})
    })

    it('refuses the notes of a song already shown, but not of one hidden, except to the one whose song was hidden', async () => {
        const {service, standIn, publish} = world()
        const first = await publish(ANA, 1)
        standIn.signInAs(BEN)
        const copy = () => service.library.publish({rights: RIGHTS, file: tune(1), title: 'Another name', categories: []})
        // The refusal names the song shown with these notes, and whether it is the caller's own.
        expect(await copy()).toEqual({ok: false, error: {code: 'ALREADY_IN_LIBRARY', song: first, own: false}})
        standIn.signInAs(ANA)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Mine again', categories: []}))
            .toEqual({ok: false, error: {code: 'ALREADY_IN_LIBRARY', song: first, own: true}})
        standIn.signInAs(BEN)
        standIn.hideSong(first, 'copied')
        expect((await copy()).ok).toBe(true)
        standIn.signInAs(ANA)
        await service.library.takeDown({id: first})
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Again', categories: []}))
            .toEqual({ok: false, error: {code: 'NOTES_HIDDEN_BY_OWNER'}})
    })

    it('refuses text the automatic check refuses, naming the fields, and everything while it does not answer', async () => {
        const {service, standIn} = world()
        standIn.signInAs(ANA)
        standIn.refuseText('Rude')
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'A rude title', artist: 'Fine', description: 'So RUDE', categories: []}))
            .toEqual({ok: false, error: {code: 'TEXT_REFUSED', fields: ['title', 'description']}})
        standIn.refuseText(null)
        standIn.setTextCheck(false)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Fine', categories: []}))
            .toEqual({ok: false, error: {code: 'TEXT_CHECK_UNAVAILABLE'}})
    })

    it('holds an Account to its publishings of the day, first or again', async () => {
        const {service, standIn, publish, later} = world()
        const first = await publish(ANA, 1)
        for (let seed = 2; seed <= STAND_IN_PUBLISHING_LIMIT - 1; seed++) await publish(ANA, seed)
        expect((await service.library.publishAgain({rights: RIGHTS, id: first, title: 'Renamed', categories: []})).ok).toBe(true)
        const refused = await service.library.publish({rights: RIGHTS, file: tune(50), title: 'One more', categories: []})
        expect(refused).toMatchObject({ok: false, error: {code: 'PUBLISHING_LIMIT_REACHED', limit: STAND_IN_PUBLISHING_LIMIT}})
        if (refused.ok || refused.error.code !== 'PUBLISHING_LIMIT_REACHED') throw new Error('not refused')
        expect(refused.error.retryAfterSeconds).toBeGreaterThan(0)
        later(DAY)
        expect((await service.library.publish({rights: RIGHTS, file: tune(50), title: 'One more', categories: []})).ok).toBe(true)
    })

    it('answers INPUT_REFUSED, the server\'s BAD_REQUEST, for input the Contract refuses, by its rules of text too', async () => {
        const {service, standIn} = world()
        standIn.signInAs(ANA)
        const refused = {ok: false, error: {code: 'INPUT_REFUSED'}}
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'x'.repeat(101), categories: []})).toEqual(refused)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: '   ', categories: []})).toEqual(refused)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'x', categories: ['pop', 'rock', 'jazz', 'folk']})).toEqual(refused)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'x', categories: ['pop', 'pop']})).toEqual(refused)
        // The rules of text.ts: a character that cannot be shown, half an emoji, an address in a
        // title or an artist, and anything from outside in a description.
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Tab\there', categories: []})).toEqual(refused)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Zero\u{200B}width', categories: []})).toEqual(refused)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Half \u{1F3B5}'.slice(0, -1), categories: []})).toEqual(refused)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Free gems discord.gg/x', categories: []})).toEqual(refused)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Song', artist: 'me@mail.com', categories: []})).toEqual(refused)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Song', description: 'See [my page](https://x.com)', categories: []})).toEqual(refused)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Mr.Children \u{1F468}\u{200D}\u{1F469}', categories: []})).toMatchObject({ok: true})
    })

    it('publishes again: a new file raises the version, the text alone keeps it, and the game stays', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(ANA, 1, {artist: 'Someone'})
        const textOnly = await service.library.publishAgain({rights: RIGHTS, id, title: 'Renamed', categories: ['pop']})
        expect(textOnly).toMatchObject({ok: true, value: {song: {version: 1, title: 'Renamed', artist: null, categories: ['pop']}}})
        expect(await service.library.publishAgain({rights: RIGHTS, id, file: tune(2), title: 'Renamed', categories: []}))
            .toMatchObject({ok: true, value: {song: {version: 2}}})
        // A file made for the other App's game is refused as the first publishing refuses it.
        expect(await service.library.publishAgain({rights: RIGHTS, id, file: otherGameTune(3), title: 'x', categories: []}))
            .toEqual({ok: false, error: {code: 'WRONG_GAME', game: OTHER}})
        expect(await service.library.publishAgain({rights: RIGHTS, id, title: 'x', categories: [], remixOf: id}))
            .toEqual({ok: false, error: {code: 'REMIX_OF_ITSELF'}})
        standIn.signInAs(BEN)
        expect(await service.library.publishAgain({rights: RIGHTS, id, title: 'x', categories: []}))
            .toEqual({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
    })

    it('keeps the game a song was first published for: a file of this App for a song of the other is GAME_CHANGED, its text alone goes', async () => {
        const {service, standIn} = world()
        standIn.signInAs(ANA)
        const id = await standIn.addSong({author: ANA.id, title: 'From the other App', file: otherGameTune(5)})
        expect(await service.library.publishAgain({rights: RIGHTS, id, file: tune(6), title: 'x', categories: []}))
            .toEqual({ok: false, error: {code: 'GAME_CHANGED', game: OTHER}})
        expect(await service.library.publishAgain({rights: RIGHTS, id, file: otherGameTune(7), title: 'x', categories: []}))
            .toEqual({ok: false, error: {code: 'WRONG_GAME', game: OTHER}})
        expect(await service.library.publishAgain({rights: RIGHTS, id, title: 'Renamed', categories: []}))
            .toMatchObject({ok: true, value: {song: {version: 1, title: 'Renamed', facts: {game: OTHER}}}})
    })

    it('publishes again the text alone of a song the owner hid, reading none of its notes, and it stays hidden', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(ANA, 1)
        standIn.hideSong(id, 'copied')
        // A song of another with the same notes, shown while this one is hidden.
        await publish(BEN, 1)
        standIn.signInAs(ANA)
        expect(await service.library.publishAgain({rights: RIGHTS, id, title: 'Better title', categories: []}))
            .toMatchObject({ok: true, value: {song: {version: 1, title: 'Better title', state: 'hidden'}}})
    })

    it('names the caller\'s own song with the same notes first, then the oldest, and never the one published again', async () => {
        const {service, standIn, publish, later} = world()
        const older = await publish(ANA, 1)
        later(1000)
        const mine = await publish(BEN, 2)
        // Ben's song published again with the notes of Ana's, then of his own other song.
        const other = await publish(BEN, 3)
        standIn.signInAs(BEN)
        expect(await service.library.publishAgain({rights: RIGHTS, id: mine, file: tune(1), title: 'x', categories: []}))
            .toEqual({ok: false, error: {code: 'ALREADY_IN_LIBRARY', song: older, own: false}})
        expect(await service.library.publishAgain({rights: RIGHTS, id: other, file: tune(2), title: 'x', categories: []}))
            .toEqual({ok: false, error: {code: 'ALREADY_IN_LIBRARY', song: mine, own: true}})
        // Its own notes again are no copy of itself.
        expect((await service.library.publishAgain({rights: RIGHTS, id: mine, file: tune(2), title: 'x', categories: []})).ok).toBe(true)
    })

    it('publishes again a song the owner hid with its own notes, which stays hidden, and refuses them under another ID', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(ANA, 1)
        standIn.hideSong(id, 'copied')
        standIn.signInAs(ANA)
        expect(await service.library.publishAgain({rights: RIGHTS, id, file: tune(1), title: 'Same notes', categories: []}))
            .toMatchObject({ok: true, value: {song: {id, version: 2, title: 'Same notes', state: 'hidden'}}})
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'Under a new ID', categories: []}))
            .toEqual({ok: false, error: {code: 'NOTES_HIDDEN_BY_OWNER'}})
    })

    it('does not bring back a song taken down while its new file was read', async () => {
        const {service, publish} = world()
        const id = await publish(ANA, 1)
        const again = service.library.publishAgain({rights: RIGHTS, id, file: tune(2), title: 'Again', categories: []})
        expect(await service.library.takeDown({id})).toEqual({ok: true, value: {id}})
        expect(await again).toEqual({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
        expect(await service.library.getOwn({id})).toEqual({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
    })

    it('gives two publishings again at once two versions', async () => {
        const {service, publish} = world()
        const id = await publish(ANA, 1)
        const answers = await Promise.all([
            service.library.publishAgain({rights: RIGHTS, id, file: tune(2), title: 'Two', categories: []}),
            service.library.publishAgain({rights: RIGHTS, id, file: tune(3), title: 'Three', categories: []}),
        ])
        expect(answers.map(answer => answer.ok ? answer.value.song.version : answer.error.code).sort()).toEqual([2, 3])
        expect(await service.library.getOwn({id})).toMatchObject({ok: true, value: {version: 3}})
    })

    it('names an original only while it is shown, and lists one’s own songs, the newest first', async () => {
        const {service, standIn, publish, later} = world()
        const original = await publish(BEN, 1)
        later(1000)
        const remix = await publish(ANA, 2, {remixOf: original})
        later(1000)
        const second = await publish(ANA, 3)
        standIn.signInAs(ANA)
        const own = await service.library.listOwn()
        if (!own.ok) throw new Error('no list')
        expect(own.value.songs.map(song => song.id)).toEqual([second, remix])
        expect(own.value.songs[1].remixOf).toBe(original)
        standIn.hideSong(original, 'broken')
        expect(await service.library.publish({rights: RIGHTS, file: tune(4), title: 'x', categories: [], remixOf: original}))
            .toEqual({ok: false, error: {code: 'REMIX_NOT_FOUND'}})
        standIn.signInAs(BEN)
        await service.library.takeDown({id: original})
        standIn.signInAs(ANA)
        expect(await service.library.getOwn({id: remix})).toMatchObject({ok: true, value: {remixOf: null}})
    })
})

describe('reviews', () => {
    it('refuse a Review of one’s own song, and keep one Review for each Account and song', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(ANA, 1)
        expect(await service.reviews.put({songId: id, overall: 5})).toEqual({ok: false, error: {code: 'REVIEW_OF_OWN_SONG'}})
        standIn.signInAs(BEN)
        await service.reviews.put({songId: id, overall: 2, accuracy: 3})
        expect(await service.reviews.put({songId: id, overall: 4})).toMatchObject({ok: true, value: {overall: 4, accuracy: null, playability: null}})
        expect(await service.reviews.getOwn({songId: id})).toMatchObject({ok: true, value: {review: {overall: 4}}})
        const page = await service.public.songs.get({id})
        expect(page).toMatchObject({ok: true, value: {song: {reviews: {count: 1, overall: null}}, reviewSpread: null}})
        expect(await service.reviews.remove({songId: id})).toEqual({ok: true, value: {removed: true}})
        expect(await service.reviews.remove({songId: id})).toEqual({ok: true, value: {removed: false}})
    })

    it('show the averages and the spread from REVIEW_AVERAGE_MIN Reviews, each score from its own count, the count always', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(ANA, 1)
        const reviewers = [BEN, CAI, DEV]
        const scores = [{overall: 5, accuracy: 4}, {overall: 4, accuracy: 4}, {overall: 2}] as const
        for (const [at, reviewer] of reviewers.entries()) {
            standIn.signInAs(reviewer)
            await service.reviews.put({songId: id, ...scores[at]})
            const page = await service.public.songs.get({id})
            if (!page.ok) throw new Error('no page')
            expect(page.value.song.reviews.count).toBe(at + 1)
            expect(page.value.song.reviews.overall === null).toBe(at + 1 < REVIEW_AVERAGE_MIN)
        }
        const page = await service.public.songs.get({id})
        expect(page).toMatchObject({ok: true, value: {song: {reviews: {count: 3, overall: 3.67, accuracy: null, playability: null}}, reviewSpread: [0, 1, 0, 1, 1]}})
        // The author sees every average from the first Review.
        standIn.signInAs(ANA)
        const figures = await service.library.figures()
        expect(figures).toMatchObject({ok: true, value: {songs: [{reviews: {count: 3, overall: 3.67, accuracy: 4}, reviewSpread: [0, 1, 0, 1, 1]}]}})
    })

    it('are refused for a song not shown, and need a sign-in', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(ANA, 1)
        standIn.hideSong(id, 'broken')
        standIn.signInAs(BEN)
        expect(await service.reviews.put({songId: id, overall: 3})).toEqual({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
        standIn.endSignIn()
        expect(await service.reviews.put({songId: id, overall: 3})).toEqual({ok: false, error: {code: 'SIGNED_OUT'}})
    })
})

describe('Downloads', () => {
    it('count once for each Account with a sign-in, every time with none, and never the author’s own', async () => {
        const {service, standIn, publish, listed} = world()
        const id = await publish(ANA, 1)
        expect(await service.library.countDownload({id})).toEqual({ok: true, value: {counted: false}})
        standIn.signInAs(BEN)
        expect(await service.library.countDownload({id})).toEqual({ok: true, value: {counted: true}})
        expect(await service.library.countDownload({id})).toEqual({ok: true, value: {counted: false}})
        standIn.endSignIn()
        expect(await service.library.countDownload({id})).toEqual({ok: true, value: {counted: true}})
        expect(await service.library.countDownload({id})).toEqual({ok: true, value: {counted: true}})
        expect((await listed()).songs[0].downloads).toBe(3)
        standIn.signInAs(ANA)
        const figures = await service.library.figures()
        if (!figures.ok) throw new Error('no figures')
        const [song] = figures.value.songs
        expect(song.downloads).toEqual({signedIn: 1, signedOut: 2})
        expect(song.downloadsByDay).toHaveLength(30)
        expect(song.downloadsByDay.at(-1)).toEqual({day: '2026-12-01', signedIn: 1, signedOut: 2})
    })
})

describe('the Song Library', () => {
    it('pages with the cursor it gave, in the order asked, and refuses any other cursor', async () => {
        const {standIn, service, publish, listed, later} = world()
        const ids: string[] = []
        for (let seed = 1; seed <= 7; seed++) {
            ids.push(await publish(seed % 2 === 0 ? ANA : BEN, seed))
            later(60_000)
        }
        standIn.endSignIn()
        const seen: string[] = []
        let next: string | null | undefined = undefined
        let pages = 0
        do {
            const page = await listed({order: 'newest', limit: 3, ...(next === undefined || next === null ? {} : {cursor: next})})
            seen.push(...page.songs.map(song => song.id))
            next = page.next
            pages++
        } while (next !== null)
        expect(pages).toBe(3)
        expect(seen).toEqual([...ids].reverse())
        const first = await listed({order: 'newest', limit: 3})
        if (first.next === null) throw new Error('no next page')
        expect(await service.public.songs.list({game: GAME, order: 'best', cursor: first.next}))
            .toEqual({ok: false, error: {code: 'CURSOR_NOT_VALID'}})
        expect(await service.public.songs.list({game: GAME, order: 'newest', cursor: first.next.slice(0, -1) + 'A'}))
            .toMatchObject({ok: false})
        expect(await service.public.songs.list({game: GAME, limit: 51})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect((await listed()).songs).toHaveLength(7)
    })

    it('orders "best" by Reviews and signed-in Downloads', async () => {
        const {service, standIn, publish, listed, later} = world()
        const liked = await publish(ANA, 1)
        later(1000)
        const newer = await publish(ANA, 2)
        expect((await listed()).songs.map(song => song.id)).toEqual([newer, liked])
        for (const reader of [BEN, CAI, DEV]) {
            standIn.signInAs(reader)
            await service.library.countDownload({id: liked})
            await service.reviews.put({songId: liked, overall: 5})
        }
        expect((await listed()).songs.map(song => song.id)).toEqual([liked, newer])
    })

    it('searches the title, the artist and the author’s name and handle, every word somewhere', async () => {
        const {service, standIn, publish, listed} = world()
        const a = await publish(ANA, 1, {title: 'Pokémon Theme', artist: 'Junichi'})
        const b = await publish(BEN, 2, {title: 'カエルの歌'})
        standIn.signInAs(BEN)
        await service.profile.update({handle: 'ben_plays'})
        const found = async (search: string) => (await listed({search})).songs.map(song => song.id)
        expect(await found('pokemon')).toEqual([a])
        expect(await found('theme junichi')).toEqual([a])
        // The Account's name is found only once the server's check passed it, as it is shown.
        expect(await found('ana lima')).toEqual([])
        standIn.checkAccountName(ANA.id, true)
        expect(await found('ana lima')).toEqual([a])
        expect(await found('@ben_plays')).toEqual([b])
        expect(await found('かえる')).toEqual([b])
        expect(await found('pokemon ben')).toEqual([])
        // With its @, a handle is the author's whole handle and nothing else.
        expect(await found('ben_plays')).toEqual([b])
        expect(await found('@ben')).toEqual([])
        expect(await found('@ben_plays かえる')).toEqual([b])
        expect(await found('@ben_plays pokemon')).toEqual([])
    })

    it('finds an author by the handle they have now, in any case', async () => {
        const {service, standIn, publish} = world()
        await publish(BEN, 2)
        standIn.signInAs(BEN)
        const profile = await service.profile.update({handle: 'ben_plays'})
        expect(profile.ok).toBe(true)
        if (!profile.ok) return
        expect(await service.public.authors.find({handle: 'Ben_Plays'})).toEqual({ok: true, value: {id: profile.value.id, handle: 'ben_plays'}})
        expect(await service.public.authors.find({handle: 'ben'})).toEqual({ok: false, error: {code: 'AUTHOR_NOT_FOUND'}})
    })

    it('filters by game, kind, length, instrument, category and original', async () => {
        const {standIn, publish, listed} = world()
        const mine = await publish(ANA, 1, {categories: ['anime']})
        const remix = await publish(BEN, 2, {remixOf: mine, categories: ['pop']})
        const other = await standIn.addSong({author: CAI.id, title: 'Other game', file: otherGameTune(3)})
        const ids = async (query: Parameters<typeof listed>[0]) => (await listed(query)).songs.map(song => song.id).sort()
        expect(await ids({})).toEqual([mine, remix].sort())
        expect(await ids({otherGames: true})).toEqual([mine, remix, other].sort())
        expect(await ids({kinds: ['composed']})).toEqual([])
        expect(await ids({kinds: ['recorded'], lengths: ['under-1-min']})).toEqual([mine, remix].sort())
        expect(await ids({lengths: ['over-5-min']})).toEqual([])
        expect(await ids({instruments: [INSTRUMENTS[0]]})).toEqual([mine, remix].sort())
        expect(await ids({instruments: ['NoSuchInstrument']})).toEqual([])
        expect(await ids({categories: ['anime', 'rock']})).toEqual([mine])
        expect(await ids({madeFrom: mine})).toEqual([remix])
    })

    it('shows no song the owner hid, nor any of a refused Account, in any public answer', async () => {
        const {service, standIn, publish, listed} = world()
        const hidden = await publish(ANA, 1)
        const refused = await publish(BEN, 2)
        const shown = await publish(CAI, 3, {remixOf: refused})
        standIn.hideSong(hidden, 'offensive')
        standIn.refuseAccount('suspended', BEN.id)
        standIn.endSignIn()
        expect((await listed()).songs.map(song => song.id)).toEqual([shown])
        for (const id of [hidden, refused]) {
            expect(await service.public.songs.get({id})).toEqual({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
            expect(await service.public.songs.file({id, version: 1})).toEqual({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
            expect(await service.library.countDownload({id})).toEqual({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
        }
        expect(await service.public.songs.versions({ids: [hidden, refused, shown]})).toEqual({ok: true, value: {songs: [{id: shown, version: 1}]}})
        expect(await service.public.authors.get({id: BEN.id})).toEqual({ok: false, error: {code: 'AUTHOR_NOT_FOUND'}})
        expect(await service.public.songs.get({id: shown})).toMatchObject({ok: true, value: {editedFrom: null}})
        standIn.restoreSong(hidden, 'reviewed')
        standIn.refuseAccount(null, BEN.id)
        expect((await listed()).songs).toHaveLength(3)
        expect(await service.public.songs.get({id: shown})).toMatchObject({ok: true, value: {editedFrom: {id: refused}}})
    })

    it('gives a song’s page, its file at the version named, and the versions of many songs', async () => {
        const {service, standIn, publish} = world()
        const original = await publish(ANA, 1, {description: 'Hello', categories: ['pop', 'anime']})
        const remix = await publish(BEN, 2, {remixOf: original})
        standIn.checkAccountName(ANA.id, true)
        standIn.endSignIn()
        expect(await service.public.songs.get({id: original})).toMatchObject({
            ok: true,
            value: {song: {id: original, description: 'Hello', categories: ['anime', 'pop'], author: {id: ANA.id, displayName: 'Ana Lima'}}, remixes: {count: 1, songs: [{id: remix}]}},
        })
        const file = await service.public.songs.file({id: original, version: 1})
        if (!file.ok) throw new Error('no file')
        expect(file.value.file.size).toBeGreaterThan(0)
        expect(await service.public.songs.file({id: original, version: 2})).toEqual({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
        standIn.signInAs(ANA)
        await service.library.publishAgain({rights: RIGHTS, id: original, file: tune(5), title: 'New', categories: []})
        expect(await service.public.songs.versions({ids: [original, remix, original, 'nothing-00000000000']}))
            .toEqual({ok: true, value: {songs: [{id: original, version: 2}, {id: remix, version: 1}]}})
        expect(await service.public.songs.versions({ids: []})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect(await service.public.songs.versions({ids: Array.from({length: 51}, () => original)})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
    })

    it('gives an author’s page with its totals and its songs of every game', async () => {
        const {service, standIn, publish} = world()
        await publish(ANA, 1)
        await standIn.addSong({author: ANA.id, title: 'Other game', file: otherGameTune(2)})
        standIn.signInAs(ANA)
        await service.profile.update({handle: 'ana_music', description: 'About me', links: [{service: 'youtube', name: 'ana_music'}], picture: 'harp'})
        const page = await service.public.authors.get({id: ANA.id, limit: 1})
        expect(page).toMatchObject({ok: true, value: {author: {songs: 2, description: 'About me', picture: 'harp', links: [{service: 'youtube', name: 'ana_music'}]}, songs: [{}]}})
        if (!page.ok || page.value.next === null) throw new Error('no next page')
        expect(await service.public.authors.get({id: ANA.id, limit: 1, cursor: page.value.next})).toMatchObject({ok: true, value: {next: null, songs: [{}]}})
        standIn.hideProfile(ANA.id, 'offensive-description')
        // Hidden, the page is no one's and cannot be reported; the songs stay, under the
        // generated handle, with no name or picture (reading/queries.ts, AUTHOR_HANDLE).
        expect(await service.public.authors.get({id: ANA.id})).toEqual({ok: false, error: {code: 'AUTHOR_NOT_FOUND'}})
        expect(await service.reports.send({about: 'profile', id: ANA.id, reason: 'other'})).toEqual({ok: false, error: {code: 'AUTHOR_NOT_FOUND'}})
        const listed = await service.public.songs.list({game: GAME, otherGames: true})
        if (!listed.ok) throw new Error('not listed')
        expect(listed.value.songs).toHaveLength(2)
        for (const song of listed.value.songs) {
            expect(song.author.handle).toMatch(HANDLE_PATTERN)
            expect(song.author.handle).not.toBe('ana_music')
            expect(song.author).toMatchObject({displayName: null, picture: null})
        }
        standIn.restoreProfile(ANA.id, 'reviewed')
        expect(await service.public.authors.get({id: ANA.id})).toMatchObject({ok: true, value: {author: {description: 'About me'}}})
    })
})

describe('profiles', () => {
    it('are made public by setting them up, before any publishing', async () => {
        const {service, standIn} = world()
        standIn.signInAs(ANA)
        expect(await service.public.authors.get({id: ANA.id})).toEqual({ok: false, error: {code: 'AUTHOR_NOT_FOUND'}})
        const set = await service.profile.update({})
        expect(set).toMatchObject({ok: true, value: {public: true, accountName: 'Ana Lima', name: null}})
        // The Account's name shows only once the server's check passed it, and only that name.
        expect(await service.public.authors.get({id: ANA.id})).toMatchObject({ok: true, value: {author: {displayName: null, songs: 0}}})
        standIn.checkAccountName(ANA.id, true)
        expect(await service.public.authors.get({id: ANA.id})).toMatchObject({ok: true, value: {author: {displayName: 'Ana Lima', songs: 0}}})
        standIn.signInAs({...ANA, displayName: 'Ana Lima Costa'})
        expect(await service.public.authors.get({id: ANA.id})).toMatchObject({ok: true, value: {author: {displayName: null}}})
        standIn.checkAccountName(ANA.id, false)
        expect(await service.public.authors.get({id: ANA.id})).toMatchObject({ok: true, value: {author: {displayName: null}}})
        standIn.signInAs({...ANA, displayName: 'Specy Team'})
        standIn.checkAccountName(ANA.id, true)
        expect(await service.public.authors.get({id: ANA.id})).toMatchObject({ok: true, value: {author: {displayName: null}}})
        standIn.signInAs(ANA)
        standIn.checkAccountName(ANA.id, true)
        expect(await service.profile.update({name: 'Ana L.'})).toMatchObject({ok: true, value: {name: 'Ana L.'}})
        expect(await service.public.authors.get({id: ANA.id})).toMatchObject({ok: true, value: {author: {displayName: 'Ana L.'}}})
        expect(await service.profile.update({name: null})).toMatchObject({ok: true, value: {name: null}})
    })

    it('keep the rules of a handle: its pattern, the reserved words, one profile each, and not too often', async () => {
        const {service, standIn, later} = world()
        standIn.signInAs(BEN)
        expect((await service.profile.update({handle: 'taken_one'})).ok).toBe(true)
        standIn.signInAs(ANA)
        expect(await service.profile.update({handle: 'ab'})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect(await service.profile.update({handle: '1abc'})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect(await service.profile.update({handle: 'ad_min'})).toEqual({ok: false, error: {code: 'HANDLE_RESERVED'}})
        expect(await service.profile.update({handle: 'specyfan'})).toEqual({ok: false, error: {code: 'HANDLE_RESERVED'}})
        // The rules of text.ts: lookalike letters, and office words written together.
        for (const handle of ['admln', 'mod_team', 'sky_music_team', 'spec_y', 'theadmin'])
            expect(await service.profile.update({handle}), handle).toEqual({ok: false, error: {code: 'HANDLE_RESERVED'}})
        // Before the sign-in, as the server checks it.
        standIn.endSignIn()
        expect(await service.profile.update({handle: 'admln'})).toEqual({ok: false, error: {code: 'HANDLE_RESERVED'}})
        expect(await service.profile.update({handle: 'fine_name'})).toEqual({ok: false, error: {code: 'SIGNED_OUT'}})
        standIn.signInAs(ANA)
        expect(await service.profile.update({handle: 'Taken_One '})).toEqual({ok: false, error: {code: 'HANDLE_TAKEN'}})
        expect(await service.profile.update({handle: 'ana_plays'})).toMatchObject({ok: true, value: {handle: 'ana_plays'}})
        const recent = await service.profile.update({handle: 'ana_sings'})
        expect(recent).toEqual({ok: false, error: {code: 'HANDLE_CHANGED_RECENTLY', changeAfter: new Date(Date.UTC(2026, 11, 31, 12))}})
        expect(await service.profile.get()).toMatchObject({ok: true, value: {handleChangeAfter: new Date(Date.UTC(2026, 11, 31, 12))}})
        later(30 * DAY)
        expect(await service.profile.update({handle: 'ana_sings'})).toMatchObject({ok: true, value: {handle: 'ana_sings', handleChangeAfter: new Date(Date.UTC(2027, 0, 30, 12))}})
        // The handle let go is held from others for a while, but not from its last owner.
        standIn.signInAs(CAI)
        expect(await service.profile.update({handle: 'ana_plays'})).toEqual({ok: false, error: {code: 'HANDLE_TAKEN'}})
        later(30 * DAY)
        standIn.signInAs(ANA)
        expect(await service.profile.update({handle: 'ana_plays'})).toMatchObject({ok: true, value: {handle: 'ana_plays'}})
    })

    it('refuse a name or description the automatic check refuses, and links in the wrong shape', async () => {
        const {service, standIn} = world()
        standIn.signInAs(ANA)
        standIn.refuseText('bad')
        expect(await service.profile.update({name: 'Bad name', description: 'fine'})).toEqual({ok: false, error: {code: 'TEXT_REFUSED', fields: ['name']}})
        expect(await service.profile.update({links: [{service: 'bilibili', name: 'not-a-number'}]})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect(await service.profile.update({links: [{service: 'x', name: 'a'}, {service: 'x', name: 'b'}]})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        // A name at a site is never dots alone; a name claims no office; a description holds nothing from outside.
        for (const name of ['.', '..']) {
            expect(await service.profile.update({links: [{service: 'instagram', name}]})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
            expect(await service.profile.update({links: [{service: 'tiktok', name: name + '.'}]})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        }
        for (const name of ['Specy (Official Team)', 'ADMlN', 'ModTeam', 's p e c y', 'Tab\tname', 'mira.lune.com'])
            expect(await service.profile.update({name}), name).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect(await service.profile.update({description: 'find me at site.com'})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect(await service.profile.get()).toMatchObject({ok: true, value: {public: false, name: null}})
    })
})

describe('notices and reports', () => {
    it('tell an author what the owner did, newest first, until they read them', async () => {
        const {service, standIn, publish, later} = world()
        const id = await publish(ANA, 1, {title: 'Old Tune'})
        standIn.hideSong(id, 'misleading')
        later(1000)
        standIn.restoreSong(id, 'changed')
        standIn.signInAs(ANA)
        const list = await service.notices.list()
        expect(list).toMatchObject({ok: true, value: {notices: [
            {kind: 'song-restored', read: false, song: {id, title: 'Old Tune'}, reason: 'changed'},
            {kind: 'song-hidden', read: false, reason: 'misleading'},
        ]}})
        if (!list.ok) throw new Error('no notices')
        const [newest] = list.value.notices
        expect(await service.notices.markRead({id: newest.id})).toEqual({ok: true, value: {id: newest.id}})
        expect(await service.notices.list()).toMatchObject({ok: true, value: {notices: [{read: true}, {read: false}]}})
        standIn.signInAs(BEN)
        expect(await service.notices.markRead({id: newest.id})).toEqual({ok: false, error: {code: 'NOTICE_NOT_FOUND'}})
    })

    it('take a report of a song or a profile shown, signed in or not', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(ANA, 1)
        standIn.endSignIn()
        expect(await service.reports.send({about: 'song', id, reason: 'copied', note: 'It is mine'})).toEqual({ok: true, value: {received: true}})
        expect(await service.reports.send({about: 'song', id, reason: 'not-made-from-original'})).toEqual({ok: false, error: {code: 'NOT_A_REMIX'}})
        expect(await service.reports.send({about: 'profile', id: BEN.id, reason: 'other'})).toEqual({ok: false, error: {code: 'AUTHOR_NOT_FOUND'}})
        expect(await service.reports.send({about: 'profile', id: ANA.id, reason: 'spam-links'})).toEqual({ok: true, value: {received: true}})
        expect(standIn.reports).toEqual([
            {about: 'song', id, reason: 'copied', note: 'It is mine'},
            {about: 'profile', id: ANA.id, reason: 'spam-links'},
        ])
    })
})

describe('Share Links [0047]', () => {
    /** A Synced Song of `by`'s, named 'Tune <seed>', put as a device puts one. */
    async function synced(standIn: ReturnType<typeof world>['standIn'], by: typeof ANA, id: string, seed: number) {
        standIn.signInAs(by)
        const put = await standIn.service.songs.put({id, startedFrom: 0, file: tune(seed)})
        if (!put.ok) throw new Error(put.error.code)
    }

    it('share a Synced Song once: sharing again answers the same link, and only a song of the Account', async () => {
        const {service, standIn} = world()
        await synced(standIn, ANA, 's1', 1)
        const made = await service.shares.create({songId: 's1'})
        if (!made.ok) throw new Error(made.error.code)
        expect(made.value).toEqual({id: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), songId: 's1'})
        expect(await service.shares.create({songId: 's1'})).toEqual(made)
        expect(await service.shares.create({songId: 'none'})).toEqual({ok: false, error: {code: 'SONG_NOT_FOUND'}})
        expect(await service.shares.create({songId: 'not an id'})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        // Another Account's song is no song of this one.
        standIn.signInAs(BEN)
        expect(await service.shares.create({songId: 's1'})).toEqual({ok: false, error: {code: 'SONG_NOT_FOUND'}})
        standIn.endSignIn()
        expect(await service.shares.create({songId: 's1'})).toEqual({ok: false, error: {code: 'SIGNED_OUT'}})
        expect(await service.shares.end({songId: 's1'})).toEqual({ok: false, error: {code: 'SIGNED_OUT'}})
    })

    it('open the song as it is now to anyone, with no pass, and a file only at its version now', async () => {
        const {service, standIn} = world()
        await synced(standIn, ANA, 's1', 1)
        const made = await service.shares.create({songId: 's1'})
        if (!made.ok) throw new Error(made.error.code)
        const {id} = made.value
        standIn.endSignIn()
        const page = await service.public.shares.get({id})
        expect(page).toEqual({ok: true, value: {id, game: GAME, title: 'Tune 1', version: 1, author: null}})
        const file = await service.public.shares.file({id, version: 1})
        if (!file.ok) throw new Error(file.error.code)
        expect(file.value).toMatchObject({id, version: 1})
        expect(file.value.file.size).toBeGreaterThan(0)
        // An edit reaches the link as a new version; the old one's file is gone.
        standIn.signInAs(ANA)
        expect((await service.songs.put({id: 's1', startedFrom: 1, file: tune(2)})).ok).toBe(true)
        standIn.endSignIn()
        expect(await service.public.shares.get({id})).toMatchObject({ok: true, value: {title: 'Tune 2', version: 2}})
        expect(await service.public.shares.file({id, version: 1})).toEqual({ok: false, error: {code: 'SHARE_LINK_NOT_FOUND'}})
        expect((await service.public.shares.file({id, version: 2})).ok).toBe(true)
        expect(await service.public.shares.get({id: 'library'})).toEqual({ok: false, error: {code: 'INPUT_REFUSED'}})
        expect(await service.public.shares.get({id: 'A'.repeat(22)})).toEqual({ok: false, error: {code: 'SHARE_LINK_NOT_FOUND'}})
        expect(standIn.calls.filter(call => call === 'library.readerPass')).toEqual([])
    })

    it('name the sharer by their public handle only once their profile is public, and a refused title as none', async () => {
        const {service, standIn, publish} = world()
        await synced(standIn, ANA, 's1', 1)
        const made = await service.shares.create({songId: 's1'})
        if (!made.ok) throw new Error(made.error.code)
        const {id} = made.value
        expect(await service.public.shares.get({id})).toMatchObject({ok: true, value: {author: null}})
        await publish(ANA, 3)
        const profile = await service.profile.get()
        if (!profile.ok || profile.value.handle === null) throw new Error('no handle')
        expect(await service.public.shares.get({id})).toMatchObject({ok: true, value: {author: {id: ANA.id, handle: profile.value.handle}}})
        standIn.refuseText('tune')
        expect(await service.public.shares.get({id})).toMatchObject({ok: true, value: {title: null}})
        standIn.refuseText(null)
        standIn.setTextCheck(false)
        expect(await service.public.shares.get({id})).toMatchObject({ok: true, value: {title: null}})
    })

    it('end for good: stopped, the song deleted or moved to its device, or ended by the owner', async () => {
        const {service, standIn} = world()
        const gone = async (id: string) =>
            expect(await service.public.shares.get({id})).toEqual({ok: false, error: {code: 'SHARE_LINK_NOT_FOUND'}})
        await synced(standIn, ANA, 's1', 1)
        const first = await service.shares.create({songId: 's1'})
        if (!first.ok) throw new Error(first.error.code)
        expect(await service.shares.end({songId: 's1'})).toEqual({ok: true, value: {ended: true}})
        expect(await service.shares.end({songId: 's1'})).toEqual({ok: true, value: {ended: false}})
        await gone(first.value.id)
        // Sharing again makes a new address.
        const second = await service.shares.create({songId: 's1'})
        if (!second.ok) throw new Error(second.error.code)
        expect(second.value.id).not.toBe(first.value.id)
        expect((await service.songs.delete({id: 's1', startedFrom: 1})).ok).toBe(true)
        await gone(second.value.id)
        // Brought back from the deleted songs, it has no link.
        expect((await service.deletedSongs.restore({id: 's1'})).ok).toBe(true)
        expect(standIn.shareLinkOf('s1')).toBeNull()
        const third = await service.shares.create({songId: 's1'})
        if (!third.ok) throw new Error(third.error.code)
        expect((await service.songs.makeLocal({id: 's1', startedFrom: 3})).ok).toBe(true)
        await gone(third.value.id)
        await synced(standIn, ANA, 's2', 2)
        const fourth = await service.shares.create({songId: 's2'})
        if (!fourth.ok) throw new Error(fourth.error.code)
        expect(standIn.endShareLink(fourth.value.id)).toBe(true)
        await gone(fourth.value.id)
        expect(standIn.endShareLink(fourth.value.id)).toBe(false)
    })

    it('say each change of a link in the Account\'s changes', async () => {
        const {service, standIn} = world()
        await synced(standIn, ANA, 's1', 1)
        const made = await service.shares.create({songId: 's1'})
        if (!made.ok) throw new Error(made.error.code)
        const read = await service.changes.read({after: 1})
        expect(read).toMatchObject({ok: true, value: {changes: [{kind: 'song-shared', position: 2, id: 's1', link: made.value.id}]}})
        await service.shares.end({songId: 's1'})
        const after = await service.changes.read({after: 0})
        if (!after.ok) throw new Error(after.error.code)
        expect(after.value.changes.map(change => change.kind)).toEqual(['song-synced', 'song-unshared'])
    })

    it('hide a link of a refused Account, and take a report of one that is on', async () => {
        const {service, standIn} = world()
        await synced(standIn, ANA, 's1', 1)
        const made = await service.shares.create({songId: 's1'})
        if (!made.ok) throw new Error(made.error.code)
        const {id} = made.value
        standIn.endSignIn()
        expect(await service.reports.send({about: 'share-link', id, reason: 'offensive', note: 'Rude title'})).toEqual({ok: true, value: {received: true}})
        expect(standIn.reports.at(-1)).toEqual({about: 'share-link', id, reason: 'offensive', note: 'Rude title'})
        expect(await service.reports.send({about: 'share-link', id: 'B'.repeat(22), reason: 'other'})).toEqual({ok: false, error: {code: 'SHARE_LINK_NOT_FOUND'}})
        standIn.refuseAccount('suspended', ANA.id)
        expect(await service.public.shares.get({id})).toEqual({ok: false, error: {code: 'SHARE_LINK_NOT_FOUND'}})
        expect(await service.public.shares.file({id, version: 1})).toEqual({ok: false, error: {code: 'SHARE_LINK_NOT_FOUND'}})
    })
})

describe('its switches', () => {
    it('answer nothing while offline, and RATE_LIMITED for a while', async () => {
        const {service, standIn, publish, later} = world()
        await publish(ANA, 1)
        standIn.setOffline(true)
        expect(await service.public.songs.list({game: GAME})).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        expect(await service.profile.get()).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        expect(await service.signIn.current()).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
        standIn.setOffline(false)
        standIn.limitFor(30)
        expect(await service.public.songs.list({game: GAME})).toEqual({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        expect(await service.changes.read({after: 0})).toEqual({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 30}})
        later(30_000)
        expect((await service.public.songs.list({game: GAME})).ok).toBe(true)
    })

    it('sign out, and refuse an Account in every call that carries it', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(BEN, 1)
        standIn.signInAs(ANA)
        standIn.endSignIn()
        expect(await service.library.listOwn()).toEqual({ok: false, error: {code: 'SIGNED_OUT'}})
        expect(await service.signIn.current()).toEqual({ok: true, value: {signedIn: false}})
        standIn.signInAs(ANA)
        standIn.refuseAccount('closed')
        const refused = {ok: false, error: {code: 'ACCOUNT_REFUSED', reason: 'closed'}}
        expect(await service.signIn.current()).toEqual(refused)
        expect(await service.notices.list()).toEqual(refused)
        expect(await service.songs.put({id: 's1', startedFrom: 0, file: tune(1)})).toEqual(refused)
        expect(await service.library.countDownload({id})).toEqual(refused)
        expect(await service.reports.send({about: 'song', id, reason: 'other'})).toEqual(refused)
        standIn.signInAs(CAI)
        expect((await service.notices.list()).ok).toBe(true)
        standIn.signInAs(ANA)
        expect(await service.notices.list()).toEqual(refused)
    })

    it('refuses a return to an address that is not the App’s own', async () => {
        const standIn = musicAppStandIn({clock: {now: () => 0}, game: GAME, returnOrigins: ['https://app.example']})
        expect(await standIn.service.signIn.start({returnTo: 'https://elsewhere.example/'})).toEqual({ok: false, error: {code: 'RETURN_NOT_ALLOWED'}})
        expect(await standIn.service.signIn.start({returnTo: 'https://app.example/player'})).toMatchObject({ok: true})
    })
})

describe('as the sync stand-in', () => {
    it('runs the sync engine, and answers the name of a deleted song and when a version was written', async () => {
        let now = 1_700_000_000_000
        const clock: SyncClock = {now: () => now, after: () => () => {}}
        const standIn = musicAppStandIn({clock, game: GAME})
        standIn.signInAs(ANA)
        const library = inMemoryDevice()
        const engine = new SyncEngine({service: standIn.service, memory: inMemorySyncMemory(), device: library, lock: inTabLock(), clock})
        await engine.start()
        await library.writeSong({...tuneSong(1), id: 's1', name: 'Kept', folderId: null})
        await engine.songAdded('s1', {place: 'account', account: ANA.id})
        await engine.syncNow()
        expect(standIn.song('s1')).toMatchObject({version: 1, state: 'synced'})
        expect(await standIn.service.songs.get({id: 's1'})).toMatchObject({ok: true, value: {version: 1, changedAt: new Date(now)}})
        now += 1000
        await standIn.service.songs.delete({id: 's1', startedFrom: 1})
        expect(await standIn.service.deletedSongs.list()).toMatchObject({ok: true, value: {songs: [{id: 's1', name: 'Kept', version: 2}]}})
    })
})

describe('the stand-in, as the server answers', () => {
    it('breaks ties by the lower ID first, and answers versions ordered by ID', async () => {
        const {service, standIn} = world()
        const ids: string[] = []
        for (const seed of [1, 2, 3]) ids.push(await standIn.addSong({author: ANA.id, title: `Same ${seed}`, file: tune(seed), publishedAt: Date.UTC(2026, 10, 1)}))
        standIn.endSignIn()
        const page = await service.public.songs.list({game: GAME, order: 'newest', limit: 2})
        if (!page.ok || page.value.next === null) throw new Error('no page')
        expect(page.value.songs.map(song => song.id)).toEqual(ids.slice(0, 2))
        const next = await service.public.songs.list({game: GAME, order: 'newest', limit: 2, cursor: page.value.next})
        expect(next.ok && next.value.songs.map(song => song.id)).toEqual(ids.slice(2))
        expect(await service.public.songs.versions({ids: [...ids].reverse()})).toEqual({ok: true, value: {songs: ids.map(id => ({id, version: 1}))}})
    })

    it('lists one\'s own songs by their last publishing, again or not', async () => {
        const {service, standIn, publish, later} = world()
        const first = await publish(ANA, 1)
        later(1000)
        const second = await publish(ANA, 2)
        later(1000)
        standIn.signInAs(ANA)
        await service.library.publishAgain({rights: RIGHTS, id: first, title: 'Again', categories: []})
        const own = await service.library.listOwn()
        expect(own.ok && own.value.songs.map(song => song.id)).toEqual([first, second])
    })

    it('refuses every set of notes a song carried while hidden, until it is restored', async () => {
        const {service, standIn, publish} = world()
        const id = await publish(ANA, 1)
        standIn.hideSong(id, 'copied')
        standIn.signInAs(ANA)
        // Published again while hidden with other notes: those are refused under another ID too.
        expect((await service.library.publishAgain({rights: RIGHTS, id, file: tune(2), title: 'Again', categories: []})).ok).toBe(true)
        expect(await service.library.publish({rights: RIGHTS, file: tune(1), title: 'First notes', categories: []})).toEqual({ok: false, error: {code: 'NOTES_HIDDEN_BY_OWNER'}})
        expect(await service.library.publish({rights: RIGHTS, file: tune(2), title: 'Second notes', categories: []})).toEqual({ok: false, error: {code: 'NOTES_HIDDEN_BY_OWNER'}})
        standIn.restoreSong(id, 'reviewed')
        expect((await service.library.publish({rights: RIGHTS, file: tune(1), title: 'First notes', categories: []})).ok).toBe(true)
    })

    it('limits one call at a time, as each of the server\'s limits counts its own calls', async () => {
        const {service, standIn, publish, later} = world()
        const id = await publish(BEN, 1)
        standIn.signInAs(ANA)
        standIn.limitCall('reviews.put', 60)
        expect(await service.reviews.put({songId: id, overall: 4})).toEqual({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 60}})
        expect((await service.reviews.getOwn({songId: id})).ok).toBe(true)
        expect((await service.public.songs.get({id})).ok).toBe(true)
        later(60_000)
        expect((await service.reviews.put({songId: id, overall: 4})).ok).toBe(true)
    })
})
