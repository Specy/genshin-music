import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The page a Share Link opens (the share-links design, "The page a Share Link opens"; the music
// Apps' decision 0023): the title the service let through and never the file's own name, the facts
// worked out from the file on this device, "Add to my songs" only on this device as a copy, the note
// this device keeps of it ("Open my copy", "Add the new version"), Report with the link's own kind,
// and the page of a link that no longer works. Against the stand-in of the music App Service
// (test/musicHarness.svelte.ts).

const where = vi.hoisted(() => ({params: {} as Record<string, string | undefined>}))
vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({
    page: {
        url: new URL('http://localhost/shared'),
        state: {},
        status: 200,
        get params() {
            return where.params
        },
    },
}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {ANA, startHarness, testSync, type Harness} from './musicHarness.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {addShared, noteOf, readSharedFile, sharedFacts} from '../src/lib/music/sharedSong'
import {parseShareNote, shareNotes, shareNotesOf} from '../src/lib/music/shareNotes'
import {report, reportDialog} from '../src/lib/music/report.svelte'
import SharedSongPage from '../src/lib/components/music/SharedSongPage.svelte'
import SharedLinkGone from '../src/lib/components/music/SharedLinkGone.svelte'
import {buildComposedSong} from './builders'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let harness: Harness | null = null

function songFile(name: string, columns = 40): File {
    const song = buildComposedSong()
    for (let column = 0; column < columns; column++) song.columns[column] = song.columns[0].clone()
    return new File([encodeSongFile({...song.serialize(), name, folderId: 'folder-of-ana'})], 'song.json.gz', {type: 'application/gzip'})
}

/** Ana's song in her account, shared, and nobody signed in on this device: its link's ID. */
async function sharedByAna(h: Harness, name: string): Promise<string> {
    h.standIn.signInAs(ANA)
    const put = await h.standIn.service.songs.put({id: 's1', startedFrom: 0, file: songFile(name)})
    if (!put.ok) throw new Error(put.error.code)
    const made = await h.standIn.service.shares.create({songId: 's1'})
    if (!made.ok) throw new Error(made.error.code)
    return made.value.id
}

/** A new version of Ana's shared song. */
async function editedByAna(h: Harness, name: string, startedFrom: number) {
    h.standIn.signInAs(ANA)
    const put = await h.standIn.service.songs.put({id: 's1', startedFrom, file: songFile(name, 60)})
    if (!put.ok) throw new Error(put.error.code)
}

function show(link: string, slug?: string) {
    where.params = {shared: 'shared', id: link, slug}
    mounted = mount(SharedSongPage, {target, props: {initial: null}})
    flushSync()
}

const text = () => target.textContent?.replace(/\s+/g, ' ') ?? ''
const buttons = () => [...target.querySelectorAll('button')].map(button => button.textContent?.replace(/\s+/g, ' ').trim())
const button = (words: string) => {
    const found = [...target.querySelectorAll('button')].find(one => one.textContent?.includes(words))
    if (found === undefined) throw new Error(`no button "${words}"`)
    return found
}

beforeEach(async () => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    localStorage.clear()
    harness = await startHarness({signedIn: false})
})

afterEach(async () => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    harness?.stop()
    harness = null
    await songService._clearAll()
    vi.restoreAllMocks()
})

describe('the note kept of a song added from a link', () => {
    it('keeps the song and version for each link, reads back only what it wrote, and forgets', async () => {
        const notes = shareNotesOf({name: 'test_share_notes_1'})
        expect(await notes.note('A'.repeat(22))).toBeNull()
        await notes.keep('A'.repeat(22), {songId: 'song-1', version: 3})
        expect(await notes.note('A'.repeat(22))).toEqual({songId: 'song-1', version: 3})
        await notes.forget('A'.repeat(22))
        expect(await notes.note('A'.repeat(22))).toBeNull()
        expect(parseShareNote({songId: '', version: 1})).toBeNull()
        expect(parseShareNote({songId: 'x', version: -1})).toBeNull()
        expect(parseShareNote('x')).toBeNull()
    })

    it('remembers nothing where no database opens, and never throws', async () => {
        const notes = shareNotesOf({name: 'test_share_notes_2', factory: () => null})
        await notes.keep('A'.repeat(22), {songId: 'song-1', version: 1})
        expect(await notes.note('A'.repeat(22))).toBeNull()
    })
})

describe('a shared song, read and added', () => {
    it('reads the file at the page\'s version, works out its facts, and adds a copy only on this device', async () => {
        const h = harness!
        const id = await sharedByAna(h, 'Starfall Overture')
        h.standIn.endSignIn()
        const page = await h.standIn.service.public.shares.get({id})
        if (!page.ok) throw new Error(page.error.code)
        const read = await readSharedFile(h.standIn.service, page.value)
        if (!read.ok) throw new Error(read.kind)
        expect(read.song.name).toBe('Starfall Overture')
        const facts = await sharedFacts(read.song)
        expect(facts).toMatchObject({kind: 'composed', game: page.value.game})
        expect(facts?.instruments.length).toBeGreaterThan(0)
        const notes = shareNotesOf({name: 'test_share_notes_3'})
        const songId = await addShared(page.value, read.song, notes)
        if (songId === null) throw new Error('not added')
        const stored = await songService.getSongById(songId)
        // Its own name, in no folder, remembering nothing of the Song Library it was not published as.
        expect(stored).toMatchObject({name: 'Starfall Overture', folderId: null})
        expect(await notes.note(id)).toEqual({songId, version: page.value.version})
        expect(await noteOf(id, notes)).toEqual({songId, version: page.value.version})
        // A song whose note is kept but is gone: the note goes with it.
        await songService.removeSong(songId)
        expect(await noteOf(id, notes)).toBeNull()
        expect(await notes.note(id)).toBeNull()
    })

    it('keeps a song added while signed in only on this device, and the person\'s last choice as it was', async () => {
        const h = harness!
        const id = await sharedByAna(h, 'Starfall Overture')
        h.stop()
        harness = await startHarness({standIn: h.standIn})
        const page = await harness.standIn.service.public.shares.get({id})
        if (!page.ok) throw new Error(page.error.code)
        const read = await readSharedFile(harness.standIn.service, page.value)
        if (!read.ok) throw new Error(read.kind)
        const songId = await addShared(page.value, read.song, shareNotesOf({name: 'test_share_notes_4'}))
        if (songId === null) throw new Error('not added')
        await harness.engine.syncNow()
        expect(testSync.state.songs.has(songId)).toBe(false)
    })

    it('says a file at a version the song moved on from is moved, for its page to be read again', async () => {
        const h = harness!
        const id = await sharedByAna(h, 'Starfall Overture')
        await editedByAna(h, 'Starfall Overture', 1)
        expect(await readSharedFile(h.standIn.service, {id, version: 1})).toEqual({ok: false, kind: 'moved'})
    })
})

describe('the page a Share Link opens', () => {
    it('shows the title the service let through, the facts, Listen, Add and the ways to open it; once added, Open my copy', async () => {
        const h = harness!
        const id = await sharedByAna(h, 'Starfall Overture')
        h.standIn.endSignIn()
        show(id, 'starfall-overture')
        await vi.waitFor(() => expect(text()).toContain('Starfall Overture'))
        await vi.waitFor(() => expect(button('Add to my songs').disabled).toBe(false))
        expect(text()).toContain('Shared song')
        expect(text()).toContain('Composed')
        expect(text()).not.toContain('Songs you add are kept only on this device.')
        expect(buttons()).toContain('Listen')
        const tiles = [...target.querySelectorAll('.song-open-tile .song-open-word')].map(one => one.textContent?.trim())
        expect(tiles).toEqual(['Play', 'Practice', 'Approach', 'Edit a copy'])
        button('Add to my songs').click()
        await vi.waitFor(() => expect(buttons()).toContain('Open my copy'))
        expect(buttons()).not.toContain('Add to my songs')
        expect(text()).toContain('You added this song before.')
        const added = (await songService.getSongs()).filter(song => song.name === 'Starfall Overture')
        expect(added).toHaveLength(1)
        // A new version of the song: the page opened again offers it as another song.
        await editedByAna(h, 'Starfall Overture', 1)
        h.standIn.endSignIn()
        unmount(mounted!)
        mounted = null
        show(id, 'starfall-overture')
        await vi.waitFor(() => expect(buttons()).toEqual(expect.arrayContaining(['Open my copy', 'Add the new version'])))
        expect(text()).toContain('This song changed since you added it.')
        await shareNotes.forget(id)
    })

    it('shows "A shared song" for a title the check refused, never the name inside the file', async () => {
        const h = harness!
        const id = await sharedByAna(h, 'Rude Words Song')
        h.standIn.endSignIn()
        h.standIn.refuseText('rude')
        show(id)
        await vi.waitFor(() => expect(text()).toContain('A shared song'))
        await vi.waitFor(() => expect(button('Add to my songs').disabled).toBe(false))
        expect(text()).not.toContain('Rude Words Song')
        expect(document.title).not.toContain('Rude')
    })

    it('says a link that no longer works, with a search of the Song Library for its slug\'s words', async () => {
        const h = harness!
        const id = await sharedByAna(h, 'Starfall Overture')
        h.standIn.endShareLink(id)
        h.standIn.endSignIn()
        show(id, 'starfall-overture')
        await vi.waitFor(() => expect(text()).toContain('This link no longer works'))
        const links = [...target.querySelectorAll('a')].map(link => [link.textContent?.trim(), link.getAttribute('href')])
        expect(links).toEqual([
            ['Song Library', '/library'],
            ['Search the Song Library for "starfall overture"', '/library?q=starfall+overture'],
            ['Open the Song Library', '/library'],
        ])
    })

    it('offers only the Song Library for a link with no slug', () => {
        mounted = mount(SharedLinkGone, {target, props: {}})
        flushSync()
        const links = [...target.querySelectorAll('a')].map(link => link.textContent?.trim())
        expect(links).toEqual(['Song Library', 'Open the Song Library'])
    })

    it('reports a link by its own kind, with the song\'s reasons but the one about a Remix', async () => {
        const h = harness!
        const id = await sharedByAna(h, 'Starfall Overture')
        h.standIn.endSignIn()
        const sent = report({about: 'share-link', id, title: 'Starfall Overture'}, null)
        await vi.waitFor(() => expect(reportDialog.open).not.toBeNull())
        expect(reportDialog.open?.reasons.map(reason => reason.value)).toEqual(['broken', 'misleading', 'offensive', 'copied', 'other'])
        reportDialog.open?.close({reason: 'offensive', note: ''})
        await sent
        expect(h.standIn.reports).toEqual([{about: 'share-link', id, reason: 'offensive'}])
    })
})
