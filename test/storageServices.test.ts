// What the App's services and the sync engine's device do with the songs, folders and themes they
// store, pinned as they stand on the storage interface (docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, tasks 1.3 and 2.11). Most of it is what the
// services did before task 1.3 and must go on doing; where a test pins a change a task made on
// purpose, it says so. Since task 2.11 the storage is the Dexie one: what is stored is read from its
// records (a song's details and notes, a folder's or theme's envelope), in list order.
//
// Isolation: each test runs on a device of its own (test/appDevice.ts), an empty IndexedDB with the
// App's modules loaded anew over it; a test that needs what the zangodb build left builds the v4
// database first, and the App's library moves it at its first call.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {APP_NAME} from './imports'
import {NOTE_FIELDS} from '$core/Services/Database/songRecords'
import {storageNameOf} from '$lib/music/demoChoice'
import {buildComposedSong} from './builders'
import {readFixture} from './golden'
import {buildV4Database} from './storageV4Fixture'
import {newDevice, type Device} from './appDevice'
import type {SerializedSong} from '$core/Songs/Song.svelte'

let device: Device
let songService: typeof import('$core/Services/SongService').songService
let settingsService: typeof import('$core/Services/SettingsService').settingsService
let _folderService: typeof import('$core/Services/FolderService')._folderService
let _themeService: typeof import('$core/Services/ThemeService')._themeService
let songsStore: typeof import('$lib/stores/SongsStore.svelte').songsStore
let browserDevice: typeof import('$lib/sync/browserDevice').browserDevice
let library: typeof import('$core/Services/library').library

/** Loads the App's modules on this test's device; a test that builds a v4 database first calls it after. */
async function load() {
    ;({songService} = await device.load(() => import('$core/Services/SongService')))
    ;({settingsService} = await device.load(() => import('$core/Services/SettingsService')))
    ;({_folderService} = await device.load(() => import('$core/Services/FolderService')))
    ;({_themeService} = await device.load(() => import('$core/Services/ThemeService')))
    ;({songsStore} = await device.load(() => import('$lib/stores/SongsStore.svelte')))
    ;({browserDevice} = await device.load(() => import('$lib/sync/browserDevice')))
    ;({library} = await device.load(() => import('$core/Services/library')))
}

beforeEach(async context => {
    device = newDevice()
    // A test that builds the v4 database first loads the modules itself, after it.
    if (!context.task.name.includes('(v4)')) await load()
})

afterEach(() => {
    vi.restoreAllMocks()
    device.leave()
})

type AnyRecord = Record<string, any>

/**
 * What a store holds, as it is stored, in list order: each song whole (its details and its notes
 * joined), each folder and theme as its envelope holds it.
 */
async function raw(store: 'songs' | 'folders' | 'themes' = 'songs'): Promise<AnyRecord[]> {
    // Read once the library is open and its move is done, as the storage's own calls are.
    await library.move.moved()
    const db = await library.db.opened()
    if (store === 'songs') {
        const details = (await db.songDetails.toArray()).sort((a, b) => a.order - b.order)
        return Promise.all(details.map(async record => ({...record.song, ...(await db.songNotes.get(record.id))?.fields})))
    }
    if (store === 'folders') return (await db.folderRecords.toArray()).sort((a, b) => a.order - b.order).map(record => record.folder)
    return (await db.themeRecords.toArray()).sort((a, b) => a.order - b.order).map(record => record.theme)
}

function copy<T>(value: T): T {
    return structuredClone(value)
}

function without(record: AnyRecord, ...keys: string[]): AnyRecord {
    const rest = {...record}
    for (const key of keys) delete rest[key]
    return rest
}

/** Today's composed song (v5, `tracks`), named `name`, with no id yet. */
function currentSong(name: string): SerializedSong {
    const song = buildComposedSong()
    song.name = name
    return JSON.parse(JSON.stringify(song.serialize()))
}

/** The same song with other notes: one more, in a column that had none. */
function otherNotes(song: SerializedSong): SerializedSong {
    const edited = buildComposedSong()
    edited.columns[2].addNote(0, (song as any).tracks[0].notes[0][1])
    const serialized = JSON.parse(JSON.stringify(edited.serialize()))
    const changed = {...song, tracks: serialized.tracks, columnTempos: serialized.columnTempos} as any
    expect(changed.tracks).not.toEqual((song as any).tracks)
    return changed
}

function composedV3(name: string): AnyRecord {
    return {...copy(readFixture('composed-song').serialized), id: null, name}
}

function folder(name: string, id: string | null = null): any {
    return {type: 'folder', id, name, filterType: 'date-created'}
}

function theme(name: string): any {
    const serialized = copy(readFixture('theme').serialized)
    return {...serialized, id: null, other: {...serialized.other, name}}
}

const PUBLISHED = {publishedAs: {id: 'publishedAsSong0001'}}

function reminder() {
    return vi.spyOn(settingsService, 'setLastStateEdit')
}

describe('the reminder to back up (settingsService.setLastStateEdit)', () => {
    it('addSong sets it once', async () => {
        const edit = reminder()
        await songService.addSong(currentSong('One'))
        expect(edit).toHaveBeenCalledTimes(1)
    })

    it('updateSong and updateEditedSong set it once, also when the song is not stored and nothing is written', async () => {
        const id = await songService.addSong(currentSong('One'))
        const edit = reminder()
        await songService.updateSong(id, {...currentSong('One saved'), id})
        expect(edit).toHaveBeenCalledTimes(1)
        await songService.updateSong('not-stored', {...currentSong('Ghost'), id: 'not-stored'})
        expect(edit).toHaveBeenCalledTimes(2)
        await songService.updateEditedSong(id, {...currentSong('One edited'), id})
        expect(edit).toHaveBeenCalledTimes(3)
        await songService.updateEditedSong('not-stored', {...currentSong('Ghost'), id: 'not-stored'})
        expect(edit).toHaveBeenCalledTimes(4)
        expect((await raw()).map(record => record.name)).toEqual(['One edited'])
    })

    it('renameSong sets it once for a stored song, and not for one that is not stored', async () => {
        const id = await songService.addSong(currentSong('One'))
        const edit = reminder()
        await songService.renameSong('not-stored', 'Ghost')
        expect(edit).not.toHaveBeenCalled()
        await songService.renameSong(id, 'Renamed')
        expect(edit).toHaveBeenCalledTimes(1)
    })

    it('setSongFolder sets it once when the folder is written, not when `when` says no or the song is not stored', async () => {
        const id = await songService.addSong(currentSong('One'))
        const edit = reminder()
        await songService.setSongFolder('not-stored', 'folder-1')
        await songService.setSongFolder(id, 'folder-1', () => false)
        expect(edit).not.toHaveBeenCalled()
        await songService.setSongFolder(id, 'folder-1')
        expect(edit).toHaveBeenCalledTimes(1)
        // The same folder again is written again, as it always was: only `when` can say no.
        await songService.setSongFolder(id, 'folder-1')
        expect(edit).toHaveBeenCalledTimes(2)
    })

    it('setSongLibrary sets it once when the note changes, not when it stays the same or the song is not stored', async () => {
        const id = await songService.addSong(currentSong('One'))
        const edit = reminder()
        await songService.setSongLibrary('not-stored', () => PUBLISHED)
        await songService.setSongLibrary(id, () => undefined)
        expect(edit).not.toHaveBeenCalled()
        await songService.setSongLibrary(id, () => PUBLISHED)
        expect(edit).toHaveBeenCalledTimes(1)
        await songService.setSongLibrary(id, () => copy(PUBLISHED))
        expect(edit).toHaveBeenCalledTimes(1)
        await songService.setSongLibrary(id, () => undefined)
        expect(edit).toHaveBeenCalledTimes(2)
    })

    it('a removal, "Delete all" and every read leave it alone', async () => {
        const id = await songService.addSong(currentSong('One'))
        await songService.addSong(currentSong('Two'))
        const edit = reminder()
        await songService.getSongById(id)
        await songService.getSongs()
        await songService.getStorableSongs()
        await songService.songExists(id)
        await songService.removeSong(id)
        await songService._clearAll()
        expect(edit).not.toHaveBeenCalled()
    })

    it('what sync writes leaves it alone, except a copy, which is a song the App adds', async () => {
        const device = browserDevice()
        const id = await songService.addSong(currentSong('One'))
        const edit = reminder()
        await device.writeSong({...currentSong('One from the account'), id})
        await device.writeSong({...currentSong('New from the account'), id: 'from-account'})
        await device.writeFolder({id: 'account-folder', name: 'Folder', sortOrder: 'alphabetical'})
        await device.removeFolder('account-folder')
        await device.removeSong('from-account')
        expect(edit).not.toHaveBeenCalled()
        await device.copySong({...currentSong('Kept both'), id})
        expect(edit).toHaveBeenCalledTimes(1)
    })

    it('a folder or theme written leaves it alone', async () => {
        const edit = reminder()
        const folderId = await _folderService.addFolder(folder('A'))
        await _folderService.updateFolder(folderId, folder('B', folderId))
        await _folderService.removeFolder(folderId)
        const themeId = await _themeService.addTheme(theme('A'))
        await _themeService.updateTheme(themeId, theme('B'))
        await _themeService.removeThemeById(themeId)
        expect(edit).not.toHaveBeenCalled()
    })
})

describe('songService', () => {
    it('addSong gives the song it is handed its id, and stores it as it is', async () => {
        const song = currentSong('One')
        expect(song.id).toBeNull()
        const id = await songService.addSong(song)
        expect(typeof id).toBe('string')
        expect(song.id).toBe(id)
        const [record] = await raw()
        expect(record).toStrictEqual(song)
    })

    it('getSongById answers the stored song without its key, and null for one that is not stored', async () => {
        const song = currentSong('One')
        const id = await songService.addSong(song)
        expect(await songService.getSongById(id)).toStrictEqual(song)
        expect(await songService.getSongById('not-stored')).toBeNull()
        expect(await songService.songExists(id)).toBe(true)
        expect(await songService.songExists('not-stored')).toBe(false)
    })

    it('renameSong writes the name only: the notes and every other field stay as stored', async () => {
        const id = await songService.addSong(currentSong('Before'))
        const [before] = await raw()
        await songService.renameSong(id, 'After')
        const [after] = await raw()
        expect(after).toStrictEqual({...before, name: 'After'})
    })

    it('setSongFolder hands `when` the song as it is stored, and writes its folder only', async () => {
        const id = await songService.addSong(currentSong('One'))
        const [before] = await raw()
        const seen: AnyRecord[] = []
        await songService.setSongFolder(id, 'folder-1', now => {
            seen.push({...now})
            return false
        })
        expect(await raw()).toStrictEqual([before])
        expect(seen).toHaveLength(1)
        expect(seen[0].id).toBe(id)
        expect(seen[0].name).toBe('One')
        expect(seen[0].folderId).toBeNull()

        await songService.setSongFolder(id, 'folder-1', now => now.folderId === null)
        expect(await raw()).toStrictEqual([{...before, folderId: 'folder-1'}])
        await songService.setSongFolder(id, null, now => now.folderId === 'another-folder')
        expect(await raw()).toStrictEqual([{...before, folderId: 'folder-1'}])
    })

    // The note emptied is written as an own field `library` holding undefined, as it always was:
    // the stored song is the same as before, and every reader (readSongLibrary) reads it as none.
    it('setSongLibrary writes the note only, and an emptied note as an own `library` that is undefined', async () => {
        const id = await songService.addSong(currentSong('One'))
        const [before] = await raw()
        await songService.setSongLibrary(id, library => {
            expect(library).toBeUndefined()
            return PUBLISHED
        })
        expect(await raw()).toStrictEqual([{...before, library: PUBLISHED}])
        await songService.setSongLibrary(id, library => {
            expect(library).toEqual(PUBLISHED)
            return undefined
        })
        const [after] = await raw()
        expect(after).toStrictEqual({...before, library: undefined})
        expect(Object.hasOwn(after, 'library')).toBe(true)
    })

    it('updateEditedSong keeps what the stored song remembers of the Song Library, and writes the rest', async () => {
        const id = await songService.addSong({...currentSong('One'), library: PUBLISHED})
        const saved = {...otherNotes({...currentSong('One saved'), id})}
        delete (saved as AnyRecord).library
        await songService.updateEditedSong(id, copy(saved))
        const [after] = await raw()
        expect(after).toStrictEqual({...saved, library: PUBLISHED})
    })

    it('updateSong of a stored song writes the song given', async () => {
        const id = await songService.addSong(currentSong('One'))
        const saved = otherNotes({...currentSong('One saved'), id})
        await songService.updateSong(id, copy(saved))
        expect(await raw()).toStrictEqual([saved])
    })

    it('getSongs and getStorableSongs list every song in the order they were stored', async () => {
        const first = currentSong('First')
        const second = {...currentSong('Second'), folderId: 'folder-1'}
        await songService.addSong(first)
        await songService.addSong(second)
        expect(await songService.getSongs()).toStrictEqual([first, second])
        expect(await songService.getStorableSongs()).toStrictEqual([first, second].map(song => ({
            id: song.id,
            folderId: song.folderId,
            name: song.name,
            type: song.type,
            _thisIsNotASerializedSong: null,
        })))
    })

    it('getSongInfo, getSongInfos and eachSong answer the light part, the light parts, and each whole song', async () => {
        const first = currentSong('First')
        const second = currentSong('Second')
        await songService.addSong(first)
        await songService.addSong(second)
        const info = await songService.getSongInfo(first.id)
        expect(info?.song.name).toBe('First')
        for (const field of NOTE_FIELDS) expect(info?.song).not.toHaveProperty(field)
        expect(await songService.getSongInfo('not-stored')).toBeNull()
        expect(await songService.getSongInfo(null)).toBeNull()
        expect((await songService.getSongInfos()).map(each => each.song.name)).toEqual(['First', 'Second'])
        const visited: SerializedSong[] = []
        const {damaged} = await songService.eachSong(song => {
            visited.push(song)
        })
        expect(damaged).toEqual([])
        expect(visited).toStrictEqual([first, second])
    })

    // Two v4 songs that shared one id: phase 1 wrote the first only, and a removal removed both.
    // Since task 2.11 the move gave the second an id of its own, so they are two songs: a write and
    // a removal of the shared id reach the first only, and the second stays as it was moved.
    it('two v4 songs that shared an id are two songs: a write and a removal of the id reach the first only (v4)', async () => {
        const db = await buildV4Database(storageNameOf(APP_NAME))
        await load()
        const [first, second] = db.special.sharedId
        const shared = first.id as string
        const before = await raw()
        const secondBefore = before.find(song => song.name === second.name && song.id !== shared)!
        expect(secondBefore).toBeDefined()
        await songService.updateSong(shared, {...currentSong('Saved'), id: shared})
        await songService.renameSong(shared, 'Renamed')
        const after = await raw()
        expect(after.find(song => song.id === shared)?.name).toBe('Renamed')
        expect(after.find(song => song.id === secondBefore.id)).toStrictEqual(secondBefore)
        await songService.removeSong(shared)
        const removed = await raw()
        expect(removed.some(song => song.id === shared)).toBe(false)
        expect(removed.find(song => song.id === secondBefore.id)).toStrictEqual(secondBefore)
        expect(removed).toHaveLength(before.length - 1)
    })
})

describe('songsStore', () => {
    // Its save of a song with no id adds it, as a new song sync hears of; it used to write it over
    // every stored song with no id, and add nothing.
    it('updateSong of a song with no id adds it, and the song keeps the id it was given', async () => {
        const edit = reminder()
        const song = buildComposedSong()
        song.name = 'Never saved'
        expect(song.id).toBeNull()
        await songsStore.updateSong(song)
        const records = await raw()
        expect(records).toHaveLength(1)
        expect(typeof song.id).toBe('string')
        expect(records[0].id).toBe(song.id)
        expect(records[0].name).toBe('Never saved')
        expect(edit).toHaveBeenCalledTimes(1)
        await songsStore.updateSong(song)
        expect(await raw()).toHaveLength(1)
    })

    it('updateSong of a stored song writes it, keeping its Song Library note', async () => {
        const id = await songService.addSong({...currentSong('Stored'), library: PUBLISHED})
        const song = buildComposedSong()
        song.id = id
        song.name = 'Saved'
        await songsStore.updateSong(song)
        const [record] = await raw()
        expect(record.name).toBe('Saved')
        expect(record.library).toEqual(PUBLISHED)
    })
})

describe('folders', () => {
    it('addFolder gives the folder it is handed its id; getFolders hands out every folder', async () => {
        const first = folder('A')
        const id = await _folderService.addFolder(first)
        expect(first.id).toBe(id)
        const second = folder('B')
        await _folderService.addFolder(second)
        expect(await _folderService.getFolders()).toStrictEqual([first, second])
    })

    // Phase 1 handed out a v4 folder with no id as it was stored, with none. Since task 2.11 the
    // move gave it an id of its own, so it can be renamed and removed like any other.
    it('a v4 folder with no id is handed out with the id the move gave it, in its place (v4)', async () => {
        const db = await buildV4Database(storageNameOf(APP_NAME))
        await load()
        const folders = await _folderService.getFolders()
        expect(folders.map(each => each.name)).toEqual([db.special.folderA.name, db.special.folderB.name, db.special.folderNoId.name])
        const {_id, ...noId} = db.special.folderNoId
        expect(folders[2]).toStrictEqual({...noId, id: expect.any(String)})
        expect(folders[2].id).not.toBe('')
    })

    it('updateFolder changes a stored folder, and writes nothing when no folder has the id', async () => {
        const id = await _folderService.addFolder(folder('A'))
        const before = await raw('folders')
        await _folderService.updateFolder('not-stored', folder('Ghost', 'not-stored'))
        expect(await raw('folders')).toStrictEqual(before)
        await _folderService.updateFolder(id, {...folder('Renamed', id), filterType: 'alphabetical'})
        expect(await raw('folders')).toStrictEqual([{...before[0], name: 'Renamed', filterType: 'alphabetical'}])
    })

    // A field of the stored folder that the folder written does not have stays, as it always did.
    it('updateFolder keeps a field the folder written does not have', async () => {
        await _folderService.putFolder({...folder('Old', 'old-folder'), kept: 'yes'})
        await _folderService.updateFolder('old-folder', folder('Renamed', 'old-folder'))
        const [record] = await raw('folders')
        expect(record).toStrictEqual({...folder('Renamed', 'old-folder'), kept: 'yes'})
    })

    it('putFolder adds a folder under the id it brings, and replaces one that is stored, in its place', async () => {
        await _folderService.addFolder(folder('First'))
        await _folderService.putFolder(folder('From the account', 'account-folder'))
        await _folderService.addFolder(folder('Last'))
        await _folderService.putFolder({...folder('Renamed', 'account-folder'), filterType: 'alphabetical'})
        const folders = await _folderService.getFolders()
        expect(folders.map(each => each.name)).toEqual(['First', 'Renamed', 'Last'])
        expect(folders[1]).toStrictEqual({...folder('Renamed', 'account-folder'), filterType: 'alphabetical'})
    })

    it('removeFolder and _deleteAllFolders remove', async () => {
        const id = await _folderService.addFolder(folder('A'))
        await _folderService.addFolder(folder('B'))
        await _folderService.removeFolder(id)
        expect((await _folderService.getFolders()).map(each => each.name)).toEqual(['B'])
        await _folderService._deleteAllFolders()
        expect(await raw('folders')).toEqual([])
    })
})

describe('themes', () => {
    it('addTheme gives the theme it is handed its id', async () => {
        const added = theme('Mine')
        const id = await _themeService.addTheme(added)
        expect(added.id).toBe(id)
        const [record] = await raw('themes')
        expect(record).toStrictEqual(added)
    })

    // A theme stored with no `other` is handed out, not thrown on; the legacy one by its `other.id`,
    // which the move made its own id (task 2.11).
    it('getThemes and getTheme read every stored theme, the legacy shape and one with no `other` included (v4)', async () => {
        const db = await buildV4Database(storageNameOf(APP_NAME))
        await load()
        const before = await raw('themes')
        const themes = await _themeService.getThemes()
        expect(themes).toHaveLength(3)
        expect(themes.map(each => each.id)).toEqual([
            db.special.theme.id,
            db.special.legacyTheme.other.id,
            db.special.themeNoOther.id,
        ])
        for (const each of themes) expect(each.type).toBe('theme')

        const noOther = await _themeService.getTheme(db.special.themeNoOther.id)
        expect(noOther).toStrictEqual({...without(db.special.themeNoOther, '_id'), type: 'theme'})
        expect((await _themeService.getTheme(db.special.theme.id))?.id).toBe(db.special.theme.id)
        // Phase 1 did not find the legacy one by its old id: only `getThemes` read `other.id`. Since
        // task 2.11 the move stored it under that id, so it is found by it.
        expect((await _themeService.getTheme(db.special.legacyTheme.other.id))?.id).toBe(db.special.legacyTheme.other.id)
        expect(await _themeService.getTheme('not-stored')).toBeFalsy()
        // Reading writes nothing.
        expect(await raw('themes')).toStrictEqual(before)
    })

    // Phase 1: a theme in the legacy shape kept its id under `other.id` only, and updateTheme did
    // not find it, so a change to it was not written. Since task 2.11 the move gave it that id, and
    // a change to it is written, in its place. A theme not stored under the id still writes nothing.
    it('updateTheme changes a stored theme, the legacy one included, and writes nothing for a theme not stored under that id (v4)', async () => {
        const db = await buildV4Database(storageNameOf(APP_NAME))
        await load()
        const legacyId = db.special.legacyTheme.other.id
        const first = await raw('themes')
        await _themeService.updateTheme('not-stored', theme('Ghost'))
        expect(await raw('themes')).toStrictEqual(first)
        await _themeService.updateTheme(legacyId, theme('Legacy changed'))
        const legacyIndex = first.findIndex(record => record.id === legacyId)
        const before = await raw('themes')
        expect(before[legacyIndex].other.name).toBe('Legacy changed')
        expect(before.filter((_, at) => at !== legacyIndex)).toStrictEqual(first.filter((_, at) => at !== legacyIndex))

        const changed = theme('Changed')
        await _themeService.updateTheme(db.special.theme.id, changed)
        expect(changed.id).toBe(db.special.theme.id)
        const after = await raw('themes')
        const index = before.findIndex(record => record.id === db.special.theme.id)
        expect(after[index]).toStrictEqual({...before[index], ...changed})
        expect(after.filter((_, at) => at !== index)).toStrictEqual(before.filter((_, at) => at !== index))
    })

    it('removeThemeById and _clearAll remove', async () => {
        const id = await _themeService.addTheme(theme('A'))
        await _themeService.addTheme(theme('B'))
        await _themeService.removeThemeById(id)
        expect((await raw('themes')).map(record => record.other.name)).toEqual(['B'])
        await _themeService._clearAll()
        expect(await raw('themes')).toEqual([])
    })
})

describe('the device sync writes', () => {
    it('writeSong of a stored song leaves exactly the song given, in the same record', async () => {
        const device = browserDevice()
        const id = await songService.addSong(composedV3('Stored as v3') as any)
        const [before] = await raw()
        expect(before).toHaveProperty('columns')
        const [place] = await library.db.songDetails.toArray()
        const received = without({...currentSong('From the account'), id}, 'bpm') as SerializedSong
        await device.writeSong(copy(received))
        expect(await raw()).toStrictEqual([received])
        // The same record: its place in the list, and when it was made, are kept.
        const [after] = await library.db.songDetails.toArray()
        expect([after.id, after.order, after.stored.createdAt]).toEqual([place.id, place.order, place.stored.createdAt])
    })

    it('writeSong of a song that is not stored adds exactly the song given, under its id', async () => {
        const device = browserDevice()
        await songService.addSong(currentSong('Here'))
        const received = {...currentSong('From the account'), id: 'from-account', folderId: 'account-folder'}
        await device.writeSong(copy(received))
        const records = await raw()
        expect(records).toHaveLength(2)
        expect(records[1]).toStrictEqual(received)
    })

    it('writeSong of a song with no id writes nothing', async () => {
        const device = browserDevice()
        await songService.addSong(currentSong('Here'))
        const before = await raw()
        await device.writeSong(currentSong('No id'))
        expect(await raw()).toStrictEqual(before)
    })

    it('writeFolder adds a folder under the Account\'s id, and replaces it in its place', async () => {
        const device = browserDevice()
        await _folderService.addFolder(folder('First'))
        await device.writeFolder({id: 'account-folder', name: 'From the account', sortOrder: 'alphabetical'})
        await _folderService.addFolder(folder('Last'))
        await device.writeFolder({id: 'account-folder', name: 'Renamed', sortOrder: 'date-created'})
        const folders = await device.folders()
        expect(folders.map(each => each.name)).toEqual(['First', 'Renamed', 'Last'])
        expect(folders[1]).toStrictEqual({type: 'folder', id: 'account-folder', name: 'Renamed', filterType: 'date-created'})
    })

    it('removeFolder removes it and takes its songs out of it, their notes and every other field as stored', async () => {
        const device = browserDevice()
        await device.writeFolder({id: 'gone', name: 'Gone', sortOrder: 'alphabetical'})
        await device.writeFolder({id: 'stays', name: 'Stays', sortOrder: 'alphabetical'})
        await songService.addSong({...currentSong('In gone'), folderId: 'gone'})
        await songService.addSong({...currentSong('In stays'), folderId: 'stays'})
        await songService.addSong({...composedV3('Old in gone'), folderId: 'gone'} as any)
        await songService.addSong(currentSong('In none'))
        const before = await raw()

        await device.removeFolder('gone')

        expect((await device.folders()).map(each => each.id)).toEqual(['stays'])
        const after = await raw()
        expect(after).toStrictEqual(before.map(record => record.folderId === 'gone' ? {...record, folderId: null} : record))
        for (const [index, record] of after.entries()) {
            for (const field of NOTE_FIELDS) {
                if (field in before[index]) expect(record[field]).toStrictEqual(before[index][field])
            }
        }
    })

    it('removeSong removes the song', async () => {
        const device = browserDevice()
        const id = await songService.addSong(currentSong('One'))
        await songService.addSong(currentSong('Two'))
        await device.removeSong(id)
        expect((await raw()).map(record => record.name)).toEqual(['Two'])
    })
})
