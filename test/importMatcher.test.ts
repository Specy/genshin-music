// FileService.importUnknownFile against what the device already has (importMatcher.ts): importing a
// backup again adds only what is missing, and what pointed at a skipped item (a song's folder, a
// chart's song) points at the one already here.
//
// The device is a plain list handed to importUnknownFile, and the library writes are recorders, so
// what is pinned is which items are added and where they point, not the database behind them.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {ComposedSong, songService} from './imports'
import {buildComposedSong, buildRecordedSong} from './builders'
import {readFixture} from './golden'
import {fileService} from '$core/Services/FileService'
import {i18n} from '$i18n/i18n'
import type {DeviceItems} from '$core/Services/importMatcher'
import type {SerializedSong} from '$core/Songs/Song.svelte'
import type {SerializedFolder} from '$core/Folder'
import {VsrgSong, type SerializedVsrgSong} from '$core/Songs/VsrgSong.svelte'
import {type SerializedTheme, ThemeProvider} from '$core/theme/ThemeProvider.svelte'
import {songsStore} from '$stores/SongsStore.svelte'
import {folderStore} from '$stores/FoldersStore.svelte'
import {themeStore} from '$stores/ThemeStore.svelte'

/** A copy, as a backup file is read fresh from disk: the import writes on what it reads. */
function copy<T>(value: T): T {
    return JSON.parse(JSON.stringify(value))
}

function song(name: string, id: string, folderId: string | null = null): SerializedSong {
    const built = buildComposedSong()
    built.name = name
    return {...(built.serialize() as SerializedSong), id, folderId}
}

/** A recorded song: other content than `song`. */
function otherSong(name: string, id: string): SerializedSong {
    const built = buildRecordedSong()
    built.name = name
    return {...(built.serialize() as SerializedSong), id, folderId: null}
}

function folder(name: string, id: string): SerializedFolder {
    return {type: 'folder', id, name, filterType: 'date-created'}
}

function theme(name: string, background: string, id: string | null = null): SerializedTheme {
    const base = copy(ThemeProvider.baseTheme)
    base.other.name = name
    base.data.background.value = background
    return ThemeProvider.sanitize({...base, id, editable: true})
}

let device: {songs: SerializedSong[], folders: SerializedFolder[], themes: SerializedTheme[]}
let addedSongs: SerializedSong[]
let addedFolders: SerializedFolder[]
let addedThemes: SerializedTheme[]

const items = (): DeviceItems => ({
    eachSong: async (visit) => {
        for (const song of device.songs) await visit(song)
        return {damaged: []}
    },
    folders: async () => device.folders,
    themes: async () => device.themes,
})

function importFile(file: unknown) {
    return fileService.importUnknownFile(copy(file) as never, items())
}

beforeEach(() => {
    device = {songs: [], folders: [], themes: []}
    addedSongs = []
    addedFolders = []
    addedThemes = []
    vi.spyOn(songsStore, 'addSong').mockImplementation(async (added) => {
        const id = `new-song-${addedSongs.length}`
        addedSongs.push({...(added.serialize() as SerializedSong), id})
        return id
    })
    vi.spyOn(folderStore, 'addFolder').mockImplementation(async (added) => {
        const id = `new-folder-${addedFolders.length}`
        addedFolders.push({...added.serialize(), id})
        return id
    })
    vi.spyOn(themeStore, 'addTheme').mockImplementation(async (added) => {
        const id = `new-theme-${addedThemes.length}`
        addedThemes.push({...added, id})
        return id
    })
})

afterEach(() => vi.restoreAllMocks())

describe('importing what the device already has', () => {
    it('adds only the songs that are not here, whatever ID the ones here have', async () => {
        //an earlier import gave the song here a new ID
        device.songs = [song('Kept', 'earlier-import')]
        const result = await importFile([song('Kept', 'backup-1'), otherSong('New', 'backup-2')])
        expect(addedSongs.map(s => s.name)).toEqual(['New'])
        expect(result.alreadyHere.songs).toBe(1)
        expect(result.hasErrors()).toBe(false)
    })

    it('adds each song to this device, whoever is signed in: moving it to the account is the person\'s choice', async () => {
        await importFile([song('One', 'backup-1'), otherSong('Two', 'backup-2')])
        expect(vi.mocked(songsStore.addSong).mock.calls.map(call => call[1])).toEqual(['device', 'device'])
    })

    it('skips a song renamed since the backup, and copies one whose content changed under its ID', async () => {
        const changed = buildComposedSong()
        changed.bpm = 90
        device.songs = [
            song('Renamed here', 'a'),
            {...(changed.serialize() as SerializedSong), id: 'b', folderId: null},
        ]
        const result = await importFile([song('Backup name', 'x'), otherSong('Changed', 'b')])
        expect(result.alreadyHere.songs).toBe(1)
        expect(addedSongs.map(s => s.name)).toEqual(['Changed'])
        expect(addedSongs[0].id).not.toBe('b')
    })

    it('matches a song from a backup made by an older app to the same song stored in the current format', async () => {
        const v4 = readFixture('composed-song-v4').serialized
        const stored = {...(ComposedSong.deserialize(copy(v4)).serialize() as SerializedSong), id: 'here'}
        expect(stored.version).not.toBe(v4.version)
        device.songs = [stored]
        const result = await importFile([{...v4, id: 'backup'}])
        expect(addedSongs).toEqual([])
        expect(result.alreadyHere.songs).toBe(1)
        //and the other way round: the device keeps the older format, the backup is newer
        device.songs = [{...v4, id: 'here'}]
        const again = await importFile([{...stored, id: 'backup'}])
        expect(addedSongs).toEqual([])
        expect(again.alreadyHere.songs).toBe(1)
    })

    it('adds a song the backup holds twice only once', async () => {
        const result = await importFile([song('Twice', 'a'), song('Twice', 'b')])
        expect(addedSongs).toHaveLength(1)
        expect(result.alreadyHere.songs).toBe(1)
    })

    it('puts new songs in the folder already here with the same ID or name', async () => {
        device.folders = [folder('By ID, renamed', 'f1'), folder('Favourites', 'f2')]
        const result = await importFile([
            folder('By ID', 'f1'),
            folder('Favourites', 'backup-folder'),
            song('In f1', 's1', 'f1'),
            {...otherSong('In favourites', 's2'), folderId: 'backup-folder'},
        ])
        expect(addedFolders).toEqual([])
        expect(result.alreadyHere.folders).toBe(2)
        expect(addedSongs.map(s => [s.name, s.folderId])).toEqual([['In f1', 'f1'], ['In favourites', 'f2']])
    })

    it('makes a new folder only when a song goes in it, or when it was empty in the backup too', async () => {
        device.songs = [song('Already here', 'earlier')]
        await importFile([
            folder('Only skipped songs', 'f1'),
            folder('Empty', 'f2'),
            folder('Gets a song', 'f3'),
            song('Already here', 's1', 'f1'),
            {...otherSong('New', 's2'), folderId: 'f3'},
        ])
        expect(addedFolders.map(f => f.name)).toEqual(['Empty', 'Gets a song'])
        expect(addedSongs.map(s => [s.name, s.folderId])).toEqual([['New', 'new-folder-1']])
    })

    it('points a chart at the song already here when its song was skipped', async () => {
        device.songs = [song('Audio', 'here')]
        const chart = new VsrgSong('Chart')
        const serializedChart = {...chart.serialize(), id: 'chart', audioSongId: 'backup-audio'} as SerializedVsrgSong
        await importFile([song('Audio', 'backup-audio'), serializedChart])
        expect(addedSongs).toHaveLength(1)
        expect((addedSongs[0] as unknown as SerializedVsrgSong).audioSongId).toBe('here')
        //importing it again finds the chart too: it points at the same song
        device.songs.push({...addedSongs[0], id: 'chart-here'})
        const again = await importFile([song('Audio', 'backup-audio'), serializedChart])
        expect(addedSongs).toHaveLength(1)
        expect(again.alreadyHere.songs).toBe(2)
    })

    it('skips a theme the same as one here but for its ID, and adds one that differs', async () => {
        device.themes = [theme('Night', '#101010', 'here')]
        const result = await importFile([theme('Night', '#101010', 'backup'), theme('Night', '#202020', 'other')])
        expect(result.alreadyHere.themes).toBe(1)
        expect(addedThemes.map(t => t.data.background.value)).toEqual([theme('Night', '#202020').data.background.value])
    })

    it('adds everything when the device cannot be read, rather than leave out what may not be here', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const result = await fileService.importUnknownFile(copy([song('Song', 'a'), folder('Folder', 'f')]) as never, {
            eachSong: () => Promise.reject(new Error('no database')),
            folders: () => Promise.reject(new Error('no database')),
            themes: () => Promise.reject(new Error('no database')),
        })
        expect(addedSongs).toHaveLength(1)
        expect(addedFolders).toHaveLength(1)
        expect(result.hasErrors()).toBe(false)
    })
})

// A sheet Sky exports with encryption on: its notes are a `songNotes` array of scrambled numbers,
// so by shape alone it would pass for an old recorded song.
const encryptedSheet = {
    name: 'Encrypted', author: '', arrangedBy: '', transcribedBy: '', permission: '',
    isComposed: true, bpm: 240, bitsPerPage: 16, pitchLevel: 5,
    isEncrypted: true, keyVersion: 1, songNotes: [75, 89, -22, 98, 43, 90, 126, -21],
}

describe('an encrypted sheet', () => {
    it('is not imported, and is reported as encrypted rather than as a broken song or an unknown file', async () => {
        const result = await importFile([encryptedSheet, otherSong('Plain', 'p')])
        expect(addedSongs.map(s => s.name)).toEqual(['Plain'])
        expect(result.getEncryptedErrors().map(e => e.file.name)).toEqual(['Encrypted'])
        expect(result.getEncryptedErrors()[0].error).toBe(i18n.t('logs:encrypted_sheet_not_supported'))
        expect(result.getSongErrors()).toHaveLength(0)
        expect(result.getUnknownErrors()).toHaveLength(0)
    })

    it('is told apart only by its flag: our own legacy exports say `isEncrypted: false`', async () => {
        const result = await importFile([{...encryptedSheet, isEncrypted: false}])
        expect(result.getEncryptedErrors()).toHaveLength(0)
    })
})

describe('songService', () => {
    it('reads a stored song the same each time, so a song imported once matches when imported again', () => {
        for (const built of [buildComposedSong(), buildRecordedSong(), new VsrgSong('Chart')]) {
            const once = songService.parseSong(copy(built.serialize())).serialize()
            const twice = songService.parseSong(copy(once)).serialize()
            expect(twice).toEqual(once)
        }
    })
})
