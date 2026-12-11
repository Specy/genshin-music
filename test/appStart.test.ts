import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The App's start and the songs' storage (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.11 and R16), with the library's open or
// move held: AppInit (src/lib/components/shell/AppInit.svelte) mounted, and the switch's start of
// accounts and sync (src/lib/music/start.ts) run.
//
// - The library starts before the lists are read.
// - The music service and the account start at once, so that the pages that need no songs (the
//   public Song Library) work while storage is updating or has failed.
// - Sync, the survey and the "update available" question start only once storage is ready, once,
//   and never when it becomes `newer` (or, for sync, when the start was stopped meanwhile).
//
// The library is a stand-in whose state the test sets (a StorageStatusCell); onceReady and
// libraryReady are the App's own, on that state. The parts of AppInit jsdom cannot run (audio, MIDI,
// the keyboard, the service worker, telemetry) are stand-ins too, and what the start calls is
// recorded in order.

const held = vi.hoisted(() => ({
    order: [] as string[],
    status: null as null | import('../src/lib/core/Services/Database/songStorage').StorageStatusCell,
    /** AppInit's startMusic, in the place of the switch's own while set. */
    startMusic: null as null | (() => Promise<boolean>),
    /** How many songs the update left behind wait to be restored (the library's copy), and who hears it change. */
    skipped: 0,
    skippedListeners: new Set<() => void>(),
}))

vi.mock('$app/navigation', () => ({goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn()}))
vi.mock('$app/paths', () => ({resolve: (path: string) => path, base: '', asset: (file: string) => `/${file}`}))
vi.mock('$app/state', () => ({page: {url: new URL('http://localhost/library'), state: {}, status: 200}}))
vi.mock('$core/Services/library', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/core/Services/library')>()
    const {StorageStatusCell} = await import('../src/lib/core/Services/Database/songStorage')
    held.status = new StorageStatusCell('opening')
    const status = held.status
    const library = {
        status,
        start: vi.fn(() => {
            held.order.push('library.start')
        }),
        retry: vi.fn(() => false),
        purged: vi.fn(async () => {}),
        move: {record: async () => null},
        copy: {
            skippedCount: async () => held.skipped,
            watchSkipped: (listener: () => void) => {
                held.skippedListeners.add(listener)
                return () => {
                    held.skippedListeners.delete(listener)
                }
            },
        },
    }
    return {
        ...real,
        library,
        onceReady: (run: () => void, of = status) => real.onceReady(run, of),
        libraryReady: (of = status) => real.libraryReady(of),
    }
})
vi.mock('$core/Services/storageSurvey', () => ({
    scheduleStorageSurvey: vi.fn(() => {
        held.order.push('survey')
        return () => {}
    }),
}))
// worker-timers runs in a Worker, which jsdom does not have: the page's own timers stand in.
vi.mock('worker-timers', () => ({
    setTimeout: (run: () => void, ms: number) => globalThis.setTimeout(run, ms),
    clearTimeout: (id: number) => globalThis.clearTimeout(id),
    setInterval: (run: () => void, ms: number) => globalThis.setInterval(run, ms),
    clearInterval: (id: number) => globalThis.clearInterval(id),
}))
vi.mock('$lib/serviceWorkerRegistration', () => ({register: vi.fn(async () => {}), unregister: vi.fn()}))
vi.mock('$lib/telemetry/start', () => ({startTelemetry: vi.fn(() => () => {}), screenNavigated: vi.fn()}))
vi.mock('$lib/protocol/appProtocol', () => ({
    setupProtocol: vi.fn(async () => {
        held.order.push('protocol')
    }),
}))
vi.mock('$lib/music/switch.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/music/switch.svelte')>()
    return {
        ...real,
        startMusic: (inputs?: import('../src/lib/music/switch.svelte').SwitchInputs) =>
            held.startMusic !== null ? held.startMusic() : real.startMusic(inputs),
    }
})
vi.mock('$stores/AsyncPromptStore.svelte', async importOriginal => {
    const real = await importOriginal<typeof import('../src/lib/stores/AsyncPromptStore.svelte')>()
    return {...real, asyncConfirm: vi.fn(async () => false)}
})

import {StorageStatusCell} from '$core/Services/Database/songStorage'
import {library} from '$core/Services/library'
import {scheduleStorageSurvey} from '$core/Services/storageSurvey'
import * as serviceWorker from '$lib/serviceWorkerRegistration'
import {asyncConfirm} from '$stores/AsyncPromptStore.svelte'
import {AudioProvider} from '$lib/providers/AudioProvider'
import {MIDIProvider} from '$lib/providers/MIDIProvider'
import {KeyboardProvider} from '$lib/providers/KeyboardProvider'
import {metronome} from '$lib/audio/Metronome'
import {songsStore} from '$stores/SongsStore.svelte'
import {folderStore} from '$stores/FoldersStore.svelte'
import {themeStore} from '$stores/ThemeStore.svelte'
import {syncStore} from '$stores/SyncStore.svelte'
import {AccountStore, accountStore} from '$stores/AccountStore.svelte'
import {ThemeProvider} from '$core/theme/ThemeProvider.svelte'
import {music, startMusic, stopMusic, type SwitchInputs} from '$lib/music/switch.svelte'
import {SIGNED_OUT_STATE, type SyncEngine} from '../src/lib/sync/engine'
import AppInit from '../src/lib/components/shell/AppInit.svelte'

const status = () => held.status as StorageStatusCell
const settle = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))
/** What `promise` answers within `ms`, or 'pending' when it has not answered by then. */
const answerWithin = <T>(promise: Promise<T>, ms = 100): Promise<T | 'pending'> =>
    Promise.race([promise, new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), ms))])

/** The demo, chosen, opened at the Song Library. */
const demo: SwitchInputs = {
    origin: '',
    development: true,
    demo: () => true,
    address: () => new URL('http://localhost/library'),
    replaceAddress: () => {},
}

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

beforeEach(() => {
    held.order.length = 0
    held.skipped = 0
    held.skippedListeners.clear()
    status().set('moving', {progress: {position: 0, total: 3}})
    vi.mocked(library.start).mockClear()
    vi.mocked(scheduleStorageSurvey).mockClear()
    vi.mocked(asyncConfirm).mockClear()
    vi.mocked(serviceWorker.register).mockClear()
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    held.startMusic = null
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    stopMusic()
    vi.restoreAllMocks()
    vi.useRealTimers()
})

describe('AppInit, with the library\'s open or move held', () => {
    /** Mounts AppInit with the parts jsdom cannot run left out, and the start's calls recorded. */
    function mountAppInit() {
        const record = (name: string) => () => {
            held.order.push(name)
            return Promise.resolve()
        }
        vi.spyOn(AudioProvider, 'init').mockResolvedValue(undefined as never)
        vi.spyOn(AudioProvider, 'getAudioContext').mockReturnValue(null as never)
        vi.spyOn(AudioProvider, 'onContextTeardown').mockReturnValue(() => {})
        vi.spyOn(AudioProvider, 'onContextRebuilt').mockReturnValue(() => {})
        vi.spyOn(AudioProvider, 'destroy').mockImplementation(() => {})
        vi.spyOn(metronome, 'init').mockImplementation(() => {})
        vi.spyOn(metronome, 'destroy').mockImplementation(() => {})
        vi.spyOn(KeyboardProvider, 'create').mockImplementation(() => {})
        vi.spyOn(KeyboardProvider, 'destroy').mockImplementation(() => {})
        vi.spyOn(MIDIProvider, 'init').mockResolvedValue(undefined as never)
        vi.spyOn(MIDIProvider, 'destroy').mockImplementation(() => {})
        vi.spyOn(songsStore, 'sync').mockImplementation(record('songs.sync') as never)
        vi.spyOn(folderStore, 'sync').mockImplementation(record('folders.sync') as never)
        vi.spyOn(themeStore, 'sync').mockImplementation(record('themes.sync') as never)
        vi.spyOn(ThemeProvider, 'load').mockImplementation(record('theme.load') as never)
        const started = vi.fn(async () => {
            held.order.push(`startMusic while ${status().state}`)
            return false
        })
        held.startMusic = started
        mounted = mount(AppInit, {target, props: {}})
        flushSync()
        return {started}
    }

    it('starts the library before the lists are read, and the music service at once', () => {
        const {started} = mountAppInit()
        const order = held.order
        const start = order.indexOf('library.start')
        expect(start).toBeGreaterThanOrEqual(0)
        for (const read of ['songs.sync', 'folders.sync', 'themes.sync', 'theme.load', 'protocol']) {
            expect(order.indexOf(read), read).toBeGreaterThan(start)
        }
        expect(started).toHaveBeenCalledTimes(1)
        expect(order).toContain('startMusic while moving')
    })

    it('schedules the survey only once storage is ready, and once', async () => {
        mountAppInit()
        status().set('failed', {failure: new Error('the open failed')})
        status().set('moving', {progress: {position: 1, total: 3}})
        await settle()
        expect(scheduleStorageSurvey).not.toHaveBeenCalled()
        status().set('ready')
        expect(scheduleStorageSurvey).toHaveBeenCalledTimes(1)
        status().set('moving', {progress: {position: 0, total: 1}})
        status().set('ready')
        expect(scheduleStorageSurvey).toHaveBeenCalledTimes(1)
    })

    it('never schedules the survey when storage becomes `newer`', async () => {
        mountAppInit()
        status().set('newer')
        await settle()
        expect(scheduleStorageSurvey).not.toHaveBeenCalled()
    })

    it('asks about an update only once storage is ready, never while it is `newer`', async () => {
        mountAppInit()
        await vi.waitFor(() => expect(serviceWorker.register).toHaveBeenCalled())
        const onUpdate = vi.mocked(serviceWorker.register).mock.calls[0][0]!.onUpdate!
        vi.useFakeTimers()
        void onUpdate({waiting: null} as unknown as ServiceWorkerRegistration)
        await vi.advanceTimersByTimeAsync(3500)
        expect(asyncConfirm).not.toHaveBeenCalled()
        status().set('ready')
        await vi.advanceTimersByTimeAsync(10)
        expect(asyncConfirm).toHaveBeenCalledTimes(1)

        status().set('newer')
        void onUpdate({waiting: null} as unknown as ServiceWorkerRegistration)
        await vi.advanceTimersByTimeAsync(3500)
        expect(asyncConfirm).toHaveBeenCalledTimes(1)
    })
})

describe('the switch\'s start (start.ts), with the library\'s open or move held', () => {
    function syncStarts() {
        return vi.spyOn(syncStore, 'start').mockImplementation(async () => {
            held.order.push(`sync while ${status().state}`)
        })
    }

    it('opens the music service before storage is ready, and starts sync once it is, once', async () => {
        const sync = syncStarts()
        const starting = startMusic(demo)
        await vi.waitFor(() => expect(music.service).not.toBeNull())
        expect(library.start).toHaveBeenCalled()
        await settle()
        expect(sync).not.toHaveBeenCalled()
        expect(music.ready).toBe(false)

        status().set('failed', {failure: new Error('the move failed')})
        await settle()
        expect(sync).not.toHaveBeenCalled()
        // the Song Library's own reads work meanwhile
        expect(music.service).not.toBeNull()

        status().set('ready')
        expect(await starting).toBe(true)
        expect(sync).toHaveBeenCalledTimes(1)
        expect(held.order).toEqual(['library.start', 'sync while ready'])
        expect(music.ready).toBe(true)
        status().set('moving', {progress: {position: 0, total: 1}})
        status().set('ready')
        await settle()
        expect(sync).toHaveBeenCalledTimes(1)
    })

    it('never starts sync when storage becomes `newer`', async () => {
        const sync = syncStarts()
        void startMusic(demo)
        await vi.waitFor(() => expect(music.service).not.toBeNull())
        status().set('newer')
        await settle(50)
        expect(sync).not.toHaveBeenCalled()
        expect(music.ready).toBe(false)
    })

    it('says sync waits while storage is more than opening, refuses a sign-in while it failed, and catches up once it is ready', async () => {
        status().set('opening')
        const sync = vi.spyOn(syncStore, 'start').mockImplementation(async () => {
            held.order.push(`sync while ${status().state}`)
            // the device's memory says someone is signed in, as sync would read it
            syncStore.state = {...SIGNED_OUT_STATE, session: {kind: 'signed-in', profile: {id: 'profile-ana-00000001', displayName: 'Ana'}}}
            music.signedIn = true
            music.sessionRead = true
        })
        const starting = startMusic(demo)
        await vi.waitFor(() => expect(music.service).not.toBeNull())
        expect(music.syncWaits).toBe(false)
        for (const state of ['waiting', 'blocked', 'moving', 'failed'] as const) {
            status().set(state, state === 'moving' ? {progress: {position: 1, total: 3}} : {failure: new Error('the move failed')})
            expect(music.syncWaits, state).toBe(true)
        }
        // nobody reads as signed in, and nothing that needs the session runs
        expect(accountStore.state.kind).toBe('signed-out')
        expect(music.sessionRead).toBe(false)
        expect(music.ready).toBe(false)

        // a sign-in while storage has failed is refused at once, and never goes on by itself
        const begin = vi.spyOn(music.service!.signIn, 'start')
        expect(await answerWithin(accountStore.signIn('http://localhost/library'))).toEqual({code: 'NO_ANSWER'})

        // Try again: the open runs again, then storage is ready
        status().set('opening')
        expect(music.syncWaits).toBe(false)
        status().set('ready')
        expect(await starting).toBe(true)
        expect(sync).toHaveBeenCalledTimes(1)
        expect(held.order).toEqual(['library.start', 'sync while ready'])
        expect(music.syncWaits).toBe(false)
        expect(music.ready).toBe(true)
        expect(music.signedIn).toBe(true)
        expect(accountStore.state.kind).toBe('signed-in')
        await settle()
        // the sign-in refused never asked the service: it cannot leave for the accounts site later
        expect(begin).not.toHaveBeenCalled()
    })

    /** The songs the update left behind are settled on the Backup page: none waits any more. */
    function settleSkipped() {
        held.skipped = 0
        for (const listener of [...held.skippedListeners]) listener()
    }

    it.each(['Restore them', 'Continue without them'])('holds sync while the update left songs behind, refuses a sign-in at once, and starts sync once after "%s"', async () => {
        held.skipped = 2
        const sync = syncStarts()
        const starting = startMusic(demo)
        await vi.waitFor(() => expect(music.service).not.toBeNull())
        status().set('ready')
        await vi.waitFor(() => expect(music.syncWaits).toBe(true))
        await settle()
        // Nothing of sync runs: no engine, so nothing reaches the service and no lock is taken.
        expect(sync).not.toHaveBeenCalled()
        expect(syncStore.engine).toBeNull()
        expect(music.ready).toBe(false)
        expect(accountStore.state.kind).toBe('signed-out')
        // A sign-in asked meanwhile is refused at once, and never goes on by itself.
        const begin = vi.spyOn(music.service!.signIn, 'start')
        expect(await answerWithin(accountStore.signIn('http://localhost/library'))).toEqual({code: 'NO_ANSWER'})
        expect(await answerWithin(syncStore.whenStarted())).toBeNull()

        settleSkipped()
        expect(await starting).toBe(true)
        expect(sync).toHaveBeenCalledTimes(1)
        expect(music.syncWaits).toBe(false)
        expect(music.ready).toBe(true)
        await settle()
        expect(sync).toHaveBeenCalledTimes(1)
        expect(begin).not.toHaveBeenCalled()
    })

    it('starts sync at once when no song the update left behind waits', async () => {
        const sync = syncStarts()
        const starting = startMusic(demo)
        await vi.waitFor(() => expect(music.service).not.toBeNull())
        status().set('ready')
        expect(await starting).toBe(true)
        expect(sync).toHaveBeenCalledTimes(1)
        expect(held.skippedListeners.size).toBe(0)
    })

    it('never starts sync for a start stopped while it was held for the songs the update left behind', async () => {
        held.skipped = 1
        const sync = syncStarts()
        const starting = startMusic(demo)
        await vi.waitFor(() => expect(music.service).not.toBeNull())
        status().set('ready')
        await vi.waitFor(() => expect(music.syncWaits).toBe(true))
        stopMusic()
        expect(music.syncWaits).toBe(false)
        settleSkipped()
        expect(await starting).toBe(false)
        await settle()
        expect(sync).not.toHaveBeenCalled()
        expect(syncStore.engine).toBeNull()
    })

    it('never starts sync for a start stopped while it waited', async () => {
        const sync = syncStarts()
        const starting = startMusic(demo)
        await vi.waitFor(() => expect(music.service).not.toBeNull())
        stopMusic()
        status().set('ready')
        expect(await starting).toBe(false)
        await settle()
        expect(sync).not.toHaveBeenCalled()
    })
})

describe('a wait for sync to start, with the App\'s own sync store', () => {
    const service = () => {
        const begin = vi.fn(async () => ({ok: true as const, value: {authorizeUrl: 'https://accounts.example/sign-in'}}))
        return {begin, service: {signIn: {start: begin}} as never}
    }

    it.each(['failed', 'newer'] as const)('refuses a sign-in at once while storage is %s, and never goes on with it later', async state => {
        status().set(state, {failure: new Error('the open failed')})
        syncStore.expect()
        const visited: string[] = []
        const store = new AccountStore(syncStore, url => {
            visited.push(url)
        })
        const {begin, service: one} = service()
        store.start(one, null)
        expect(await answerWithin(store.signIn('http://localhost/library'))).toEqual({code: 'NO_ANSWER'})
        expect(await answerWithin(syncStore.whenStarted())).toBeNull()
        status().set('ready')
        await settle()
        expect(begin).not.toHaveBeenCalled()
        expect(visited).toEqual([])
    })

    it('refuses a sign-in waiting for sync when storage fails meanwhile, and never goes on with it later', async () => {
        syncStore.expect()
        const visited: string[] = []
        const store = new AccountStore(syncStore, url => {
            visited.push(url)
        })
        const {begin, service: one} = service()
        store.start(one, null)
        const signingIn = store.signIn('http://localhost/library')
        expect(await answerWithin(signingIn)).toBe('pending')
        status().set('failed', {failure: new Error('the move failed')})
        expect(await answerWithin(signingIn)).toEqual({code: 'NO_ANSWER'})
        status().set('ready')
        await settle()
        expect(begin).not.toHaveBeenCalled()
        expect(visited).toEqual([])
    })

    it('answers a wait asked before a stop, and refuses a sign-in asked after it at once', async () => {
        syncStore.expect()
        const waiting = syncStore.whenStarted()
        expect(await answerWithin(waiting)).toBe('pending')
        syncStore.stop()
        expect(await answerWithin(waiting)).toBeNull()
        // asked again from scratch: no run expects sync now
        expect(await answerWithin(syncStore.whenStarted())).toBeNull()

        const visited: string[] = []
        const store = new AccountStore(syncStore, url => {
            visited.push(url)
        })
        const {begin, service: one} = service()
        store.start(one, null)
        expect(await answerWithin(store.signIn('http://localhost/library'))).toEqual({code: 'NO_ANSWER'})
        status().set('ready')
        await settle()
        expect(begin).not.toHaveBeenCalled()
        expect(visited).toEqual([])
    })

    it('waits for sync, and gets it, when storage fails in the moment between its `ready` and the start of sync', async () => {
        const starting = startMusic(demo)
        await vi.waitFor(() => expect(music.service).not.toBeNull())
        // the run's wait for `ready` goes on a moment later: sync starts then, whatever storage does
        status().set('ready')
        status().set('failed', {failure: new Error('the database closed')})
        const waiting = syncStore.whenStarted()
        expect(await starting).toBe(true)
        const engine = await answerWithin(waiting, 2000)
        expect(engine).not.toBe('pending')
        expect(engine).not.toBeNull()
        expect(engine).toBe(syncStore.engine)
    })

    it('answers null while the run holds sync back, at once and for the waits under way, and waits again once it lets go', async () => {
        status().set('ready')
        syncStore.expect()
        const waiting = syncStore.whenStarted()
        expect(await answerWithin(waiting)).toBe('pending')
        syncStore.holdBack(true)
        expect(await answerWithin(waiting)).toBeNull()
        expect(await answerWithin(syncStore.whenStarted())).toBeNull()

        const visited: string[] = []
        const store = new AccountStore(syncStore, url => {
            visited.push(url)
        })
        const {begin, service: one} = service()
        store.start(one, null)
        expect(await answerWithin(store.signIn('http://localhost/library'))).toEqual({code: 'NO_ANSWER'})

        syncStore.holdBack(false)
        const again = syncStore.whenStarted()
        expect(await answerWithin(again)).toBe('pending')
        syncStore.stop()
        expect(await answerWithin(again)).toBeNull()
        await settle()
        expect(begin).not.toHaveBeenCalled()
        expect(visited).toEqual([])
    })

    it('answers a wait asked through stopMusic while storage is updating', async () => {
        vi.spyOn(syncStore, 'start').mockImplementation(async () => {})
        void startMusic(demo)
        await vi.waitFor(() => expect(music.service).not.toBeNull())
        const waiting = syncStore.whenStarted()
        expect(await answerWithin(waiting)).toBe('pending')
        stopMusic()
        expect(await answerWithin(waiting)).toBeNull()
    })
})

describe('a sign-in asked before sync has started', () => {
    it('waits for sync, then tells the end of a sign-out first, then leaves for the accounts site', async () => {
        let started: (engine: SyncEngine) => void = () => {}
        const engine = {settleSignOut: vi.fn(async () => true)} as unknown as SyncEngine
        const handle = {
            state: SIGNED_OUT_STATE,
            engine: null,
            whenStarted: () => new Promise<SyncEngine>(resolve => started = resolve),
        }
        const visited: string[] = []
        const store = new AccountStore(handle, url => {
            visited.push(url)
        })
        const begin = vi.fn(async () => ({ok: true as const, value: {authorizeUrl: 'https://accounts.example/sign-in'}}))
        store.start({signIn: {start: begin}} as never, null)
        let answered = false
        const signingIn = store.signIn('http://localhost/library').then(answer => {
            answered = true
            return answer
        })
        await settle()
        expect(answered).toBe(false)
        expect(begin).not.toHaveBeenCalled()

        started(engine)
        expect(await signingIn).toBeNull()
        expect(engine.settleSignOut).toHaveBeenCalledTimes(1)
        expect(begin).toHaveBeenCalledTimes(1)
        expect(visited).toEqual(['https://accounts.example/sign-in'])
    })
})
