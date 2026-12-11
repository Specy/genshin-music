import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// Where what a song says of who it is by and who edited it (ADR 0027: the Library Receipt, the Last
// Editor, the record of the edits made while nobody was signed in) meets what only the storage of
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md has: a DAMAGED song, whose
// light part is stored and whose notes are gone, so that reading it whole rejects with SongDamaged;
// and a song the update of the storage LEFT BEHIND (the move's `skipped` list), which is in no list
// of the person's songs until they restore it from the Backup page. Both are read here by code that
// runs behind a listing, with no press, so neither may stop it nor say anything.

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
import {recordSignedOutEdit, signedOutEdits} from '../src/lib/core/Services/editorIdentity'
import {readSongLibrary} from '../src/lib/core/Songs/songLibrary'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {askUnedited, uneditedDownload} from '../src/lib/music/library/unedited.svelte'
import {readOwnDownloads} from '../src/lib/music/library/ownDownloads.svelte'
import {refreshReceipts} from '../src/lib/music/library/receiptRefresh'
import {encodeSongFile} from '../src/lib/sync/songFile'

const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
const HOUR = 60 * 60 * 1000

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

describe('the record of the edits made while nobody was signed in, with a song the update left behind', () => {
    /** A moment older than the hour a moment no song has is kept for. */
    const longAgo = () => Date.now() - 2 * HOUR

    it('keeps every moment while a song waits to be restored: it is in no list, and its edit is the person\'s own once it is back', async () => {
        const moment = longAgo()
        recordSignedOutEdit(moment, undefined)
        vi.spyOn(library.copy, 'skippedCount').mockResolvedValue(1)
        await readOwnDownloads()
        expect(signedOutEdits().has(moment)).toBe(true)
    })

    it('drops the moments no stored song has once none waits', async () => {
        const gone = longAgo()
        const held = gone + 1
        recordSignedOutEdit(gone, undefined)
        recordSignedOutEdit(held, undefined)
        await songService.addSong({...buildComposedSong().serialize(), name: 'Edited here', updatedAt: held})
        await readOwnDownloads()
        expect([...signedOutEdits()]).toEqual([held])
    })

    it('keeps them when the songs left behind cannot be counted', async () => {
        const moment = longAgo()
        recordSignedOutEdit(moment, undefined)
        vi.spyOn(library.copy, 'skippedCount').mockRejectedValue(new Error('the count was not read'))
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        await readOwnDownloads()
        expect(signedOutEdits().has(moment)).toBe(true)
    })
})
