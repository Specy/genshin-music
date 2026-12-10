// What the App's song storage did with zangodb, faults included, written down before the storage was
// replaced (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 0.3), and
// what each became. Three of these tests were flipped on purpose by task 2.11, when the App's
// library became the Dexie storage; each says what changed. Of the other two, one was flipped by
// task 1.3 and the last must hold through every phase.
//
// Isolation: each test runs on a device of its own (test/appDevice.ts): an empty IndexedDB, the
// v4 database the zangodb build would have left built in it first when the test needs one, then
// the App's modules loaded anew over it, as the first page load of this build on that device.
import {afterEach, beforeEach, expect, it, vi} from 'vite-plus/test'
import Dexie from 'dexie'
import {buildComposedSong} from './builders'
import {readFixture} from './golden'
import {closingZangoConnections, openV4WithZango} from './storageV4Fixture'
import {newDevice, type Device} from './appDevice'
import {storageNameOf} from '$lib/music/demoChoice'
import {APP_NAME} from '$core/legacyConfig'
import type {SerializedSong} from '$core/Songs/Song.svelte'

let device: Device

beforeEach(() => {
    device = newDevice()
})

afterEach(() => {
    vi.restoreAllMocks()
    device.leave()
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

/** Today's composed song (v5, `tracks`), named `name`, with no id yet. */
function currentSong(name: string): SerializedSong {
    const song = buildComposedSong()
    song.name = name
    return copy(song.serialize()) as SerializedSong
}

/** Stores `songs` in the v4 `songs` store of the App's database, with zangodb, as the zangodb build did. */
async function storedByTheZangodbBuild(songs: SerializedSong[]): Promise<void> {
    await closingZangoConnections(async () => {
        const db = openV4WithZango(storageNameOf(APP_NAME))
        for (const song of songs) await db.collection('songs').insert(copy(song))
    })
}

/** The App's services and library, loaded anew on this test's device. */
async function app() {
    const {songService} = await device.load(() => import('$core/Services/SongService'))
    const {library} = await device.load(() => import('$core/Services/library'))
    return {songService, library}
}

type App = Awaited<ReturnType<typeof app>>

/** Every song as its two records hold it, in list order, with what the storage keeps beside it. */
async function storedRecords({library}: App): Promise<{id: string, song: any, fields: any, stored: any}[]> {
    await library.move.moved()
    await library.db.opened()
    const details = await library.db.songDetails.toArray()
    details.sort((a, b) => a.order - b.order)
    return Promise.all(details.map(async record => ({
        id: record.id,
        song: record.song,
        fields: (await library.db.songNotes.get(record.id))?.fields,
        stored: record.stored,
    })))
}

/** The v4 `songs` store as it is, `_id` included, in key order (the copy, R1). */
async function v4Songs({library}: App): Promise<any[]> {
    await library.db.opened()
    return library.db.songs.toArray()
}

// THEN (zangodb): with two id-less songs of the same name stored, getSongs() never resolved.
// ensureMigration ran `update({name}, song)` for each, carrying the record's `_id`; each update set
// its `_id` on the other song's record too, IDBCursor.update() threw a DataError, the transaction
// aborted, and zangodb, which listens for `error` and never for `abort`, never settled (F17).
//
// FLIPPED in task 2.11: the move out of the v4 stores gives each song with no id an id of its own,
// once, one song per transaction, and listing reads only. Both songs are listed, under two ids.
it('getSongs() lists both id-less songs of the same name, each under an id of its own', async () => {
    await storedByTheZangodbBuild([idLessSong('Same name'), idLessSong('Same name')])
    const {songService} = await app()

    const listing = songService.getSongs()
    const outcome = await Promise.race([
        listing.then(() => 'resolved'),
        new Promise<string>(resolve => setTimeout(() => resolve('pending'), 2000)),
    ])
    expect(outcome).toBe('resolved')
    const songs = await listing
    expect(songs.map(song => song.name)).toEqual(['Same name', 'Same name'])
    const ids = songs.map(song => song.id)
    for (const id of ids) expect(typeof id === 'string' && id !== '').toBe(true)
    expect(new Set(ids).size).toBe(2)
}, 10000)

// THEN (zangodb, since task 1.3): a rename read the song, an editor's save landed, then the rename
// wrote the light fields it had read. The save's notes stayed (a patch never writes notes), but its
// LIGHT fields (its tempo) were lost to the rename's write.
//
// FLIPPED in task 2.11: a patch is one transaction over the song's details, and a save one over both
// of its records. A save started while the rename's transaction runs (from inside its `change`, the
// one place between its read and its write) waits for it, and then writes the whole song it was
// given: nothing of what the rename read is written over it. The save's tempo and notes stay.
it('a save started inside a rename waits for it, and keeps its notes and its light fields', async () => {
    const appParts = await app()
    const {songService, library} = appParts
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

    // The save starts between the rename's read and its write: inside `change`, which the storage
    // calls inside the rename's transaction. Started outside that transaction's zone, as a save from
    // anywhere else in the App would be (a call made inside it would be taken for part of it).
    const patch = library.songs.patch.bind(library.songs)
    let saving: Promise<void> | null = null
    vi.spyOn(library.songs, 'patch').mockImplementationOnce((patchedId, change) => patch(patchedId, song => {
        saving = Dexie.ignoreTransaction(() => songService.updateSong(id, copy(edited)))
        return change(song)
    }))

    await songService.renameSong(id, 'After')
    expect(saving).not.toBeNull()
    await saving

    const stored = await songService.getSongById(id) as any
    expect(stored.tracks).toEqual(edited.tracks)
    expect(stored.bpm).toBe(edited.bpm)
    // The save was the last write, and it wrote its own name.
    expect(stored).toStrictEqual(edited)
    const [record] = await storedRecords(appParts)
    expect(record.stored.revision).toBe(3)
})

// SINCE task 1.3, and in every storage since: a save replaces the stored song, so the fields the
// saved song no longer has are removed. The realistic case: a song stored in the v3 format
// (`columns`, `instruments`) opened and saved in today's format (`tracks`, `columnTempos`) keeps
// none of the old format's fields. Before task 1.3 a save merged into the stored song field by field
// (zangodb's update `$set`s each field it is given) and the old fields stayed.
it('a save leaves none of the fields the song no longer has', async () => {
    const appParts = await app()
    const {songService} = appParts
    const id = await songService.addSong({...idLessSong('Old format'), id: null, type: 'composed', folderId: null} as any)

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
    const [record] = await storedRecords(appParts)
    expect(Object.keys({...record.song, ...record.fields}).sort()).toEqual(Object.keys(saved).sort())
})

// THEN (zangodb): listing the songs wrote to the database: getSongs() gave an id-less song an `id`,
// a `type` and a `folderId` and stored them in its v4 record (ensureMigration).
//
// FLIPPED in task 2.11: the ids are given once, by the move out of the v4 stores, into the song's new
// records; the v4 record is left as it was (R1), and reading the songs, once or twice, writes
// nothing.
it('reading the songs of a library with one id-less song writes nothing; the move gave it its id once', async () => {
    await storedByTheZangodbBuild([idLessSong('Lonely')])
    const appParts = await app()
    const {songService} = appParts

    const listed = await songService.getSongs()

    expect(listed).toHaveLength(1)
    expect(typeof listed[0].id).toBe('string')
    expect(listed[0].type).toBe('composed')
    expect(listed[0].folderId).toBeNull()
    const records = await storedRecords(appParts)
    // Written by the move, once: no write since.
    expect(records.map(record => [record.id, record.stored.revision])).toEqual([[listed[0].id, 0]])
    const [v4] = await v4Songs(appParts)
    expect(v4).not.toHaveProperty('id')
    expect(v4).not.toHaveProperty('type')
    expect(v4).not.toHaveProperty('folderId')

    expect((await songService.getSongs()).map(song => song.id)).toEqual([listed[0].id])
    expect(await storedRecords(appParts)).toStrictEqual(records)
    expect(await v4Songs(appParts)).toStrictEqual([v4])
})

// ALWAYS: updateSong of an id that is not stored writes nothing. This one NEVER flips: the sync
// engine relies on it (`writeNoted` in src/lib/sync/engine.ts writes a song that may have been
// deleted meanwhile and expects nothing to come back). Phase 1 keeps it as
// `put(..., {onlyIfStored: true})`, and so does the Dexie storage.
it('updateSong of an id that is not stored writes nothing', async () => {
    const appParts = await app()
    const {songService} = appParts
    await songService.addSong(currentSong('One'))
    await songService.addSong(currentSong('Two'))
    const before = await storedRecords(appParts)

    const missing = 'an-id-that-is-not-stored'
    await songService.updateSong(missing, {...currentSong('Ghost'), id: missing})

    const after = await storedRecords(appParts)
    expect(after).toStrictEqual(before)
    expect(after.some(record => record.id === missing)).toBe(false)
})
