import {describe, expect, it} from 'vite-plus/test'
import {ACCOUNT_KEPT_MS, ACCOUNT_PAGE_FRESH_MS, AccountStore, type AccountKept} from '../src/lib/stores/AccountStore.svelte'
import {browserAccountKeeper} from '../src/lib/music/accountKept'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {SyncEngine, type SyncClock, type SyncState} from '../src/lib/sync/engine'
import {inMemoryDevice} from '../src/lib/sync/device'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {inTabLock} from '../src/lib/sync/tabs'
import {heardSession} from '../src/lib/music/switch.svelte'
import {game as currentGame} from '$game'

// The signed-in person's profile and notices, kept in the browser between page loads and tabs
// (src/lib/music/accountKept.ts), and how the store of who is signed in reads them back
// (AccountStore.load): while they are fresh enough, no call to the music service's Worker.

const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}
const BEN = {id: 'profile-ben-00000001', displayName: 'Ben'}
const KEY = 'test_account'

/** A Storage of its own, as localStorage is to every tab of the App. */
function memoryStorage(): Storage & {items: Map<string, string>} {
    const items = new Map<string, string>()
    return {
        items,
        get length() { return items.size },
        clear: () => items.clear(),
        getItem: key => items.get(key) ?? null,
        key: index => [...items.keys()][index] ?? null,
        removeItem: key => { items.delete(key) },
        setItem: (key, value) => { items.set(key, String(value)) },
    }
}

/** The stand-in and one tab of the App on it: its engine, and its store with the shared keeper. */
async function world() {
    let now = Date.UTC(2026, 11, 1, 12)
    const clock: SyncClock = {now: () => now, after: () => () => {}}
    const standIn = musicAppStandIn({clock, game: currentGame.id === 'sky' ? 'sky' : 'genshin'})
    standIn.signInAs(ANA)
    standIn.hideProfile(ANA.id, 'spam-links')
    const storage = memoryStorage()
    const memory = inMemorySyncMemory()
    /** `returning`: the page loads at the return from the accounts site, as after a sign-in. */
    async function tab(returning = false) {
        const engine = new SyncEngine({service: standIn.service, memory, device: inMemoryDevice(), lock: inTabLock(), clock})
        const sync: {state: SyncState, engine: SyncEngine} = {state: engine.state, engine}
        // As SyncStore tells it: the store forgets what it kept once its Account is no longer signed in.
        engine.subscribe(state => { sync.state = state; heardSession(state.session) })
        const store = new AccountStore(sync, () => {}, () => now)
        store.start(standIn.service, null, null, browserAccountKeeper(KEY, () => storage))
        await engine.start(returning)
        return {engine, store}
    }
    /** The reads of the profile and the notices since the last time this was asked. */
    let seen = 0
    function reads() {
        const calls = standIn.calls.slice(seen).filter(name => name === 'profile.get' || name === 'notices.list')
        seen = standIn.calls.length
        return calls
    }
    return {standIn, storage, tab, reads, later: (ms: number) => { now += ms }}
}

describe('the profile and notices kept in the browser', () => {
    it('are read back as they were written, dates as dates', async () => {
        const {standIn, storage} = await world()
        const profile = await standIn.service.profile.get()
        const notices = await standIn.service.notices.list()
        if (!profile.ok || !notices.ok) throw new Error('the stand-in did not answer')
        expect(notices.value.notices).toHaveLength(1)
        const kept: AccountKept = {account: ANA.id, at: 1234, ownProfile: profile.value, notices: notices.value.notices}
        const keeper = browserAccountKeeper(KEY, () => storage)
        keeper.write(kept)
        const read = await keeper.read(ANA.id)
        expect(read).toEqual(kept)
        expect(read?.notices[0].at).toBeInstanceOf(Date)
        // A read that set out before the one kept does not replace it.
        keeper.write({...kept, at: 1000, notices: []})
        expect(await keeper.read(ANA.id)).toEqual(kept)
        keeper.write({...kept, at: 2000, notices: []})
        expect((await keeper.read(ANA.id))?.notices).toEqual([])
        // Another Account's are not theirs, and go.
        expect(await keeper.read(BEN.id)).toBeNull()
        expect(storage.items.size).toBe(0)
        keeper.write(kept)
        keeper.forget()
        expect(storage.items.size).toBe(0)
        expect(await keeper.read(ANA.id)).toBeNull()
    })

    it('changes only the part a change made here is about, and keeps nothing when nothing was kept', async () => {
        const {standIn, storage} = await world()
        const profile = await standIn.service.profile.get()
        const notices = await standIn.service.notices.list()
        if (!profile.ok || !notices.ok) throw new Error('the stand-in did not answer')
        const keeper = browserAccountKeeper(KEY, () => storage)
        keeper.change(ANA.id, {ownProfile: {...profile.value, name: 'Ana K.'}})
        expect(storage.items.size).toBe(0)
        const [notice] = notices.value.notices
        keeper.write({account: ANA.id, at: 1234, ownProfile: profile.value, notices: notices.value.notices})
        keeper.change(ANA.id, {ownProfile: {...profile.value, name: 'Ana K.'}})
        keeper.change(ANA.id, {read: notice.id})
        keeper.change(BEN.id, {ownProfile: {...profile.value, name: 'Ben'}})
        expect(await keeper.read(ANA.id)).toEqual({
            account: ANA.id, at: 1234, ownProfile: {...profile.value, name: 'Ana K.'}, notices: [{...notice, read: true}],
        })
    })

    it('are not shown when what is kept is not what the Contract answers, or is not JSON at all', async () => {
        const {standIn, storage} = await world()
        const profile = await standIn.service.profile.get()
        const notices = await standIn.service.notices.list()
        if (!profile.ok || !notices.ok) throw new Error('the stand-in did not answer')
        const keeper = browserAccountKeeper(KEY, () => storage)
        keeper.write({account: ANA.id, at: 1234, ownProfile: profile.value, notices: notices.value.notices})
        const written = JSON.parse(storage.items.get(KEY) ?? 'null')
        const tampered = [
            {...written, ownProfile: {...written.ownProfile, id: undefined}},
            {...written, ownProfile: {...written.ownProfile, id: BEN.id}},
            {...written, ownProfile: null},
            {...written, notices: [{...written.notices[0], at: 'yesterday'}]},
            {...written, notices: 'none'},
            {...written, at: 'noon'},
        ]
        for (const value of tampered) {
            storage.items.set(KEY, JSON.stringify(value))
            expect(await keeper.read(ANA.id)).toBeNull()
        }
        storage.items.set(KEY, '{not json')
        expect(await keeper.read(ANA.id)).toBeNull()
    })

    it('keep nothing, and refuse nothing, where the browser will not keep them', async () => {
        const refusing = {
            ...memoryStorage(),
            getItem: () => { throw new Error('refused') },
            setItem: () => { throw new Error('full') },
            removeItem: () => { throw new Error('refused') },
        }
        for (const storage of [refusing, null]) {
            const keeper = browserAccountKeeper(KEY, () => storage)
            expect(() => keeper.write({account: ANA.id, at: 1, ownProfile: null, notices: []})).not.toThrow()
            expect(await keeper.read(ANA.id)).toBeNull()
            expect(() => keeper.forget()).not.toThrow()
        }
    })
})

describe('AccountStore with what the browser kept', () => {
    it('reads the service once, and another tab or page load shows what it kept with no read of its own', async () => {
        const {tab, reads} = await world()
        const first = await tab()
        await first.store.load()
        expect(reads()).toEqual(['profile.get', 'notices.list'])
        expect(first.store.notices).toHaveLength(1)
        // Loaded again in the same tab, or by the account page under a minute later: what it holds.
        await first.store.load()
        await first.store.load(ACCOUNT_PAGE_FRESH_MS)
        expect(reads()).toEqual([])
        const second = await tab()
        await second.store.load()
        expect(reads()).toEqual([])
        expect(second.store.ownProfile).toMatchObject({id: ANA.id, public: false})
        expect(second.store.unreadNotices).toBe(1)
        expect(second.store.notices[0].at).toBeInstanceOf(Date)
    })

    it('reads the service again once what it has is too old, and always on "Try again"', async () => {
        const {tab, reads, later, standIn} = await world()
        const {store} = await tab()
        await store.load()
        reads()
        // The account page wants a copy under a minute old.
        later(ACCOUNT_PAGE_FRESH_MS)
        await store.load()
        expect(reads()).toEqual([])
        await store.load(ACCOUNT_PAGE_FRESH_MS)
        expect(reads()).toEqual(['profile.get', 'notices.list'])
        // A page load wants one under 15 minutes old; a new notice shows once it is read again.
        standIn.restoreProfile(ANA.id, 'mistake')
        later(ACCOUNT_KEPT_MS - 1)
        const another = await tab()
        await another.store.load()
        expect(reads()).toEqual([])
        expect(another.store.notices).toHaveLength(1)
        later(1)
        const third = await tab()
        await third.store.load()
        expect(reads()).toEqual(['profile.get', 'notices.list'])
        expect(third.store.notices).toHaveLength(2)
        await third.store.load(0)
        expect(reads()).toEqual(['profile.get', 'notices.list'])
    })

    it('shares one read between the loads asked while it is under way, unless one asks for a newer copy', async () => {
        const {tab, reads, later} = await world()
        const first = await tab()
        await Promise.all([first.store.load(), first.store.load(), first.store.load(ACCOUNT_PAGE_FRESH_MS)])
        expect(reads()).toEqual(['profile.get', 'notices.list'])
        // A page load takes a copy kept 5 minutes ago; the account page, opened with it, wants a newer one.
        later(5 * 60_000)
        const second = await tab()
        await Promise.all([second.store.load(), second.store.load(ACCOUNT_PAGE_FRESH_MS), second.store.load()])
        expect(reads()).toEqual(['profile.get', 'notices.list'])
        await second.store.load(ACCOUNT_PAGE_FRESH_MS)
        expect(reads()).toEqual([])
    })

    it('keeps one tab\'s profile change when another tab, holding the profile from before, marks a notice read', async () => {
        const {tab, reads} = await world()
        const first = await tab()
        await first.store.load()
        const second = await tab()
        await second.store.load()
        expect(await first.store.updateProfile({name: 'Ana K.'})).toMatchObject({ok: true})
        await second.store.markNoticeRead(second.store.notices[0].id)
        expect(second.store.ownProfile?.name).not.toBe('Ana K.')
        reads()
        const third = await tab()
        await third.store.load()
        expect(reads()).toEqual([])
        expect(third.store.ownProfile?.name).toBe('Ana K.')
        expect(third.store.unreadNotices).toBe(0)
    })

    it('keeps a notice marked read and a profile changed, for the next page load', async () => {
        const {tab, reads} = await world()
        const first = await tab()
        await first.store.load()
        await first.store.markNoticeRead(first.store.notices[0].id)
        expect(await first.store.updateProfile({name: 'Ana K.'})).toMatchObject({ok: true})
        reads()
        const second = await tab()
        await second.store.load()
        expect(reads()).toEqual([])
        expect(second.store.unreadNotices).toBe(0)
        expect(second.store.ownProfile?.name).toBe('Ana K.')
    })

    it('forgets what it kept when the person signs out, or nobody is found signed in', async () => {
        const {tab, storage, standIn} = await world()
        const first = await tab()
        await first.store.load()
        expect(storage.items.has(KEY)).toBe(true)
        expect(await first.store.signOut()).toEqual({kind: 'signed-out', kept: []})
        expect(storage.items.has(KEY)).toBe(false)
        standIn.signInAs(ANA)
        const second = await tab(true)
        await second.store.load()
        expect(storage.items.has(KEY)).toBe(true)
        // The sign-in ended elsewhere: the next page load finds nobody signed in.
        standIn.endSignIn()
        const third = await tab()
        await third.store.load()
        expect(third.store.ownProfile).toBeNull()
        expect(storage.items.has(KEY)).toBe(false)
    })

    it('forgets what it kept as soon as sync hears its Account is no longer signed in, however that came about', async () => {
        const {tab, storage, standIn} = await world()
        const {store, engine} = await tab()
        await store.load()
        expect(storage.items.has(KEY)).toBe(true)
        // The sign-in ended elsewhere (expired, or signed out in the other game's App).
        standIn.endSignIn()
        await engine.refreshSignIn()
        expect(storage.items.has(KEY)).toBe(false)
        // Another Account signed in under it.
        standIn.signInAs(ANA)
        await engine.refreshSignIn()
        await store.load()
        expect(storage.items.has(KEY)).toBe(true)
        standIn.signInAs(BEN)
        await engine.refreshSignIn()
        expect(storage.items.has(KEY)).toBe(false)
    })

    it('neither shows nor keeps a profile and notices answered for another Account, and asks who is signed in', async () => {
        const {tab, storage, standIn} = await world()
        const {store} = await tab()
        expect(store.state).toMatchObject({kind: 'signed-in', profile: ANA})
        // Ben signed in through the other game's App while this tab still says Ana.
        standIn.signInAs(BEN)
        await store.load()
        expect(store.state).toEqual({kind: 'signed-in', profile: BEN})
        expect(store.ownProfile).toBeNull()
        expect(storage.items.has(KEY)).toBe(false)
        await store.load()
        expect(store.ownProfile).toMatchObject({id: BEN.id})
        expect(JSON.parse(storage.items.get(KEY) ?? 'null')).toMatchObject({account: BEN.id, ownProfile: {id: BEN.id}})
    })

    it('shows nothing kept for one Account once another is signed in, and keeps that one\'s instead', async () => {
        const {tab, reads, standIn, storage} = await world()
        const first = await tab()
        await first.store.load()
        reads()
        standIn.signInAs(BEN)
        const second = await tab()
        await second.store.load()
        expect(reads()).toEqual(['profile.get', 'notices.list'])
        expect(second.store.ownProfile).toMatchObject({id: BEN.id})
        expect(second.store.notices).toEqual([])
        expect(JSON.parse(storage.items.get(KEY) ?? 'null')).toMatchObject({account: BEN.id})
    })

    it('keeps nothing of a read the service did not fully answer', async () => {
        const {tab, standIn, storage} = await world()
        const {store} = await tab()
        standIn.service.notices.list = async () => ({ok: false, error: {code: 'NO_ANSWER'}})
        await store.load()
        expect(store.ownProfile).toMatchObject({id: ANA.id})
        expect(storage.items.has(KEY)).toBe(false)
        // Nor does the tab take it as fresh: the next load reads again.
        const before = standIn.calls.length
        await store.load()
        expect(standIn.calls.slice(before)).toContain('profile.get')
    })
})
