import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// A backup of the songs with a damaged song among them (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 1.4: "The backup download tells the person
// when `each` left damaged songs out"): the file is still handed over, without the damaged song,
// and a warning says how many were left out and where to restore them. The Player's Songs panel's
// backup (downloadSongsBackup) and the Backup page's two song downloads.

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: '', asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/backup'), state: {}, status: 200}}))

import {library, libraryReady} from '$core/Services/library'
import {songService} from '$core/Services/SongService'
import {fileService} from '$core/Services/FileService'
import {logger} from '$stores/LoggerStore.svelte'
import {downloadSongsBackup} from '../src/lib/components/pages/Player/playerSongFiles'
import BackupPage from '../src/routes/backup/+page.svelte'
import {buildComposedSong} from './builders'

const LEFT_OUT_HEADING = 'Some songs were left out'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let ids: {healthy: string, damaged: string[]}
let downloaded: unknown[][]

const text = () => target.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const toasts = () => logger.toasts.map(toast => ({type: toast.type, heading: toast.heading, text: toast.text}))

/** A song whose notes are gone: its read whole rejects with SongDamaged. */
async function damagedSong(name: string): Promise<string> {
    const id = await songService.addSong({...buildComposedSong().serialize(), name})
    await library.db.call(db => db.songNotes.delete(id))
    return id
}

/** The ids of the songs in the file handed over last. */
function songIdsDownloaded(): unknown[] {
    const files = downloaded.at(-1) ?? []
    return files.flatMap(file => typeof file === 'object' && file !== null && 'data' in file ? [(file as {id?: unknown}).id] : [])
}

beforeAll(async () => {
    library.start()
    await libraryReady()
})

beforeEach(async () => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    await songService._clearAll()
    downloaded = []
    vi.spyOn(fileService, 'downloadFiles').mockImplementation((files: unknown[]) => {
        downloaded.push(files)
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const healthy = await songService.addSong({...buildComposedSong().serialize(), name: 'Healthy Song'})
    ids = {healthy, damaged: [await damagedSong('Damaged Song')]}
})

afterEach(async () => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    logger.clearToasts()
    logger.hidePill()
    vi.restoreAllMocks()
    await songService._clearAll()
})

describe('the Player\'s Songs panel\'s backup (downloadSongsBackup)', () => {
    it('hands over the file without the damaged song, and says one damaged song was left out', async () => {
        expect(await downloadSongsBackup()).toEqual(ids.damaged)
        expect(downloaded).toHaveLength(1)
        expect(songIdsDownloaded()).toEqual([ids.healthy])
        expect(toasts()).toContainEqual({type: 'success', heading: 'Song backup downloaded', text: undefined})
        expect(toasts()).toContainEqual({
            type: 'warn',
            heading: LEFT_OUT_HEADING,
            text: '1 damaged song is not in the backup. You can restore it from the Backup page.',
        })
    })

    it('counts every damaged song left out', async () => {
        ids.damaged.push(await damagedSong('Another Damaged Song'))
        await downloadSongsBackup()
        expect(songIdsDownloaded()).toEqual([ids.healthy])
        expect(toasts()).toContainEqual({
            type: 'warn',
            heading: LEFT_OUT_HEADING,
            text: '2 damaged songs are not in the backup. You can restore them from the Backup page.',
        })
    })

    it('says nothing of it when no song is damaged', async () => {
        await songService._clearAll()
        await songService.addSong({...buildComposedSong().serialize(), name: 'Healthy Song'})
        await downloadSongsBackup()
        expect(downloaded).toHaveLength(1)
        expect(toasts().some(toast => toast.heading === LEFT_OUT_HEADING)).toBe(false)
    })
})

describe('the Backup page\'s song downloads', () => {
    it.each([
        ['Download all backup', 'Downloaded backup'],
        ['Download songs backup', 'Downloaded songs backup'],
    ])('"%s" hands over the file without the damaged song, and says one was left out', async (label, done) => {
        mounted = mount(BackupPage, {target, props: {}})
        flushSync()
        const button = [...target.querySelectorAll('button')].find(each => each.textContent?.trim().startsWith(label))
        if (button === undefined) throw new Error(`no "${label}" in: ${text()}`)
        button.click()
        await vi.waitFor(() => expect(toasts().some(toast => toast.heading === done)).toBe(true))
        expect(downloaded).toHaveLength(1)
        expect(songIdsDownloaded()).toEqual([ids.healthy])
        expect(toasts()).toContainEqual({
            type: 'warn',
            heading: LEFT_OUT_HEADING,
            text: '1 damaged song is not in the backup. You can restore it from the Backup page.',
        })
    })
})
