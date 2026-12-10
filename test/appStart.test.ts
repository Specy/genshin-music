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
import {AccountStore} from '$stores/AccountStore.svelte'
import {ThemeProvider} from '$core/theme/ThemeProvider.svelte'
import {music, startMusic, stopMusic, type SwitchInputs} from '$lib/music/switch.svelte'
import {SIGNED_OUT_STATE, type SyncEngine} from '../src/lib/sync/engine'
import AppInit from '../src/lib/components/shell/AppInit.svelte'

const status = () => held.status as StorageStatusCell
const settle = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null

beforeEach(() => {
    held.order.length = 0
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
    /** The demo, chosen, opened at the Song Library. */
    const demo: SwitchInputs = {
        origin: '',
        development: true,
        demo: () => true,
        address: () => new URL('http://localhost/library'),
        replaceAddress: () => {},
    }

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
