// What the App's services and the sync engine's device do with the songs, folders and themes they
// store, pinned as they stand on the storage interface (docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 1.3). Most of it is what the services did
// before that task and must go on doing; where a test pins a change that task made on purpose, it
// says so.
//
// Isolation, as test/storageHazards.test.ts: zangodb looks up `indexedDB` on the global at every
// call, so each test gets a factory of its own and starts from an empty database.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {IDBFactory} from 'fake-indexeddb'
import {APP_NAME, DbInstance, songService} from './imports'
import {settingsService} from '$core/Services/SettingsService'
import {_folderService} from '$core/Services/FolderService'
import {_themeService} from '$core/Services/ThemeService'
import {NOTE_FIELDS} from '$core/Services/Database/songRecords'
import {storageNameOf} from '$lib/music/demoChoice'
import {songsStore} from '$lib/stores/SongsStore.svelte'
import {browserDevice} from '$lib/sync/browserDevice'
import {buildComposedSong} from './builders'
import {readFixture} from './golden'
import {buildV4Database} from './storageV4Fixture'
import type {SerializedSong} from '$core/Songs/Song.svelte'

const sharedFactory = globalThis.indexedDB

beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
})

afterEach(() => {
    vi.restoreAllMocks()
    globalThis.indexedDB = sharedFactory
})

type AnyRecord = Record<string, any>

const collections = DbInstance.collections as unknown as Record<'songs' | 'folders' | 'themes', any>

/** Every record of a store as it is stored, `_id` included, in key order. */
function raw(store: 'songs' | 'folders' | 'themes' = 'songs'): Promise<AnyRecord[]> {
    return collections[store].find({})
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
        expect(without(record, '_id')).toStrictEqual(song)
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
        expect(without(after, '_id')).toStrictEqual({...saved, library: PUBLISHED})
    })

    it('updateSong of a stored song writes the song given', async () => {
        const id = await songService.addSong(currentSong('One'))
        const [before] = await raw()
        const saved = otherNotes({...currentSong('One saved'), id})
        await songService.updateSong(id, copy(saved))
        expect(await raw()).toStrictEqual([{...saved, _id: before._id}])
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

    // When two stored songs share one id, a write changes the first only; it used to write both
    // over with the same song, and the second was lost. A removal still removes both.
    it('a write of an id two stored songs share changes the first only', async () => {
        await collections.songs.insert({...currentSong('First'), id: 'shared'})
        await collections.songs.insert({...currentSong('Second'), id: 'shared'})
        const [, second] = await raw()
        await songService.updateSong('shared', {...currentSong('Saved'), id: 'shared'})
        await songService.renameSong('shared', 'Renamed')
        const [firstAfter, secondAfter] = await raw()
        expect(firstAfter.name).toBe('Renamed')
        expect(secondAfter).toStrictEqual(second)
        await songService.removeSong('shared')
        expect(await raw()).toEqual([])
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
    it('addFolder gives the folder it is handed its id; getFolders hands out every folder without its key', async () => {
        const first = folder('A')
        const id = await _folderService.addFolder(first)
        expect(first.id).toBe(id)
        await collections.folders.insert({type: 'folder', name: 'No id', filterType: 'alphabetical'})
        expect(await _folderService.getFolders()).toStrictEqual([
            first,
            {type: 'folder', name: 'No id', filterType: 'alphabetical'},
        ])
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
        await collections.folders.insert({...folder('Old', 'old-folder'), kept: 'yes'})
        await _folderService.updateFolder('old-folder', folder('Renamed', 'old-folder'))
        const [record] = await raw('folders')
        expect(without(record, '_id')).toStrictEqual({...folder('Renamed', 'old-folder'), kept: 'yes'})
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
        expect(without(record, '_id')).toStrictEqual(added)
    })

    // A theme stored with no `other` is handed out, not thrown on; the legacy one by its `other.id`.
    it('getThemes and getTheme read every stored theme, the legacy shape and one with no `other` included', async () => {
        const db = await buildV4Database(storageNameOf(APP_NAME))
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
        // The legacy one is not found by its old id: only `getThemes` reads `other.id`.
        expect(await _themeService.getTheme(db.special.legacyTheme.other.id)).toBeFalsy()
        expect(await _themeService.getTheme('not-stored')).toBeFalsy()
        // Reading writes nothing.
        expect(await raw('themes')).toStrictEqual(before)
    })

    // A theme in the legacy shape keeps its id under `other.id` only, and updateTheme does not find
    // it, so a change to it is not written: a known fault, which phase 2's move from the v4 stores
    // ends by giving every theme its id. Writing nothing is kept rather than adding a second copy.
    it('updateTheme changes a stored theme, and writes nothing for a theme not stored under that id', async () => {
        const db = await buildV4Database(storageNameOf(APP_NAME))
        const before = await raw('themes')
        await _themeService.updateTheme('not-stored', theme('Ghost'))
        await _themeService.updateTheme(db.special.legacyTheme.other.id, theme('Legacy changed'))
        expect(await raw('themes')).toStrictEqual(before)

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
        const received = without({...currentSong('From the account'), id}, 'bpm') as SerializedSong
        await device.writeSong(copy(received))
        expect(await raw()).toStrictEqual([{...received, _id: before._id}])
    })

    it('writeSong of a song that is not stored adds exactly the song given, under its id', async () => {
        const device = browserDevice()
        await songService.addSong(currentSong('Here'))
        const received = {...currentSong('From the account'), id: 'from-account', folderId: 'account-folder'}
        await device.writeSong(copy(received))
        const records = await raw()
        expect(records).toHaveLength(2)
        expect(without(records[1], '_id')).toStrictEqual(received)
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
