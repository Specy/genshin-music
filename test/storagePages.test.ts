// What the player sees of the songs' storage outside the gate (plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 2.7, with the page
// parts of 2.5 and 2.6): a list of songs shows loading, never empty, before its first read and
// while the songs cannot be read; a damaged song opened says so and where to restore it; and the
// section of the songs from before the update, on the Backup page and on the error page.
import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: '', asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/composer'), state: {}, status: 200}}))

import {library, libraryReady} from '$core/Services/library'
import {songService} from '$core/Services/SongService'
import {SongDamaged} from '$core/Services/Database/songStorage'
import type {CopySummary, LegacyCopy, Restored} from '$core/Services/Database/legacyCopy'
import type {SongNotesRecord} from '$core/Services/Database/songRecords'
import {FileDownloader} from '$core/utils/Utilities'
import {songsStore} from '$stores/SongsStore.svelte'
import {folderStore} from '$stores/FoldersStore.svelte'
import {storageStore} from '$stores/StorageStore.svelte'
import {logger} from '$stores/LoggerStore.svelte'
import {readStoredSong} from '$stores/storageMessages'
import SongMenu from '../src/lib/components/SongMenu.svelte'
import ComposerSongRow from '../src/lib/components/pages/Composer/ComposerSongRow.svelte'
import PlayerSongRow from '../src/lib/components/pages/Player/PlayerSongRow.svelte'
import SongsCopySection from '../src/lib/components/pages/SongsCopySection.svelte'
import {buildComposedSong} from './builders'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

const text = () => target.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const toasts = () => logger.toasts.map(toast => [toast.heading, toast.text])
const button = (label: string) => {
    const found = [...target.querySelectorAll('button')].find(each => each.textContent?.trim() === label)
    if (found === undefined) throw new Error(`no "${label}" in: ${text()}`)
    return found
}
const noop = () => {}

function show(component: Parameters<typeof mount>[0], props: Record<string, unknown>) {
    if (mounted !== null) unmount(mounted)
    mounted = mount(component, {target, props})
    flushSync()
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    logger.clearToasts()
    logger.hidePill()
    vi.restoreAllMocks()
})

describe('a list of songs before its first read', () => {
    // A list's read can fail only once the library is ready (task 2.11's note on the lists).
    beforeAll(async () => {
        library.start()
        await libraryReady()
    })

    function songMenu() {
        show(SongMenu, {
            songs: songsStore.songs,
            exclude: ['vsrg'],
            baseType: 'composed',
            SongComponent: PlayerSongRow,
            componentProps: {
                folders: folderStore.folders,
                currentSongId: null,
                functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop},
            },
        })
    }

    it('shows loading, not "no songs here", until the songs have been read once, and under `failed`', async () => {
        expect(songsStore.loaded).toBe(false)
        songMenu()
        expect(target.querySelector('[role="status"]')?.textContent).toBe('Loading your songs…')
        expect(text()).not.toContain('No songs here')

        // A read that fails leaves the state `failed`, and the list still loading.
        vi.spyOn(songService, 'getStorableSongs').mockRejectedValueOnce(new DOMException('gone', 'UnknownError'))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        void songsStore.sync()
        await vi.waitFor(() => expect(storageStore.state).toBe('failed'))
        flushSync()
        expect(text()).toContain('Loading your songs…')
        expect(text()).not.toContain('No songs here')

        // Try again reads them: the list is what it is, empty here.
        await storageStore.retry()
        expect(storageStore.state).toBe('ready')
        flushSync()
        expect(songsStore.loaded).toBe(true)
        expect(text()).not.toContain('Loading your songs…')
        expect(text()).toContain('No songs here')
    })

    it('shows loading while the folders of the songs listed have not been read once', async () => {
        expect(folderStore.loaded).toBe(false)
        songsStore.songs.push({id: 'in-a-folder', folderId: 'folder-x', name: 'Filed', type: 'composed', _thisIsNotASerializedSong: null})
        try {
            songMenu()
            expect(text()).toContain('Loading your songs…')
            await folderStore.sync()
            flushSync()
            expect(folderStore.loaded).toBe(true)
            expect(text()).not.toContain('Loading your songs…')
            expect(text()).toContain('Filed')
        } finally {
            songsStore.songs.splice(0, songsStore.songs.length)
        }
    })
})

describe('a damaged song, opened', () => {
    async function damagedSong(name: string) {
        const id = await songService.addSong({...buildComposedSong().serialize(), name})
        await library.db.call(db => db.songNotes.delete(id))
        await expect(songService.getSongById(id)).rejects.toBeInstanceOf(SongDamaged)
        return {id, folderId: null, name, type: 'composed' as const, _thisIsNotASerializedSong: null}
    }

    const SAID = [['This song is damaged', 'You can restore it from the Backup page.']]

    afterEach(async () => {
        await songService._clearAll()
    })

    it('says so in the Composer’s list, opens nothing, and leaves no loading pill', async () => {
        const data = await damagedSong('Broken Waltz')
        const loadSong = vi.fn()
        show(ComposerSongRow, {
            data,
            folders: [],
            currentSongId: null,
            functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, loadSong, downloadSong: noop, exportSongAudio: noop},
        })
        target.querySelector<HTMLButtonElement>('.song-row-title')!.click()
        await vi.waitFor(() => expect(toasts()).toEqual(SAID))
        expect(loadSong).not.toHaveBeenCalled()
        expect(logger.pillState.visible).toBe(false)
    })

    it('says so in the Player’s list, and plays nothing', async () => {
        const data = await damagedSong('Broken March')
        show(PlayerSongRow, {
            data,
            folders: [],
            currentSongId: null,
            functions: {removeSong: noop, renameSong: noop, toggleMenu: noop, downloadSong: noop, exportSongAudio: noop},
        })
        target.querySelector<HTMLButtonElement>('.song-row-title')!.click()
        await vi.waitFor(() => expect(toasts()).toEqual(SAID))
    })

    it('reads through readStoredSong: damaged is said, missing is the caller’s, anything else rejects', async () => {
        const missing = vi.fn()
        expect(await readStoredSong(async () => {
            throw new SongDamaged('x')
        }, missing)).toBeNull()
        expect(toasts()).toEqual(SAID)
        expect(missing).not.toHaveBeenCalled()
        expect(await readStoredSong(async () => null, missing)).toBeNull()
        expect(missing).toHaveBeenCalledTimes(1)
        await expect(readStoredSong(async () => {
            throw new TypeError('other')
        })).rejects.toBeInstanceOf(TypeError)
    })
})

describe('the songs from before the update, on the Backup and error pages', () => {
    type Fake = {copy: LegacyCopy, restoredDamaged: string[], restoredSkipped: IDBValidKey[], left: () => number}

    function fakeCopy(summaries: CopySummary[], answers: {damaged?: Record<string, Restored>, skipped?: Restored[]} = {}): Fake {
        const restoredDamaged: string[] = []
        const restoredSkipped: IDBValidKey[] = []
        let read = 0
        let running = 0
        const skippedAnswers = [...(answers.skipped ?? [])]
        let left = 0
        const one = async <T>(work: () => T): Promise<T> => {
            // one song at a time: never two restores at once
            expect(running).toBe(0)
            running++
            await Promise.resolve()
            running--
            return work()
        }
        const copy: LegacyCopy = {
            summary: async () => summaries[Math.min(read++, summaries.length - 1)],
            pieces: async function* () {
                yield {list: 'songs', key: 1, json: '{"name":"Old Song"}'}
            },
            restoreDamaged: id => one(() => {
                restoredDamaged.push(id)
                return answers.damaged?.[id] ?? {restored: true, id, what: 'notes'}
            }),
            restoreSkipped: key => one(() => {
                restoredSkipped.push(key)
                return skippedAnswers.shift() ?? {restored: true, id: `new-${String(key)}`, what: 'song'}
            }),
            // as many as the first summary lists
            leaveSkipped: () => one(() => {
                left++
                return summaries[0].skipped.length
            }),
            skippedCount: async () => 0,
            watchSkipped: () => () => {},
        }
        return {copy, restoredDamaged, restoredSkipped, left: () => left}
    }

    const summary = (over: Partial<CopySummary> = {}): CopySummary => ({
        read: 'dexie',
        songs: 3,
        folders: 0,
        movedAt: Date.UTC(2026, 11, 3, 12),
        skipped: [],
        left: 0,
        damaged: [],
        ...over,
    })

    const integrity = (orphanNotes = 0, records: SongNotesRecord[] = []) => ({
        last: {damaged: [], orphanNotes, checkedAt: 0},
        orphanNotes: async function* () {
            yield* records
        },
    })

    function section(
        copy: LegacyCopy,
        look: 'panel' | 'plain' = 'panel',
        notes = integrity(),
        refresh = vi.fn(),
        ready: () => Promise<void> = () => new Promise(() => {})
    ) {
        show(SongsCopySection, {look, copy, integrity: notes, refresh, ready})
        return refresh
    }

    it('is hidden while the copy holds no song', async () => {
        const {copy} = fakeCopy([summary({songs: 0})])
        section(copy)
        await Promise.resolve()
        await Promise.resolve()
        flushSync()
        expect(text()).toBe('')
    })

    it('says when the update was made and what the copy is, and downloads it with the toasts of Download my songs', async () => {
        const hand = vi.spyOn(FileDownloader, 'download').mockImplementation(() => {})
        const {copy} = fakeCopy([summary()])
        section(copy)
        await vi.waitFor(() => expect(text()).toContain('Your songs from before the update'))
        expect(text()).toContain('On December 3, 2026 the App changed how it keeps your songs. A copy of them as they were is still on this device.')
        expect(text()).not.toContain('Restore them')
        button('Download the copy').click()
        await vi.waitFor(() => expect(toasts()).toEqual([['Downloaded your songs', undefined]]))
        expect(hand).toHaveBeenCalledTimes(1)
        expect(await (hand.mock.calls[0][0] as Blob).text()).toBe('[{"name":"Old Song"}]')
    })

    it('says it without a date when the date of the update is not known', async () => {
        const {copy} = fakeCopy([summary({movedAt: null})])
        section(copy)
        await vi.waitFor(() => expect(text()).toContain('The App changed how it keeps your songs. A copy of them as they were is still on this device.'))
    })

    it('reads the copy again once the songs are ready, when it was read while they were being updated', async () => {
        let isReady = () => {}
        const {copy} = fakeCopy([summary({movedAt: null, damaged: null}), summary({damaged: [{id: 'd1', name: 'Damaged Notes'}]})])
        section(copy, 'panel', integrity(), vi.fn(), () => new Promise<void>(resolve => (isReady = resolve)))
        await vi.waitFor(() => expect(text()).toContain('The App changed how it keeps your songs.'))
        expect(text()).not.toContain('Restore them')
        isReady()
        await vi.waitFor(() => expect(text()).toContain('On December 3, 2026'))
        expect(text()).toContain('Damaged Notes')
        expect(text()).toContain('Restore them')
    })

    it('lists the songs by name and restores them one at a time, saying how many were restored and how many not, then reads again', async () => {
        const {copy, restoredDamaged, restoredSkipped} = fakeCopy(
            [
                summary({
                    skipped: [
                        {key: 4, position: 4, name: 'Skipped One', inCopy: true},
                        {key: 9, position: 9, name: null, inCopy: false},
                    ],
                    damaged: [
                        {id: 'd1', name: 'Damaged Notes'},
                        {id: 'd2', name: 'Damaged Edited'},
                    ],
                }),
                summary({skipped: [{key: 9, position: 9, name: null, inCopy: false}], damaged: []}),
            ],
            {
                skipped: [{restored: true, id: 'n4', what: 'song'}, {restored: false, reason: 'notInCopy'}],
                damaged: {d2: {restored: true, id: 'd2', what: 'song'}},
            }
        )
        const refresh = section(copy, 'panel')
        await vi.waitFor(() => expect(text()).toContain('Songs that could not be updated'))
        expect(text()).toContain('Skipped One')
        expect(text()).toContain('Unnamed')
        expect(text()).toContain('Damaged songs')
        expect(text()).toContain('Damaged Notes')
        expect(text()).toContain('Damaged Edited')

        button('Restore them').click()
        await vi.waitFor(() => expect(text()).toContain('Restored 3 songs'))
        expect(restoredSkipped).toEqual([4, 9])
        expect(restoredDamaged).toEqual(['d1', 'd2'])
        const said = target.querySelector('[role="status"]')!.textContent!.replace(/\s+/g, ' ')
        expect(said).toContain('Damaged Edited was restored as it was before the update')
        expect(said).not.toContain('Damaged Notes was restored')
        expect(said).not.toContain('Skipped One was restored')
        expect(said).toContain('1 song could not be restored')
        expect(refresh).toHaveBeenCalledTimes(1)
        // read again: only the song that is gone from the copy is left
        await vi.waitFor(() => expect(text()).not.toContain('Damaged songs'))
        expect(text()).not.toContain('Skipped One')
    })

    // Review 3 of 2026-12-10: sync waits for the songs the update skipped until they are restored or
    // left, and leaving them is asked first, in words that say what it means.
    it('continues without the songs the update skipped only once the person says so, then says so and how many the copy keeps', async () => {
        const waiting = summary({skipped: [{key: 4, position: 4, name: 'Skipped One', inCopy: true}, {key: 5, position: 5, name: 'Skipped Two', inCopy: true}]})
        const {copy, left, restoredSkipped} = fakeCopy([waiting, summary({left: 2})])
        const asked: string[] = []
        let answer = false
        const confirm = vi.fn(async (question: string) => {
            asked.push(question)
            return answer
        })
        show(SongsCopySection, {look: 'panel', copy, integrity: integrity(), refresh: vi.fn(), ready: () => new Promise(() => {}), confirm})
        await vi.waitFor(() => expect(text()).toContain('Skipped One'))
        expect(text()).toContain('Restore them')

        button('Continue without them').click()
        await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
        expect(asked[0]).toBe('Continue without the 2 songs that could not be updated? They stay in the copy from before the update, which you can download from this page. Those in your account come back as your account has them, and changes to them that were not yet sent to your account are not kept.')
        await Promise.resolve()
        expect(left()).toBe(0)

        answer = true
        button('Continue without them').click()
        await vi.waitFor(() => expect(left()).toBe(1))
        await vi.waitFor(() => expect(text()).toContain('2 songs that could not be updated were left in this copy.'))
        expect(text()).toContain('Continued without 2 songs. They are still in the copy from before the update.')
        expect(restoredSkipped).toEqual([])
        expect(text()).not.toContain('Skipped One')
        expect(text()).not.toContain('Continue without them')
    })

    it('offers the notes found without their song as a file, one record at a time', async () => {
        const hand = vi.spyOn(FileDownloader, 'download').mockImplementation(() => {})
        const records = [{id: 'o1', fields: {columns: []}}, {id: 'o2', fields: {notes: [1]}}] as unknown as SongNotesRecord[]
        const {copy} = fakeCopy([summary()])
        section(copy, 'panel', integrity(2, records))
        await vi.waitFor(() => expect(text()).toContain('Notes of 2 songs were found without the rest of the song. You can download them as a file.'))
        button('Download them').click()
        await vi.waitFor(() => expect(toasts()).toEqual([['Notes downloaded', undefined]]))
        const file = hand.mock.calls[0][0] as Blob
        expect(JSON.parse(await file.text())).toEqual(records)
        expect(hand.mock.calls[0][1]).toMatch(/_Notes_\d{4}-\d{2}-\d{2}\.json$/)
    })

    it('works on the error page when the songs could not be opened: read raw, nothing to restore, the download still works', async () => {
        const hand = vi.spyOn(FileDownloader, 'download').mockImplementation(() => {})
        const {copy} = fakeCopy([summary({read: 'raw', damaged: null, skipped: [{key: 4, position: 4, name: 'Skipped One', inCopy: true}]})])
        // A count of the start's check is not read raw.
        section(copy, 'plain', integrity(5))
        await vi.waitFor(() => expect(text()).toContain('Your songs from before the update'))
        expect(target.querySelector('h2')?.textContent).toBe('Your songs from before the update')
        expect(text()).toContain('Skipped One')
        expect(text()).not.toContain('Damaged songs')
        expect(text()).not.toContain('Restore them')
        expect(text()).not.toContain('Notes of')
        button('Download the copy').click()
        await vi.waitFor(() => expect(hand).toHaveBeenCalledTimes(1))
    })

    // Review of 2026-12-10, finding 5: opened while the songs could not be opened, the section
    // never read the copy again once Try again worked.
    it('reads the copy again once the songs are ready, when it was read raw while they could not be opened', async () => {
        let isReady = () => {}
        const {copy} = fakeCopy([
            summary({read: 'raw', movedAt: null, damaged: null}),
            summary({damaged: [{id: 'd1', name: 'Damaged Notes'}]}),
        ])
        section(copy, 'plain', integrity(2), vi.fn(), () => new Promise<void>(resolve => (isReady = resolve)))
        await vi.waitFor(() => expect(text()).toContain('The App changed how it keeps your songs.'))
        expect(text()).not.toContain('Restore them')
        expect(text()).not.toContain('Notes of')
        isReady()
        await vi.waitFor(() => expect(text()).toContain('On December 3, 2026'))
        expect(text()).toContain('Damaged Notes')
        expect(text()).toContain('Restore them')
        expect(text()).toContain('Notes of 2 songs were found without the rest of the song.')
    })

    it('reads the copy again once the songs are ready, when the first read failed', async () => {
        let isReady = () => {}
        vi.spyOn(console, 'error').mockImplementation(() => {})
        let reads = 0
        const {copy: inner} = fakeCopy([summary({damaged: [{id: 'd1', name: 'Damaged Notes'}]})])
        const copy: LegacyCopy = {
            ...inner,
            summary: async () => {
                if (reads++ === 0) throw new Error('the songs could not be opened')
                return inner.summary()
            },
        }
        const ready = vi.fn(() => new Promise<void>(resolve => (isReady = resolve)))
        section(copy, 'panel', integrity(), vi.fn(), ready)
        await vi.waitFor(() => expect(ready).toHaveBeenCalled())
        expect(reads).toBe(1)
        flushSync()
        expect(text()).toBe('')
        isReady()
        await vi.waitFor(() => expect(text()).toContain('Damaged Notes'))
        expect(text()).toContain('Restore them')
        expect(reads).toBe(2)
    })

    it('reads the copy once when the first read, through the songs, was after the update', async () => {
        let reads = 0
        const {copy: inner} = fakeCopy([summary()])
        const copy: LegacyCopy = {...inner, summary: () => (reads++, inner.summary())}
        const ready = vi.fn(async () => {})
        section(copy, 'panel', integrity(), vi.fn(), ready)
        await vi.waitFor(() => expect(text()).toContain('On December 3, 2026'))
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(reads).toBe(1)
        expect(ready).not.toHaveBeenCalled()
    })

    // Review of 2026-12-10, finding 5: the notes without their song are in the new stores, not in
    // the copy, and were not offered while the copy held no song.
    it('offers the notes found without their song when the copy holds no song, and nothing of the copy', async () => {
        const hand = vi.spyOn(FileDownloader, 'download').mockImplementation(() => {})
        const records = [{id: 'o1', fields: {columns: []}}] as unknown as SongNotesRecord[]
        const {copy} = fakeCopy([summary({songs: 0})])
        for (const look of ['panel', 'plain'] as const) {
            section(copy, look, integrity(1, records))
            await vi.waitFor(() => expect(text()).toContain('Notes of 1 song were found without the rest of the song.'))
            expect(text()).toContain('Notes found without their song')
            expect(text()).not.toContain('Your songs from before the update')
            expect(text()).not.toContain('Download the copy')
        }
        expect(target.querySelector('h2')?.textContent).toBe('Notes found without their song')
        button('Download them').click()
        await vi.waitFor(() => expect(hand).toHaveBeenCalledTimes(1))
        expect(JSON.parse(await (hand.mock.calls[0][0] as Blob).text())).toEqual(records)
    })

    // Review of 2026-12-10, finding 2: a damaged song restored from the copy behind sync's back left
    // sync saying the song was in the account as it is here.
    // Review 2 of 2026-12-10, finding 1: the copy from before the update went over newer content in
    // the account when the account could not be reached.
    it('restores nothing of a damaged song the account holds and cannot reach now, and says it needs a connection', async () => {
        const {copy, restoredDamaged} = fakeCopy([summary({damaged: [{id: 'd1', name: 'In Account'}, {id: 'd2', name: 'Only Copy'}]})])
        const sync = {
            fromAccount: vi.fn(async (id: string) => id === 'd1' ? 'unreachable' as const : 'not-in-account' as const),
            written: vi.fn(async (_id: string, write: () => Promise<unknown>) => { await write() }),
        }
        show(SongsCopySection, {look: 'panel', copy, integrity: integrity(), refresh: vi.fn(), ready: () => new Promise(() => {}), sync})
        await vi.waitFor(() => expect(text()).toContain('In Account'))
        button('Restore them').click()
        await vi.waitFor(() => expect(text()).toContain('Restored 1 song'))
        expect(restoredDamaged).toEqual(['d2'])
        expect(sync.written.mock.calls.map(call => call[0])).toEqual(['d2'])
        const said = target.querySelector('[role="status"]')!.textContent!.replace(/\s+/g, ' ')
        expect(said).toContain('In Account is in your account. Connect to the internet to restore it.')
        expect(said).not.toContain('In Account was restored')
    })

    // Review 2 of 2026-12-10, finding 9: with no song in the copy, the damaged songs were hidden.
    it('lists the damaged songs with Restore them when the copy holds no song, and leaves the copy\'s own part out', async () => {
        const {copy} = fakeCopy([summary({songs: 0, damaged: [{id: 'd1', name: 'Post Update Song'}]}), summary({songs: 0})])
        const sync = {fromAccount: vi.fn(async () => 'healed' as const), written: vi.fn()}
        show(SongsCopySection, {look: 'panel', copy, integrity: integrity(), refresh: vi.fn(), ready: () => new Promise(() => {}), sync})
        await vi.waitFor(() => expect(text()).toContain('Post Update Song'))
        expect(text()).toContain('Damaged songs')
        expect(text()).not.toContain('Download the copy')
        expect(text()).not.toContain('Your songs from before the update')
        button('Restore them').click()
        await vi.waitFor(() => expect(text()).toContain('Post Update Song was restored from your account'))
        expect(sync.fromAccount).toHaveBeenCalledWith('d1')
    })

    it('restores a damaged song from the account first, and from the copy as an edit sync is told of', async () => {
        const {copy, restoredDamaged} = fakeCopy(
            [summary({damaged: [{id: 'd1', name: 'In Account'}, {id: 'd2', name: 'Only Copy'}]}), summary()],
            {damaged: {d2: {restored: true, id: 'd2', what: 'song'}}}
        )
        const written: [string, string][] = []
        const sync = {
            fromAccount: vi.fn(async (id: string) => id === 'd1' ? 'healed' as const : 'not-in-account' as const),
            written: vi.fn(async (id: string, write: () => Promise<unknown>, what: 'content' | 'details') => {
                written.push([id, what])
                expect(restoredDamaged).not.toContain(id)
                await write()
                // the restore ran inside sync's write
                expect(restoredDamaged).toContain(id)
            }),
        }
        const refresh = vi.fn()
        show(SongsCopySection, {look: 'panel', copy, integrity: integrity(), refresh, ready: () => new Promise(() => {}), sync})
        await vi.waitFor(() => expect(text()).toContain('Only Copy'))
        button('Restore them').click()
        await vi.waitFor(() => expect(text()).toContain('Restored 2 songs'))
        expect(sync.fromAccount.mock.calls.map(call => call[0])).toEqual(['d1', 'd2'])
        expect(restoredDamaged).toEqual(['d2'])
        expect(written).toEqual([['d2', 'content']])
        const said = target.querySelector('[role="status"]')!.textContent!.replace(/\s+/g, ' ')
        expect(said).toContain('In Account was restored from your account')
        expect(said).toContain('Only Copy was restored as it was before the update')
        expect(said).not.toContain('In Account was restored as it was')
        expect(refresh).toHaveBeenCalledTimes(1)
    })
})
