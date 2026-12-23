// Library Receipts end to end against the music App Service's stand-in (ADR 0027): what a
// publishing, a song's file and a read of receipts hand out, who a receipt names, what the library
// keeps of each version, the Last Editor setting, and the refresh that keeps the receipts in the
// person's songs true to the library (src/lib/music/library/receiptRefresh.ts).
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {checkLibraryReceipt, notesFingerprint, readSong, type SongFile} from '@specy/song-format'
import {musicAppStandIn, STAND_IN_RECEIPT_KEY_ID} from '../src/lib/music/standIn'
import type {PublishInput} from '../src/lib/music/contract'
import {RECEIPTS_MAX, type Game} from '../src/lib/music/contract'
import {trustedReceiptKeys} from '../src/lib/music/receipts'
import {forgetReceiptAsks, refreshReceipts, RECEIPT_ASKED_AGAIN_MS, RECEIPT_KEPT_MS, UNTRUSTED_RECEIPT_KEPT_MS} from '../src/lib/music/library/receiptRefresh'
import {syncHooks} from '../src/lib/sync/hooks'
import * as versionChoice from '../src/lib/music/versions.svelte'
import {gunzipSync} from 'fflate'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {INSTRUMENTS, INSTRUMENTS_DATA, RecordedNote, RecordedSong, songService} from './imports'
import {nominalToNumber} from '$core/Songs/noteIds'
import type {SerializedRecordedSong} from '$core/Songs/RecordedSong'
import {readLibraryReceipt, readSongLibrary, type LibraryReceipt} from '$core/Songs/songLibrary'
import {game as currentGame} from '$game'
import {RIGHTS} from './rights'

const GAME: Game = currentGame.id === 'sky' ? 'sky' : 'genshin'
const ANA = {id: 'profile-ana-00000001', displayName: 'Ana Lima'}
const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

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
const tune = (seed: number) => new File([encodeSongFile(tuneSong(seed))], 'song.json.gz')

function fileSong(song: SerializedRecordedSong): SongFile {
    const read = readSong(JSON.parse(JSON.stringify({...song, id: null, folderId: null})))
    if (!read.ok) throw new Error(read.message)
    return read.song
}

function world() {
    let now = Date.UTC(2026, 11, 1, 12)
    const standIn = musicAppStandIn({clock: {now: () => now}, game: GAME})
    const {service} = standIn
    // The public sees a person's account name only once the service has checked it, which the real
    // one does on its own after a sign-in: here the check passes as soon as the person signs in.
    async function publish(by: typeof ANA, seed: number, text: Partial<PublishInput> = {}) {
        standIn.signInAs(by)
        standIn.checkAccountName(by.id, true)
        const answer = await service.library.publish({rights: RIGHTS, file: tune(seed), title: `Song ${seed}`, categories: [], ...text})
        if (!answer.ok) throw new Error(answer.error.code)
        return answer.value
    }
    async function receiptsOf(...songs: {id: string, version: number}[]): Promise<LibraryReceipt[]> {
        const answer = await service.public.songs.receipts({songs})
        if (!answer.ok) throw new Error(answer.error.code)
        return answer.value.receipts.flatMap(receipt => readLibraryReceipt(receipt) ?? [])
    }
    return {standIn, service, publish, receiptsOf, now: () => now, later: (ms: number) => { now += ms }}
}

/** A receipt as the service answers one, read as the App keeps it: none is a fault of the test. */
function read(receipt: unknown): LibraryReceipt {
    const kept = readLibraryReceipt(receipt)
    if (kept === undefined) throw new Error('the service answered no receipt the format accepts')
    return kept
}

describe('a publishing', () => {
    it('answers a receipt of the song as it was sent, which checks with no network', async () => {
        const w = world()
        const {song, receipt} = await w.publish(ANA, 1)
        const mine = read(receipt)
        expect(mine.song).toEqual({id: song.id, version: 1, title: 'Song 1'})
        expect(mine.author).toMatchObject({id: ANA.id, name: 'Ana Lima'})
        expect(mine.remixOf).toBeNull()
        expect(mine.key).toBe(STAND_IN_RECEIPT_KEY_ID)
        expect(mine.signedAt).toBe(w.now())
        expect(mine.notes).toBe(await notesFingerprint(fileSong(tuneSong(1))))
        const keys = await trustedReceiptKeys()
        expect(await checkLibraryReceipt(mine, fileSong(tuneSong(1)), keys)).toBe('verified')
        expect(await checkLibraryReceipt(mine, fileSong(tuneSong(2)), keys)).toBe('edited')
        expect(await checkLibraryReceipt({...mine, author: {...mine.author, name: 'Mallory'}}, fileSong(tuneSong(1)), keys)).toBe('forged')
    })

    it('again with a file makes a version with a receipt of its own, and the one before can still be had', async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        w.later(60_000)
        const again = await w.service.library.publishAgain({rights: RIGHTS, id: song.id, file: tune(2), title: 'Song 1', categories: []})
        if (!again.ok) throw new Error(again.error.code)
        const second = read(again.value.receipt)
        expect(second.song.version).toBe(2)
        expect(second.notes).toBe(await notesFingerprint(fileSong(tuneSong(2))))
        expect(second.updatedAt).toBe(w.now())
        expect(second.publishedAt).toBe(w.now() - 60_000)
        const [first] = await w.receiptsOf({id: song.id, version: 1})
        expect(first?.song.version).toBe(1)
        expect(first?.notes).toBe(await notesFingerprint(fileSong(tuneSong(1))))
        expect(first?.updatedAt).toBe(w.now() - 60_000)
    })

    it('again with the text alone answers a receipt of the same version, with the new title', async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        const again = await w.service.library.publishAgain({rights: RIGHTS, id: song.id, title: 'A better title', categories: []})
        if (!again.ok) throw new Error(again.error.code)
        expect(read(again.value.receipt).song).toEqual({id: song.id, version: 1, title: 'A better title'})
    })

    it('refuses a file that names a Last Editor, as one that remembers the Song Library', async () => {
        const w = world()
        w.standIn.signInAs(ANA)
        const named = {...tuneSong(1), editedBy: {id: ANA.id, notes: await notesFingerprint(fileSong(tuneSong(1)))}}
        const answer = await w.service.library.publish({rights: RIGHTS, file: new File([encodeSongFile(named)], 'song.json.gz'), title: 'Named', categories: []})
        expect(answer).toMatchObject({ok: false, error: {code: 'FILE_REMEMBERS_LIBRARY'}})
    })
})

describe('who a receipt names', () => {
    it('is the author as the library shows them when it is handed out: the generated handle and no name once the owner hid the profile', async () => {
        const w = world()
        const {song, receipt} = await w.publish(ANA, 1)
        expect(read(receipt).author.name).toBe('Ana Lima')
        w.standIn.hideProfile(ANA.id, 'offensive')
        const [after] = await w.receiptsOf({id: song.id, version: 1})
        expect(after?.author.name).toBeNull()
        expect(after?.author.id).toBe(ANA.id)
    })

    it('is the original of a Remix while it is shown, and nobody once it is taken down', async () => {
        const w = world()
        const original = await w.publish(ANA, 1)
        const remix = await w.publish(BEN, 2, {remixOf: original.song.id})
        expect(read(remix.receipt).remixOf).toMatchObject({id: original.song.id, title: 'Song 1', author: {id: ANA.id}})
        w.standIn.signInAs(ANA)
        expect((await w.service.library.takeDown({id: original.song.id})).ok).toBe(true)
        const [after] = await w.receiptsOf({id: remix.song.id, version: 1})
        expect(after?.remixOf).toBeNull()
        expect(JSON.stringify(after)).not.toContain(ANA.id)
    })
})

describe('where a receipt is handed out', () => {
    it("with a song's file", async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        const pass = await w.service.library.readerPass({})
        const answer = await w.service.public.songs.file({id: song.id, version: 1, ...(pass.ok && {pass: pass.value.pass})})
        if (!answer.ok) throw new Error(answer.error.code)
        expect(read(answer.value.receipt).song).toEqual({id: song.id, version: 1, title: 'Song 1'})
    })

    it('for each version asked about whose song is shown and that the library keeps, and nothing for the rest', async () => {
        const w = world()
        const shown = await w.publish(ANA, 1)
        const hidden = await w.publish(ANA, 2)
        w.standIn.hideSong(hidden.song.id, 'broken')
        const got = await w.receiptsOf(
            {id: shown.song.id, version: 1},
            {id: shown.song.id, version: 1},
            {id: shown.song.id, version: 7},
            {id: hidden.song.id, version: 1},
            {id: 'no-such-song-0000001', version: 1},
        )
        expect(got.map(receipt => receipt.song)).toEqual([{id: shown.song.id, version: 1, title: 'Song 1'}])
        w.standIn.restoreSong(hidden.song.id, 'mistake')
        expect(await w.receiptsOf({id: hidden.song.id, version: 1})).toHaveLength(1)
    })

    it('for no more versions at once than the Contract allows, and at least one', async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        const many = Array.from({length: RECEIPTS_MAX + 1}, (_, at) => ({id: song.id, version: at + 1}))
        expect(await w.service.public.songs.receipts({songs: many})).toMatchObject({ok: false})
        expect(await w.service.public.songs.receipts({songs: []})).toMatchObject({ok: false})
        expect(await w.service.public.songs.receipts({songs: many.slice(0, RECEIPTS_MAX)})).toMatchObject({ok: true})
    })
})

describe('the Last Editor setting', () => {
    it('is on to begin with, is changed alone, and never makes the profile public', async () => {
        const w = world()
        w.standIn.signInAs(ANA)
        const before = await w.service.profile.get()
        expect(before).toMatchObject({ok: true, value: {signsEdits: true, shownAs: null, public: false}})
        const off = await w.service.profile.setSignsEdits({signsEdits: false})
        expect(off).toMatchObject({ok: true, value: {signsEdits: false, shownAs: null, public: false, handle: null}})
        expect(await w.service.profile.get()).toMatchObject({ok: true, value: {signsEdits: false, public: false}})
    })

    it('comes with how the public sees the person, once their profile is public', async () => {
        const w = world()
        await w.publish(ANA, 1)
        const own = await w.service.profile.get()
        if (!own.ok) throw new Error(own.error.code)
        expect(own.value.shownAs).toEqual({handle: own.value.handle, name: 'Ana Lima'})
        w.standIn.hideProfile(ANA.id, 'offensive')
        const hidden = await w.service.profile.get()
        if (!hidden.ok) throw new Error(hidden.error.code)
        expect(hidden.value.shownAs?.name).toBeNull()
    })
})

describe('what a Share Link serves', () => {
    it('names the sharer as the Last Editor only while they have it on, and anyone else always', async () => {
        const w = world()
        w.standIn.signInAs(ANA)
        const notes = await notesFingerprint(fileSong(tuneSong(1)))
        const shared = async (songId: string, editor: string) => {
            const file = new File([encodeSongFile({...tuneSong(1), editedBy: {id: editor, notes}})], 'song.json.gz')
            const put = await w.service.songs.put({id: songId, startedFrom: 0, file})
            if (!put.ok) throw new Error(put.error.code)
            const made = await w.service.shares.create({songId})
            if (!made.ok) throw new Error(made.error.code)
            return made.value.id
        }
        const served = async (id: string): Promise<Record<string, unknown>> => {
            const answer = await w.service.public.shares.file({id, version: 1})
            if (!answer.ok) throw new Error(answer.error.code)
            const read: unknown = JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(await answer.value.file.arrayBuffer()))))
            return (Array.isArray(read) ? read[0] : read) as Record<string, unknown>
        }
        const own = await shared('s1', ANA.id)
        const others = await shared('s2', BEN.id)
        expect((await served(own)).editedBy).toEqual({id: ANA.id, notes})
        expect((await w.service.profile.setSignsEdits({signsEdits: false})).ok).toBe(true)
        // Read by anyone, signed in or not.
        w.standIn.endSignIn()
        expect(await served(own)).not.toHaveProperty('editedBy')
        expect((await served(own)).name).toBe('Tune 1')
        expect((await served(others)).editedBy).toEqual({id: BEN.id, notes})
        w.standIn.signInAs(ANA)
        expect((await w.service.profile.setSignsEdits({signsEdits: true})).ok).toBe(true)
        expect((await served(own)).editedBy).toEqual({id: ANA.id, notes})
    })
})

describe("keeping a song's receipts true to the library", () => {
    const added: string[] = []
    afterEach(async () => {
        for (const id of added.splice(0)) await songService.removeSong(id)
        forgetReceiptAsks()
        vi.restoreAllMocks()
    })
    async function ownSong(library: unknown, seed = 1): Promise<string> {
        const id = await songService.addSong({...tuneSong(seed), name: 'Mine', library} as SerializedRecordedSong)
        added.push(id)
        return id
    }
    /** The calls for receipts the service heard, each as the versions it was asked about. */
    const receiptCalls = (w: ReturnType<typeof world>) => {
        const calls: string[][] = []
        const real = w.service.public.songs.receipts
        w.service.public.songs.receipts = async input => {
            calls.push(input.songs.map(song => `${song.id}:${song.version}`))
            return real(input)
        }
        return calls
    }
    const libraryOf = async (id: string) => readSongLibrary((await songService.getSongById(id))?.library)
    const versions = async (w: ReturnType<typeof world>, ...ids: string[]) => {
        const answer = await w.service.public.songs.versions({ids})
        if (!answer.ok) throw new Error(answer.error.code)
        return new Map(answer.value.songs.map(song => [song.id, song.version]))
    }

    it('a Download with no receipt gets one, a song gone loses it and keeps what it names, and gets it back when the song is shown again', async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        const id = await ownSong({downloadedFrom: {id: song.id, version: 1}})
        await refreshReceipts(w.service, [id], await versions(w, song.id), new Set([song.id]), w.now())
        expect((await libraryOf(id))?.receipt?.song).toEqual({id: song.id, version: 1, title: 'Song 1'})

        w.standIn.hideSong(song.id, 'broken')
        await refreshReceipts(w.service, [id], await versions(w, song.id), new Set([song.id]), w.now())
        expect(await libraryOf(id)).toEqual({downloadedFrom: {id: song.id, version: 1}})

        w.standIn.restoreSong(song.id, 'mistake')
        await refreshReceipts(w.service, [id], await versions(w, song.id), new Set([song.id]), w.now())
        expect((await libraryOf(id))?.receipt?.author.id).toBe(ANA.id)
    })

    it('changes nothing of a song whose Published Song was not answered about', async () => {
        const w = world()
        const {song, receipt} = await w.publish(ANA, 1)
        const id = await ownSong({receipt: read(receipt)})
        w.standIn.hideSong(song.id, 'broken')
        await refreshReceipts(w.service, [id], new Map(), new Set(), w.now())
        expect((await libraryOf(id))?.receipt).toEqual(read(receipt))
    })

    it('a song published with no receipt gets the one of the version shown now', async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        const id = await ownSong({publishedAs: {id: song.id}})
        await refreshReceipts(w.service, [id], await versions(w, song.id), new Set([song.id]), w.now())
        expect((await libraryOf(id))?.publishedAs?.receipt?.song).toEqual({id: song.id, version: 1, title: 'Song 1'})
    })

    it('a receipt kept long is taken again, with the name the library shows now, and a recent one is left', async () => {
        const w = world()
        const {song, receipt} = await w.publish(ANA, 1)
        const id = await ownSong({receipt: read(receipt)})
        w.standIn.hideProfile(ANA.id, 'offensive')
        await refreshReceipts(w.service, [id], await versions(w, song.id), new Set([song.id]), w.now() + 60_000)
        expect((await libraryOf(id))?.receipt?.author.name).toBe('Ana Lima')
        w.later(RECEIPT_KEPT_MS + 1)
        await refreshReceipts(w.service, [id], await versions(w, song.id), new Set([song.id]), w.now())
        const after = (await libraryOf(id))?.receipt
        expect(after?.author.name).toBeNull()
        expect(after?.signedAt).toBe(w.now())
    })

    it("a receipt goes only to the song that asked for it: a song published as one version keeps that version's, whatever another song of the person asked for", async () => {
        const w = world()
        const {song, receipt} = await w.publish(ANA, 1)
        const first = read(receipt)
        w.later(60_000)
        const again = await w.service.library.publishAgain({rights: RIGHTS, id: song.id, file: tune(2), title: 'Song 1', categories: []})
        if (!again.ok) throw new Error(again.error.code)
        // The song published as version 1, whose notes are that version's, and a Download of version 2.
        const mine = await ownSong({publishedAs: {id: song.id, receipt: first}}, 1)
        const download = await ownSong({downloadedFrom: {id: song.id, version: 2}}, 2)
        w.later(RECEIPT_KEPT_MS + 1)
        await refreshReceipts(w.service, [mine, download], await versions(w, song.id), new Set([song.id]), w.now())
        expect((await libraryOf(download))?.receipt?.song.version).toBe(2)
        const own = (await libraryOf(mine))?.publishedAs?.receipt
        expect(own?.song.version).toBe(1)
        expect(own?.notes).toBe(first.notes)
        // Taken again all the same: it was kept its whole time.
        expect(own?.signedAt).toBe(w.now())
    })

    it('a song published with no receipt takes the version shown now, though another of the person\'s songs asked for an older one', async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        w.later(60_000)
        const again = await w.service.library.publishAgain({rights: RIGHTS, id: song.id, file: tune(2), title: 'Song 1', categories: []})
        if (!again.ok) throw new Error(again.error.code)
        const old = await ownSong({downloadedFrom: {id: song.id, version: 1}}, 1)
        const mine = await ownSong({publishedAs: {id: song.id}}, 2)
        await refreshReceipts(w.service, [old, mine], await versions(w, song.id), new Set([song.id]), w.now())
        expect((await libraryOf(old))?.receipt?.song.version).toBe(1)
        expect((await libraryOf(mine))?.publishedAs?.receipt?.song.version).toBe(2)
    })

    it('never asks the person to pick a version: a song changed on another device is left as it is', async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        const id = await ownSong({downloadedFrom: {id: song.id, version: 1}})
        // As sync answers for a song that waits for the person to pick one of its versions.
        vi.spyOn(syncHooks, 'remembering').mockResolvedValue(false)
        const choice = vi.spyOn(versionChoice, 'chooseVersion').mockResolvedValue('closed')
        await refreshReceipts(w.service, [id], await versions(w, song.id), new Set([song.id]), w.now())
        expect(choice).not.toHaveBeenCalled()
        expect(await libraryOf(id)).toEqual({downloadedFrom: {id: song.id, version: 1}})
        // Nor a gone song's receipt taken out by asking.
        vi.restoreAllMocks()
        const kept = await ownSong({receipt: read((await w.publish(ANA, 3)).receipt)}, 3)
        const gone = (await libraryOf(kept))?.receipt?.song.id ?? ''
        w.standIn.hideSong(gone, 'broken')
        vi.spyOn(syncHooks, 'remembering').mockResolvedValue(false)
        const asked = vi.spyOn(versionChoice, 'chooseVersion').mockResolvedValue('closed')
        await refreshReceipts(w.service, [kept], await versions(w, gone), new Set([gone]), w.now())
        expect(asked).not.toHaveBeenCalled()
        expect((await libraryOf(kept))?.receipt?.song.id).toBe(gone)
    })

    it('a version the library keeps nothing of is asked about once, and again only after a while', async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        // A Download of a version from before the library kept each one: nothing comes back for it.
        const id = await ownSong({downloadedFrom: {id: song.id, version: 1}})
        const shown = new Map([[song.id, 5]])
        const calls = receiptCalls(w)
        const real = w.service.public.songs.receipts
        w.service.public.songs.receipts = async input => {
            const answer = await real(input)
            return answer.ok ? {ok: true, value: {receipts: []}} : answer
        }
        await refreshReceipts(w.service, [id], shown, new Set([song.id]), w.now())
        await refreshReceipts(w.service, [id], shown, new Set([song.id]), w.now() + 60_000)
        expect(calls).toEqual([[`${song.id}:1`]])
        await refreshReceipts(w.service, [id], shown, new Set([song.id]), w.now() + RECEIPT_ASKED_AGAIN_MS)
        expect(calls).toHaveLength(2)
        expect(await libraryOf(id)).toEqual({downloadedFrom: {id: song.id, version: 1}})
    })

    it('a call that brought no answer is made again the next time', async () => {
        const w = world()
        const {song} = await w.publish(ANA, 1)
        const id = await ownSong({downloadedFrom: {id: song.id, version: 1}})
        const shown = await versions(w, song.id)
        w.standIn.setOffline(true)
        await refreshReceipts(w.service, [id], shown, new Set([song.id]), w.now())
        expect(await libraryOf(id)).toEqual({downloadedFrom: {id: song.id, version: 1}})
        w.standIn.setOffline(false)
        await refreshReceipts(w.service, [id], shown, new Set([song.id]), w.now())
        expect((await libraryOf(id))?.receipt?.song.version).toBe(1)
    })

    it('a receipt under a key this build does not trust is asked for again after a day, and the song is not written while the new one says the same', async () => {
        const w = world()
        const {song, receipt} = await w.publish(ANA, 1)
        // Signed with a key no build knows: the stand-in's own, under another name.
        const unknown = {...read(receipt), key: 'unknown-9'}
        const id = await ownSong({receipt: unknown})
        const calls = receiptCalls(w)
        const real = w.service.public.songs.receipts
        w.service.public.songs.receipts = async input => {
            const answer = await real(input)
            return answer.ok ? {ok: true, value: {receipts: answer.value.receipts.map(one => ({...one, key: 'unknown-9'}))}} : answer
        }
        const shown = await versions(w, song.id)
        await refreshReceipts(w.service, [id], shown, new Set([song.id]), w.now() + 60_000)
        expect(calls).toEqual([])
        w.later(UNTRUSTED_RECEIPT_KEPT_MS + 1)
        const written = vi.spyOn(songService, 'setSongLibrary')
        await refreshReceipts(w.service, [id], shown, new Set([song.id]), w.now())
        expect(calls).toEqual([[`${song.id}:1`]])
        expect(written).not.toHaveBeenCalled()
        expect((await libraryOf(id))?.receipt).toEqual(unknown)
        // And not asked for again at the next listing.
        await refreshReceipts(w.service, [id], shown, new Set([song.id]), w.now() + 1000)
        expect(calls).toHaveLength(1)
        // Once the author is shown otherwise, what comes back says something else, and is written.
        forgetReceiptAsks()
        w.standIn.hideProfile(ANA.id, 'offensive')
        await refreshReceipts(w.service, [id], shown, new Set([song.id]), w.now() + 2000)
        expect((await libraryOf(id))?.receipt?.author.name).toBeNull()
    })
})
