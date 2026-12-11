import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// Where what a song says of who it is by and who edited it (ADR 0027: the Library Receipt, the Last
// Editor, the record of the edits made while nobody was signed in) meets what only the storage of
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md has: a DAMAGED song, whose
// light part is stored and whose notes are gone, so that reading it whole rejects with SongDamaged.
// It is read here by code that runs behind a listing, with no press, which it may neither stop nor
// make say anything.

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), replaceState: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn(async () => ({type: 'loaded', status: 200, data: {}}))}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {startHarness, type Harness} from './musicHarness.svelte'
import {buildComposedSong} from './builders'
import {songService} from '../src/lib/core/Services/SongService'
import {library} from '../src/lib/core/Services/library'
import {SongDamaged} from '../src/lib/core/Services/Database/songStorage'
import {readSongLibrary} from '../src/lib/core/Songs/songLibrary'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {askUnedited, uneditedDownload} from '../src/lib/music/library/unedited.svelte'
import {refreshReceipts} from '../src/lib/music/library/receiptRefresh'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {readOwnDownloads} from '../src/lib/music/library/ownDownloads.svelte'
import {recordSignedOutEdit, signedOutEdits} from '../src/lib/core/Services/editorIdentity'
import {MOVE_KEY, type MoveRecord} from '../src/lib/core/Services/Database/moveFromV4'

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

let harness: Harness | null = null

afterEach(async () => {
    harness?.stop()
    harness = null
    await songService._clearAll()
    songsStore.songs.splice(0, songsStore.songs.length)
    localStorage.clear()
    vi.restoreAllMocks()
})

/** A Published Song by another person, in the stand-in's Song Library: its ID. */
async function published(h: Harness, title: string): Promise<string> {
    h.standIn.addAuthor(BEN, 'ben_plays')
    const file = new File([encodeSongFile({...buildComposedSong().serialize(), name: title})], 'song.json.gz', {type: 'application/gzip'})
    return h.standIn.addSong({author: BEN.id, title, file})
}

/** The receipt the stand-in hands out for version 1 of a Published Song. */
async function receiptOf(h: Harness, id: string) {
    const answer = await h.standIn.service.public.songs.receipts({songs: [{id, version: 1}]})
    if (!answer.ok || answer.value.receipts.length !== 1) throw new Error('no receipt')
    return answer.value.receipts[0]
}

/** Takes the notes of the stored song `id` away, as a damaged song has none. */
async function damage(id: string) {
    await library.db.call(db => db.songNotes.delete(id))
    await expect(songService.getSongById(id)).rejects.toBeInstanceOf(SongDamaged)
}

const rememberedOf = async (id: string) => readSongLibrary((await songService.getSongInfo(id))?.song.library)

describe('whether a Download is as it was Downloaded, asked of a damaged one', () => {
    it('is not known, with nothing said, and the Download asked about after it is answered', async () => {
        harness = await startHarness({signedIn: false})
        const receipt = await receiptOf(harness, await published(harness, 'Starfall Overture'))
        const damaged = await songService.addSong({...buildComposedSong().serialize(), name: 'Damaged', library: {receipt}})
        const whole = await songService.addSong({...buildComposedSong().serialize(), name: 'Whole', library: {receipt}})
        await damage(damaged)
        // As the Songs panel asks: one listed Download after another, with no press.
        expect(await askUnedited(null, damaged)).toBeNull()
        expect(await askUnedited(null, whole)).toBe(true)
        // Unknown, not "edited": its menu offers no publishing of a song with no notes.
        expect(uneditedDownload(damaged)).toBeUndefined()
        expect(uneditedDownload(whole)).toBe(true)
        expect(logger.toasts).toEqual([])
    })

    it('still rejects with any other failure to read the song', async () => {
        harness = await startHarness({signedIn: false})
        const failure = new Error('the storage failed')
        vi.spyOn(songService, 'getSongById').mockRejectedValue(failure)
        await expect(askUnedited(null, 'a-song')).rejects.toBe(failure)
    })
})

describe('the receipts brought up to date behind a listing, with a damaged song among the songs', () => {
    it('reads no song\'s notes, and gives the damaged song and the songs after it their receipts', async () => {
        harness = await startHarness({signedIn: false})
        const first = await published(harness, 'Starfall Overture')
        const second = await published(harness, 'Moonlit Path')
        // Two Downloads from before receipts: each remembers the song and version, and holds none.
        const damaged = await songService.addSong({...buildComposedSong().serialize(), name: 'A damaged', library: {downloadedFrom: {id: first, version: 1}}})
        const whole = await songService.addSong({...buildComposedSong().serialize(), name: 'B whole', library: {downloadedFrom: {id: second, version: 1}}})
        await damage(damaged)
        const wholeReads = vi.spyOn(library.songs, 'get')
        await refreshReceipts(harness.standIn.service, [damaged, whole], new Map([[first, 1], [second, 1]]), new Set([first, second]))
        expect(wholeReads).not.toHaveBeenCalled()
        expect((await rememberedOf(damaged))?.receipt?.song).toMatchObject({id: first, version: 1})
        expect((await rememberedOf(whole))?.receipt?.song).toMatchObject({id: second, version: 1})
        // Still damaged: only what it remembers was written.
        await expect(songService.getSongById(damaged)).rejects.toBeInstanceOf(SongDamaged)
    })
})

// Review of the cuts, finding 9: a song the update skipped is in no list until the account brings
// it back, and by then the moment of an edit made to it while nobody was signed in would have been
// pruned, so that it no longer read as edited by the person.
describe('the record of the edits made while nobody was signed in, on a device whose update skipped a song', () => {
    const TWO_HOURS_AGO = Date.now() - 2 * 60 * 60 * 1000

    async function setSkipped(skipped: {key: IDBValidKey, position: number, unreadable?: boolean, id?: string}[]) {
        await library.move.moved()
        await library.db.call(async db => {
            const record = (await db.meta.get(MOVE_KEY)) as MoveRecord
            await db.meta.put({...record, skipped})
        })
    }

    afterEach(async () => {
        await setSkipped([])
    })

    it('is not pruned while the update skipped a song, nor when the update\'s record cannot be read, and is pruned once it skipped none', async () => {
        harness = await startHarness({signedIn: false})
        await songService.addSong({...buildComposedSong().serialize(), name: 'Here'})
        recordSignedOutEdit(TWO_HOURS_AGO, undefined)
        await setSkipped([{key: 7, position: 7, unreadable: false, id: 'a-skipped-song'}])

        await readOwnDownloads()
        expect([...signedOutEdits()], 'the skipped song\'s moment').toEqual([TWO_HOURS_AGO])

        await setSkipped([])
        const failure = vi.spyOn(library.move, 'record').mockRejectedValueOnce(new Error('the storage failed'))
        await readOwnDownloads()
        expect(failure).toHaveBeenCalled()
        expect([...signedOutEdits()]).toEqual([TWO_HOURS_AGO])

        await readOwnDownloads()
        expect([...signedOutEdits()]).toEqual([])
    })
})
