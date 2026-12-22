import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// Share, from a song's "⋯" (the share-links design; the music Apps' decision 0023): the Share
// dialog for a song in the account, a song only on this device moved there first, a full account,
// a person signed out signing in by a marked sign-in that carries on, Stop sharing, and the warning
// before keeping a shared song only on this device. Against the stand-in of the music App Service
// (test/musicHarness.svelte.ts).

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/player'), state: {}, status: 200}}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})

import {ANA, clearLibraryKept, startHarness, testSync, visited, type Harness} from './musicHarness.svelte'
import {encodeSongFile} from '../src/lib/sync/songFile'
import {accountStore} from '../src/lib/stores/AccountStore.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {songService} from '../src/lib/core/Services/SongService'
import {carryOnSharing, shareDialog, shareSong, stopSharing} from '../src/lib/music/share.svelte'
import {hasKeptShare} from '../src/lib/music/shareKept'
import {withLinkWarning} from '../src/lib/music/shareLinks'
import {readSignInMark} from '../src/lib/music/signInReturn'
import {keepOnDevice} from '../src/lib/music/places'
import ShareMenuRow from '../src/lib/components/music/ShareMenuRow.svelte'
import {buildComposedSong} from './builders'

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let harness: Harness | null = null

function show<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    mounted = mount(component, {target, props})
    flushSync()
}

const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))
const rows = () => [...target.querySelectorAll('button')].map(row => row.textContent?.replace(/\s+/g, ' ').trim())

/** A song of the person's, on this device, in the account or only on this device. */
async function songOf(h: Harness, name: string, place: 'account' | 'device'): Promise<string> {
    const song = {...buildComposedSong().serialize(), name}
    const id = await songService.addSong(song)
    await h.device.writeSong({...song, id, folderId: null})
    await h.engine.songAdded(id, {place, account: ANA.id})
    await h.engine.syncNow()
    return id
}

/** Waits for the App's Yes or No question, checks its words, and answers it. */
async function answerConfirm(question: string | RegExp, answer: boolean) {
    await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
    if (typeof question === 'string') expect(asyncPromptStore.confirmState.question).toBe(question)
    else expect(asyncPromptStore.confirmState.question).toMatch(question)
    asyncPromptStore.answerConfirm(answer)
}

const SHARE_ADDRESS = /^http:\/\/localhost(:\d+)?\/shared\/[A-Za-z0-9_-]{22}\/starfall-overture$/

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    localStorage.clear()
    sessionStorage.clear()
    visited.length = 0
})

afterEach(async () => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    shareDialog.open?.close()
    // What the last dialog showed stays until another opens: each test starts from nothing shown.
    shareDialog.shown = {kind: 'making'}
    harness?.stop()
    harness = null
    await songService._clearAll()
    vi.restoreAllMocks()
})

describe('Share, from a song\'s "⋯"', () => {
    it('shares a song in the account by its Share Link, in a dialog that copies only when asked', async () => {
        harness = await startHarness()
        const id = await songOf(harness, 'Starfall Overture', 'account')
        const writeText = vi.fn(async () => {})
        Object.defineProperty(navigator, 'clipboard', {value: {writeText}, configurable: true})
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('ready'))
        const shown = shareDialog.shown
        if (shown.kind !== 'ready') throw new Error('not ready')
        expect(shown.address).toMatch(SHARE_ADDRESS)
        expect(shown.link).toBe(true)
        expect(shareDialog.open?.songId).toBe(id)
        expect(writeText).not.toHaveBeenCalled()
        // Sync learns of the link from the Account's changes, and the "⋯" offers Stop sharing.
        await vi.waitFor(() => expect(testSync.state.links.get(id)).toBe(shown.address.split('/')[4]))
        show(ShareMenuRow, {id, name: 'Starfall Overture', type: 'composed'})
        expect(rows()).toEqual(['Share', 'Stop sharing'])
    })

    it('makes no link while the song\'s edit has not reached the account, so a link never serves an older version', async () => {
        harness = await startHarness()
        const id = await songOf(harness, 'Starfall Overture', 'account')
        // An edit the account will not take for now: the upload is refused.
        harness.standIn.limitCall('songs.put', 600)
        const edited = {...buildComposedSong().serialize(), id, name: 'Starfall Overture', folderId: null, bpm: 99}
        await harness.engine.songWritten(id, () => harness.device.writeSong(edited), true)
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('failed'))
        expect(harness.standIn.calls).not.toContain('shares.create')
        expect(testSync.state.links.has(id)).toBe(false)
    })

    it('shares an unedited Download by its Library page, read even with no kept copy, with no slug from the person\'s own name', async () => {
        const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const file = new File([encodeSongFile({...buildComposedSong().serialize(), name: 'Starfall Overture'})], 'song.json.gz', {type: 'application/gzip'})
        const published = await harness.standIn.addSong({author: BEN.id, title: 'Starfall Overture', file})
        // The same notes as the Library's version, renamed to anything by the person.
        const id = await songService.addSong({...buildComposedSong().serialize(), name: 'my private name', library: {downloadedFrom: {id: published, version: 1}}})
        await clearLibraryKept()
        shareSong({id, name: 'my private name', type: 'composed'})
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('ready'))
        const shown = shareDialog.shown
        if (shown.kind !== 'ready') throw new Error('not ready')
        expect(new URL(shown.address).pathname).toBe(`/library/song/${published}`)
        expect(new URL(shown.address).searchParams.get('from')).toBe('share')
        expect(shown.address).not.toContain('private')
        expect(harness.standIn.calls).not.toContain('shares.create')
    })

    it('shares a Download whose Library file cannot be read as the person\'s own, by its link', async () => {
        const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
        harness = await startHarness()
        harness.standIn.addAuthor(BEN, 'ben_plays')
        const file = new File([encodeSongFile({...buildComposedSong().serialize(), name: 'Starfall Overture'})], 'song.json.gz', {type: 'application/gzip'})
        const published = await harness.standIn.addSong({author: BEN.id, title: 'Starfall Overture', file})
        harness.standIn.hideSong(published, 'copied')
        // A Download in the account whose Library version can no longer be read: hidden since.
        const song = {...buildComposedSong().serialize(), name: 'Starfall Overture', library: {downloadedFrom: {id: published, version: 1}}}
        const id = await songService.addSong(song)
        await harness.device.writeSong({...song, id, folderId: null})
        await harness.engine.songAdded(id, {place: 'account', account: ANA.id})
        await harness.engine.syncNow()
        expect((await songService.getSongById(id))?.library?.downloadedFrom?.id).toBe(published)
        await clearLibraryKept()
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('ready'))
        const shown = shareDialog.shown
        if (shown.kind !== 'ready') throw new Error('not ready')
        expect(shown.address).toMatch(SHARE_ADDRESS)
    })

    it('answers the same link when shared again, and offers no row for a chart', async () => {
        harness = await startHarness()
        const id = await songOf(harness, 'Starfall Overture', 'account')
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('ready'))
        const first = shareDialog.shown
        shareDialog.open?.close()
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await vi.waitFor(() => expect(shareDialog.open).not.toBeNull())
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('ready'))
        expect(shareDialog.shown).toEqual(first)
        show(ShareMenuRow, {id: 'chart-1', name: 'A chart', type: 'vsrg'})
        expect(rows()).toEqual([])
    })

    it('asks to move a song only on this device to the account first, then shares it', async () => {
        harness = await startHarness()
        const id = await songOf(harness, 'Starfall Overture', 'device')
        expect(testSync.state.songs.has(id)).toBe(false)
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await answerConfirm('Move "Starfall Overture" to your account and share it?', true)
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('ready'))
        expect(testSync.state.songs.has(id)).toBe(true)
        const shown = shareDialog.shown
        expect(shown.kind === 'ready' && shown.address).toMatch(SHARE_ADDRESS)
    })

    it('moves nothing when the person says no', async () => {
        harness = await startHarness()
        const id = await songOf(harness, 'Starfall Overture', 'device')
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await answerConfirm(/^Move "Starfall Overture"/, false)
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(shareDialog.open).toBeNull()
        expect(testSync.state.songs.has(id)).toBe(false)
    })

    it('says a full account in the dialog, with a way to the account page, and moves nothing', async () => {
        harness = await startHarness()
        const kept = await songOf(harness, 'Moonlit Path', 'account')
        harness.standIn.setAllowed(1)
        await harness.engine.syncNow()
        expect(testSync.state.songs.has(kept)).toBe(true)
        const id = await songOf(harness, 'Starfall Overture', 'device')
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await answerConfirm(/^Move "Starfall Overture"/, true)
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('full'))
        const shown = shareDialog.shown
        expect(shown.kind === 'full' && shown.text).toMatch(/^Your account is full\..*\(1 of 1\)/)
        expect(testSync.state.songs.has(id)).toBe(false)
        // Said in the dialog only, not in a toast as well.
        expect(toasts().filter(said => said.startsWith('Your account is full'))).toEqual([])
    })

    it('signed out, signs in by a sign-in marked for the song, and carries on with the move question on its return', async () => {
        harness = await startHarness({signedIn: false})
        const song = {...buildComposedSong().serialize(), name: 'Starfall Overture'}
        const id = await songService.addSong(song)
        await harness.device.writeSong({...song, id, folderId: null})
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
        expect(asyncPromptStore.selectState.question).toBe('Sign in to share "Starfall Overture".\n\nA shared song is kept in your account, so sharing needs one.')
        expect(asyncPromptStore.selectState.options.map(option => option.text)).toEqual(['Sign in', 'Create account', 'Cancel'])
        asyncPromptStore.answerSelect('sign-in')
        await vi.waitFor(() => expect(visited).toHaveLength(1))
        expect(hasKeptShare()).toBe(true)
        const returnTo = new URL(visited[0]).searchParams.get('return_to')
        const mark = returnTo === null ? null : readSignInMark(new URL(returnTo))
        if (mark === null) throw new Error('the sign-in carries no mark')

        // The App opens again, signed in, at that sign-in's return.
        harness = await startHarness({standIn: harness.standIn, before: standIn => standIn.signInAs(ANA), signInReturn: {kind: 'signed-in', first: false}, signInMark: mark})
        await harness.device.writeSong({...song, id, folderId: null})
        await carryOnSharing(accountStore.takeMarkedReturn)
        await answerConfirm('Move "Starfall Overture" to your account and share it?', true)
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('ready'))
        expect(hasKeptShare()).toBe(false)
    })

    it('stops sharing after a question, for good, and the "⋯" no longer offers it', async () => {
        harness = await startHarness()
        const id = await songOf(harness, 'Starfall Overture', 'account')
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await vi.waitFor(() => expect(shareDialog.shown.kind).toBe('ready'))
        await vi.waitFor(() => expect(testSync.state.links.has(id)).toBe(true))
        const ending = stopSharing(id, 'Starfall Overture')
        await answerConfirm('Stop sharing "Starfall Overture"?\n\nIts link will stop working for everyone. Sharing it again makes a new link.', true)
        await ending
        expect(shareDialog.open).toBeNull()
        expect(toasts()).toContain('Stopped sharing "Starfall Overture".')
        await vi.waitFor(() => expect(testSync.state.links.has(id)).toBe(false))
    })

    it('warns before keeping a shared song only on this device, and before deleting it', async () => {
        harness = await startHarness()
        const id = await songOf(harness, 'Starfall Overture', 'account')
        expect(withLinkWarning('Delete?', [id])).toBe('Delete?')
        shareSong({id, name: 'Starfall Overture', type: 'composed'})
        await vi.waitFor(() => expect(testSync.state.links.has(id)).toBe(true))
        expect(withLinkWarning('Delete?', [id])).toBe('Delete?\n\nIts share link will stop working.')
        // Said by how many of the songs have a link, not by how many songs there are.
        expect(withLinkWarning('Delete 2 songs?', [id, 'other'])).toBe('Delete 2 songs?\n\nOne of these songs has a share link, which will stop working.')
        const second = await songOf(harness, 'Moonlit Path', 'account')
        shareSong({id: second, name: 'Moonlit Path', type: 'composed'})
        await vi.waitFor(() => expect(testSync.state.links.has(second)).toBe(true))
        expect(withLinkWarning('Delete 3 songs?', [id, second, 'other'])).toBe('Delete 3 songs?\n\nShare links of these songs will stop working.')
        const keeping = keepOnDevice(id, 'Starfall Overture')
        await answerConfirm(/Its share link will stop working\.$/, false)
        await keeping
    })
})
