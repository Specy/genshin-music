import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// With the switch on and nobody signed in, an editor opens and saves as it did before sync, and
// nothing of what an editor asks of sync while someone is signed in (src/lib/music/editorSync.svelte.ts)
// is loaded. Signed in: versionChoice.test.ts; with the switch off: versionChoiceSwitchOff.test.ts.

const {loaded} = vi.hoisted(() => ({loaded: new Set<string>()}))
vi.mock('../src/lib/music/editorSync.svelte', async importOriginal => {
    loaded.add('editorSync')
    return importOriginal()
})
vi.mock('$app/navigation', () => ({goto: vi.fn(), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/composer'), state: {}, status: 200}}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {startHarness, type Harness} from './musicHarness.svelte'
import {editorProbe} from './editorProbe.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {buildComposedSong} from './builders'
import {songService} from '../src/lib/core/Services/SongService'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {indexedDbSyncMemory} from '../src/lib/sync/indexedDbMemory'

let harness: Harness | null = null

afterEach(() => {
    harness?.stop()
    harness = null
})

describe('an editor with the switch on and nobody signed in', () => {
    it('opens and saves as it always did, loading nothing of sync\'s for an editor', async () => {
        harness = await startHarness({signedIn: false})
        expect(music.on).toBe(true)
        expect(music.signedIn).toBe(false)
        expect(music.sessionRead).toBe(true)
        // Stored as the App stores it, where the editor's save looks for it.
        const stored = await songService.addSong({...buildComposedSong().serialize(), id: null, name: 'Starfall Overture', folderId: null})
        await harness.device.writeSong({...buildComposedSong().serialize(), id: stored, name: 'Starfall Overture', folderId: null})
        const saved: number[] = []
        const editor = editorProbe(async song => { saved.push(song.bpm) })
        try {
            expect(await editor.session.open(stored)).toBeNull()
            const read = await harness.device.song(stored)
            if (read === null) throw new Error('no song')
            editor.showRead(read)
            editor.edit(111)
            expect(await editor.save()).toBe('before')
            expect(saved).toEqual([111])
            // A new song the editor adds is given no version either.
            const added = buildComposedSong()
            added.id = 'song-2'
            editor.session.added(added)
            expect(editor.session.opened).toBeNull()
            expect(editor.session.read?.id).toBe('song-2')
            expect(loaded).toEqual(new Set())
        } finally {
            editor.stop()
            await songService.removeSong(stored)
        }
    })

    it('marks only what it wrote: an edit made while the save is under way stays unsaved', async () => {
        harness = await startHarness({signedIn: false})
        const stored = await songService.addSong({...buildComposedSong().serialize(), id: null, name: 'Starfall Overture', folderId: null})
        const read = await songService.getSongById(stored)
        if (read === null) throw new Error('no song')
        const saved: number[] = []
        const writes: (() => void)[] = []
        const editor = editorProbe(song => {
            saved.push(song.bpm)
            return new Promise<void>(resolve => { writes.push(resolve) })
        })
        try {
            editor.showRead(read)
            editor.edit(111)
            const saving = editor.save()
            await vi.waitFor(() => expect(writes).toHaveLength(1))
            editor.edit(122)
            writes[0]()
            expect(await saving).toBe('before')
            expect(saved).toEqual([111])
            expect(editor.probe.song?.history?.isDirty).toBe(true)
            expect(loaded).toEqual(new Set())
        } finally {
            editor.stop()
            await songService.removeSong(stored)
        }
    })

    it('once a newer build took the memory of sync over, saves as it always did: no song is kept apart, nothing said, nothing loaded', async () => {
        const name = `sync-memory-${Math.random()}`
        harness = await startHarness({signedIn: false, memory: indexedDbSyncMemory(name)})
        logger.clearToasts()
        const stored = await songService.addSong({...buildComposedSong().serialize(), id: null, name: 'Starfall Overture', folderId: null})
        const read = await songService.getSongById(stored)
        if (read === null) throw new Error('no song')
        const songs = (await songService.getSongs()).length
        const saved: number[] = []
        const editor = editorProbe(async song => { saved.push(song.bpm) })
        // Opened at a later version, as a later build would.
        const later = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(name, 4)
            request.onupgradeneeded = () => request.result.createObjectStore('later')
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
        })
        try {
            editor.showRead(read)
            editor.edit(111)
            expect(await editor.save()).toBe('before')
            expect(saved).toEqual([111])
            expect(editor.probe.song?.id).toBe(stored)
            expect(editor.probe.moves).toEqual([])
            expect((await songService.getSongs()).length).toBe(songs)
            expect(logger.toasts).toEqual([])
            expect(loaded).toEqual(new Set())
        } finally {
            editor.stop()
            later.close()
            await songService.removeSong(stored)
        }
    })

    it('a song no longer stored (taken off at a sign-out, every song deleted) is kept as a new song only on this device, and said', async () => {
        harness = await startHarness({signedIn: false})
        logger.clearToasts()
        const stored = await songService.addSong({...buildComposedSong().serialize(), id: null, name: 'Starfall Overture', folderId: null})
        const read = await songService.getSongById(stored)
        if (read === null) throw new Error('no song')
        const fallback = vi.fn(async () => {})
        const editor = editorProbe(fallback)
        try {
            editor.showRead(read)
            editor.edit(111)
            await songService.removeSong(stored)
            expect(await editor.save()).toBe('sync')
            expect(fallback).not.toHaveBeenCalled()
            const kept = editor.probe.song?.id ?? ''
            expect(kept).not.toBe(stored)
            expect(await songService.getSongById(kept)).toMatchObject({name: 'Starfall Overture', bpm: 111})
            expect(editor.probe.song?.history?.isDirty).toBe(false)
            expect(editor.probe.moves).toEqual([[stored, kept]])
            expect(logger.toasts.map(toast => toast.text)).toContain('"Starfall Overture" is no longer on this device. Your version is saved as a new song, only on this device, and that is the one open now.')
            // Nothing of sync's for an editor was loaded for it.
            expect(loaded).toEqual(new Set())
            await songService.removeSong(kept)
        } finally {
            editor.stop()
        }
    })
})
