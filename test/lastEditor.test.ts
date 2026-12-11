// The Last Editor and the dates a song was created and last changed (ADR 0027): the one rule every
// save an editor makes applies (src/lib/music/lastEditor.ts), the fields through every path a song
// takes (src/lib/core/Songs/songHistory.ts), who a save names and who turned that off
// (src/lib/core/Services/editorIdentity.ts), and what an export and an import make of them.
import {beforeEach, describe, expect, it} from 'vite-plus/test'
import {lastEditorCheck, readSong} from '@specy/song-format'
import {buildComposedSong, buildRecordedSong} from './builders'
import {INSTRUMENTS, VsrgSong} from './imports'
import {fileService} from '$core/Services/FileService'
import {editorOf, editorsOff, rememberEditor, signsEdits, withoutEditorsOff} from '$core/Services/editorIdentity'
import type {SerializedSong} from '$core/Songs/Song.svelte'
import {readLastEditor} from '$core/Songs/songHistory'
import {historyAfterSave, stampEdit} from '$lib/music/lastEditor'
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
    it('dates a new song at its first save, and names nobody while nobody is signed in', async () => {
        const song = buildComposedSong()
        song.id = null
        await stampEdit(song, NOW)
        expect(song.createdAt).toBe(NOW)
        expect(song.updatedAt).toBe(NOW)
        expect(song.editedBy).toBeUndefined()
        expect(song.notesBefore).toBe(await notesFingerprintOf(song.serialize() as SerializedSong))
    })
    it('changes nothing at a save that changed no note, such as a rename', async () => {
        const song = buildComposedSong()
        song.id = null
        await stampEdit(song, THEN)
        song.name = 'Another name'
        await stampEdit(song, NOW)
        expect(song.createdAt).toBe(THEN)
        expect(song.updatedAt).toBe(THEN)
    })
    it('moves the date at a save that changed the notes, and keeps the day the song was created', async () => {
        const song = buildRecordedSong()
        song.id = null
        await stampEdit(song, THEN)
        const [first] = song.notes
        if (first === undefined) throw new Error('the built song has no note')
        first.time += 37
        await stampEdit(song, NOW)
        expect(song.createdAt).toBe(THEN)
        expect(song.updatedAt).toBe(NOW)
    })
    it('leaves a Last Editor it cannot replace, whose fingerprint then no longer matches', async () => {
        const song = buildRecordedSong()
        song.id = null
        const before = await notesFingerprintOf(song.serialize() as SerializedSong)
        if (before === null) throw new Error('the built song was not read')
        song.editedBy = {...BOB, notes: before}
        song.notesBefore = before
        const [first] = song.notes
        if (first === undefined) throw new Error('the built song has no note')
        first.time += 37
        await stampEdit(song, NOW)
        expect(song.editedBy).toEqual({...BOB, notes: before})
        const read = readSong(JSON.parse(JSON.stringify({...song.serialize(), id: null})))
        if (!read.ok) throw new Error(read.message)
        expect(await lastEditorCheck(read.song)).toBe('changed-since')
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

describe('an import matching a song already here', () => {
    it('takes a song for the same whoever it names and whenever it says it was made', () => {
        const song = buildComposedSong().serialize() as SerializedSong
        const told = {...song, editedBy: {...BOB, notes: A}, createdAt: THEN, updatedAt: NOW}
        expect(songImportKey(told)).toBe(songImportKey(song))
        expect(songContentKey(told)).not.toBe(songContentKey(song))
    })
})
