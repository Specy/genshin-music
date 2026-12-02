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
import {inMemorySyncMemory, type SyncMemory} from '../src/lib/sync/memory'
import {inTabLock, type SyncLock, type TabChannel} from '../src/lib/sync/tabs'
import type {SignInReturn} from '../src/lib/music/contract'
import {music} from '../src/lib/music/switch.svelte'
import {changedElsewhereOf} from '../src/lib/music/songGuard'
import {game as currentGame} from '$game'

export const ANA = {id: 'profile-ana-00000001', displayName: 'Ana'}

class TestSync {
    #state: SyncState = $state.raw(SIGNED_OUT_STATE)
    engine: SyncEngine | null = null

    get state(): SyncState {
        return this.#state
    }

    /** As SyncStore does, the switch hears whether someone is signed in, and which songs are marked. */
    set state(state: SyncState) {
        this.#state = state
        music.signedIn = state.session.kind === 'signed-in'
        music.sessionRead = state !== SIGNED_OUT_STATE
        music.changedElsewhere = changedElsewhereOf(state, music.changedElsewhere)
    }
}

export const testSync = new TestSync()
/** Where the account store sent the browser. */
export const visited: string[] = []

export interface Harness {
    readonly standIn: MusicAppStandIn
    readonly engine: SyncEngine
    readonly device: DeviceLibrary
    /** What a second tab of the same device shares with this one (anotherTab). */
    readonly memory: SyncMemory
    readonly lock: SyncLock
    /** A second tab of this device: its own engine, on the same songs, memory and lock. */
    anotherTab(tabs: TabChannel): SyncEngine
    stop(): void
}

let stopLast: (() => void) | null = null

/** Starts the switch on the stand-in, as the App does when it opens, and waits until it is ready. */
export async function startHarness(options: {
    signedIn?: boolean
    picture?: boolean
    signInReturn?: SignInReturn
    /** The mark of the sign-in the return comes back from (src/lib/music/signInReturn.ts). */
    signInMark?: string
    /** The stand-in of a harness before, as the App opens again against the same service. */
    standIn?: MusicAppStandIn
    before?: (standIn: MusicAppStandIn) => void
    /** The channel on which this tab hears the others (anotherTab). */
    tabs?: TabChannel
    /** The device's memory of sync, held in memory when left out. */
    memory?: SyncMemory
} = {}): Promise<Harness> {
    const {accountStore: testAccountStore} = await import('../src/lib/stores/AccountStore.svelte')
    stopLast?.()
    visited.length = 0
    const clock: SyncClock = {now: () => Date.now(), after: () => () => {}}
    const standIn = options.standIn ?? musicAppStandIn({clock, game: currentGame.id === 'sky' ? 'sky' : 'genshin'})
    standIn.addAuthor(ANA, 'ana_plays', options.picture === false ? {} : {picture: 'lyre'})
    if (options.signedIn !== false) standIn.signInAs(ANA)
    else if (options.standIn !== undefined) standIn.endSignIn()
    options.before?.(standIn)
    const device = inMemoryDevice()
    const memory = options.memory ?? inMemorySyncMemory()
    const lock = inTabLock()
    const songLock = inTabLock()
    const engine = new SyncEngine({service: standIn.service, memory, device, lock, songLock, clock, tabs: options.tabs})
    const others: SyncEngine[] = []
    const anotherTab = (tabs: TabChannel) => {
        const other = new SyncEngine({service: standIn.service, memory, device, lock, songLock, clock, tabs})
        others.push(other)
        return other
    }
    const unsubscribe = engine.subscribe(state => { testSync.state = state })
    testSync.engine = engine
    testAccountStore.start(standIn.service, options.signInReturn ?? null, options.signInMark ?? null)
    music.service = standIn.service
    await engine.start()
    await testAccountStore.load()
    music.ready = true
    const stop = () => {
        unsubscribe()
        engine.stop()
        for (const other of others) other.stop()
        testAccountStore.stop()
        testSync.engine = null
        testSync.state = SIGNED_OUT_STATE
        music.service = null
        music.ready = false
    }
    stopLast = stop
    return {standIn, engine, device, memory, lock, anotherTab, stop}
}
