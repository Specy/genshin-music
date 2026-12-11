import {describe, expect, it} from 'vite-plus/test'
import {ACCOUNT_PAGE_FRESH_MS, AccountStore} from '../src/lib/stores/AccountStore.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {SIGNED_OUT_STATE, SyncEngine, type SyncClock, type SyncState} from '../src/lib/sync/engine'
import {inMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {inTabLock} from '../src/lib/sync/tabs'
import {buildComposedSong} from './builders'
import {editorsOff, signsEdits, withoutEditorsOff} from '$core/Services/editorIdentity'
import {game as currentGame} from '$game'

// The store of who is signed in (src/lib/stores/AccountStore.svelte.ts), against the stand-in and a
// sync engine of its own: the session is the engine's, the store reads it and adds the profile,
// the notices and what the return from the accounts site said.

const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}
const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}

async function setup(options: {signedIn?: boolean} = {}) {
    let now = Date.UTC(2026, 11, 1, 12)
    const clock: SyncClock = {now: () => now, after: () => () => {}}
    const standIn = musicAppStandIn({clock, game: currentGame.id === 'sky' ? 'sky' : 'genshin'})
    if (options.signedIn !== false) standIn.signInAs(ANA)
    const library = inMemoryDevice()
    const engine = new SyncEngine({service: standIn.service, memory: inMemorySyncMemory(), device: library, lock: inTabLock(), clock})
    const sync: {state: SyncState, engine: SyncEngine} = {state: engine.state, engine}
    engine.subscribe(state => { sync.state = state })
    const visited: string[] = []
    const store = new AccountStore(sync, url => visited.push(url), () => now)
    store.start(standIn.service, null)
    await engine.start()
    await store.load()
    return {standIn, engine, library, store, visited, later: (ms: number) => { now += ms }}
}

describe('AccountStore', () => {
    it('reads who is signed in from the sync engine: signed in, ended, refused', async () => {
        const {standIn, store} = await setup()
        expect(store.state).toEqual({kind: 'signed-in', profile: ANA})
        standIn.endSignIn()
        await store.refresh()
        expect(store.state).toEqual({kind: 'signed-out', ended: true})
        expect(store.ownProfile).toBeNull()
        standIn.signInAs(ANA)
        await store.refresh()
        standIn.refuseAccount('suspended')
        await store.refresh()
        expect(store.state).toEqual({kind: 'refused', profile: ANA, reason: 'suspended'})
    })

    it('is signed out with no sign-in, and reads nothing of a profile', async () => {
        const {store, standIn} = await setup({signedIn: false})
        expect(store.state).toEqual({kind: 'signed-out', ended: false})
        expect(store.ownProfile).toBeNull()
        expect(standIn.calls).not.toContain('profile.get')
    })

    it('loads the profile and counts the unread notices, and marks one read', async () => {
        const {standIn, store} = await setup()
        standIn.hideProfile(ANA.id, 'spam-links')
        standIn.restoreProfile(ANA.id, 'mistake')
        await store.load(0)
        expect(store.ownProfile).toMatchObject({id: ANA.id, accountName: 'Ana', public: false})
        expect(store.unreadNotices).toBe(2)
        await store.markNoticeRead(store.notices[0].id)
        expect(store.unreadNotices).toBe(1)
        expect(store.notices[0].read).toBe(true)
    })

    it('reads the profile and notices again only once what the tab holds is older than asked, at once on "Try again", and once for loads asked together', async () => {
        const {standIn, store, later} = await setup()
        let seen = standIn.calls.length
        const reads = () => {
            const calls = standIn.calls.slice(seen).filter(name => name === 'profile.get' || name === 'notices.list')
            seen = standIn.calls.length
            return calls
        }
        await store.load()
        await store.load(ACCOUNT_PAGE_FRESH_MS)
        expect(reads()).toEqual([])
        later(ACCOUNT_PAGE_FRESH_MS)
        await store.load(ACCOUNT_PAGE_FRESH_MS)
        expect(reads()).toEqual(['profile.get', 'notices.list'])
        await store.load(0)
        expect(reads()).toEqual(['profile.get', 'notices.list'])
        later(ACCOUNT_PAGE_FRESH_MS)
        await Promise.all([store.load(), store.load(), store.load(ACCOUNT_PAGE_FRESH_MS)])
        expect(reads()).toEqual(['profile.get', 'notices.list'])
    })

    it('shows no profile answered for another Account than the one sync says is signed in, and asks who is', async () => {
        const {standIn, store} = await setup()
        // Ben signed in through the other game's App while this tab still says Ana.
        standIn.signInAs(BEN)
        await store.load(0)
        expect(store.state).toEqual({kind: 'signed-in', profile: BEN})
        expect(store.ownProfile).toBeNull()
        await store.load()
        expect(store.ownProfile).toMatchObject({id: BEN.id})
    })

    it('leaves for the accounts site to come back where it was, without a former return in the address', async () => {
        const {store, visited} = await setup({signedIn: false})
        expect(await store.signIn('https://app.example/player?songId=a&signin=failed&reason=expired')).toBeNull()
        expect(visited).toHaveLength(1)
        const returnTo = new URL(visited[0]).searchParams.get('return_to')
        expect(returnTo).toBe('https://app.example/player?songId=a')
    })

    it('marks the address a sign-in comes back to, and gives that return once, to the mark alone', async () => {
        const {store, visited, standIn} = await setup({signedIn: false})
        expect(await store.signIn('https://app.example/library/song?id=a&signin_for=old-mark-0001&signin=failed', 'new-mark-0001')).toBeNull()
        const returnTo = new URL(visited[0]).searchParams.get('return_to')
        expect(returnTo).toBe('https://app.example/library/song?id=a&signin_for=new-mark-0001')
        store.start(standIn.service, {kind: 'signed-in'}, 'new-mark-0001')
        expect(store.takeMarkedReturn('other-mark-0001')).toBeNull()
        expect(store.takeMarkedReturn('new-mark-0001')).toEqual({kind: 'signed-in'})
        expect(store.takeMarkedReturn('new-mark-0001')).toBeNull()
        // The toast of the return is said as before, whatever started the sign-in.
        expect(store.signInReturn).toEqual({kind: 'signed-in'})
        store.start(standIn.service, null, 'new-mark-0001')
        expect(store.takeMarkedReturn('new-mark-0001')).toBeNull()
    })

    it('goes to no sign-in address but a web page\'s, as the Contract\'s package does', async () => {
        const {standIn, store, visited} = await setup({signedIn: false})
        for (const authorizeUrl of ['javascript:alert(1)', 'data:text/html,x', 'not an address']) {
            store.start({...standIn.service, signIn: {...standIn.service.signIn, start: async () => ({ok: true, value: {authorizeUrl}})}}, null)
            expect(await store.signIn('https://app.example/'), authorizeUrl).toEqual({code: 'NO_ANSWER'})
        }
        expect(visited).toEqual([])
        store.start({...standIn.service, signIn: {...standIn.service.signIn, start: async () => ({ok: true, value: {authorizeUrl: 'http://localhost:5173/x'}})}}, null)
        expect(await store.signIn('https://app.example/')).toBeNull()
        expect(visited).toEqual(['http://localhost:5173/x'])
    })

    it('says why a sign-in cannot start, and leaves nothing', async () => {
        const {standIn, store, visited} = await setup({signedIn: false})
        standIn.limitFor(20)
        expect(await store.signIn('https://app.example/')).toEqual({code: 'RATE_LIMITED', retryAfterSeconds: 20})
        expect(visited).toEqual([])
        const stopped = new AccountStore({state: SIGNED_OUT_STATE, engine: null})
        expect(await stopped.signIn('https://app.example/')).toEqual({code: 'NO_ANSWER'})
    })

    it('signs out through the sync engine, which ends the sign-in and forgets the profile', async () => {
        const {standIn, store, engine, library} = await setup()
        await library.writeSong({...buildComposedSong().serialize(), id: 's1', name: 'Mine', folderId: null})
        await engine.songAdded('s1', {place: 'account', account: ANA.id})
        await engine.syncNow()
        expect(standIn.song('s1')).toMatchObject({state: 'synced'})
        expect(await store.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(store.state).toEqual({kind: 'signed-out', ended: false})
        expect(store.ownProfile).toBeNull()
        expect(standIn.calls).toContain('signIn.end')
        // A Synced Song leaves the device at a sign-out; it stays in the Account.
        expect(await library.song('s1')).toBeNull()
        expect(standIn.song('s1')).toMatchObject({state: 'synced'})
    })

    it('shows nothing of one Account once another is signed in, until it is read for that one', async () => {
        const {standIn, store, engine} = await setup()
        standIn.hideProfile(ANA.id, 'spam-links')
        await store.load(0)
        expect(store.ownProfile).toMatchObject({id: ANA.id})
        expect(store.notices).toHaveLength(1)
        standIn.signInAs(BEN)
        await engine.refreshSignIn()
        expect(store.state).toEqual({kind: 'signed-in', profile: BEN})
        expect(store.ownProfile).toBeNull()
        expect(store.notices).toEqual([])
        await store.load()
        expect(store.ownProfile).toMatchObject({id: BEN.id})
        expect(store.notices).toEqual([])
    })

    it('drops what a load brings back once the store stopped, or started again', async () => {
        const {standIn, store} = await setup()
        const loading = store.load(0)
        store.stop()
        await loading
        expect(store.ownProfile).toBeNull()
        const again = store.load()
        store.start(standIn.service, null)
        await again
        expect(store.ownProfile).toBeNull()
        await store.load()
        expect(store.ownProfile).toMatchObject({id: ANA.id})
    })

    it('drops an answer read for an Account that is no longer the one signed in', async () => {
        const {standIn, store, engine} = await setup()
        store.stop()
        let answer = () => {}
        const answered = new Promise<void>(resolve => { answer = resolve })
        // The profile is read while Ana is signed in, and its answer comes back after Ben signed in.
        const late = {...standIn.service, profile: {...standIn.service.profile, async get() {
            const read = await standIn.service.profile.get()
            await answered
            return read
        }}}
        store.start(late, null)
        const loading = store.load()
        await Promise.resolve()
        standIn.signInAs(BEN)
        await engine.refreshSignIn()
        answer()
        await loading
        expect(store.state).toEqual({kind: 'signed-in', profile: BEN})
        expect(store.ownProfile).toBeNull()
    })

    it('tells the service of a sign-out made offline before it leaves to sign in, so that the new sign-in is not the one ended', async () => {
        const {standIn, store, engine, visited} = await setup()
        standIn.setOffline(true)
        expect(await store.signOut()).toEqual({kind: 'signed-out', kept: []})
        // Still offline: the end is still owed, and the App does not leave.
        expect(await store.signIn('https://app.example/player')).toEqual({code: 'NO_ANSWER'})
        expect(visited).toEqual([])
        standIn.setOffline(false)
        expect(await store.signIn('https://app.example/player')).toBeNull()
        expect(visited).toHaveLength(1)
        const started = standIn.calls.lastIndexOf('signIn.start')
        expect(standIn.calls.slice(0, started)).toContain('signIn.end')
        // The accounts site signs the person in, and the App opens again on the return.
        standIn.signInAs(ANA)
        engine.stop()
        await engine.start(true)
        await store.load()
        expect(standIn.calls.slice(started)).not.toContain('signIn.end')
        expect(store.state).toEqual({kind: 'signed-in', profile: ANA})
        expect(store.ownProfile).toMatchObject({id: ANA.id})
    })

    it('says no answer, and leaves nothing, when the sign-in cannot start at all', async () => {
        const {standIn, store, visited} = await setup({signedIn: false})
        const {service} = standIn
        store.start({...service, signIn: {...service.signIn, start: async () => { throw new Error('network') }}}, null)
        expect(await store.signIn('https://app.example/')).toEqual({code: 'NO_ANSWER'})
        expect(visited).toEqual([])
    })

    it('keeps a notice marked read when a read of the notices that set out before comes back after', async () => {
        const {standIn, store} = await setup()
        standIn.hideProfile(ANA.id, 'spam-links')
        const {service} = standIn
        let hold = false
        let answer = () => {}
        const answered = new Promise<void>(resolve => { answer = resolve })
        store.start({...service, notices: {...service.notices, async list() {
            const read = await service.notices.list()
            if (hold) await answered
            return read
        }}}, null)
        await store.load()
        const [notice] = store.notices
        hold = true
        const loading = store.load(0)
        await store.markNoticeRead(notice.id)
        expect(store.notices[0].read).toBe(true)
        answer()
        await loading
        expect(store.notices[0].read).toBe(true)
        expect(store.unreadNotices).toBe(0)
    })

    it('keeps the profile a change answered when a read that set out before it comes back after', async () => {
        const {standIn, store} = await setup()
        const real = standIn.service.profile.get
        let release: () => void = () => {}
        const held = new Promise<void>(resolve => { release = resolve })
        standIn.service.profile.get = async () => {
            const found = await real()
            await held
            return found
        }
        const reading = store.load(0)
        const answer = await store.updateProfile({name: 'Ana K.'})
        expect(answer?.ok).toBe(true)
        expect(store.ownProfile?.name).toBe('Ana K.')
        release()
        await reading
        expect(store.ownProfile?.name).toBe('Ana K.')
        // A read that sets out after it is taken as it comes.
        standIn.service.profile.get = real
        await store.load(0)
        expect(store.ownProfile?.name).toBe('Ana K.')
    })

    it('keeps on the device the Last Editor setting a change answered when a read that set out before it comes back after', async () => {
        globalThis.localStorage?.clear()
        const {standIn, store} = await setup()
        expect(signsEdits(ANA.id)).toBe(true)
        const real = standIn.service.profile.get
        let release: () => void = () => {}
        const held = new Promise<void>(resolve => { release = resolve })
        standIn.service.profile.get = async () => {
            const found = await real()
            await held
            return found
        }
        const reading = store.load(0)
        expect((await store.setSignsEdits(false))?.ok).toBe(true)
        expect(editorsOff().has(ANA.id)).toBe(true)
        // The read that set out while the setting was on comes back: it puts nothing back.
        release()
        await reading
        expect(store.ownProfile?.signsEdits).toBe(false)
        expect(editorsOff().has(ANA.id)).toBe(true)
        // So a file for another person still leaves them out, signed in and after signing out.
        const named = {editedBy: {id: ANA.id, notes: `notes-v1:${'A'.repeat(43)}`}}
        expect(withoutEditorsOff(named)).not.toHaveProperty('editedBy')
        await store.signOut()
        expect(store.state.kind).toBe('signed-out')
        expect(withoutEditorsOff(named)).not.toHaveProperty('editedBy')
        // Turned on again by a read that sets out after: taken as it comes.
        standIn.service.profile.get = real
        standIn.signInAs(ANA)
        await store.refresh()
        await store.load(0)
        expect((await store.setSignsEdits(true))?.ok).toBe(true)
        expect(withoutEditorsOff(named)).toHaveProperty('editedBy')
    })

    it('keeps what the return from the accounts site said, for a page to say', async () => {
        const {standIn} = await setup()
        const store = new AccountStore({state: SIGNED_OUT_STATE, engine: null})
        store.start(standIn.service, {kind: 'refused', reason: 'closed'})
        expect(store.signInReturn).toEqual({kind: 'refused', reason: 'closed'})
    })
})
