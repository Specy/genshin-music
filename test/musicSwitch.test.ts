import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {music, musicSourceOf, startMusic, stopMusic, type SwitchInputs} from '../src/lib/music/switch.svelte'
import {demoAsked, MUSIC_DEMO_FLAG} from '../src/lib/music/demoChoice'
import {MUSIC_SERVICE_ORIGIN} from '../src/lib/sync/config'
import {game as currentGame} from '$game'

// The one switch of accounts, sync and the Song Library (src/lib/music/switch.svelte.ts): off in
// every build until a music service is configured, and in development until the demo is chosen.
// What runs when it is on is loaded only then: each module below says when it is loaded.

const loaded = vi.hoisted(() => new Set<string>())
vi.mock('../src/lib/music/start', async importOriginal => {
    loaded.add('start')
    return importOriginal()
})
vi.mock('../src/lib/stores/SyncStore.svelte', async importOriginal => {
    loaded.add('SyncStore')
    return importOriginal()
})
vi.mock('../src/lib/stores/AccountStore.svelte', async importOriginal => {
    loaded.add('AccountStore')
    return importOriginal()
})
vi.mock('../src/lib/sync/engine', async importOriginal => {
    loaded.add('engine')
    return importOriginal()
})
vi.mock('../src/lib/music/demoService', async importOriginal => {
    loaded.add('demoService')
    return importOriginal()
})
vi.mock('../src/lib/music/standIn', async importOriginal => {
    loaded.add('standIn')
    return importOriginal()
})

function memoryStorage() {
    const held = new Map<string, string>()
    return {
        held,
        getItem: (key: string) => held.get(key) ?? null,
        setItem: (key: string, value: string) => { held.set(key, value) },
        removeItem: (key: string) => { held.delete(key) },
    }
}

/** The demo, chosen, opened at `address`. */
function demoAt(address: string) {
    const replaced: URL[] = []
    const given: SwitchInputs = {
        origin: '',
        development: true,
        demo: () => true,
        address: () => new URL(address),
        replaceAddress: url => { replaced.push(url) },
    }
    return {given, replaced}
}

afterEach(() => {
    stopMusic()
    vi.restoreAllMocks()
})

describe('the switch', () => {
    it('is off in a build with no music service: nothing of it is loaded, read, started or fetched', async () => {
        expect(MUSIC_SERVICE_ORIGIN).toBe('')
        const fetching = vi.spyOn(globalThis, 'fetch')
        const reading = vi.spyOn(Storage.prototype, 'getItem')
        const before = (await indexedDB.databases()).map(database => database.name)
        // A build for people: not a development one. The demo is not even asked about.
        const demo = vi.fn(() => true)
        expect(await startMusic({origin: '', development: false, demo})).toBe(false)
        expect(demo).not.toHaveBeenCalled()
        expect(reading).not.toHaveBeenCalled()
        // What the App does when it opens in development with the demo not chosen.
        window.localStorage.clear()
        expect(await startMusic()).toBe(false)
        expect(music.on).toBe(false)
        expect(music.service).toBeNull()
        expect(fetching).not.toHaveBeenCalled()
        expect((await indexedDB.databases()).map(database => database.name)).toEqual(before)
        expect([...loaded]).toEqual([])
    })

    it('stays off for the demo outside development, and says a configured service is on before any demo', () => {
        const demo = vi.fn(() => true)
        expect(musicSourceOf({origin: '', development: false, demo})).toBeNull()
        expect(musicSourceOf({origin: 'https://music.example', development: true, demo})).toBe('service')
        expect(demo).not.toHaveBeenCalled()
    })

    it('chooses the demo by its flag, remembers it, and lets it go', () => {
        const storage = memoryStorage()
        const asked = (address: string) => demoAsked(new URL(address), storage)
        expect(asked('http://localhost/')).toBe(false)
        expect(asked(`http://localhost/?${MUSIC_DEMO_FLAG}`)).toBe(true)
        expect(asked('http://localhost/player')).toBe(true)
        expect(asked(`http://localhost/?${MUSIC_DEMO_FLAG}=off`)).toBe(false)
        expect(asked('http://localhost/')).toBe(false)
        expect(storage.held.size).toBe(0)
    })

    it('starts nothing once the App is torn down while it starts', async () => {
        window.localStorage.clear()
        const {syncStore} = await import('../src/lib/stores/SyncStore.svelte')
        const {accountStore} = await import('../src/lib/stores/AccountStore.svelte')
        const {given, replaced} = demoAt('http://localhost/?signin=signed-in')
        const atOnce = startMusic(given)
        stopMusic()
        expect(await atOnce).toBe(false)
        // Torn down later, while the demo is being made.
        const later = startMusic(given)
        await new Promise(resolve => setTimeout(resolve, 0))
        stopMusic()
        expect(await later).toBe(false)
        expect(music.on).toBe(false)
        expect(syncStore.engine).toBeNull()
        expect(accountStore.signInReturn).toBeNull()
        expect(replaced).toEqual([])
        // About 1.5 s alone (it is the first here to import the stores and the demo service), and
        // past the default 5 s in a full run on a busy machine, where the tests after it then fail
        // on what it left running.
    }, 30000)
})

describe('the session heard', () => {
    it('is no change when sync, starting or stopping, says nobody is signed in, as nobody was', async () => {
        // the switch as a page load first has it: no session heard yet
        vi.resetModules()
        const switched = await import('../src/lib/music/switch.svelte')
        const {SIGNED_OUT_STATE} = await import('../src/lib/sync/engine')
        const ended = vi.fn()
        switched.whenSessionEnds(ended)
        // SyncStore says nobody is signed in as it stops what ran before it, at its start, and
        // again as its engine reads the device: nobody before, nobody after
        switched.heardSession(SIGNED_OUT_STATE.session)
        switched.heardSession(SIGNED_OUT_STATE.session)
        expect(switched.music.session).toBe(0)
        expect(ended).not.toHaveBeenCalled()
        // someone signed in is a change, and so is their leaving
        switched.heardSession({kind: 'signed-in', profile: {id: 'profile-ana-00000001'}})
        expect(switched.music.session).toBe(1)
        expect(ended).toHaveBeenCalledTimes(1)
        switched.heardSession(SIGNED_OUT_STATE.session)
        expect(switched.music.session).toBe(2)
    })
})

describe('a start that fails', () => {
    it('stops what it started, says so, and starts when tried again', async () => {
        window.localStorage.clear()
        const {syncStore} = await import('../src/lib/stores/SyncStore.svelte')
        const {accountStore} = await import('../src/lib/stores/AccountStore.svelte')
        vi.spyOn(console, 'error').mockImplementation(() => {})
        vi.spyOn(syncStore, 'start').mockRejectedValueOnce(new Error('no database'))
        const {given} = demoAt('http://localhost/player')
        expect(await startMusic(given)).toBe(false)
        expect(music).toMatchObject({on: true, ready: false, settled: true, failed: true})
        expect(syncStore.engine).toBeNull()
        expect(accountStore.state.kind).toBe('signed-out')
        expect(await startMusic(given)).toBe(true)
        expect(music).toMatchObject({on: true, ready: true, settled: true, failed: false})
        expect(syncStore.engine).not.toBeNull()
        window.localStorage.clear()
    })
})

describe('the return of a marked sign-in', () => {
    it('reads the mark of the sign-in a return comes back from, and takes it out of the address', async () => {
        window.localStorage.clear()
        const {given, replaced} = demoAt('http://localhost/library/song?id=a&signin_for=mark-of-a-sign-in&signin=signed-in')
        expect(await startMusic(given)).toBe(true)
        const {accountStore} = await import('../src/lib/stores/AccountStore.svelte')
        expect(replaced.map(url => url.href)).toEqual(['http://localhost/library/song?id=a'])
        expect(accountStore.takeMarkedReturn('another-sign-in')).toBeNull()
        expect(accountStore.takeMarkedReturn('mark-of-a-sign-in')).toEqual({kind: 'signed-in'})
        window.localStorage.clear()
    })
})

describe('the demo', () => {
    it('starts accounts and sync against a seeded library, and reads a return from the address', async () => {
        window.localStorage.clear()
        const {given, replaced} = demoAt(`http://localhost/player?${MUSIC_DEMO_FLAG}&signin=refused&reason=suspended`)
        expect(await startMusic(given)).toBe(true)
        expect(loaded).toEqual(new Set(['start', 'SyncStore', 'AccountStore', 'engine', 'demoService', 'standIn']))
        const {syncStore} = await import('../src/lib/stores/SyncStore.svelte')
        const {accountStore} = await import('../src/lib/stores/AccountStore.svelte')
        expect(music.on).toBe(true)
        expect(syncStore.engine).not.toBeNull()
        expect(accountStore.signInReturn).toEqual({kind: 'refused', reason: 'suspended'})
        expect(replaced.map(url => url.href)).toEqual([`http://localhost/player?${MUSIC_DEMO_FLAG}=`])
        const service = music.service
        if (service === null) throw new Error('no service')
        const game = currentGame.id === 'sky' ? 'sky' : 'genshin'
        const mine = await service.public.songs.list({game, limit: 50})
        const every = await service.public.songs.list({game, otherGames: true, limit: 50})
        if (!mine.ok || !every.ok) throw new Error('no library')
        expect(mine.value.songs.length).toBeGreaterThan(20)
        expect(every.value.songs.length).toBeGreaterThan(mine.value.songs.length)
        // The faked trip to the accounts site comes straight back, signed in on the next load.
        const started = await service.signIn.start({returnTo: 'http://localhost/library'})
        expect(started).toEqual({ok: true, value: {authorizeUrl: 'http://localhost/library?signin=signed-in'}})
        stopMusic()
        expect(await startMusic(demoAt('http://localhost/library?signin=signed-in').given)).toBe(true)
        await accountStore.refresh()
        expect(accountStore.state).toMatchObject({kind: 'signed-in', profile: {displayName: 'Demo Player'}})
        expect(accountStore.ownProfile).toMatchObject({handle: 'demo_player', public: true})
        expect(accountStore.unreadNotices).toBe(1)
        await accountStore.signOut()
        expect(accountStore.state.kind).toBe('signed-out')
        window.localStorage.clear()
    })
})
