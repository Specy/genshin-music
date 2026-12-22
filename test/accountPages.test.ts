import {flushSync, mount, unmount, type Component} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// Signing in and the account (the interface study, 3.2 and 3.12): the flows, the account button on
// the rail, the account row in Settings, the account page and what accounts say on every page,
// each against the stand-in of the music App Service (test/musicHarness.svelte.ts): signed out,
// signed in, refused, with no answer, and at a limit.

const navigation = vi.hoisted(() => ({goto: vi.fn(async () => {})}))
vi.mock('$app/navigation', () => ({goto: navigation.goto, afterNavigate: vi.fn(), beforeNavigate: vi.fn(), preloadData: vi.fn(async () => ({type: 'loaded', status: 200, data: {}}))}))
vi.mock('$app/paths', () => ({
    resolve: (path: string, params: Record<string, string> = {}) =>
        path
            .replace(/\/\[\[(\w+)\]\]/g, (_found, key: string) => (params[key] === undefined ? '' : `/${params[key]}`))
            .replace(/\[(\w+)(?:=\w+)?\]/g, (_found, key: string) => params[key] ?? ''),
    asset: (file: string) => `/${file}`,
}))
const testPage = vi.hoisted(() => ({url: new URL('http://localhost/player'), state: {}}))
vi.mock('$app/state', () => ({page: testPage}))
vi.mock('../src/lib/stores/SyncStore.svelte', async () => ({syncStore: (await import('./musicHarness.svelte')).testSync}))
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AccountStore.svelte')>()
    const {testSync, visited} = await import('./musicHarness.svelte')
    return {...real, accountStore: new real.AccountStore(testSync, url => { visited.push(url) })}
})
// The dialogs the App shows on its own, at once and recorded: their timing is noticeDialogs.test.ts'.
const dialogs = vi.hoisted(() => ({shown: [] as string[]}))
vi.mock('../src/lib/music/noticeDialogs.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/music/noticeDialogs.svelte')>()
    class AtOnce extends real.NoticeDialogs {
        constructor() {
            super({
                sinceOpen: () => real.SETTLE_MS,
                sleep: async () => {},
                welcomed: () => true,
                questionOpen: () => false,
                show: async text => {
                    dialogs.shown.push(text)
                    return 'closed' as const
                },
            })
        }
    }
    return {...real, NoticeDialogs: AtOnce}
})

import {ANA, startHarness, testSync, visited, type Harness} from './musicHarness.svelte'
import {ACCOUNT_PAGE_FRESH_MS, accountStore as testAccountStore} from '../src/lib/stores/AccountStore.svelte'
import {signIn, signOut, restoreSong, openAccountSettings, ACCOUNT_SETTINGS_ADDRESS} from '../src/lib/music/account'
import {APP_NAMES} from '../src/lib/music/messages'
import {noticeText} from '../src/lib/music/accountView'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {registerLeaveHandler} from '../src/lib/stores/navigationGuard.svelte'
import {songsStore} from '../src/lib/stores/SongsStore.svelte'
import {encodeSongFile} from '../src/lib/sync/songFile'
import AccountButton from '../src/lib/components/music/AccountButton.svelte'
import AccountRow from '../src/lib/components/music/AccountRow.svelte'
import AccountPage from '../src/lib/components/music/AccountPage.svelte'
import MusicShell from '../src/lib/components/music/MusicShell.svelte'
import {buildComposedSong} from './builders'
import {game as currentGame} from '$game'
import {music} from '../src/lib/music/switch.svelte'
import {FileDownloader} from '$core/utils/Utilities'

const APP = currentGame.id === 'sky' ? APP_NAMES.sky : APP_NAMES.genshin

let harness: Harness | null = null
let mounted: ReturnType<typeof mount> | null = null
let target: HTMLDivElement

function show(component: Component) {
    mounted = mount(component, {target})
    flushSync()
}

const text = () => target.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))
const buttons = () => [...target.querySelectorAll('button')]
const button = (name: string) => {
    const found = buttons().find(candidate => candidate.textContent?.trim() === name)
    if (found === undefined) throw new Error(`no button "${name}" in: ${text()}`)
    return found
}
/** The quiet line that opens Recently deleted in place. */
const deletedLine = () => {
    const found = target.querySelector('.recently-deleted-toggle')
    if (!(found instanceof HTMLButtonElement)) throw new Error(`no Recently deleted in: ${text()}`)
    return found
}

/**
 * Whether the page's styles give `element` a ring of its own while the keyboard is on it: the App
 * takes every outline away (App.css), and jsdom does not match :focus-visible itself.
 */
function focusRing(element: Element): boolean {
    return [...document.styleSheets].some(sheet => [...sheet.cssRules].some(rule =>
        rule instanceof CSSStyleRule && rule.selectorText.includes(':focus-visible') &&
        rule.style.getPropertyValue('outline') !== '' && element.matches(rule.selectorText.replaceAll(':focus-visible', ''))
    ))
}

/** A song file the service takes, named `name`. */
function songFile(name: string) {
    const song = buildComposedSong().serialize()
    return new File([encodeSongFile({...song, name})], 'song.json.gz', {type: 'application/gzip'})
}

/** A Synced Song of the person's, deleted: it is kept 30 days. */
async function deletedSong(h: Harness, id: string, name: string) {
    const put = await h.standIn.service.songs.put({id, startedFrom: 0, file: songFile(name)})
    if (!put.ok) throw new Error(put.error.code)
    const removed = await h.standIn.service.songs.delete({id, startedFrom: put.value.version})
    if (!removed.ok) throw new Error(removed.error.code)
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    logger.clearToasts()
    logger.hidePill()
    dialogs.shown.length = 0
    navigation.goto.mockClear()
    songsStore.songs.splice(0, songsStore.songs.length)
})

afterEach(() => {
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    harness?.stop()
    harness = null
    asyncPromptStore.clearAll()
    localStorage.clear()
    vi.restoreAllMocks()
})

describe('signing in', () => {
    it('leaves for the accounts site to come back where it was, with the pill up', async () => {
        harness = await startHarness({signedIn: false})
        await signIn()
        expect(visited).toHaveLength(1)
        expect(new URL(visited[0]).searchParams.get('return_to')).toBe(window.location.href)
        expect(logger.pillState).toMatchObject({visible: true, text: 'Signing in…', spinner: true})
    })

    it('can ask the accounts site to return to /account instead of the current page', async () => {
        harness = await startHarness({signedIn: false})
        await signIn(undefined, {landOnAccount: true})
        expect(visited).toHaveLength(1)
        expect(new URL(visited[0]).searchParams.get('return_to')).toBe(`${window.location.origin}/account`)
    })

    it('asks the open page first, as any leaving does, and stays when it says no', async () => {
        harness = await startHarness({signedIn: false})
        const unregister = registerLeaveHandler(async () => false)
        await signIn()
        unregister()
        expect(visited).toEqual([])
        expect(logger.pillState.visible).toBe(false)
    })

    it('takes the pill down and says so when the sign-in cannot start at all', async () => {
        harness = await startHarness({signedIn: false})
        vi.spyOn(harness.standIn.service.signIn, 'start').mockRejectedValue(new Error('network'))
        await signIn()
        expect(logger.pillState.visible).toBe(false)
        expect(toasts()).toEqual(['Couldn\'t reach the service. Check your connection and try again.'])
        expect(visited).toEqual([])
    })

    it('says why it cannot leave: a limit, or no answer', async () => {
        harness = await startHarness({signedIn: false})
        harness.standIn.limitFor(30)
        await signIn()
        expect(toasts()).toEqual(['Too many requests. Try again in 30 seconds.'])
        expect(logger.pillState.visible).toBe(false)
        harness.standIn.limitFor(0)
        harness.standIn.setOffline(true)
        await signIn()
        expect(toasts()[1]).toBe('Couldn\'t reach the service. Check your connection and try again.')
        expect(visited).toEqual([])
    })
})

describe('signing out', () => {
    it('asks first, says what leaves this device, and stays signed in at Cancel', async () => {
        harness = await startHarness()
        const out = signOut()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toBe(
            `Sign out of ${APP} on this device?\n\nSongs in your account are removed from this device, but they stay in your account and come back when you sign in again.\nSongs that are only on this device are kept.`
        )
        expect(asyncPromptStore.confirmState.labels).toEqual({yes: 'Sign out', no: 'Cancel'})
        asyncPromptStore.answerConfirm(false)
        await out
        expect(testAccountStore.state.kind).toBe('signed-in')
        expect(toasts()).toEqual([])
    })

    it('signs out at Sign out, and says so', async () => {
        harness = await startHarness()
        const out = signOut()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        asyncPromptStore.answerConfirm(true)
        await out
        expect(testAccountStore.state).toEqual({kind: 'signed-out', ended: false})
        expect(toasts()).toEqual(['Signed out.'])
    })

    it('asks about the songs that could not be sent: Cancel stops the sign-out, Keep keeps them here', async () => {
        harness = await startHarness()
        songsStore.songs.push({id: 'mine', name: 'Starfall Overture', folderId: null, type: 'composed', _thisIsNotASerializedSong: null})
        const {engine, device} = harness
        // A song added while offline waits to be sent.
        await device.writeSong({...buildComposedSong().serialize(), id: 'mine', name: 'Starfall Overture', folderId: null})
        harness.standIn.setOffline(true)
        await engine.songAdded('mine', {place: 'account', account: ANA.id})
        expect(testSync.state.waiting).toBe(1)

        const pill = vi.spyOn(logger, 'showPill')
        const ask = async (answer: 'keep' | 'remove' | 'cancel') => {
            const out = signOut()
            await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
            asyncPromptStore.answerConfirm(true)
            await vi.waitFor(() => expect(asyncPromptStore.selectState.deferred).not.toBeNull())
            asyncPromptStore.answerSelect(answer)
            await out
        }
        await ask('cancel')
        expect(pill).toHaveBeenCalledWith('Saving changes to your account…', {spinner: true})
        // Questions that remove something: the safe answer has focus when they open.
        expect(asyncPromptStore.confirmState.safe).toBe(true)
        expect(asyncPromptStore.selectState.focus).toBe(2)
        expect(asyncPromptStore.selectState.question).toBe(
            'Couldn\'t save these songs to your account:\n\n• Starfall Overture\n\nKeep them on this device?'
        )
        expect(asyncPromptStore.selectState.options.map(option => option.text)).toEqual(['Keep on this device', 'Remove songs', 'Cancel'])
        expect(testAccountStore.state.kind).toBe('signed-in')
        expect(testSync.state.signOut).toBeNull()
        expect(logger.pillState.visible).toBe(false)

        await ask('keep')
        expect(testAccountStore.state.kind).toBe('signed-out')
        expect(toasts()).toEqual(['Signed out.'])
        // Kept: it is a Local Song now.
        expect(await device.song('mine')).not.toBeNull()
    })
})

describe('the songs of an account the app can no longer ask about', () => {
    /** Ana with a song in her account, and on this device. */
    async function withASong() {
        const h = harness = await startHarness()
        songsStore.songs.push({id: 'mine', name: 'Starfall Overture', folderId: null, type: 'composed', _thisIsNotASerializedSong: null})
        await h.device.writeSong({...buildComposedSong().serialize(), id: 'mine', name: 'Starfall Overture', folderId: null})
        await h.engine.songAdded('mine', {place: 'account', account: ANA.id})
        await h.engine.syncNow()
        expect(testSync.state.waiting).toBe(0)
        return h
    }
    const question = () => asyncPromptStore.selectState
    const asked = () => vi.waitFor(() => expect(question().deferred).not.toBeNull())

    it('signing out once the sign-in ended asks about them, promises nothing, and keeps them unless told to remove them', async () => {
        const {standIn, engine, device} = await withASong()
        standIn.endSignIn()
        await engine.syncNow()
        for (const answer of ['cancel', null, 'keep']) {
            const out = signOut()
            await asked()
            // Not "they stay in your account and come back": nothing says so any more.
            expect(asyncPromptStore.confirmState.deferred).toBeNull()
            expect(question().question).toBe(
                'The app can\'t check whether these songs are still in your account:\n\n• Starfall Overture\n\nIf your account was deleted, these may be the only copies left. Keep them on this device?'
            )
            expect(question().options.map(option => option.text)).toEqual(['Keep on this device', 'Remove songs', 'Cancel'])
            expect(question().focus).toBe(0)
            asyncPromptStore.answerSelect(answer)
            await out
            expect(await device.song('mine')).not.toBeNull()
        }
        expect(testAccountStore.state).toEqual({kind: 'signed-out', ended: false})
        expect(toasts()).toEqual(['Signed out.'])
    })

    it('another account signing in asks about them on any page', async () => {
        const {standIn, engine, device} = await withASong()
        show(MusicShell)
        standIn.signInAs({id: 'profile-ben-00000001', displayName: 'Ben'})
        await engine.refreshSignIn()
        await vi.waitFor(() => expect(dialogs.shown).toEqual([
            'These songs are from the account used on this device before you signed in:\n\n• Starfall Overture\n\nIf that account was deleted, these may be the only copies left. Keep them on this device?',
        ]))
        expect(await device.song('mine')).not.toBeNull()
    })
})

describe('the account settings and restoring', () => {
    it('opens the account settings in a new tab after the usual question', async () => {
        harness = await startHarness()
        const open = vi.spyOn(window, 'open').mockImplementation(() => null)
        const asked = openAccountSettings()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toContain('accounts.specy.app')
        asyncPromptStore.answerConfirm(true)
        await asked
        expect(open).toHaveBeenCalledWith(ACCOUNT_SETTINGS_ADDRESS, '_blank', 'noopener,noreferrer')
    })

    it('restores a deleted song, and says why not when the account is full or there is no answer', async () => {
        harness = await startHarness()
        await deletedSong(harness, 'gone', 'Paper Boats')
        const [song] = (await harness.engine.recentlyDeleted()) ?? []
        harness.standIn.setAllowed(0)
        expect(await restoreSong(song)).toBe('failed')
        expect(toasts()).toEqual(['Your account is full. Songs from Genshin Music and Sky Music count toward the same limit (0 of 0). In either app, you can delete a song from your account or keep it only on this device.'])
        harness.standIn.setAllowed(100)
        harness.standIn.setOffline(true)
        expect(await restoreSong(song)).toBe('failed')
        expect(toasts()[1]).toBe('Couldn\'t reach the service. Check your connection and try again.')
        harness.standIn.setOffline(false)
        expect(await restoreSong(song)).toBe('restored')
        expect(toasts()[2]).toBe('"Paper Boats" is back in your account.')
        // Restored once already, here or on another device: it is no longer there to restore.
        expect(await restoreSong(song)).toBe('gone')
        expect(toasts()[3]).toBe('"Paper Boats" is no longer in Recently deleted.')
    })
})

describe('the account button on the rail', () => {
    it('is a user icon when signed out, the picture when signed in, and opens the account page', async () => {
        harness = await startHarness({signedIn: false})
        show(AccountButton)
        const rail = () => target.querySelector<HTMLButtonElement>('button[aria-label="Account"]')
        expect(rail()?.querySelector('.profile-picture')).toBeNull()
        //the rail's own user glyph (RailIcon), sized like every other glyph on the rail
        expect(rail()?.querySelector('svg.rail-icon')).not.toBeNull()
        rail()?.click()
        expect(navigation.goto).toHaveBeenCalledWith('/account')
        harness = await startHarness()
        flushSync()
        expect(rail()?.querySelector('.profile-picture')).not.toBeNull()
        // Stays enabled on the account page itself too.
        testPage.url = new URL('http://localhost/account')
        try {
            show(AccountButton)
            expect(rail()?.disabled).toBe(false)
        } finally {
            testPage.url = new URL('http://localhost/player')
        }
    })
})

describe('the account row in Settings', () => {
    it('shows nothing to press until it knows who is signed in', async () => {
        harness = await startHarness()
        const {music} = await import('../src/lib/music/switch.svelte')
        music.ready = false
        music.sessionRead = false
        show(AccountRow)
        expect(buttons()).toEqual([])
        expect(text()).toBe('Loading…')
    })

    it('shows a person the device knows is signed in before the start is over, but not "Not signed in"', async () => {
        harness = await startHarness()
        const {music} = await import('../src/lib/music/switch.svelte')
        music.ready = false
        show(AccountRow)
        expect(text()).toContain('Ana')
        expect(text()).toContain('@ana_plays')
        expect(button('Account')).toBeDefined()
        if (mounted !== null) unmount(mounted)
        mounted = null

        harness = await startHarness({signedIn: false})
        music.ready = false
        show(AccountRow)
        expect(buttons()).toEqual([])
        expect(text()).not.toContain('Not signed in')
    })

    it('offers to sign in when signed out, and says so when the sign-in ended', async () => {
        harness = await startHarness({signedIn: false})
        show(AccountRow)
        expect(text()).toContain('Not signed in')
        expect(text()).toContain('Choose songs to sync on every device.')
        button('Sign in').click()
        await vi.waitFor(() => expect(visited).toHaveLength(1))
        if (mounted !== null) unmount(mounted)
        mounted = null
        harness = await startHarness()
        harness.standIn.endSignIn()
        await testAccountStore.refresh()
        show(AccountRow)
        expect(text()).toContain('You are signed out.')
    })

    it('shows the name, the handle and how full the account is, and opens the account page', async () => {
        harness = await startHarness()
        show(AccountRow)
        expect(text()).toContain('Ana')
        expect(text()).toContain('@ana_plays')
        expect(text()).toContain('Songs in your account: 0 of 8')
        button('Account').click()
        expect(navigation.goto).toHaveBeenCalledWith('/account')
    })

    it('says that the account is refused', async () => {
        harness = await startHarness()
        harness.standIn.refuseAccount('suspended')
        await testAccountStore.refresh()
        show(AccountRow)
        expect(text()).toContain('Your account is suspended. Your songs on this device stay here.')
    })
})

describe('the account page', () => {
    it('shows the list of recently deleted songs as the page read it when opened soon after, and reads it again once a song left the device or a minute went by', async () => {
        harness = await startHarness()
        await deletedSong(harness, 'gone', 'Paper Boats')
        songsStore.songs.push({id: 'here', name: 'Only here', folderId: null, type: 'recorded', _thisIsNotASerializedSong: null})
        const lists = () => harness?.standIn.calls.filter(name => name === 'deletedSongs.list').length ?? 0
        const before = lists()
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('Recently deleted (1)'))
        expect(lists() - before).toBe(1)
        const toggle = () => { deletedLine().click(); flushSync() }
        toggle()
        await vi.waitFor(() => expect(text()).toContain('Paper Boats'))
        expect(lists() - before).toBe(1)
        // A song left the device since (it may have been one of the account's, deleted).
        toggle()
        songsStore.songs.splice(0, songsStore.songs.length)
        toggle()
        await vi.waitFor(() => expect(lists() - before).toBe(2))
        // Closed and opened again at once, then a minute later.
        toggle()
        toggle()
        expect(lists() - before).toBe(2)
        toggle()
        const realNow = Date.now
        vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + ACCOUNT_PAGE_FRESH_MS)
        toggle()
        await vi.waitFor(() => expect(lists() - before).toBe(3))
        await vi.waitFor(() => expect(text()).toContain('Paper Boats'))
    })

    it('reads the profile and notices again on opening once what it has is a minute old, not before', async () => {
        harness = await startHarness()
        const {calls} = harness.standIn
        const profileReads = () => calls.filter(name => name === 'profile.get').length
        const atStart = profileReads()
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('@ana_plays'))
        expect(profileReads()).toBe(atStart)
        unmount(mounted ?? {})
        mounted = null
        harness.standIn.hideProfile(ANA.id, 'spam-links')
        const realNow = Date.now
        vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + ACCOUNT_PAGE_FRESH_MS)
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('Your profile was hidden from the Song Library. Its links are spam.'))
        expect(profileReads()).toBe(atStart + 1)
    })

    it('saves the music archive and links to the Platform export', async () => {
        harness = await startHarness()
        const archive = new Blob(['{}'], {type: 'application/json'})
        const download = vi.fn(async () => ({ok: true as const, value: archive}))
        music.service = {...harness.standIn.service, accountData: {download}}
        const save = vi.spyOn(FileDownloader, 'download').mockImplementation(() => {})
        show(AccountPage)
        const exports = target.querySelector('section[aria-labelledby="account-data"]')
        const storage = target.querySelector('.account-columns')
        expect(storage?.nextElementSibling).toBe(exports)
        expect(exports?.textContent).toContain('from both Genshin Music and Sky Music')
        const platformLink = exports?.querySelector('a')
        expect(platformLink?.textContent).toContain('Open account settings')
        expect(platformLink?.href).toBe(`${ACCOUNT_SETTINGS_ADDRESS}#download-data`)
        button('Download my music account data').click()
        await vi.waitFor(() => expect(save).toHaveBeenCalledWith(archive, 'specy-music-data.json'))
        expect(download).toHaveBeenCalledTimes(1)
    })

    it('asks the service again when opened while nobody is signed in here, so that a sign-in made in the other App shows', async () => {
        harness = await startHarness({signedIn: false})
        // The other game's App signs the person in, a while after this one last asked.
        harness.standIn.signInAs(ANA)
        await harness.memory.changeDevice(device => ({...device, signedOutSeenAt: Date.now() - 2 * 60_000}))
        const calls = harness.standIn.calls.length
        show(AccountPage)
        await vi.waitFor(() => expect(testAccountStore.state).toMatchObject({kind: 'signed-in', profile: {id: ANA.id}}))
        expect(harness.standIn.calls.slice(calls).filter(call => call === 'signIn.current')).toHaveLength(1)
    })

    it('asks nothing more when the App\'s start has just asked, nor when someone is signed in', async () => {
        harness = await startHarness({signedIn: false})
        harness.standIn.signInAs(ANA)
        let calls = harness.standIn.calls.length
        show(AccountPage)
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(harness.standIn.calls.slice(calls)).not.toContain('signIn.current')
        expect(testAccountStore.state.kind).toBe('signed-out')
        if (mounted !== null) unmount(mounted)
        mounted = null
        harness = await startHarness()
        calls = harness.standIn.calls.length
        show(AccountPage)
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(harness.standIn.calls.slice(calls)).not.toContain('signIn.current')
    })

    it('lets the person retry a failed music archive request', async () => {
        harness = await startHarness()
        const download = vi.fn(async () => ({ok: false as const, error: {code: 'NO_ANSWER' as const}}))
        music.service = {...harness.standIn.service, accountData: {download}}
        show(AccountPage)
        button('Download my music account data').click()
        await vi.waitFor(() => expect(target.querySelector('[role="alert"]')?.textContent).toContain('Try again.'))
        expect(button('Download my music account data').disabled).toBe(false)
    })

    it('says when the person can download their music data again once the hourly limit refused it', async () => {
        harness = await startHarness()
        const download = vi.fn(async () => ({ok: false as const, error: {code: 'RATE_LIMITED' as const, retryAfterSeconds: 1141}}))
        music.service = {...harness.standIn.service, accountData: {download}}
        show(AccountPage)
        button('Download my music account data').click()
        await vi.waitFor(() => expect(target.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
            'You\'ve reached the hourly download limit. Try again in 20 minutes.'
        ))
        // Just under an hour reads as an hour.
        download.mockResolvedValueOnce({ok: false, error: {code: 'RATE_LIMITED', retryAfterSeconds: 3590}})
        button('Download my music account data').click()
        await vi.waitFor(() => expect(target.querySelector('[role="alert"]')?.textContent).toContain("You've reached the hourly download limit. Try again in 1 hour."))
    })

    it('offers to sign in again when the sign-in ended before the music data download', async () => {
        harness = await startHarness()
        const download = vi.fn(async () => ({ok: false as const, error: {code: 'SIGNED_OUT' as const}}))
        music.service = {...harness.standIn.service, accountData: {download}}
        show(AccountPage)
        button('Download my music account data').click()
        await vi.waitFor(() => expect(target.querySelector('[role="alert"]')?.textContent).toContain(
            'Your sign-in expired. Sign in again to download your music account data.'
        ))
        button('Sign in').click()
        await vi.waitFor(() => expect(visited).toHaveLength(1))
        expect(new URL(visited[0]).searchParams.get('return_to')).toBe(`${window.location.origin}/account`)
    })

    it('signed out: one card that says what an account adds, with Sign in', async () => {
        harness = await startHarness({signedIn: false})
        show(AccountPage)
        expect(target.querySelectorAll('h2')).toHaveLength(1)
        expect(text()).toContain('Choose songs to sync on every device')
        expect(text()).toContain(`The rest of ${APP} works without an account.`)
        expect(buttons().map(found => found.textContent?.trim())).toEqual(['Sign in'])
    })

    it('signed out by the service: says nothing was removed, and offers Sign out too', async () => {
        harness = await startHarness()
        harness.standIn.endSignIn()
        await testAccountStore.refresh()
        show(AccountPage)
        expect(text()).toContain('Your sign-in expired')
        expect(text()).toContain('Your songs are still on this device.')
        expect(buttons().map(found => found.textContent?.trim())).toEqual(['Sign out', 'Sign in again'])
    })

    it('signed in: the account, the songs, recently deleted with Restore, and the notices', async () => {
        harness = await startHarness()
        await deletedSong(harness, 'gone', 'Paper Boats')
        harness.standIn.hideProfile(ANA.id, 'spam-links')
        await testAccountStore.load(0)
        songsStore.songs.push({id: 'here', name: 'Only here', folderId: null, type: 'recorded', _thisIsNotASerializedSong: null})
        show(AccountPage)
        expect(text()).toContain('Ana')
        expect(text()).toContain('@ana_plays')
        expect(text()).not.toContain(`Signed in to ${APP}`)
        expect(text()).not.toContain('are signed in separately.')
        expect(text()).toContain('Songs only on this device: 1')
        expect(target.querySelector('[role="meter"]')?.getAttribute('aria-valuemax')).toBe('8')
        // An empty account says so once, by its count: no line of its own, nor one of a count of none.
        expect(text()).toContain('0 of 8')
        expect(text()).toContain('Counts songs from both Genshin Music and Sky Music.')
        expect(text()).not.toContain('No songs in your account yet.')
        songsStore.songs.splice(0, songsStore.songs.length)
        flushSync()
        expect(text()).not.toContain('Songs only on this device')
        await vi.waitFor(() => expect(text()).toContain('Recently deleted (1)'))
        // A quiet line that opens in place, and says so.
        expect(deletedLine().getAttribute('aria-expanded')).toBe('false')
        deletedLine().click()
        flushSync()
        expect(deletedLine().getAttribute('aria-expanded')).toBe('true')
        // Open, it is still the quiet line, not a button lit as pressed.
        expect(deletedLine().classList.contains('active')).toBe(false)
        expect(target.querySelector(`#${deletedLine().getAttribute('aria-controls')}`)?.hasAttribute('hidden')).toBe(false)
        await vi.waitFor(() => expect(text()).toContain('Paper Boats'))
        expect(text()).toContain('Permanently deleted in 30 days')
        expect(text()).toContain('Your profile was hidden from the Song Library. Its links are spam.')
        expect(target.querySelector('button[aria-label="Restore \\"Paper Boats\\""]')).not.toBeNull()
        button('Restore').click()
        await vi.waitFor(() => expect(toasts()).toEqual(['"Paper Boats" is back in your account.']))
        await vi.waitFor(() => expect(text()).toContain('Recently deleted (0)'))
    })

    it('signed in: one card says who the person is, with their profile, the account\'s buttons after the profile\'s, Sign out the quiet one, and no status-fact footer', async () => {
        harness = await startHarness()
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('View profile'))
        const card = target.querySelector('.account-identity')
        if (card === null) throw new Error('no card of who is signed in')
        const inCard = (selector: string) => [...card.querySelectorAll(selector)].map(found => found.textContent?.replace(/\s+/g, ' ').trim())
        // The picture, the name and the handle are said once on the page.
        expect(target.querySelectorAll('.profile-picture')).toHaveLength(1)
        expect(text().match(/@ana_plays/g)).toHaveLength(1)
        expect(card.querySelector('.profile-picture')).not.toBeNull()
        expect(inCard('.account-name-line')).toEqual(['Ana @ana_plays'])
        expect(card.querySelector('.account-facts')).toBeNull()
        expect(text()).not.toContain(`Signed in to ${APP}`)
        expect(text()).not.toContain('Public in the Song Library')
        expect(text()).not.toContain('are signed in separately.')
        expect(inCard('.account-identity-top button')).toEqual(['View profile', 'Edit profile'])
        expect(inCard('.account-identity-foot button')).toEqual(['Account settings', 'Sign out'])
        expect(button('Sign out').classList.contains('account-sign-out')).toBe(true)
        // Sign out asks first, as before.
        button('Sign out').click()
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).not.toBeNull())
        expect(asyncPromptStore.confirmState.question).toContain(`Sign out of ${APP} on this device?`)
        asyncPromptStore.answerConfirm(false)
        await vi.waitFor(() => expect(asyncPromptStore.confirmState.deferred).toBeNull())
        expect(testAccountStore.state.kind).toBe('signed-in')
    })

    it('shows the notices at the top, under the card of who is signed in, the newest two and the earlier ones in place', async () => {
        harness = await startHarness({before: standIn => {
            standIn.hideProfile(ANA.id, 'spam-links')
            standIn.restoreProfile(ANA.id, 'changed')
            standIn.hideProfile(ANA.id, 'impersonation')
        }})
        await testAccountStore.load(0)
        show(AccountPage)
        await vi.waitFor(() => expect(target.querySelectorAll('.account-notice')).toHaveLength(2))
        const notices = target.querySelector('.account-notices')
        const songs = [...target.querySelectorAll('h2')].find(heading => heading.textContent?.trim() === 'Songs in your account')
        if (notices === null || songs === undefined) throw new Error('no notices or no songs')
        // Above the songs, below who is signed in.
        expect(notices.compareDocumentPosition(songs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(target.querySelector('.account-identity')?.compareDocumentPosition(notices)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
        const shownNotices = () => [...target.querySelectorAll('.account-notice')].map(notice => notice.textContent?.replace(/\s+/g, ' ').trim())
        // Each with its date on a line of its own over what it says, the newest first, as the store has them.
        const dates = new Intl.DateTimeFormat('en', {dateStyle: 'medium'})
        const said = testAccountStore.notices.map(notice => `${dates.format(notice.at)} ${noticeText(notice)}`)
        expect(said).toHaveLength(3)
        expect(shownNotices()).toEqual(said.slice(0, 2))
        expect([...target.querySelectorAll('.account-notice .account-notice-date')].map(date => date.textContent)).toEqual(
            testAccountStore.notices.slice(0, 2).map(notice => dates.format(notice.at))
        )
        // A notice that something came back is not a warning.
        expect(target.querySelectorAll('.account-notice-restored')).toHaveLength(
            testAccountStore.notices.slice(0, 2).filter(notice => notice.kind === 'profile-restored').length
        )
        const earlier = button('Earlier notices (1)')
        expect(earlier.getAttribute('aria-expanded')).toBe('false')
        earlier.click()
        flushSync()
        expect(earlier.getAttribute('aria-expanded')).toBe('true')
        expect(shownNotices()).toEqual(said)
    })

    it('shows the stated facts, legal basis, automation and appeal on a moderation notice', async () => {
        const contestUrl = 'https://specy.app/legal/copyright#contest'
        harness = await startHarness({before: standIn => standIn.hideProfile(ANA.id, 'legal', {
            restriction: 'profile-hidden',
            facts: 'Your profile included a protected logo.',
            ground: {kind: 'legal', reference: 'Trademark rights in the logo'},
            automated: false,
            contestUrl,
        })})
        await testAccountStore.load(0)
        show(AccountPage)
        const notice = target.querySelector('.account-notice')
        expect(notice?.textContent).toContain('Your profile included a protected logo.')
        expect(notice?.textContent).toContain('Trademark rights in the logo')
        expect(notice?.textContent).toContain('A person made this decision.')
        // A person decided: the link contests the decision, it does not ask for a person to look.
        const appeal = notice?.querySelector('a')
        expect(appeal?.getAttribute('href')).toBe(contestUrl)
        expect(appeal?.textContent?.trim()).toBe('Contest this decision')
        expect(notice?.textContent).not.toContain('Ask for human review')
    })

    it.each([
        ['report', 'We looked into this after receiving a report. A person made this decision.'],
        ['own', 'We found this ourselves, without a report. A person made this decision.'],
        // A statement from before the service said it, and a source this build does not know.
        [undefined, 'A person made this decision.'],
        ['authority', 'A person made this decision.'],
    ])('says what led to a decision (%s), and where and for how long it holds', async (source, said) => {
        const statement = {
            restriction: 'profile-hidden',
            source,
            facts: 'Your profile included a protected logo.',
            ground: {kind: 'legal', reference: 'Trademark rights in the logo'},
            automated: false,
            contestUrl: 'https://specy.app/legal/copyright#contest',
        } as const
        // The stand-in takes a statement as the service sends it, whatever its source.
        harness = await startHarness({before: standIn => standIn.hideProfile(ANA.id, 'legal', statement)})
        await testAccountStore.load(0)
        show(AccountPage)
        const lines = [...target.querySelectorAll('.account-notice p')].map((line) => line.textContent?.replace(/\s+/g, ' ').trim())
        expect(lines).toContain(said)
        expect(lines).toContain('This decision applies in all countries until we reverse it.')
    })

    it('asks for a human review on a moderation notice an automated tool decided', async () => {
        const contestUrl = 'https://specy.app/legal/copyright#contest'
        harness = await startHarness({before: standIn => standIn.hideProfile(ANA.id, 'legal', {
            restriction: 'profile-hidden',
            facts: 'Your profile included a protected logo.',
            ground: {kind: 'legal', reference: 'Trademark rights in the logo'},
            automated: true,
            contestUrl,
        })})
        await testAccountStore.load(0)
        show(AccountPage)
        const notice = target.querySelector('.account-notice')
        expect(notice?.textContent).toContain('This decision used an automated tool.')
        const appeal = notice?.querySelector('a')
        expect(appeal?.getAttribute('href')).toBe(contestUrl)
        expect(appeal?.textContent?.trim()).toBe('Ask for human review')
        expect(notice?.textContent).not.toContain('Contest this decision')
    })

    it('an Account whose name is not checked yet is shown by its handle, as its name, in the picture too', async () => {
        const QUIET = {id: 'profile-quiet-000001', displayName: null}
        harness = await startHarness({before: standIn => standIn.addAuthor(QUIET, 'quiet_one', {})})
        harness.standIn.signInAs(QUIET)
        await harness.engine.refreshSignIn()
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('@quiet_one'))
        const card = target.querySelector('.account-identity')
        if (card === null) throw new Error('no card of who is signed in')
        // The handle alone, drawn as the name, with nothing empty beside it.
        expect([...card.querySelectorAll('.account-name-line > *')].map(one => [one.className.split(' ')[0], one.textContent?.trim()])).toEqual([['account-name', '@quiet_one']])
        expect(card.querySelector('.account-handle')).toBeNull()
        // The picture shows the handle's first letter, as it would the name's.
        expect(card.querySelector('.profile-picture')?.textContent?.trim()).toBe('Q')
    })

    it('the lines that open in place show the keyboard where it is, and their chevrons are not read', async () => {
        harness = await startHarness({before: standIn => {
            standIn.hideProfile(ANA.id, 'spam-links')
            standIn.restoreProfile(ANA.id, 'changed')
            standIn.hideProfile(ANA.id, 'impersonation')
        }})
        await testAccountStore.load(0)
        show(AccountPage)
        await vi.waitFor(() => expect(target.querySelectorAll('.account-disclosure')).toHaveLength(2))
        for (const line of target.querySelectorAll('.account-disclosure')) {
            expect(focusRing(line)).toBe(true)
            expect(line.querySelector('.account-chevron')?.getAttribute('aria-hidden')).toBe('true')
        }
    })

    it('closes the lines opened in place when the session changes', async () => {
        const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
        harness = await startHarness({before: standIn => {
            standIn.addAuthor(BEN, 'ben_plays', {})
            standIn.hideProfile(ANA.id, 'spam-links')
            standIn.restoreProfile(ANA.id, 'changed')
            standIn.hideProfile(ANA.id, 'impersonation')
        }})
        await testAccountStore.load(0)
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('Earlier notices (1)'))
        button('Earlier notices (1)').click()
        deletedLine().click()
        flushSync()
        expect(button('Earlier notices (1)').getAttribute('aria-expanded')).toBe('true')
        expect(deletedLine().getAttribute('aria-expanded')).toBe('true')
        // Ben signs in on this device, then Ana again: what Ana had opened is closed.
        harness.standIn.signInAs(BEN)
        await harness.engine.refreshSignIn()
        await vi.waitFor(() => expect(text()).toContain('@ben_plays'))
        expect(deletedLine().getAttribute('aria-expanded')).toBe('false')
        harness.standIn.signInAs(ANA)
        await harness.engine.refreshSignIn()
        await testAccountStore.load(0)
        await vi.waitFor(() => expect(text()).toContain('Earlier notices (1)'))
        expect(button('Earlier notices (1)').getAttribute('aria-expanded')).toBe('false')
        expect(deletedLine().getAttribute('aria-expanded')).toBe('false')
    })

    it('says that a song is no longer there to restore, and reads the list again', async () => {
        harness = await startHarness()
        await deletedSong(harness, 'gone', 'Paper Boats')
        show(AccountPage)
        deletedLine().click()
        flushSync()
        await vi.waitFor(() => expect(text()).toContain('Paper Boats'))
        // Another device restores it first.
        const restored = await harness.standIn.service.deletedSongs.restore({id: 'gone'})
        expect(restored.ok).toBe(true)
        button('Restore').click()
        await vi.waitFor(() => expect(toasts()).toEqual(['"Paper Boats" is no longer in Recently deleted.']))
        await vi.waitFor(() => expect(text()).toContain('No songs deleted from your account in the last 30 days.'))
        expect(text()).toContain('Recently deleted (0)')
    })

    it('reads the account again when another one is signed in while the page is open', async () => {
        const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
        harness = await startHarness({before: standIn => standIn.addAuthor(BEN, 'ben_plays', {})})
        show(AccountPage)
        await vi.waitFor(() => expect(text()).toContain('@ana_plays'))
        harness.standIn.signInAs(BEN)
        await harness.engine.refreshSignIn()
        flushSync()
        await vi.waitFor(() => expect(text()).toContain('@ben_plays'))
        expect(text()).not.toContain('@ana_plays')
    })

    it('says that the account could not be loaded when the start failed, with Try again', async () => {
        harness = await startHarness()
        const {music} = await import('../src/lib/music/switch.svelte')
        music.ready = false
        music.failed = true
        try {
            show(AccountPage)
            expect(text()).toContain('Couldn\'t load this.')
            expect(buttons().map(found => found.textContent?.trim())).toEqual(['Try again'])
            if (mounted !== null) unmount(mounted)
            show(AccountRow)
            expect(text()).toContain('Couldn\'t load this.')
            expect(buttons().map(found => found.textContent?.trim())).toEqual(['Try again'])
        } finally {
            music.failed = false
        }
    })

    it('with no answer: says it is offline, keeps what it knew, and turns off what needs the service', async () => {
        harness = await startHarness()
        harness.standIn.setOffline(true)
        await harness.engine.syncNow()
        show(AccountPage)
        expect(text()).toContain("You're offline.")
        expect(button('Account settings').disabled).toBe(true)
        expect(button('Sign out').disabled).toBe(false)
        deletedLine().click()
        flushSync()
        await vi.waitFor(() => expect(text()).toContain('Couldn\'t load this.'))
        harness.standIn.setOffline(false)
        // Recently deleted's own: the published songs' panel, before it, has one of its own.
        const deleted = target.querySelector(`#${deletedLine().getAttribute('aria-controls')}`)
        const again = [...deleted?.querySelectorAll('button') ?? []].find(found => found.textContent?.trim() === 'Try again')
        if (again === undefined) throw new Error(`no Try again in Recently deleted: ${text()}`)
        again.click()
        flushSync()
        await vi.waitFor(() => expect(text()).toContain('No songs deleted from your account in the last 30 days.'))
    })

    it('refused: says why, and what it means for the songs here', async () => {
        harness = await startHarness()
        harness.standIn.refuseAccount('closed')
        await testAccountStore.refresh()
        show(AccountPage)
        expect(text()).toContain('Your account is waiting to be deleted. To keep it, sign in on the accounts site and cancel the deletion. Your songs on this device stay here.')
        expect(button('Sign out').disabled).toBe(false)
    })
})

describe('what accounts say on every page', () => {
    it('says who signed in on the return from the accounts site, once', async () => {
        harness = await startHarness({signInReturn: {kind: 'signed-in'}})
        show(MusicShell)
        expect(toasts()).toEqual(['Signed in as Ana'])
        expect(testAccountStore.signInReturn).toBeNull()
        expect(navigation.goto).not.toHaveBeenCalled()
    })

    it('sends a first-time sign-in returning to /account straight to /account/profile, but keeps returning logins on /account', async () => {
        testPage.url = new URL('http://localhost/account')
        try {
            harness = await startHarness({signInReturn: {kind: 'signed-in', first: true}})
            show(MusicShell)
            expect(navigation.goto).toHaveBeenCalledWith('/account/profile', {replace: true})
            if (mounted !== null) unmount(mounted)
            mounted = null
            harness.stop()
            navigation.goto.mockClear()

            harness = await startHarness({signInReturn: {kind: 'signed-in'}})
            show(MusicShell)
            expect(navigation.goto).not.toHaveBeenCalled()
            if (mounted !== null) unmount(mounted)
            mounted = null
            harness.stop()

            // A first-time sign-in returning to another flow (e.g. publishing) stays where it returned.
            testPage.url = new URL('http://localhost/library/publish?song=song-1')
            harness = await startHarness({signInReturn: {kind: 'signed-in', first: true}})
            show(MusicShell)
            expect(navigation.goto).not.toHaveBeenCalled()
        } finally {
            testPage.url = new URL('http://localhost/player')
        }
    })

    it('says why the return did not sign in, in the person\'s language', async () => {
        harness = await startHarness({signedIn: false, signInReturn: {kind: 'failed', reason: 'expired'}})
        show(MusicShell)
        expect(toasts()).toEqual(['Signing in took too long. Try again.'])
    })

    it('shows "You are signed out" with Sign in when the sign-in ended, until it is closed, and removes nothing', async () => {
        harness = await startHarness()
        show(MusicShell)
        expect(logger.pillState.visible).toBe(false)
        harness.standIn.endSignIn()
        await testAccountStore.refresh()
        flushSync()
        expect(logger.pillState).toMatchObject({visible: true, text: 'You are signed out.'})
        expect(logger.pillState.actions.map(action => action.text)).toEqual(['Sign in', 'Close'])
        logger.pillState.actions[1].onClick()
        expect(logger.pillState.visible).toBe(false)
        expect(harness.standIn.calls).not.toContain('signIn.end')
    })

    it('tells a refusal once, and each unread notice once, then marks it read', async () => {
        harness = await startHarness({before: standIn => standIn.hideProfile(ANA.id, 'impersonation')})
        show(MusicShell)
        await vi.waitFor(() => expect(testAccountStore.unreadNotices).toBe(0))
        expect(dialogs.shown).toEqual(['Your profile was hidden from the Song Library. It pretends to be someone else.'])
        harness.standIn.refuseAccount('removed')
        await testAccountStore.refresh()
        flushSync()
        await vi.waitFor(() => expect(dialogs.shown).toHaveLength(2))
        expect(dialogs.shown[1]).toBe('Your account was removed. Your songs on this device stay here.')
        // Once: the next opening does not tell it again.
        if (mounted !== null) unmount(mounted)
        mounted = null
        show(MusicShell)
        flushSync()
        await Promise.resolve()
        expect(dialogs.shown).toHaveLength(2)
    })
})
