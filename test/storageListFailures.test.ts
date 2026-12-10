// A list whose read of the library fails tells the shell (StorageStore), which says so with
// StorageGate instead of leaving an empty list to look like lost songs (plan:
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, tasks 1.4 and 1.8).
// The song list reads inside a debouncer, where no caller can catch: before this, its failure was
// an unhandled rejection and nothing else.
import {afterEach, beforeAll, describe, expect, it, vi} from 'vite-plus/test'
import {songService} from './imports'
import {library, libraryReady} from '$core/Services/library'
import {_folderService} from '$core/Services/FolderService'
import {StorageNewer} from '$core/Services/Database/songStorage'
import {songsStore} from '$stores/SongsStore.svelte'
import {folderStore} from '$stores/FoldersStore.svelte'
import {storageStore} from '$stores/StorageStore.svelte'

/** Longer than the song list's debouncer (10 ms), so its read has run and settled. */
function afterTheDebouncer() {
    return new Promise(resolve => setTimeout(resolve, 60))
}

// The library is ready first, as it is whenever a list's read can fail: until then the Dexie
// library is `opening` (or waiting, or moving), the reads wait rather than fail (plan R17), and
// the shell shows the library's own state.
beforeAll(async () => {
    library.start()
    await libraryReady()
})

afterEach(async () => {
    vi.restoreAllMocks()
    // Leaves the shared store `ready` for the next test, whatever this one did.
    if (storageStore.state === 'failed') await storageStore.retry()
    expect(storageStore.state).toBe('ready')
})

describe('a list that could not be read', () => {
    it('the song list: the shell is told, nothing is thrown past the debouncer, and Try again reads it', async () => {
        const failure = new Error('the songs could not be read')
        const read = vi.spyOn(songService, 'getStorableSongs').mockRejectedValueOnce(failure)
        vi.spyOn(console, 'error').mockImplementation(() => {})

        await songsStore.sync()
        await afterTheDebouncer()
        expect(read).toHaveBeenCalledTimes(1)
        expect(storageStore.state).toBe('failed')
        expect(storageStore.error).toBe(failure)

        //Try again waits for the read itself, not for the debouncer to take it
        const retried = storageStore.retry()
        expect(storageStore.retrying).toBe(true)
        await retried
        expect(read).toHaveBeenCalledTimes(2)
        expect(storageStore.retrying).toBe(false)
        expect(storageStore.state).toBe('ready')
        expect(songsStore.loaded).toBe(true)
    })

    it('the song list: a read that fails again on Try again leaves the message up, with the new error', async () => {
        const first = new Error('first')
        const second = new Error('second')
        vi.spyOn(songService, 'getStorableSongs').mockRejectedValueOnce(first).mockRejectedValueOnce(second)
        vi.spyOn(console, 'error').mockImplementation(() => {})

        await songsStore.sync()
        await afterTheDebouncer()
        expect(storageStore.error).toBe(first)

        await storageStore.retry()
        expect(storageStore.state).toBe('failed')
        expect(storageStore.error).toBe(second)
    })

    it('the folder list: the shell is told, and the caller still gets the failure', async () => {
        const failure = new Error('the folders could not be read')
        const read = vi.spyOn(_folderService, 'getFolders').mockRejectedValueOnce(failure)

        await expect(folderStore.sync()).rejects.toBe(failure)
        expect(storageStore.state).toBe('failed')
        expect(storageStore.error).toBe(failure)
        expect(folderStore.syncing).toBe(false)

        await storageStore.retry()
        expect(read).toHaveBeenCalledTimes(2)
        expect(storageStore.state).toBe('ready')
    })

    it('a newer build\'s lock-out is the library\'s to say, not a failed read', async () => {
        vi.spyOn(songService, 'getStorableSongs').mockRejectedValueOnce(new StorageNewer())
        vi.spyOn(console, 'error').mockImplementation(() => {})

        await songsStore.sync()
        await afterTheDebouncer()
        //the library's own state is what shows `newer`; this read adds no `failed` on top
        expect(storageStore.state).toBe('ready')
        expect(storageStore.error).toBeNull()
    })
})
