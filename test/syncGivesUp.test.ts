import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// A start of sync whose database does not answer, as when another page of the App was stopped by the
// browser inside a write to it (docs/bugs-backlog.md): on a device where nobody was signed in, songs
// open and are saved all the same, and sync starts by itself once the database answers. With someone
// signed in, or nothing known of who is, everything waits as it did.

// The demo chosen as in development (src/lib/music/demoChoice.ts), before the App's modules read it:
// for the start made here, and the one the App makes by itself.
vi.hoisted(() => localStorage.setItem('music-demo', 'on'))
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/composer'), state: {}, status: 200}}))

import {editorProbe} from './editorProbe.svelte'
import {buildComposedSong} from './builders'
import {APP_NAME} from '../src/lib/core/legacyConfig'
import {_folderService} from '../src/lib/core/Services/FolderService'
import {songService} from '../src/lib/core/Services/SongService'
import {ComposedSong, type SerializedComposedSong} from '../src/lib/core/Songs/ComposedSong.svelte'
import {storageNameOf} from '../src/lib/music/demoChoice'
import {music, startMusic, stopMusic} from '../src/lib/music/switch.svelte'
import {OPEN_WAIT_MS} from '../src/lib/music/editorSession.svelte'
import {FIRST_READ_SLOW_MS} from '../src/lib/sync/firstReadWatch'
import {syncDatabaseName} from '../src/lib/sync/indexedDbMemory'
import {missedWrites, signedOutMark} from '../src/lib/sync/outsideMemory'
import {folderStore} from '../src/lib/stores/FoldersStore.svelte'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {accountStore} from '../src/lib/stores/AccountStore.svelte'
import {syncStore} from '../src/lib/stores/SyncStore.svelte'

// The first start loads all of it, which takes a busy machine longer than a test may.
vi.setConfig({testTimeout: 30_000})

const storageId = storageNameOf(APP_NAME)
const lastSignedOut = signedOutMark(storageId)
const missed = missedWrites(storageId)

/** Keeps every store of sync's database in a write that does not end, until the answer is called. */
async function stalled(): Promise<() => Promise<void>> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(syncDatabaseName(storageId))
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
    const writing = db.transaction([...db.objectStoreNames], 'readwrite')
    const ended = new Promise<void>(resolve => { writing.oncomplete = () => resolve() })
    let held = true
    const again = () => {
        if (held) writing.objectStore('device').get('nothing').onsuccess = again
    }
    again()
    return async () => {
        held = false
        await ended
        db.close()
    }
}

/** What sync's database holds of the writes of the song `id`. */
async function notedWrites(id: string): Promise<unknown> {
    const db = await new Promise<IDBDatabase>(resolve => {
        const request = indexedDB.open(syncDatabaseName(storageId))
        request.onsuccess = () => resolve(request.result)
    })
    try {
        return await new Promise(resolve => {
            const request = db.transaction('writes').objectStore('writes').get(id)
            request.onsuccess = () => resolve(request.result)
        })
    } finally {
        db.close()
    }
}

const store = (name: string) => songService.addSong({...buildComposedSong().serialize(), id: null, name, folderId: null})
const nameOf = async (id: string) => (await songService.getSongById(id))?.name

/** Waits until `holds` passes: a start loads and seeds the demo, which takes a busy machine a while. */
const soon = (holds: () => void) => vi.waitFor(holds, {timeout: 20_000})

/** Lets what does not wait on a timer run. */
const settle = () => vi.advanceTimersByTimeAsync(0)

let release = async () => {}

beforeEach(async () => {
    localStorage.clear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // A device sync has read once, with nobody signed in.
    expect(await startMusic()).toBe(true)
    expect(music.signedIn).toBe(false)
    stopMusic()
    release = await stalled()
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
})

afterEach(async () => {
    vi.useRealTimers()
    await release()
    stopMusic()
    vi.restoreAllMocks()
})

describe('a start whose database does not answer, on a device where nobody was signed in', () => {
    it('opens the device\'s song after a moment, and saves it once the start has given up', async () => {
        expect(lastSignedOut.holds()).toBe(true)
        const id = await store('Starfall Overture')
        const starting = startMusic()
        await soon(() => expect(music.on).toBe(true))
        const editor = editorProbe(async song => { await songsStore.updateSong(ComposedSong.deserialize(song as SerializedComposedSong), song) })
        try {
            const opening = vi.fn()
            void editor.session.open(id).then(opening)
            await vi.advanceTimersByTimeAsync(OPEN_WAIT_MS - 1)
            expect(opening).not.toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(1)
            expect(opening).toHaveBeenCalledWith(null)
            const read = await songService.getSongById(id)
            if (read === null) throw new Error('no song')
            editor.showRead(read)
            // An edit saved during the wait is written as soon as the start gives up.
            editor.edit(111)
            const saving = editor.save()
            await vi.advanceTimersByTimeAsync(FIRST_READ_SLOW_MS)
            expect(await saving).toBe('before')
            expect(await starting).toBe(false)
            expect(music).toMatchObject({on: true, failed: true, ready: false})
            expect((await songService.getSongById(id))?.bpm).toBe(111)
            // And the next one at once.
            editor.edit(122)
            expect(await editor.save()).toBe('before')
            expect((await songService.getSongById(id))?.bpm).toBe(122)

            // The database answers after all: sync starts by itself, and notes what it missed.
            vi.useRealTimers()
            await release()
            await soon(() => expect(music.failed).toBe(false))
            await soon(() => expect(syncStore.engine?.stateRead).toBe(true))
            expect(await notedWrites(id)).toMatchObject({id})
            expect(missed.all().size).toBe(0)
            // The open song is not kept apart from itself.
            const songs = (await songService.getSongs()).length
            editor.edit(133)
            expect(await editor.save()).toBe('before')
            expect(editor.probe.song?.id).toBe(id)
            expect((await songService.getSongs()).length).toBe(songs)
        } finally {
            editor.stop()
            await songService.removeSong(id)
        }
    })

    it('makes the changes asked for during the wait once it gives up, in their order, and none of them again later', async () => {
        const id = await store('Starfall Overture')
        const gone = await store('Unwanted')
        void startMusic()
        await soon(() => expect(syncStore.engine).not.toBeNull())
        const first = songsStore.renameSong(id, 'First')
        const second = songsStore.renameSong(id, 'Second')
        const removed = songsStore.removeAsked(gone, 'Unwanted', async () => true)
        await settle()
        expect(await nameOf(id)).toBe('Starfall Overture')
        await vi.advanceTimersByTimeAsync(FIRST_READ_SLOW_MS)
        await Promise.all([first, second])
        expect(await removed).toBe(true)
        expect(await nameOf(id)).toBe('Second')
        expect(await songService.getSongById(gone)).toBeNull()
        await songsStore.renameSong(id, 'Third')
        vi.useRealTimers()
        await release()
        await soon(() => expect(syncStore.engine?.stateRead).toBe(true))
        expect(await nameOf(id)).toBe('Third')
        await songService.removeSong(id)
    })

    it('deletes every song and every folder asked for during the wait once it gives up', async () => {
        const id = await store('Starfall Overture')
        await folderStore.createFolder('Overtures')
        void startMusic()
        await soon(() => expect(syncStore.engine).not.toBeNull())
        const songs = songsStore._DANGEROUS_CLEAR_ALL_SONGS()
        const folders = folderStore._DANGEROUS_CLEAR_ALL_FOLDERS()
        await vi.advanceTimersByTimeAsync(FIRST_READ_SLOW_MS)
        await Promise.all([songs, folders])
        expect(await songService.getSongById(id)).toBeNull()
        expect(await _folderService.getFolders()).toEqual([])
        vi.useRealTimers()
        await release()
        await soon(() => expect(syncStore.engine?.stateRead).toBe(true))
    })

    it('does not start again by itself once the App was closed', async () => {
        const starting = startMusic()
        await soon(() => expect(syncStore.engine).not.toBeNull())
        await vi.advanceTimersByTimeAsync(FIRST_READ_SLOW_MS)
        expect(await starting).toBe(false)
        stopMusic()
        vi.useRealTimers()
        await release()
        await new Promise(resolve => setTimeout(resolve, 100))
        expect(music.on).toBe(false)
        expect(syncStore.engine).toBeNull()
    })
})

describe('a start that gave up on a device where someone was signed in after all', () => {
    it('gives the open song its version once sync runs: the edits go on into the same song, with no copy', async () => {
        await release()
        vi.useRealTimers()
        localStorage.setItem('music-demo-signed-in', 'yes')
        expect(await startMusic({
            origin: '',
            development: true,
            demo: () => true,
            address: () => new URL('http://localhost/composer?signin=signed-in'),
            replaceAddress: () => {},
        })).toBe(true)
        expect(music.signedIn).toBe(true)
        expect(lastSignedOut.holds()).toBe(false)
        stopMusic()
        // What the browser last kept says otherwise, as after a sign-in the phone was killed in.
        lastSignedOut.set(true)
        release = await stalled()
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        const id = await store('Starfall Overture')
        const starting = startMusic()
        await soon(() => expect(syncStore.engine).not.toBeNull())
        const editor = editorProbe(async song => { await songsStore.updateSong(ComposedSong.deserialize(song as SerializedComposedSong), song) })
        try {
            const read = await songService.getSongById(id)
            if (read === null) throw new Error('no song')
            editor.showRead(read)
            editor.edit(111)
            const saving = editor.save()
            await vi.advanceTimersByTimeAsync(FIRST_READ_SLOW_MS)
            expect(await saving).toBe('before')
            expect(await starting).toBe(false)
            vi.useRealTimers()
            await release()
            await soon(() => expect(music.signedIn).toBe(true))
            expect(lastSignedOut.holds()).toBe(false)
            const songs = (await songService.getSongs()).length
            editor.edit(122)
            expect(await editor.save()).toBe('sync')
            expect(editor.probe.song?.id).toBe(id)
            expect(editor.probe.moves).toEqual([])
            expect((await songService.getSongById(id))?.bpm).toBe(122)
            expect((await songService.getSongs()).length).toBe(songs)
        } finally {
            editor.stop()
            await songService.removeSong(id)
            await accountStore.signOut()
            localStorage.removeItem('music-demo-signed-in')
        }
    })
})

describe('a start whose database does not answer, on a device where someone may be signed in', () => {
    it.each([
        ['someone signed in in another tab since', () => lastSignedOut.set(false)],
        ['nothing is known of who was signed in', () => localStorage.clear()],
    ])('waits on: %s', async (_when, meanwhile) => {
        const id = await store('Starfall Overture')
        const starting = startMusic()
        await soon(() => expect(syncStore.engine).not.toBeNull())
        meanwhile()
        const renaming = songsStore.renameSong(id, 'Renamed')
        await vi.advanceTimersByTimeAsync(60_000)
        expect(music).toMatchObject({on: true, failed: false, sessionRead: false})
        expect(await nameOf(id)).toBe('Starfall Overture')
        vi.useRealTimers()
        await release()
        await renaming
        expect(await starting).toBe(true)
        expect(await nameOf(id)).toBe('Renamed')
        await songService.removeSong(id)
    })

    it('waits on at the return of a sign-in, whatever was known before', async () => {
        void startMusic({
            origin: '',
            development: true,
            demo: () => true,
            address: () => new URL('http://localhost/composer?signin=signed-in'),
            replaceAddress: () => {},
        })
        await soon(() => expect(syncStore.engine).not.toBeNull())
        expect(lastSignedOut.holds()).toBe(false)
        const opened = vi.fn()
        const editor = editorProbe(async () => {})
        void editor.session.open('song-1').then(opened)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(music.failed).toBe(false)
        expect(opened).not.toHaveBeenCalled()
        editor.stop()
    })
})
