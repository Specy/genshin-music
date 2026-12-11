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
import type {IntegrityReport} from '$core/Services/Database/integrity'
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
    type Fake = {copy: LegacyCopy, restoredDamaged: string[]}

    function fakeCopy(summaries: CopySummary[], answers: {damaged?: Record<string, Restored>} = {}): Fake {
        const restoredDamaged: string[] = []
        let read = 0
        let running = 0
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
        }
        return {copy, restoredDamaged}
    }

    const summary = (over: Partial<CopySummary> = {}): CopySummary => ({
        read: 'dexie',
        songs: 3,
        folders: 0,
        movedAt: Date.UTC(2026, 11, 3, 12),
        skipped: 0,
        damaged: [],
        ...over,
    })

    function section(
        copy: LegacyCopy,
        look: 'panel' | 'plain' = 'panel',
        refresh = vi.fn(),
        ready: () => Promise<void> = () => new Promise(() => {})
    ) {
        show(SongsCopySection, {look, copy, refresh, ready})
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

    // Review of the cuts, finding 6: a record of the copy the browser can no longer read is left out
    // of the file. Someone told only "downloaded" may clear the browser's storage believing every
    // song is in the file.
    it('says how many songs could not be read and are not in the file, and that there was nothing else when no song could', async () => {
        const hand = vi.spyOn(FileDownloader, 'download').mockImplementation(() => {})
        const {copy} = fakeCopy([summary()])
        const pieces = [
            [
                {list: 'songs', key: 1, json: '{"name":"Old Song"}'},
                {list: 'songs', key: 2, json: null},
                {list: 'songs', key: 3, json: null},
            ],
            [{list: 'songs', key: 2, json: null}],
            [{list: 'folders', key: 1, json: '{"name":"A folder"}'}, {list: 'songs', key: 2, json: null}],
        ] as const
        let download = 0
        copy.pieces = async function* () {
            yield* pieces[download++]
        }
        section(copy)
        await vi.waitFor(() => expect(text()).toContain('Download the copy'))

        button('Download the copy').click()
        await vi.waitFor(() => expect(toasts()).toHaveLength(2))
        expect(toasts()).toEqual([
            ['Downloaded your songs', undefined],
            ['Some songs were left out', '2 songs could not be read and are not in the file.'],
        ])
        expect(await (hand.mock.calls[0][0] as Blob).text()).toBe('[{"name":"Old Song"}]')
        logger.clearToasts()

        button('Download the copy').click()
        await vi.waitFor(() => expect(toasts()).toHaveLength(1))
        expect(toasts()).toEqual([['Couldn\'t download your songs', '1 song could not be read, and there was nothing else to download.']])
        expect(hand).toHaveBeenCalledTimes(1)
        logger.clearToasts()

        // A file of folders alone, with the one song left out.
        button('Download the copy').click()
        await vi.waitFor(() => expect(toasts()).toHaveLength(2))
        expect(toasts()).toEqual([
            ['Downloaded your songs', undefined],
            ['Some songs were left out', '1 song could not be read and is not in the file.'],
        ])
    })

    it('says it without a date when the date of the update is not known', async () => {
        const {copy} = fakeCopy([summary({movedAt: null})])
        section(copy)
        await vi.waitFor(() => expect(text()).toContain('The App changed how it keeps your songs. A copy of them as they were is still on this device.'))
    })

    it('reads the copy again once the songs are ready, when it was read while they were being updated', async () => {
        let isReady = () => {}
        const {copy} = fakeCopy([summary({movedAt: null, damaged: null}), summary({damaged: [{id: 'd1', name: 'Damaged Notes'}]})])
        section(copy, 'panel', vi.fn(), () => new Promise<void>(resolve => (isReady = resolve)))
        await vi.waitFor(() => expect(text()).toContain('The App changed how it keeps your songs.'))
        expect(text()).not.toContain('Restore them')
        isReady()
        await vi.waitFor(() => expect(text()).toContain('On December 3, 2026'))
        expect(text()).toContain('Damaged Notes')
        expect(text()).toContain('Restore them')
    })

    it('lists the damaged songs by name and restores them one at a time, saying how many were restored and how many not, then reads again', async () => {
        const {copy, restoredDamaged} = fakeCopy(
            [
                summary({
                    damaged: [
                        {id: 'd1', name: 'Damaged Notes'},
                        {id: 'd2', name: 'Damaged Edited'},
                        {id: 'd3', name: null},
                    ],
                }),
                summary({damaged: []}),
            ],
            {
                damaged: {d2: {restored: true, id: 'd2', what: 'song'}, d3: {restored: false, reason: 'notInCopy'}},
            }
        )
        const refresh = section(copy, 'panel')
        await vi.waitFor(() => expect(text()).toContain('Damaged songs'))
        expect(text()).toContain('Damaged Notes')
        expect(text()).toContain('Damaged Edited')
        expect(text()).toContain('Unnamed')

        button('Restore them').click()
        await vi.waitFor(() => expect(text()).toContain('Restored 2 songs'))
        expect(restoredDamaged).toEqual(['d1', 'd2', 'd3'])
        const said = target.querySelector('[role="status"]')!.textContent!.replace(/\s+/g, ' ')
        expect(said).toContain('Damaged Edited was restored as it was before the update')
        expect(said).not.toContain('Damaged Notes was restored')
        expect(said).toContain('1 song could not be restored')
        expect(refresh).toHaveBeenCalledTimes(1)
        await vi.waitFor(() => expect(text()).not.toContain('Damaged songs'))
    })

    // Cut 3 of 2026-12-11: a song the update could not copy is counted and said, and nothing is
    // offered for it: there is nothing to restore it from (its record is what could not be read).
    it('says how many songs the update could not move, with nothing to press for them', async () => {
        const {copy} = fakeCopy([summary({skipped: 2})])
        section(copy, 'panel')
        await vi.waitFor(() => expect(text()).toContain('The update could not move 2 songs. Those that can still be read are in this copy.'))
        expect(text()).not.toContain('Restore them')
        expect(text()).not.toContain('Continue without them')
        expect([...target.querySelectorAll('button')].map(each => each.textContent?.trim())).toEqual(['Download the copy'])
    })

    it('says one such song in the singular', async () => {
        const {copy} = fakeCopy([summary({skipped: 1})])
        section(copy, 'panel')
        await vi.waitFor(() => expect(text()).toContain('The update could not move 1 song. If it can still be read, it is in this copy.'))
    })

    it('works on the error page when the songs could not be opened: read raw, nothing to restore, the download still works', async () => {
        const hand = vi.spyOn(FileDownloader, 'download').mockImplementation(() => {})
        const {copy} = fakeCopy([summary({read: 'raw', damaged: null, skipped: 1})])
        section(copy, 'plain')
        await vi.waitFor(() => expect(text()).toContain('Your songs from before the update'))
        expect(target.querySelector('h2')?.textContent).toBe('Your songs from before the update')
        expect(text()).toContain('The update could not move 1 song.')
        expect(text()).not.toContain('Damaged songs')
        expect(text()).not.toContain('Restore them')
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
        section(copy, 'plain', vi.fn(), () => new Promise<void>(resolve => (isReady = resolve)))
        await vi.waitFor(() => expect(text()).toContain('The App changed how it keeps your songs.'))
        expect(text()).not.toContain('Restore them')
        isReady()
        await vi.waitFor(() => expect(text()).toContain('On December 3, 2026'))
        expect(text()).toContain('Damaged Notes')
        expect(text()).toContain('Restore them')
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
        section(copy, 'panel', vi.fn(), ready)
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
        section(copy, 'panel', vi.fn(), ready)
        await vi.waitFor(() => expect(text()).toContain('On December 3, 2026'))
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(reads).toBe(1)
        expect(ready).not.toHaveBeenCalled()
    })

    // Review of 2026-12-10, finding 2: a damaged song restored from the copy behind sync's back left
    // sync saying the song was in the account as it is here.
    // Review 2 of 2026-12-10, finding 1: the copy from before the update went over newer content in
    // the account when the account could not be reached.
    it('restores nothing of a damaged song in the account that cannot be fetched now, and says so', async () => {
        const {copy, restoredDamaged} = fakeCopy([summary({damaged: [{id: 'd1', name: 'In Account'}, {id: 'd2', name: 'Only Copy'}]})])
        const sync = {
            fetchAgain: vi.fn(async (id: string) => id === 'd1' ? 'not-now' as const : 'not-in-account' as const),
            written: vi.fn(async (_id: string, write: () => Promise<unknown>) => { await write() }),
        }
        show(SongsCopySection, {look: 'panel', copy, refresh: vi.fn(), ready: () => new Promise(() => {}), sync})
        await vi.waitFor(() => expect(text()).toContain('In Account'))
        button('Restore them').click()
        await vi.waitFor(() => expect(text()).toContain('Restored 1 song'))
        expect(restoredDamaged).toEqual(['d2'])
        expect(sync.written.mock.calls.map(call => call[0])).toEqual(['d2'])
        const said = target.querySelector('[role="status"]')!.textContent!.replace(/\s+/g, ' ')
        expect(said).toContain('In Account is in your account and could not be fetched now. Try again when the App can reach your account.')
        expect(said).not.toContain('In Account was restored')
    })

    // Review 2 of 2026-12-10, finding 9: with no song in the copy, the damaged songs were hidden.
    it('lists the damaged songs with Restore them when the copy holds no song, and leaves the copy\'s own part out', async () => {
        const {copy} = fakeCopy([summary({songs: 0, damaged: [{id: 'd1', name: 'Post Update Song'}]}), summary({songs: 0})])
        const sync = {fetchAgain: vi.fn(async () => 'whole' as const), written: vi.fn()}
        show(SongsCopySection, {look: 'panel', copy, refresh: vi.fn(), ready: () => new Promise(() => {}), sync})
        await vi.waitFor(() => expect(text()).toContain('Post Update Song'))
        expect(text()).toContain('Damaged songs')
        expect(text()).not.toContain('Download the copy')
        expect(text()).not.toContain('Your songs from before the update')
        button('Restore them').click()
        await vi.waitFor(() => expect(text()).toContain('Post Update Song was fetched again from your account'))
        expect(sync.fetchAgain).toHaveBeenCalledWith('d1')
    })

    it('fetches a damaged song in the account again from there, and restores one only on this device from the copy, as an edit sync is told of', async () => {
        const {copy, restoredDamaged} = fakeCopy(
            [summary({damaged: [{id: 'd1', name: 'In Account'}, {id: 'd2', name: 'Only Copy'}]}), summary()],
            {damaged: {d2: {restored: true, id: 'd2', what: 'song'}}}
        )
        const written: [string, string][] = []
        const sync = {
            fetchAgain: vi.fn(async (id: string) => id === 'd1' ? 'whole' as const : 'not-in-account' as const),
            written: vi.fn(async (id: string, write: () => Promise<unknown>, what: 'content' | 'details') => {
                written.push([id, what])
                expect(restoredDamaged).not.toContain(id)
                await write()
                // the restore ran inside sync's write
                expect(restoredDamaged).toContain(id)
            }),
        }
        const refresh = vi.fn()
        show(SongsCopySection, {look: 'panel', copy, refresh, ready: () => new Promise(() => {}), sync})
        await vi.waitFor(() => expect(text()).toContain('Only Copy'))
        button('Restore them').click()
        await vi.waitFor(() => expect(text()).toContain('Restored 2 songs'))
        expect(sync.fetchAgain.mock.calls.map(call => call[0])).toEqual(['d1', 'd2'])
        expect(restoredDamaged).toEqual(['d2'])
        expect(written).toEqual([['d2', 'content']])
        const said = target.querySelector('[role="status"]')!.textContent!.replace(/\s+/g, ' ')
        expect(said).toContain('In Account was fetched again from your account')
        expect(said).toContain('Only Copy was restored as it was before the update')
        expect(said).not.toContain('In Account was restored as it was')
        expect(refresh).toHaveBeenCalledTimes(1)
    })

    describe('hearing the library\'s integrity answers', () => {
        /** A fake of `integrity.watch`, whose answers `tell` sends to every listener. */
        function hearing() {
            const listeners = new Set<(report: IntegrityReport) => void>()
            return {
                integrity: {watch: (listener: (report: IntegrityReport) => void) => {
                    listeners.add(listener)
                    return () => { listeners.delete(listener) }
                }},
                tell: (...damaged: string[]) => {
                    for (const listener of [...listeners]) listener({damaged, orphanNotes: 0, checkedAt: Date.now()})
                },
                get listening() { return listeners.size },
            }
        }

        function counted(summaries: CopySummary[]) {
            const fake = fakeCopy(summaries)
            const counts = {reads: 0}
            const copy: LegacyCopy = {...fake.copy, summary: () => (counts.reads++, fake.copy.summary())}
            return {...fake, copy, counts}
        }

        const sync = {
            fetchAgain: vi.fn(async () => 'not-in-account' as const),
            written: vi.fn(async (_id: string, write: () => Promise<unknown>) => { await write() }),
        }

        // A read on this page (a backup, say) found a song damaged: listed at once, with Restore them.
        it('reads the copy again when an answer names a damaged song it does not list, and not for what it lists already', async () => {
            const heard = hearing()
            const {copy, counts} = counted([summary(), summary({damaged: [{id: 'd1', name: 'Found On This Page'}]})])
            show(SongsCopySection, {look: 'panel', copy, integrity: heard.integrity, refresh: vi.fn(), ready: async () => {}, sync})
            await vi.waitFor(() => expect(text()).toContain('On December 3, 2026'))
            expect(counts.reads).toBe(1)
            expect(text()).not.toContain('Restore them')

            heard.tell()
            await new Promise(resolve => setTimeout(resolve, 10))
            expect(counts.reads).toBe(1)

            heard.tell('d1')
            await vi.waitFor(() => expect(text()).toContain('Found On This Page'))
            expect(text()).toContain('Restore them')
            expect(counts.reads).toBe(2)
            heard.tell('d1')
            await new Promise(resolve => setTimeout(resolve, 10))
            expect(counts.reads).toBe(2)

            unmount(mounted!)
            mounted = null
            expect(heard.listening).toBe(0)
        })

        it('reads nothing again while a restore runs, and once when it ends', async () => {
            const heard = hearing()
            const {copy: inner, counts} = counted([
                summary({damaged: [{id: 'd1', name: 'Being Restored'}]}),
                summary({damaged: []}),
            ])
            let release = () => {}
            const held = new Promise<void>(resolve => (release = resolve))
            const copy: LegacyCopy = {...inner, restoreDamaged: async id => {
                await held
                return inner.restoreDamaged(id)
            }}
            show(SongsCopySection, {look: 'panel', copy, integrity: heard.integrity, refresh: vi.fn(), ready: async () => {}, sync})
            await vi.waitFor(() => expect(text()).toContain('Being Restored'))
            button('Restore them').click()
            await vi.waitFor(() => expect(text()).toContain('Restoring'))
            heard.tell('d1', 'd2')
            heard.tell()
            await new Promise(resolve => setTimeout(resolve, 10))
            expect(counts.reads).toBe(1)
            release()
            await vi.waitFor(() => expect(text()).toContain('Restored 1 song'))
            await new Promise(resolve => setTimeout(resolve, 10))
            expect(counts.reads).toBe(2)
            expect(text()).not.toContain('Being Restored')
        })
    })
})
