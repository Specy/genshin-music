import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {IDBFactory} from 'fake-indexeddb'

// What the Song Library keeps on the device for reading offline (src/lib/music/library/kept.ts; the
// interface study, 3.15, A9): what it keeps and gives back as it was, its bounds in number and in
// size, that what is kept last replaces what was kept before whatever the clock says, whose it is
// and that it goes when their session ends, that the database never holds a reading up, and the
// song's file read through it.

import {
    KEPT_FILE_BYTES_MAX,
    KEPT_FILES_BYTES_MAX,
    KEPT_FILES_MAX,
    KEPT_LIST_SONGS_MAX,
    KEPT_LISTS_BYTES_MAX,
    KEPT_LISTS_MAX,
    KEPT_SONGS_BYTES_MAX,
    KEPT_SONGS_MAX,
    KEPT_RETRY_MS,
    KEPT_WAIT_MS,
    libraryKeeperOf,
    readKeptSongFile,
    readSongFile,
    seenWords,
    type LibraryKeeper,
} from '../src/lib/music/library/kept'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {encodeSongFile} from '../src/lib/sync/songFile'
import type {LibrarySong, LibrarySongPage} from '../src/lib/music/contract'
import {buildComposedSong} from './builders'
import {game as currentGame} from '$game'

const GAME = currentGame.id === 'sky' ? 'sky' : 'genshin'

function songOf(n: number, changes: Partial<LibrarySong> = {}): LibrarySong {
    return {
        id: `song${String(n).padStart(14, '0')}`,
        version: 1,
        title: `Song ${n}`,
        artist: n % 2 === 0 ? 'Some Artist' : null,
        author: {id: 'profile-ben-00000001', handle: 'ben_plays', displayName: n % 3 === 0 ? null : 'Ben', picture: n % 2 === 0 ? 'lyre' : null},
        facts: {game: GAME, kind: 'composed', instruments: ['Lyre', 'Zither'], lengthMs: 61_000, noteCount: 120, bpm: 220, complexity: 3, keyboardFit: 100},
        downloads: 1282,
        reviews: {count: 4, overall: 4.25, accuracy: null, playability: 3.5},
        publishedAt: new Date(Date.UTC(2026, 10, 3, 12)),
        updatedAt: new Date(Date.UTC(2026, 10, 4, 12)),
        ...changes,
    }
}

function pageOf(n: number): LibrarySongPage {
    return {
        song: {...songOf(n), description: 'A cover.\nThe second half is harder.', categories: ['anime', 'game']},
        reviewSpread: [0, 0, 1, 1, 2],
        editedFrom: songOf(n + 1000),
        remixes: {songs: [songOf(n + 2000), songOf(n + 3000)], count: 7},
    }
}

const ANA = 'profile-ana-00000001'
const BEN = 'profile-ben-00000001'

let account: string | null | undefined = null
let clock = 1_000_000
let factory: IDBFactory
let keeper: LibraryKeeper

beforeEach(() => {
    account = null
    clock = 1_000_000
    factory = new IDBFactory()
    keeper = libraryKeeperOf({name: 'test_library', factory, account: () => account, now: () => clock})
})

afterEach(() => {
    vi.useRealTimers()
})

/** Moves the clock on, so that what is kept next is seen later. */
const later = (ms = 1000) => { clock += ms }

/** Every record in `store` of the keeper's database, as it is stored: whose, and under what. */
function stored(store: 'lists' | 'songs' | 'files'): Promise<{account: unknown, key: unknown}[]> {
    return new Promise((resolve, reject) => {
        const asked = factory.open('test_library')
        asked.onerror = () => reject(asked.error)
        asked.onsuccess = () => {
            const db = asked.result
            if (!db.objectStoreNames.contains(store)) {
                db.close()
                resolve([])
                return
            }
            const all = db.transaction(store, 'readonly').objectStore(store).getAll()
            all.onsuccess = () => {
                db.close()
                const values: unknown[] = all.result
                resolve(values.map(value => {
                    const record = typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : {}
                    return {account: record.account, key: record.key}
                }))
            }
            all.onerror = () => reject(all.error)
        }
    })
}

describe('lists', () => {
    it('keeps a list and gives it back as it was seen, with when', async () => {
        const songs = [songOf(1), songOf(2), songOf(3)]
        await keeper.keepList(null, 'q=moon', songs)
        expect(await keeper.lists(null)).toEqual([{view: 'q=moon', at: 1_000_000, songs}])
        const [kept] = await keeper.lists(null)
        expect(kept.songs[0].publishedAt).toBeInstanceOf(Date)
        expect(kept.songs[0].publishedAt.getTime()).toBe(songs[0].publishedAt.getTime())
    })

    it('keeps the last lists kept, the last first, each of a bounded number of songs', async () => {
        for (let view = 0; view < KEPT_LISTS_MAX + 3; view++) await keeper.keepList(null, `q=${view}`, [songOf(view)])
        await keeper.keepList(null, 'q=long', Array.from({length: KEPT_LIST_SONGS_MAX + 10}, (_, n) => songOf(n)))
        const lists = await keeper.lists(null)
        expect(lists).toHaveLength(KEPT_LISTS_MAX)
        expect(lists.map(list => list.view)).toEqual(['q=long', ...Array.from({length: KEPT_LISTS_MAX - 1}, (_, n) => `q=${KEPT_LISTS_MAX + 2 - n}`)])
        expect(lists[0].songs).toHaveLength(KEPT_LIST_SONGS_MAX)
    })

    it('keeps the lists in a bounded number of bytes, the ones kept first going first', async () => {
        const long = (view: number) => Array.from({length: KEPT_LIST_SONGS_MAX}, (_, n) => songOf(view * 100 + n, {title: 'A long title '.repeat(60)}))
        for (let view = 0; view < KEPT_LISTS_MAX; view++) await keeper.keepList(null, `q=${view}`, long(view))
        const lists = await keeper.lists(null)
        // Measured as the lists are kept: a date as its number, which is shorter than as the text JSON would write.
        const kept = (list: (typeof lists)[number]) => list.songs.map(song => ({...song, publishedAt: song.publishedAt.getTime(), updatedAt: song.updatedAt.getTime()}))
        const bytes = lists.reduce((total, list) => total + new TextEncoder().encode(JSON.stringify(kept(list))).byteLength, 0)
        expect(lists.length).toBeLessThan(KEPT_LISTS_MAX)
        expect(lists.length).toBeGreaterThan(0)
        expect(bytes).toBeLessThanOrEqual(KEPT_LISTS_BYTES_MAX)
        expect(lists[0].view).toBe(`q=${KEPT_LISTS_MAX - 1}`)
    })

    it('a list kept later replaces the one kept, and what goes first is what was kept first, whatever the clock says', async () => {
        await keeper.keepList(null, '', [songOf(1)])
        // The clock goes back: what is kept now is still the newer.
        clock -= 5000
        await keeper.keepList(null, '', [songOf(2)])
        expect((await keeper.lists(null)).map(list => list.songs[0].title)).toEqual(['Song 2'])
        for (let view = 1; view < KEPT_LISTS_MAX; view++) {
            await keeper.keepList(null, `q=${view}`, [songOf(view)])
            clock -= 1000
        }
        await keeper.keepList(null, 'q=last', [songOf(99)])
        const views = (await keeper.lists(null)).map(list => list.view)
        expect(views).toHaveLength(KEPT_LISTS_MAX)
        expect(views[0]).toBe('q=last')
        expect(views).not.toContain('')
    })

    it('an empty list replaces the one kept for its view', async () => {
        await keeper.keepList(null, 'q=moon', [songOf(1)])
        await keeper.keepList(null, 'q=moon', [])
        expect(await keeper.lists(null)).toEqual([{view: 'q=moon', at: 1_000_000, songs: []}])
    })
})

describe("songs' pages", () => {
    it('keeps a page and gives it back as it was seen', async () => {
        const page = pageOf(1)
        await keeper.keepSong(null, page)
        expect(await keeper.song(null, page.song.id)).toEqual({at: 1_000_000, page})
        expect(await keeper.song(null, songOf(9).id)).toBeNull()
    })

    it('keeps the last pages seen, and in a bounded number of bytes, Remixes and all', async () => {
        for (let n = 0; n < KEPT_SONGS_MAX + 2; n++) await keeper.keepSong(null, pageOf(n))
        expect(await keeper.song(null, pageOf(0).song.id)).toBeNull()
        expect(await keeper.song(null, pageOf(1).song.id)).toBeNull()
        expect(await keeper.song(null, pageOf(2).song.id)).not.toBeNull()

        const heavy = (n: number): LibrarySongPage => ({...pageOf(n), remixes: {songs: Array.from({length: 40}, (_, r) => songOf(n * 1000 + r, {title: 'A long title '.repeat(20)})), count: 40}})
        const size = new TextEncoder().encode(JSON.stringify(heavy(100))).byteLength
        for (let n = 100; n < 100 + KEPT_SONGS_MAX; n++) await keeper.keepSong(null, heavy(n))
        const kept = (await Promise.all(Array.from({length: KEPT_SONGS_MAX}, (_, n) => keeper.song(null, songOf(100 + n).id)))).filter(page => page !== null)
        expect(kept.length).toBeLessThanOrEqual(Math.floor(KEPT_SONGS_BYTES_MAX / (size * 0.9)))
        expect(kept.length).toBeLessThan(KEPT_SONGS_MAX)
        expect(await keeper.song(null, songOf(100 + KEPT_SONGS_MAX - 1).id)).not.toBeNull()
    })

    it('forgets a song no longer in the library: its page, its file, and its place in every list', async () => {
        const gone = pageOf(5).song
        await keeper.keepSong(null, pageOf(5))
        await keeper.keepSong(null, pageOf(6))
        await keeper.keepFile(null, gone, new Uint8Array([1, 2, 3]))
        await keeper.keepFile(null, songOf(6), new Uint8Array([4]))
        await keeper.keepList(null, '', [songOf(4), songOf(5), songOf(6)])
        await keeper.keepList(null, 'q=five', [songOf(5)])
        account = ANA
        await keeper.keepList(ANA, 'q=ana', [songOf(5), songOf(7)])
        await keeper.forgetSong(gone.id)
        expect(await keeper.song(null, gone.id)).toBeNull()
        expect(await keeper.file(null, gone)).toBeNull()
        expect(await keeper.song(null, pageOf(6).song.id)).not.toBeNull()
        expect((await keeper.file(null, songOf(6)))?.bytes).toEqual(new Uint8Array([4]))
        expect((await keeper.lists(ANA)).map(list => [list.view, list.songs.map(song => song.title)])).toEqual([
            ['q=ana', ['Song 7']],
            ['q=five', []],
            ['', ['Song 4', 'Song 6']],
        ])
    })

    it('shows nothing of a record that does not read as one', async () => {
        await keeper.keepSong(null, pageOf(1))
        const broken = libraryKeeperOf({name: 'broken_library', factory: new IDBFactory(), account: () => null})
        await broken.keepSong(null, {...pageOf(2), song: {...pageOf(2).song, facts: {...songOf(2).facts, complexity: 9}}} as unknown as LibrarySongPage)
        expect(await broken.song(null, pageOf(2).song.id)).toBeNull()
    })
})

describe('files', () => {
    const bytes = (size: number, fill = 7) => new Uint8Array(size).fill(fill)

    it('keeps a file of a version, with when, and none of another version', async () => {
        await keeper.keepFile(null, songOf(1), bytes(10))
        expect(await keeper.file(null, songOf(1))).toEqual({at: 1_000_000, bytes: bytes(10), account: null})
        expect(await keeper.file(null, songOf(1, {version: 2}))).toBeNull()
    })

    it('keeps no file larger than its bound, at most a number of them, and at most so many bytes in all', async () => {
        await keeper.keepFile(null, songOf(1), bytes(KEPT_FILE_BYTES_MAX + 1))
        expect(await keeper.file(null, songOf(1))).toBeNull()

        for (let n = 0; n < KEPT_FILES_MAX + 2; n++) await keeper.keepFile(null, songOf(n), bytes(10, n))
        const kept = async (count: number) => (await Promise.all(Array.from({length: count}, (_, n) => keeper.file(null, songOf(n))))).filter(file => file !== null)
        expect(await kept(KEPT_FILES_MAX + 2)).toHaveLength(KEPT_FILES_MAX)
        expect(await keeper.file(null, songOf(0))).toBeNull()
        expect((await keeper.file(null, songOf(KEPT_FILES_MAX + 1)))?.bytes).toEqual(bytes(10, KEPT_FILES_MAX + 1))

        const large = Math.floor(KEPT_FILE_BYTES_MAX * 0.9)
        for (let n = 100; n < 112; n++) await keeper.keepFile(null, songOf(n), bytes(large))
        const files = (await Promise.all(Array.from({length: 12}, (_, n) => keeper.file(null, songOf(100 + n))))).filter(file => file !== null)
        expect(files.length).toBe(Math.floor(KEPT_FILES_BYTES_MAX / large))
        expect(files.reduce((total, file) => total + file.bytes.byteLength, 0)).toBeLessThanOrEqual(KEPT_FILES_BYTES_MAX)
        expect(await keeper.file(null, songOf(111))).not.toBeNull()
        expect(await keeper.file(null, songOf(100))).toBeNull()
    })
})

describe('whose it is', () => {
    it('keeps nothing while it is not known who is signed in', async () => {
        account = undefined
        await keeper.keepList(undefined, '', [songOf(1)])
        await keeper.keepSong(undefined, pageOf(1))
        account = null
        expect(await keeper.lists(null)).toEqual([])
        expect(await keeper.song(null, pageOf(1).song.id)).toBeNull()
        expect(await keeper.lists(undefined)).toEqual([])
    })

    it('keeps an answer only for whom it was asked, and only while they are still signed in', async () => {
        account = ANA
        // Asked signed out, answered once Ana signed in: kept for nobody.
        await keeper.keepList(null, 'q=late', [songOf(1)])
        await keeper.keepSong(null, pageOf(1))
        await keeper.keepFile(null, songOf(1), new Uint8Array([1]))
        // Asked by Ana, answered once she signed out: kept for nobody either.
        account = null
        await keeper.keepList(ANA, 'q=ana', [songOf(2)])
        await keeper.keepSong(ANA, pageOf(2))
        expect(await stored('lists')).toEqual([])
        expect(await stored('songs')).toEqual([])
        expect(await stored('files')).toEqual([])
    })

    it('keeps what one saw apart from what another saw of the same list or song, and shows each only to whom may see it', async () => {
        await keeper.keepList(null, 'q=moon', [songOf(1)])
        await keeper.keepSong(null, pageOf(1))
        account = ANA
        await keeper.keepList(ANA, 'q=moon', [songOf(2)])
        await keeper.keepSong(ANA, {...pageOf(1), song: {...pageOf(1).song, title: 'Seen by Ana'}})
        expect((await keeper.lists(ANA)).map(list => list.songs[0].title)).toEqual(['Song 2'])
        expect((await keeper.song(ANA, pageOf(1).song.id))?.page.song.title).toBe('Seen by Ana')
        // What was seen signed out is still there for whoever is signed out, and nobody sees Ana's.
        expect((await keeper.lists(null)).map(list => list.songs[0].title)).toEqual(['Song 1'])
        expect((await keeper.song(null, pageOf(1).song.id))?.page.song.title).toBe('Song 1')
        expect((await keeper.lists(BEN)).map(list => list.songs[0].title)).toEqual(['Song 1'])
        // Seen signed out later, it is what Ana sees too, as the one seen last.
        account = null
        await keeper.keepList(null, 'q=moon', [songOf(3)])
        expect((await keeper.lists(ANA)).map(list => list.songs[0].title)).toEqual(['Song 3'])
        expect((await stored('lists')).map(record => record.account).sort()).toEqual([ANA, null].sort())
    })

    it('forgets what every Account but the one signed in saw, and nothing seen signed out', async () => {
        await keeper.keepList(null, 'q=out', [songOf(1)])
        await keeper.keepSong(null, pageOf(1))
        account = ANA
        await keeper.keepList(ANA, 'q=ana', [songOf(2)])
        await keeper.keepSong(ANA, pageOf(2))
        await keeper.keepFile(ANA, songOf(2), new Uint8Array([2]))

        // Ben signs in: Ana's go, in every store.
        account = BEN
        await keeper.keepList(BEN, 'q=ben', [songOf(3)])
        await keeper.forgetAllBut(BEN)
        expect((await stored('lists')).map(record => [record.account, record.key])).toEqual(expect.arrayContaining([[null, 'q=out'], [BEN, 'q=ben']]))
        expect(await stored('lists')).toHaveLength(2)
        expect((await stored('songs')).map(record => record.account)).toEqual([null])
        expect(await stored('files')).toEqual([])

        // Signed out: Ben's go.
        account = null
        await keeper.forgetAllBut(null)
        expect((await stored('lists')).map(record => record.account)).toEqual([null])
    })

    it('a forgetting for a session that has ended since does nothing: the one for the session after it does', async () => {
        account = BEN
        await keeper.keepList(BEN, 'q=ben', [songOf(1)])
        // Asked as Ana's session ended, run once Ben signed in again: Ben's stay.
        await keeper.forgetAllBut(null)
        expect((await stored('lists')).map(record => record.account)).toEqual([BEN])
    })

    it('a list kept as the session ends is forgotten with the rest, whichever starts first', async () => {
        account = ANA
        for (let ticks = 0; ticks < 6; ticks++) {
            const keeping = keeper.keepList(ANA, `q=${ticks}`, [songOf(ticks)])
            for (let tick = 0; tick < ticks; tick++) await Promise.resolve()
            account = null
            const forgetting = keeper.forgetAllBut(null)
            await Promise.all([keeping, forgetting])
            expect(await stored('lists')).toEqual([])
            account = ANA
        }
    })
})

describe('the database', () => {
    it('blocked by another tab, gives nothing kept at once; opened later, it is let go, and the next ask opens it again', async () => {
        const holder = await new Promise<IDBDatabase>((resolve, reject) => {
            const asked = factory.open('test_library', 1)
            asked.onsuccess = () => resolve(asked.result)
            asked.onerror = () => reject(asked.error)
        })
        const started = Date.now()
        await keeper.keepList(null, 'q=held', [songOf(1)])
        expect(await keeper.lists(null)).toEqual([])
        // Neither waited for its bound: blocked is nothing kept, at once.
        expect(Date.now() - started).toBeLessThan(KEPT_WAIT_MS)
        holder.close()
        // The open that was blocked goes on once the other tab lets go: it is closed, so that
        // nothing holds the database open in its name.
        const deleted = await new Promise(resolve => {
            const asked = factory.deleteDatabase('test_library')
            asked.onsuccess = () => resolve('deleted')
            asked.onblocked = () => resolve('blocked')
        })
        expect(deleted).toBe('deleted')
        await keeper.keepList(null, 'q=again', [songOf(2)])
        expect((await keeper.lists(null)).map(list => list.view)).toEqual(['q=again'])
    })

    it('an open that throws gives nothing kept, and the next ask opens it again', async () => {
        vi.spyOn(factory, 'open').mockImplementationOnce(() => { throw new DOMException('not here', 'SecurityError') })
        await keeper.keepList(null, 'q=one', [songOf(1)])
        expect(await keeper.lists(null)).toEqual([])
        await keeper.keepList(null, 'q=two', [songOf(2)])
        expect((await keeper.lists(null)).map(list => list.view)).toEqual(['q=two'])
    })

    it('an open that never answers is waited for no longer than its bound, and tried again later', async () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        const open = vi.spyOn(factory, 'open').mockImplementationOnce(() => new EventTarget() as unknown as IDBOpenDBRequest)
        const reading = keeper.lists(null)
        await vi.advanceTimersByTimeAsync(KEPT_WAIT_MS)
        expect(await reading).toEqual([])
        // While it may still end, the next ask does not wait behind it.
        expect(await keeper.lists(null)).toEqual([])
        expect(open).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(KEPT_RETRY_MS)
        vi.useRealTimers()
        await keeper.keepList(null, 'q=after', [songOf(1)])
        expect((await keeper.lists(null)).map(list => list.view)).toEqual(['q=after'])
    })
})

describe("a song's file", () => {
    async function published() {
        const standIn = musicAppStandIn({clock: {now: () => Date.now()}, game: GAME})
        standIn.addAuthor({id: 'profile-ben-00000001', displayName: 'Ben'}, 'ben_plays')
        const song = buildComposedSong().serialize()
        const id = await standIn.addSong({
            author: 'profile-ben-00000001',
            title: 'Moonlit Path',
            file: new File([encodeSongFile({...song, name: 'Moonlit Path'})], 'song.json.gz', {type: 'application/gzip'}),
        })
        return {standIn, song: {id, version: 1}}
    }

    it('is kept once read, and read from the device first after that: the service is asked nothing, answering or not', async () => {
        const {standIn, song} = await published()
        const first = await readSongFile(standIn.service, song, keeper)
        expect(first.ok).toBe(true)
        await vi.waitFor(async () => expect(await keeper.file(null, song)).not.toBeNull())
        standIn.setOffline(true)
        // A file of one version never changes: the copy kept is that version, with nothing to mark.
        const again = await readSongFile(standIn.service, song, keeper)
        // The copy kept is the bytes alone: the receipt the service answered with them is taken
        // fresh each time one is wanted (ADR 0027), so a read from the device has none.
        expect(first.ok && first.receipt?.song).toMatchObject({id: song.id, version: song.version})
        expect(again).toEqual(first.ok ? {...first, kept: {account: null}, receipt: undefined} : first)
        expect(first.ok && first.seen).toBe(null)
        expect(standIn.fileReads.map(read => read.id)).toEqual([song.id])
        expect(await readSongFile(standIn.service, {...song, version: 2}, keeper)).toEqual({ok: false, error: {code: 'NO_ANSWER'}})
    })

    it('kept for an Account says whose it is, and is none when who is signed in changed while it was read', async () => {
        const {standIn, song} = await published()
        account = ANA
        expect((await readSongFile(standIn.service, song, keeper)).ok).toBe(true)
        await vi.waitFor(async () => expect(await keeper.file(ANA, song)).not.toBeNull())
        const kept = await readKeptSongFile(song, keeper)
        expect(kept?.kept).toEqual({account: ANA})
        // Ana signs out as the database is read.
        const real = keeper.file
        const changing: LibraryKeeper = {...keeper, file: async (owner, of) => {
            const found = await real(owner, of)
            account = null
            return found
        }}
        expect(await readKeptSongFile(song, changing)).toBeNull()
    })

    it('is not read from the device when the service answers that the song is gone', async () => {
        const {standIn, song} = await published()
        await keeper.keepFile(null, song, encodeSongFile(buildComposedSong().serialize()))
        const gone = await readSongFile(standIn.service, {id: 'song99999999999999', version: 1}, keeper)
        expect(gone).toEqual({ok: false, error: {code: 'PUBLISHED_SONG_NOT_FOUND'}})
    })
})

describe('when it was seen', () => {
    it('says it in words, then as a day after a week', () => {
        const now = Date.UTC(2026, 11, 2, 12)
        expect(seenWords(now - 10_000, now)).toBe('Seen 1 minute ago')
        expect(seenWords(now - 5 * 60_000, now)).toBe('Seen 5 minutes ago')
        expect(seenWords(now - 3 * 3_600_000, now)).toBe('Seen 3 hours ago')
        expect(seenWords(now - 30 * 3_600_000, now)).toBe('Seen yesterday')
        expect(seenWords(now - 9 * 86_400_000, now)).toBe(`Seen on ${new Intl.DateTimeFormat('en', {dateStyle: 'medium'}).format(now - 9 * 86_400_000)}`)
    })
})
