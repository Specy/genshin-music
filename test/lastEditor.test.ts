// The Last Editor and the dates a song was created and last changed (ADR 0027): the one rule every
// save an editor makes applies (src/lib/music/lastEditor.ts), the fields through every path a song
// takes (src/lib/core/Songs/songHistory.ts), who a save names and who turned that off
// (src/lib/core/Services/editorIdentity.ts), and what an export and an import make of them.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {lastEditorCheck, readSong} from '@specy/song-format'
import {buildComposedSong, buildRecordedSong} from './builders'
import {ComposedSong, INSTRUMENTS, RecordedSong, VsrgSong, songService} from './imports'
import {fileService} from '$core/Services/FileService'
import {
    editorOf,
    editorsOff,
    keepSignedOutEdits,
    recordSignedOutEdit,
    rememberEditor,
    rememberedEditors,
    signedOutEdits,
    signsEdits,
    withoutEditorsOff,
} from '$core/Services/editorIdentity'
import {APP_NAME} from '$core/legacyConfig'
import {readOwnDownloads} from '$lib/music/library/ownDownloads.svelte'
import type {SerializedSong} from '$core/Songs/Song.svelte'
import {readLastEditor} from '$core/Songs/songHistory'
import {historyAfterSave, savedForm} from '$lib/music/lastEditor'
import {accountStore} from '$stores/AccountStore.svelte'
import {notesFingerprintOf} from '$lib/music/receipts'
import {songContentKey, songImportKey} from '$lib/sync/songFile'

const BOB = {id: 'profile_0123456789', handle: 'bob', name: 'Bob'}
const CAROL = {id: 'profile_9876543210'}
const A = `notes-v1:${'A'.repeat(43)}`
const B = `notes-v1:${'B'.repeat(43)}`
const THEN = 1_765_000_000_000
const NOW = 1_765_500_000_000

describe('the rule', () => {
    it('changes nothing when the notes are as they were last saved', () => {
        const held = {editedBy: {...BOB, notes: A}, createdAt: THEN, updatedAt: THEN}
        expect(historyAfterSave(held, A, A, CAROL, NOW)).toBe(held)
        expect(historyAfterSave({}, A, A, CAROL, NOW)).toEqual({})
    })
    it('names the person signed in, with the new fingerprint, and moves the date', () => {
        const held = {editedBy: {...BOB, notes: A}, createdAt: THEN, updatedAt: THEN}
        expect(historyAfterSave(held, A, B, CAROL, NOW)).toEqual({editedBy: {...CAROL, notes: B}, createdAt: THEN, updatedAt: NOW})
        expect(historyAfterSave({}, A, B, BOB, NOW)).toEqual({editedBy: {...BOB, notes: B}, updatedAt: NOW})
    })
    it('leaves the Last Editor as it is when nobody is signed in, and still moves the date', () => {
        const held = {editedBy: {...BOB, notes: A}, createdAt: THEN, updatedAt: THEN}
        expect(historyAfterSave(held, A, B, null, NOW)).toEqual({editedBy: {...BOB, notes: A}, createdAt: THEN, updatedAt: NOW})
        expect(historyAfterSave({}, A, B, null, NOW)).toEqual({updatedAt: NOW})
    })
    it('dates a song with nothing before, and names whoever made it', () => {
        expect(historyAfterSave({}, null, A, BOB, NOW)).toEqual({editedBy: {...BOB, notes: A}, createdAt: NOW, updatedAt: NOW})
        expect(historyAfterSave({}, null, A, null, NOW)).toEqual({createdAt: NOW, updatedAt: NOW})
    })
    it('never sets the day a song was created once it has notes from before, and never moves one it has', () => {
        expect(historyAfterSave({}, A, B, BOB, NOW).createdAt).toBeUndefined()
        expect(historyAfterSave({createdAt: THEN}, null, A, BOB, NOW).createdAt).toBe(THEN)
    })
})

describe('an editor save', () => {
    const added: string[] = []
    beforeEach(() => globalThis.localStorage?.clear())
    afterEach(async () => {
        vi.restoreAllMocks()
        for (const id of added.splice(0)) await songService.removeSong(id)
    })
    /** Bob is signed in, as the account store says it. */
    const signInBob = () => vi.spyOn(accountStore, 'state', 'get').mockReturnValue({kind: 'signed-in', profile: {id: BOB.id, displayName: 'Bob'}})
    const notesOf = async (song: SerializedSong) => {
        const notes = await notesFingerprintOf(song)
        if (notes === null) throw new Error('the song was not read')
        return notes
    }
    /** What a file of the saved form says its Last Editor is to its notes. */
    const editorCheck = async (saved: SerializedSong) => {
        const read = readSong(JSON.parse(JSON.stringify({...saved, id: null, folderId: null})))
        if (!read.ok) throw new Error(read.message)
        return lastEditorCheck(read.song)
    }
    const moveFirstNote = (song: RecordedSong) => {
        const [first] = song.notes
        if (first === undefined) throw new Error('the built song has no note')
        first.time += 37
    }

    it('dates a new song at its first save, in what is written and in the song, and names nobody while nobody is signed in', async () => {
        const song = buildComposedSong()
        const saved = await savedForm(song, NOW)
        expect(saved).toMatchObject({createdAt: NOW, updatedAt: NOW})
        expect(saved).not.toHaveProperty('editedBy')
        expect({createdAt: song.createdAt, updatedAt: song.updatedAt, editedBy: song.editedBy}).toEqual({createdAt: NOW, updatedAt: NOW, editedBy: undefined})
        expect(song.notesBefore).toBe(await notesOf(saved))
    })
    it('names the person signed in, with the fingerprint of the notes it writes', async () => {
        signInBob()
        rememberEditor({id: BOB.id, signsEdits: false, shownAs: {handle: 'bob', name: 'Bob'}})
        const song = buildRecordedSong()
        const saved = await savedForm(song, NOW)
        // Named on the device whatever the setting says: it governs what leaves the person.
        expect(saved.editedBy).toEqual({...BOB, notes: await notesOf(saved)})
        expect(song.editedBy).toEqual(saved.editedBy)
        expect(await editorCheck(saved)).toBe('current')
    })
    it('changes nothing at a save that changed no note, such as a rename', async () => {
        signInBob()
        const song = buildComposedSong()
        await savedForm(song, THEN)
        song.name = 'Another name'
        const saved = await savedForm(song, NOW)
        expect(saved).toMatchObject({name: 'Another name', createdAt: THEN, updatedAt: THEN})
        expect(song.updatedAt).toBe(THEN)
    })
    it('moves the date at a save that changed the notes, and keeps the day the song was created', async () => {
        const song = buildRecordedSong()
        await savedForm(song, THEN)
        moveFirstNote(song)
        const saved = await savedForm(song, NOW)
        expect(saved).toMatchObject({createdAt: THEN, updatedAt: NOW})
        expect(song.createdAt).toBe(THEN)
        expect(song.updatedAt).toBe(NOW)
    })
    it('leaves a Last Editor it cannot replace, whose fingerprint then no longer matches', async () => {
        const song = buildRecordedSong()
        const before = await notesOf(song.serialize() as SerializedSong)
        song.editedBy = {...BOB, notes: before}
        song.notesBefore = before
        moveFirstNote(song)
        const saved = await savedForm(song, NOW)
        expect(saved.editedBy).toEqual({...BOB, notes: before})
        expect(await editorCheck(saved)).toBe('changed-since')
    })
    it('says of the notes it writes, not of an edit made while it read them: that one is the next save\'s', async () => {
        signInBob()
        const song = buildRecordedSong()
        const saving = savedForm(song, THEN)
        // Edited while the save is under way: after it took what it writes, before it knows the fingerprint.
        moveFirstNote(song)
        const saved = await saving
        expect(await editorCheck(saved)).toBe('current')
        expect(saved.editedBy?.notes).toBe(await notesOf(saved))
        expect(saved.editedBy?.notes).not.toBe(await notesOf(song.serialize() as SerializedSong))
        // The song knows its notes as they were written, so its next save sees the edit.
        expect(song.notesBefore).toBe(saved.editedBy?.notes)
        const next = await savedForm(song, NOW)
        expect(next.updatedAt).toBe(NOW)
        expect(await editorCheck(next)).toBe('current')
    })
    it('compares a song read from a stored one with what it was read from, whatever became of the stored song: no note changed, nothing is said', async () => {
        signInBob()
        // Its stored song is gone (taken off at a sign-out, or deleted in another tab) and it has no dates.
        const opened = ComposedSong.deserialize({...buildComposedSong().serialize(), id: 'a-song-no-longer-stored'})
        opened.name = 'Renamed'
        const saved = await savedForm(opened, NOW)
        expect(saved).not.toHaveProperty('editedBy')
        expect(saved).not.toHaveProperty('createdAt')
        expect(saved).not.toHaveProperty('updatedAt')
        // A note changed: it is dated and named, and still has no day it was created.
        opened.columns[5] = opened.columns[0].clone()
        const edited = await savedForm(opened, NOW)
        expect(edited).toMatchObject({updatedAt: NOW, editedBy: {id: BOB.id}})
        expect(edited).not.toHaveProperty('createdAt')
    })
    it('compares it with what was opened, not with what another tab stored since', async () => {
        const stored = buildRecordedSong()
        const id = await songService.addSong({...stored.serialize(), createdAt: THEN, updatedAt: THEN})
        added.push(id)
        const opened = RecordedSong.deserialize({...stored.serialize(), id, createdAt: THEN, updatedAt: THEN})
        // Another tab changes the stored song's notes; this editor changed none.
        const other = buildRecordedSong()
        moveFirstNote(other)
        await songService.updateSong(id, {...other.serialize(), id})
        const saved = await savedForm(opened, NOW)
        expect(saved).toMatchObject({createdAt: THEN, updatedAt: THEN})
    })
    it('decides for a conversion at its first save, against the song it was made of, and never invents the day it was created', async () => {
        const source = RecordedSong.deserialize({...buildRecordedSong().serialize(), id: 'a-recorded-song-0001'})
        const composed = source.toComposedSong(4)
        const saved = await savedForm(composed, NOW)
        expect(saved).not.toHaveProperty('createdAt')
        const changed = (await notesOf(saved)) !== (await notesOf(source.serialize() as SerializedSong))
        expect(saved.updatedAt).toBe(changed ? NOW : undefined)
        expect(composed.notesBefore).toBe(await notesOf(saved))
    })
    it('gives a song made again over a stored one that song\'s history, and none of it once it is a song of its own', async () => {
        const first = buildRecordedSong()
        const id = await songService.addSong({...first.serialize(), editedBy: {...CAROL, notes: A}, createdAt: THEN, updatedAt: THEN})
        added.push(id)
        // Made again, as the chart generator rolls a chart again over the one it made.
        const again = buildRecordedSong()
        moveFirstNote(again)
        again.id = id
        const saved = await savedForm(again, NOW)
        expect(saved).toMatchObject({createdAt: THEN, updatedAt: NOW, editedBy: {...CAROL, notes: A}})
        // Not written over it after all: it is a new song, which starts its own history.
        again.id = null
        again.editedBy = undefined
        again.createdAt = undefined
        again.updatedAt = undefined
        again.notesBefore = undefined
        const own = await savedForm(again, NOW + 1)
        expect(own).toMatchObject({createdAt: NOW + 1, updatedAt: NOW + 1})
        expect(own).not.toHaveProperty('editedBy')
    })
})

describe('the fields through the paths a song takes', () => {
    const history = {editedBy: {...BOB, notes: A}, createdAt: THEN, updatedAt: NOW}
    const charts = () => {
        const chart = new VsrgSong('History chart')
        chart.addTrack(INSTRUMENTS[0])
        chart.createHitObjectInTrack(0, 500, 0)
        return chart
    }
    it.each([
        ['composed', buildComposedSong],
        ['recorded', buildRecordedSong],
        ['vsrg', charts],
    ] as const)('are written, read back and cloned: %s', (_, make) => {
        const song = make()
        Object.assign(song, history)
        const file = JSON.parse(JSON.stringify(song.serialize()))
        expect(file).toMatchObject(history)
        expect(readSong({...file, id: null})).toMatchObject({ok: true})
        const clone = song.clone()
        expect({editedBy: clone.editedBy, createdAt: clone.createdAt, updatedAt: clone.updatedAt}).toEqual(history)
        expect(clone.editedBy).not.toBe(song.editedBy)
    })
    it('are left out of a file when the song says nothing of them', () => {
        const file = buildComposedSong().serialize()
        expect(file).not.toHaveProperty('editedBy')
        expect(file).not.toHaveProperty('createdAt')
        expect(file).not.toHaveProperty('updatedAt')
    })
    it('are carried to a conversion, whose notes before are its source', () => {
        const song = buildComposedSong()
        Object.assign(song, history)
        song.notesBefore = A
        const recorded = song.toRecordedSong()
        expect({editedBy: recorded.editedBy, createdAt: recorded.createdAt, updatedAt: recorded.updatedAt}).toEqual(history)
        expect(recorded.notesBefore).toBe(A)
        const unsaved = buildComposedSong()
        expect(typeof unsaved.toRecordedSong().notesBefore).toBe('object')
    })
    it('a Last Editor that is not well formed is dropped, and a handle or a name on its own is', () => {
        expect(readLastEditor({id: BOB.id, notes: A, handle: 'bob the builder', name: 'a\u0000b'})).toEqual({id: BOB.id, notes: A})
        expect(readLastEditor({id: 'short', notes: A})).toBeUndefined()
        expect(readLastEditor({id: BOB.id, notes: 'notes-v2:x'})).toBeUndefined()
        expect(readLastEditor('Bob')).toBeUndefined()
    })
})

describe('who a save names, and who turned that off', () => {
    beforeEach(() => globalThis.localStorage?.clear())
    it('is the ID alone until the service said how the person is shown', () => {
        expect(editorOf(BOB.id)).toEqual({id: BOB.id})
        expect(signsEdits(BOB.id)).toBe(true)
    })
    it('is the handle and name the public shows, as last read on this device', () => {
        rememberEditor({id: BOB.id, signsEdits: true, shownAs: {handle: 'bob', name: 'Bob'}})
        expect(editorOf(BOB.id)).toEqual(BOB)
        rememberEditor({id: BOB.id, signsEdits: true, shownAs: {handle: 'user_1234', name: null}})
        expect(editorOf(BOB.id)).toEqual({id: BOB.id, handle: 'user_1234'})
        rememberEditor({id: BOB.id, signsEdits: true, shownAs: null})
        expect(editorOf(BOB.id)).toEqual({id: BOB.id})
    })
    it('keeps who turned the Last Editor off, each person apart', () => {
        rememberEditor({id: BOB.id, signsEdits: false, shownAs: {handle: 'bob', name: 'Bob'}})
        rememberEditor({id: CAROL.id, signsEdits: true, shownAs: null})
        expect([...editorsOff()]).toEqual([BOB.id])
        expect(signsEdits(BOB.id)).toBe(false)
        expect(signsEdits(CAROL.id)).toBe(true)
        // the person is still named on the device: the setting governs what leaves it
        expect(editorOf(BOB.id)).toEqual(BOB)
    })
    it('a file for another person names nobody who turned it off, and keeps anyone else', async () => {
        rememberEditor({id: BOB.id, signsEdits: false, shownAs: {handle: 'bob', name: 'Bob'}})
        const song = buildComposedSong()
        song.editedBy = {...BOB, notes: A}
        const [file] = await fileService.prepareSongDownload(song.serialize())
        expect(file).not.toHaveProperty('editedBy')
        expect(song.editedBy).toEqual({...BOB, notes: A})
        song.editedBy = {...CAROL, notes: A}
        const [other] = await fileService.prepareSongDownload(song.serialize())
        expect(other?.editedBy).toEqual({...CAROL, notes: A})
        expect(withoutEditorsOff({editedBy: {...BOB, notes: A}}, new Set())).toHaveProperty('editedBy')
    })
})

describe('the edits this device made while nobody was signed in', () => {
    const added: string[] = []
    beforeEach(() => globalThis.localStorage?.clear())
    afterEach(async () => {
        vi.restoreAllMocks()
        for (const id of added.splice(0)) await songService.removeSong(id)
        globalThis.localStorage?.clear()
    })
    const signInBob = () => vi.spyOn(accountStore, 'state', 'get').mockReturnValue({kind: 'signed-in', profile: {id: BOB.id, displayName: 'Bob'}})

    it('remember the moment of each save that changed the notes, and only of those', async () => {
        const song = buildRecordedSong()
        await savedForm(song, THEN)
        expect([...signedOutEdits()]).toEqual([THEN])
        // A rename changes no note: nothing is recorded, and the moment before stays.
        song.name = 'Another name'
        await savedForm(song, NOW)
        expect([...signedOutEdits()]).toEqual([THEN])
    })
    it('hold one moment for each song: a later save drops the song\'s moment before', async () => {
        const song = buildRecordedSong()
        const other = buildComposedSong()
        await savedForm(song, THEN)
        await savedForm(other, THEN + 1)
        const [first] = song.notes
        if (first === undefined) throw new Error('the built song has no note')
        first.time += 37
        await savedForm(song, NOW)
        expect([...signedOutEdits()].sort()).toEqual([THEN + 1, NOW])
    })
    it('record nothing of a save made while signed in', async () => {
        signInBob()
        await savedForm(buildRecordedSong(), NOW)
        expect(signedOutEdits().size).toBe(0)
    })
    it('are pruned, as the Songs panel reads the songs, of every moment no stored song has', async () => {
        const kept = buildComposedSong()
        const saved = await savedForm(kept, NOW)
        added.push(await songService.addSong(saved))
        recordSignedOutEdit(THEN, undefined)
        expect([...signedOutEdits()].sort()).toEqual([THEN, NOW])
        await readOwnDownloads()
        expect([...signedOutEdits()]).toEqual([NOW])
        keepSignedOutEdits(new Set())
        expect(signedOutEdits().size).toBe(0)
    })
    it('keep a moment recorded within the hour that no stored song has yet: its save may still wait its turn', () => {
        const now = Date.now()
        recordSignedOutEdit(now - 1000, undefined)
        recordSignedOutEdit(now - 2 * 60 * 60 * 1000, undefined)
        keepSignedOutEdits(new Set(), now)
        expect([...signedOutEdits()]).toEqual([now - 1000])
    })
    it('are read as nothing from what is not a record, and a record that cannot be written throws nothing', () => {
        localStorage.setItem(`${APP_NAME}_Signed_Out_Edits`, '{not json')
        expect(signedOutEdits().size).toBe(0)
        localStorage.setItem(`${APP_NAME}_Signed_Out_Edits`, JSON.stringify([NOW, 'then', -1, 1.5]))
        expect([...signedOutEdits()]).toEqual([NOW])
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
        expect(() => recordSignedOutEdit(THEN, NOW)).not.toThrow()
    })
    it('are never part of a song', async () => {
        const saved = await savedForm(buildComposedSong(), NOW)
        expect(JSON.stringify(saved)).not.toContain('Signed_Out')
        expect(Object.keys(saved)).not.toContain('signedOutEdits')
    })
})

describe('the profiles this device remembers having signed in', () => {
    beforeEach(() => globalThis.localStorage?.clear())
    it('are each one whose profile it read', () => {
        expect(rememberedEditors().size).toBe(0)
        rememberEditor({id: BOB.id, signsEdits: true, shownAs: null})
        rememberEditor({id: CAROL.id, signsEdits: false, shownAs: null})
        expect([...rememberedEditors()].sort()).toEqual([BOB.id, CAROL.id].sort())
    })
})

describe('an import matching a song already here', () => {
    it('takes a song for the same whoever it names and whenever it says it was made', () => {
        const song = buildComposedSong().serialize() as SerializedSong
        const told = {...song, editedBy: {...BOB, notes: A}, createdAt: THEN, updatedAt: NOW}
        expect(songImportKey(told)).toBe(songImportKey(song))
        expect(songContentKey(told)).not.toBe(songContentKey(song))
    })
})
