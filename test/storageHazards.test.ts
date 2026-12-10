// What the App's song storage (zangodb, through songService) does today, faults included, written
// down before the storage is replaced (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md,
// task 0.3). Every test here asserts TODAY's behaviour on purpose. Three of them are flipped on purpose
// by a later task of that plan, which is named on each; when one fails before its task, the storage
// changed under it and the change is the thing to look at, not the assertion. The other two never
// flip: one was flipped by task 1.3, and the last one must hold through every phase.
//
// Isolation: zangodb looks up `indexedDB` on the global at every call (it opens one connection per
// operation), so each test gets a database factory of its own and starts from an empty database. The
// operation the first test leaves hanging stays in its own factory, which no other test sees.
import {afterEach, beforeEach, expect, it, vi} from 'vite-plus/test'
import {IDBFactory} from 'fake-indexeddb'
import {DbInstance, songService} from './imports'
import {buildComposedSong} from './builders'
import {readFixture} from './golden'
import type {SerializedSong} from '$core/Songs/Song.svelte'

const sharedFactory = globalThis.indexedDB

beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
})

afterEach(() => {
    vi.restoreAllMocks()
    globalThis.indexedDB = sharedFactory
})

function copy<T>(value: T): T {
    return JSON.parse(JSON.stringify(value))
}

/**
 * A composed song as builds before song ids stored it: the v3 wire shape (`columns`, `instruments`,
 * `data.isComposedVersion`) with no `id`, no `type` and no `folderId`. Song.getSongType reads it as
 * composed from `data.isComposedVersion`.
 */
function idLessSong(name: string): SerializedSong {
    const song = copy(readFixture('composed-song').serialized)
    delete song.id
    delete song.type
    delete song.folderId
    song.name = name
    return song
}

/** Every record of the songs store as it is stored, `_id` included. */
function storedRecords(): Promise<any[]> {
    return DbInstance.collections.songs.find({})
}

/** Today's composed song (v5, `tracks`), named `name`, with no id yet. */
function currentSong(name: string): SerializedSong {
    const song = buildComposedSong()
    song.name = name
    return copy(song.serialize()) as SerializedSong
}

// TODAY: with two id-less songs of the same name stored, getSongs() never resolves. Asserted on
// purpose. Flips in task 2.11 (both songs are listed, under different ids).
//
// Why it hangs: ensureMigration runs `update({name}, song)` for each id-less song, and `song` is the
// raw record, `_id` included. zangodb's update `$set`s every field on every record the filter matches,
// so each update sets ITS `_id` on the OTHER song's record too. IDBCursor.update() then throws a
// DataError (the new value's in-line key differs from the cursor's key) inside the cursor's success
// handler. The exception aborts the transaction, but zangodb listens for `error` and never for
// `abort`, so the update's callback is never called and its promise never settles: getSongs waits
// on Promise.all forever. The abort also rolls back the record that did match its own `_id`.
it('getSongs() never resolves with two id-less songs of the same name', async () => {
    await DbInstance.collections.songs.insert(idLessSong('Same name'))
    await DbInstance.collections.songs.insert(idLessSong('Same name'))

    const listing = songService.getSongs()
    // A rejection rejects the race and fails the test: only the timer winning counts as pending.
    const outcome = await Promise.race([
        listing.then(() => 'resolved'),
        new Promise<string>(resolve => setTimeout(() => resolve('pending'), 2000)),
    ])
    expect(outcome).toBe('pending')
}, 10000)

// TODAY (since task 1.3): a rename that reads the song, then an editor's save, then the rename's
// write. The rename is a `patch`, which never writes the note fields, so the save's notes stay: the
// old notes no longer come back (until task 1.3, the rename wrote the whole song it had read, and
// they did). But zangodb's `patch` is still a read followed by a write, so the save's changes to
// LIGHT fields (here its tempo) are lost to the rename's write of the light fields it read: that is
// asserted on purpose. Flips in task 2.11 (the patch is one transaction, so the save's tempo stays
// too, or the save waits for the rename).
it('a save landing inside a rename keeps its notes, and loses its light fields to the rename', async () => {
    const original = currentSong('Before')
    const id = await songService.addSong(copy(original))

    // The editor's version: the same song with one more note, in a column that had none, and
    // another tempo.
    const editedSong = buildComposedSong()
    editedSong.name = 'Before'
    editedSong.bpm = (original as any).bpm + 20
    editedSong.columns[2].addNote(0, (original as any).tracks[0].notes[0][1])
    const edited = {...copy(editedSong.serialize()), id} as any
    expect(edited.tracks).not.toEqual((original as any).tracks)
    expect(edited.bpm).not.toBe((original as any).bpm)

    // The save runs right after the storage's read for the rename has returned and before the
    // rename's write: deterministic, not timed. The rename's read is the first `findOne` of the songs
    // store from here on; the save's own reads go to zangodb as they are.
    const songs = DbInstance.collections.songs
    const findOne = songs.findOne.bind(songs)
    let savedBetween: any = null
    vi.spyOn(songs, 'findOne').mockImplementationOnce(async query => {
        const record = await findOne(query)
        await songService.updateSong(id, copy(edited))
        savedBetween = await songService.getSongById(id)
        return record
    })

    await songService.renameSong(id, 'After')

    expect(savedBetween.tracks).toEqual(edited.tracks)
    expect(savedBetween.bpm).toBe(edited.bpm)
    const stored = await songService.getSongById(id) as any
    expect(stored.name).toBe('After')
    expect(stored.tracks).toEqual(edited.tracks)
    expect(stored.tracks).not.toEqual((original as any).tracks)
    expect(stored.bpm).toBe((original as any).bpm)
    expect(stored.bpm).not.toBe(edited.bpm)
})

// TODAY (since task 1.3): a save replaces the stored song, so the fields the saved song no longer
// has are removed. The realistic case: a song stored in the v3 format (`columns`, `instruments`)
// opened and saved in today's format (`tracks`, `columnTempos`) keeps none of the old format's
// fields. Asserted on purpose. Until task 1.3 a save merged into the stored song field by field
// (zangodb's update `$set`s each field it is given) and the old fields stayed. Nothing later flips
// it: every storage of the plan replaces (test/storageContract.ts).
it('a save leaves none of the fields the song no longer has', async () => {
    const id = 'stored-as-v3'
    await DbInstance.collections.songs.insert({...idLessSong('Old format'), id, type: 'composed', folderId: null})

    // What the composer does with it: parse it (on a copy, parseSong writes on its input) and save it.
    const opened = songService.parseSong(copy(await songService.getSongById(id)))
    const saved = copy(opened.serialize()) as any
    expect(saved.version).toBe(5)
    expect(saved).not.toHaveProperty('columns')
    expect(saved).not.toHaveProperty('instruments')

    await songService.updateSong(id, saved)

    const stored = await songService.getSongById(id) as any
    expect(stored.version).toBe(5)
    expect(stored.tracks).toEqual(saved.tracks)
    expect(stored).not.toHaveProperty('columns')
    expect(stored).not.toHaveProperty('instruments')
    const [record] = await storedRecords()
    expect(Object.keys(record).sort()).toEqual([...Object.keys(saved), '_id'].sort())
})

// TODAY: listing the songs writes to the database: getSongs() gives an id-less song an `id`, a
// `type` and a `folderId` and stores them (ensureMigration). Asserted on purpose. Flips in task 2.11
// (reading writes nothing; ids are given once, by the move from the v4 stores).
it('reading the songs of a library with one id-less song writes to the database', async () => {
    await DbInstance.collections.songs.insert(idLessSong('Lonely'))
    const [before] = await storedRecords()
    expect(before).not.toHaveProperty('id')
    expect(before).not.toHaveProperty('type')
    expect(before).not.toHaveProperty('folderId')

    const listed = await songService.getSongs()

    const after = await storedRecords()
    expect(after).toHaveLength(1)
    expect(after[0]._id).toBe(before._id)
    expect(typeof after[0].id).toBe('string')
    expect(after[0].type).toBe('composed')
    expect(after[0].folderId).toBeNull()
    expect(listed.map(song => song.id)).toEqual([after[0].id])
})

// TODAY AND ALWAYS: updateSong of an id that is not stored writes nothing (zangodb's update matches
// no record and inserts none). This one NEVER flips: the sync engine relies on it (`writeNoted` in
// src/lib/sync/engine.ts writes a song that may have been deleted meanwhile and expects nothing to
// come back). Keep this test as it is through every phase of the plan; phase 1 keeps it as
// `put(..., {onlyIfStored: true})`.
it('updateSong of an id that is not stored writes nothing', async () => {
    await songService.addSong(currentSong('One'))
    await songService.addSong(currentSong('Two'))
    const before = await storedRecords()

    const missing = 'an-id-that-is-not-stored'
    await songService.updateSong(missing, {...currentSong('Ghost'), id: missing})

    const after = await storedRecords()
    expect(after).toEqual(before)
    expect(after.some(record => record.id === missing)).toBe(false)
})
