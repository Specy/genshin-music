// `.svelte.ts` so that its state is reactive, as SyncStore's is: the account's components read
// it in their templates. Not collected as a suite (vitest's include is `test/**/*.test.ts`).
//
// What the account's component and flow tests run against: the stand-in of the music App Service
// (src/lib/music/standIn.ts), a sync engine of its own on in-memory parts, and the App's account
// store reading that engine. A test file mocks the App's SyncStore and AccountStore modules with
// the two below, so that the components and flows, which import those singletons, read these.
import {musicAppStandIn, type MusicAppStandIn} from '../src/lib/music/standIn'
import {SIGNED_OUT_STATE, SyncEngine, type SyncClock, type SyncState} from '../src/lib/sync/engine'
import {inMemoryDevice, type DeviceLibrary} from '../src/lib/sync/device'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
import {inTabLock} from '../src/lib/sync/tabs'
import type {SignInReturn} from '../src/lib/music/contract'
import {music} from '../src/lib/music/switch.svelte'
import {game as currentGame} from '$game'

export const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}

class TestSync {
    #state: SyncState = $state.raw(SIGNED_OUT_STATE)
    engine: SyncEngine | null = null

    get state(): SyncState {
        return this.#state
    }

    /** As SyncStore does, the switch hears whether someone is signed in. */
    set state(state: SyncState) {
        this.#state = state
        music.signedIn = state.session.kind === 'signed-in'
    }
}

export const testSync = new TestSync()
/** Where the account store sent the browser. */
export const visited: string[] = []

export interface Harness {
    readonly standIn: MusicAppStandIn
    readonly engine: SyncEngine
    readonly device: DeviceLibrary
    stop(): void
}

let stopLast: (() => void) | null = null

/** Starts the switch on the stand-in, as the App does when it opens, and waits until it is ready. */
export async function startHarness(options: {
    signedIn?: boolean
    picture?: boolean
    signInReturn?: SignInReturn
    before?: (standIn: MusicAppStandIn) => void
} = {}): Promise<Harness> {
    const {accountStore: testAccountStore} = await import('../src/lib/stores/AccountStore.svelte')
    stopLast?.()
    visited.length = 0
    const clock: SyncClock = {now: () => Date.now(), after: () => () => {}}
    const standIn = musicAppStandIn({clock, game: currentGame.id === 'sky' ? 'sky' : 'genshin'})
    standIn.addAuthor(ANA, 'ana_plays', options.picture === false ? {} : {picture: 'lyre'})
    if (options.signedIn !== false) standIn.signInAs(ANA)
    options.before?.(standIn)
    const device = inMemoryDevice()
    const engine = new SyncEngine({
        service: standIn.service,
        memory: inMemorySyncMemory(),
        device,
        lock: inTabLock(),
        clock,
    })
    const unsubscribe = engine.subscribe(state => { testSync.state = state })
    testSync.engine = engine
    testAccountStore.start(standIn.service, options.signInReturn ?? null)
    music.service = standIn.service
    await engine.start()
    await testAccountStore.load()
    music.ready = true
    const stop = () => {
        unsubscribe()
        engine.stop()
        testAccountStore.stop()
        testSync.engine = null
        testSync.state = SIGNED_OUT_STATE
        music.service = null
        music.ready = false
    }
    stopLast = stop
    return {standIn, engine, device, stop}
}
