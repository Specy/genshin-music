import {afterEach, describe, expect, it, vi} from 'vitest'
import {SONG_FILE_COMPRESSION, decodeSongFile, encodeSongFile, sameSong} from '../src/lib/sync/songFile'
import {SONG_FILE_MAX_BYTES} from '../src/lib/sync/service'
import {MUSIC_SERVICE_ORIGIN, isMusicServiceAddress} from '../src/lib/sync/config'
import {indexedDbSyncMemory} from '../src/lib/sync/indexedDbMemory'
import {newSongRecord} from '../src/lib/sync/rules'
import {listenToLibrary, type SyncListener} from '../src/lib/sync/hooks'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {folderStore} from '../src/lib/stores/FoldersStore.svelte'
import {browserDevice} from '../src/lib/sync/browserDevice'
import {APP_NAME, songService} from './imports'
import {buildComposedSong, buildRecordedSong} from './builders'

// What sync needs of the device: a song's file as it travels, the memory beside the songs, the
// address the service worker keeps nothing from, and what the stores tell sync.

describe('a song\'s file as it travels', () => {
    const song = {...buildComposedSong().serialize(), id: 'song-1', folderId: null}

    it('is the stored song, compressed with gzip, and comes back the same', () => {
        const bytes = encodeSongFile(song)
        expect(SONG_FILE_COMPRESSION).toBe('gzip')
        expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b])
        expect(bytes.length).toBeLessThan(JSON.stringify(song).length)
        const back = decodeSongFile(bytes, 'song-1')
        expect(back).not.toBeNull()
        expect(back && sameSong(back, song)).toBe(true)
        expect(back?.data.appName).toBe(APP_NAME)
    })

    it('takes the ID the service gave it, and leaves the database\'s own key behind', () => {
        const back = decodeSongFile(encodeSongFile({...song, _id: 7} as typeof song), 'other-id')
        expect(back?.id).toBe('other-id')
        expect(back && '_id' in back).toBe(false)
    })

    it('is no song when it is not gzip, not JSON or not shaped as a song', () => {
        expect(decodeSongFile(new Uint8Array([1, 2, 3]), 'x')).toBeNull()
        expect(decodeSongFile(encodeSongFile({...song, name: 3} as unknown as typeof song), 'x')).toBeNull()
    })

    it('keeps a recorded song well under the limit', () => {
        const recorded = {...buildRecordedSong().serialize(), id: 'r', folderId: null}
        expect(encodeSongFile(recorded).length).toBeLessThan(SONG_FILE_MAX_BYTES)
    })

    it('two songs that hold the same are the same, whatever the order of their fields', () => {
        const reordered = Object.fromEntries(Object.entries(song).reverse()) as typeof song
        expect(sameSong(song, reordered)).toBe(true)
        expect(sameSong(song, {...song, bpm: song.bpm + 1})).toBe(false)
    })
})

describe('the music App Service\'s address', () => {
    it('is empty for now, so the service worker forbids nothing more than before', () => {
        expect(MUSIC_SERVICE_ORIGIN).toBe('')
        expect(isMusicServiceAddress(new URL('https://example.com/rpc/songs/get'))).toBe(false)
    })

    it('once configured, matches every request to that origin and no other', () => {
        const origin = 'https://music.example'
        expect(isMusicServiceAddress(new URL('https://music.example/rpc/changes/read?x=1'), origin)).toBe(true)
        expect(isMusicServiceAddress(new URL('https://music.example.evil/rpc'), origin)).toBe(false)
        expect(isMusicServiceAddress(new URL('http://music.example/rpc'), origin)).toBe(false)
        expect(isMusicServiceAddress(new URL('https://app.example/rpc'), 'not an address')).toBe(false)
    })
})

describe('the device\'s memory of sync in IndexedDB', () => {
    it('changes a record in one step, so that changes made together are all kept', async () => {
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`)
        await memory.changeSong('s1', () => ({...newSongRecord('s1', 'p', 0), edit: 0}))
        await Promise.all(Array.from({length: 10}, () =>
            memory.changeSong('s1', stored => stored && {...stored, edit: stored.edit + 1})))
        expect((await memory.song('s1'))?.edit).toBe(10)
        await memory.changeSong('s1', () => undefined)
        expect(await memory.song('s1')).toBeUndefined()
    })

    it('starts an Account and the device at their defaults, and keeps what is set', async () => {
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`)
        expect(await memory.account('p')).toMatchObject({position: 0, allowance: null, lastPlace: 'account', offerAnswered: false})
        await memory.changeAccount('p', stored => ({...stored, position: 12, allowance: {allowed: 100, used: 3}}))
        expect(await memory.account('p')).toMatchObject({position: 12, allowance: {allowed: 100, used: 3}})
        expect((await memory.device()).session).toEqual({kind: 'signed-out'})
        await memory.changeDevice(stored => ({...stored, session: {kind: 'signed-in', profile: {id: 'p', displayName: null}}}))
        expect((await memory.device()).session.kind).toBe('signed-in')
    })

    it('holds the other version of a song whole, beside the record', async () => {
        const memory = indexedDbSyncMemory(`sync-memory-${Math.random()}`)
        const song = {...buildComposedSong().serialize(), id: 's1', folderId: null}
        await memory.changeSong('s1', () => ({...newSongRecord('s1', 'p', 0), other: {version: 4, song}}))
        expect((await memory.song('s1'))?.other).toEqual({version: 4, song})
    })
})

describe('what the stores tell sync', () => {
    let stop = () => {}
    afterEach(() => stop())

    function listen() {
        const listener: SyncListener = {
            songAdded: vi.fn(async () => null),
            songSaved: vi.fn(async () => {}),
            songRemoved: vi.fn(async () => {}),
            folderSaved: vi.fn(async () => {}),
            folderRemoved: vi.fn(async () => {}),
        }
        stop = listenToLibrary(listener)
        return listener
    }

    it('a song added, saved, renamed and deleted', async () => {
        const listener = listen()
        const song = buildComposedSong()
        const id = await songsStore.addSong(song, {place: 'account', account: 'profile-ana-00000001'})
        expect(listener.songAdded).toHaveBeenCalledWith(id, {place: 'account', account: 'profile-ana-00000001'})
        song.id = id
        await songsStore.updateSong(song)
        await songsStore.renameSong(id, 'Renamed')
        expect(listener.songSaved).toHaveBeenCalledTimes(2)
        await songsStore.removeSong(id)
        expect(listener.songRemoved).toHaveBeenCalledWith(id)
    })

    it('a song added with no prompt says no place', async () => {
        const listener = listen()
        const id = await songsStore.addSong(buildComposedSong())
        expect(listener.songAdded).toHaveBeenCalledWith(id, undefined)
        await songsStore.removeSong(id)
    })

    it('a folder made, renamed and removed', async () => {
        const listener = listen()
        await folderStore.createFolder('Sync test folder')
        await folderStore.sync()
        const folder = folderStore.folders.find(candidate => candidate.name === 'Sync test folder')
        expect(folder?.id).toBeTruthy()
        if (!folder) return
        expect(listener.folderSaved).toHaveBeenCalledWith(folder.id)
        await folderStore.renameFolder(folder, 'Renamed folder')
        expect(listener.folderSaved).toHaveBeenCalledTimes(2)
        await folderStore.removeFolder(folder)
        expect(listener.folderRemoved).toHaveBeenCalledWith(folder.id)
    })

    it('nothing at all once sync stops listening', async () => {
        const listener = listen()
        stop()
        const id = await songsStore.addSong(buildComposedSong())
        expect(listener.songAdded).not.toHaveBeenCalled()
        await songsStore.removeSong(id)
    })
})

describe('the app\'s database as sync writes it', () => {
    it('writes a song received under its own ID, whole, replacing what was stored', async () => {
        const device = browserDevice()
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'Before', id: null})
        const stored = await songService.getSongById(id)
        if (stored === null) throw new Error('not stored')
        const received = Object.fromEntries(Object.entries({...stored, name: 'After'}).filter(([key]) => key !== 'bpm')) as typeof stored
        await device.writeSong(received)
        const after = await songService.getSongById(id)
        expect(after?.name).toBe('After')
        expect(after?.bpm).toBeUndefined()
        expect((await songService.getSongs()).filter(song => song.id === id)).toHaveLength(1)
        await device.writeSong({...received, id: 'received-new', name: 'New here'})
        expect((await songService.getSongById('received-new'))?.name).toBe('New here')
        await device.removeSong('received-new')
        await device.removeSong(id)
    })

    it('makes a folder under the Account\'s ID, and a removal takes its songs out of it', async () => {
        const device = browserDevice()
        await device.writeFolder({id: 'account-folder', name: 'From the account', sortOrder: 'alphabetical'})
        expect((await device.folders()).find(folder => folder.id === 'account-folder'))
            .toMatchObject({name: 'From the account', filterType: 'alphabetical'})
        await device.writeFolder({id: 'account-folder', name: 'Renamed', sortOrder: 'date-created'})
        expect((await device.folders()).filter(folder => folder.id === 'account-folder')).toHaveLength(1)
        await device.writeSong({...buildComposedSong().serialize(), id: 'in-folder', folderId: 'account-folder'})
        await device.removeFolder('account-folder')
        expect((await device.folders()).some(folder => folder.id === 'account-folder')).toBe(false)
        expect((await songService.getSongById('in-folder'))?.folderId).toBeNull()
        await device.removeSong('in-folder')
    })
})

