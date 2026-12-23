// updateApp ($lib/appUpdate): the Update a tab offers when a newer build has locked it out of the
// songs' database (plan: docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md,
// task 1.8). It runs here on a fake `navigator.serviceWorker`; whether a real browser reaches the
// newer build in cases 3, 4 and 5 is checked by hand (the plan's "Done when").
//
// The fakes record, in `log`, every listener attached and removed, every message posted and every
// reload, in the order they happen, so a test can read the order as well as the count.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {
    INSTALL_LIMIT_MS,
    RELOAD_SHARED_MS,
    TAKE_OVER_LIMIT_MS,
    UPDATE_CHECK_LIMIT_MS,
    updateApp,
    type AppUpdateEnvironment,
} from '../src/lib/appUpdate'

type Log = string[]

class FakeWorker {
    readonly listeners = new Set<() => void>()
    readonly posted: unknown[] = []
    /** Runs inside postMessage, as a worker that acts at once would. */
    onPost: ((message: unknown) => void) | null = null
    throwOnPost = false

    constructor(readonly name: string, public state: string, private readonly log: Log) {}

    postMessage(message: unknown) {
        this.log.push(`${this.name} post ${JSON.stringify(message)}`)
        if (this.throwOnPost) throw new DOMException('gone', 'InvalidStateError')
        this.posted.push(message)
        this.onPost?.(message)
    }

    addEventListener(_type: 'statechange', listener: () => void) {
        this.listeners.add(listener)
    }

    removeEventListener(_type: 'statechange', listener: () => void) {
        this.listeners.delete(listener)
    }

    setState(state: string) {
        this.state = state
        for (const listener of [...this.listeners]) listener()
    }
}

class FakeRegistration {
    installing: FakeWorker | null = null
    waiting: FakeWorker | null = null
    active: FakeWorker | null = null
    updates = 0
    /** What update() does; resolves with nothing new by default. */
    onUpdate: () => Promise<unknown> = () => Promise.resolve(this)

    update() {
        this.updates++
        return this.onUpdate()
    }

    /** Moves `worker` along as a browser would: installing, then waiting, then active. */
    advance(worker: FakeWorker, state: 'installed' | 'activating' | 'activated' | 'redundant') {
        if (this.installing === worker) this.installing = null
        if (this.waiting === worker) this.waiting = null
        if (state === 'installed') this.waiting = worker
        if (state === 'activating' || state === 'activated') this.active = worker
        worker.setState(state)
    }
}

class FakeContainer {
    controller: FakeWorker | null = null
    readonly listeners = new Set<() => void>()
    registration: FakeRegistration | undefined
    getRegistration: () => Promise<FakeRegistration | undefined> = () => Promise.resolve(this.registration)

    constructor(private readonly log: Log) {}

    addEventListener(_type: 'controllerchange', listener: () => void) {
        this.log.push('listen controllerchange')
        this.listeners.add(listener)
    }

    removeEventListener(_type: 'controllerchange', listener: () => void) {
        this.listeners.delete(listener)
    }

    /** The worker takes control of this page. */
    changeController(worker: FakeWorker) {
        this.controller = worker
        for (const listener of [...this.listeners]) listener()
    }
}

type Setup = {
    log: Log
    container: FakeContainer
    registration: FakeRegistration
    old: FakeWorker
    reload: ReturnType<typeof vi.fn>
    environment: AppUpdateEnvironment
}

/** A page controlled by `old`, the registration's active worker, and nothing newer yet. */
function setup(): Setup {
    const log: Log = []
    const container = new FakeContainer(log)
    const registration = new FakeRegistration()
    const old = new FakeWorker('old', 'activated', log)
    registration.active = old
    container.controller = old
    container.registration = registration
    const reload = vi.fn(() => {
        log.push('reload')
    })
    const environment: AppUpdateEnvironment = {
        serviceWorker: container,
        reload,
        setTimeout: (run, ms) => setTimeout(run, ms),
        clearTimeout: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
    }
    return {log, container, registration, old, reload, environment}
}

/** A new worker that update() finds and starts installing. */
function newWorkerOnUpdate(s: Setup, name = 'new'): FakeWorker {
    const worker = new FakeWorker(name, 'installing', s.log)
    s.registration.onUpdate = () => {
        s.registration.installing = worker
        return Promise.resolve(s.registration)
    }
    return worker
}

/** A worker that takes over as soon as it is told to: activating, then the controller changes. */
function takesOverWhenTold(s: Setup, worker: FakeWorker) {
    worker.onPost = () => {
        s.registration.advance(worker, 'activating')
        s.container.changeController(worker)
    }
}

/** Lets pending promise callbacks run, without moving the fake clock. */
async function settle() {
    await vi.advanceTimersByTimeAsync(0)
}

const SKIP_WAITING = JSON.stringify({type: 'SKIP_WAITING'})

beforeEach(() => {
    vi.useFakeTimers()
})

afterEach(() => {
    vi.useRealTimers()
})

describe('updateApp: the five cases', () => {
    it('1: with no service worker support, reloads', async () => {
        const s = setup()
        s.environment = {...s.environment, serviceWorker: undefined}
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('1: with no registration for this page, reloads', async () => {
        const s = setup()
        s.container.registration = undefined
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.reload).toHaveBeenCalledTimes(1)
        expect(s.log).toEqual(['reload'])
    })

    it('1: when the registration cannot be read (the browser refuses), reloads', async () => {
        const s = setup()
        s.container.getRegistration = () => Promise.reject(new DOMException('no', 'SecurityError'))
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('2: when update() fails, answers offline and does nothing else', async () => {
        const s = setup()
        s.registration.onUpdate = () => Promise.reject(new TypeError('Failed to fetch'))
        expect(await updateApp(s.environment)).toBe('offline')
        expect(s.reload).not.toHaveBeenCalled()
        expect(s.log).toEqual([])
    })

    it('2: when update() fails but a worker from an earlier visit is waiting, lets that one take over and reloads', async () => {
        const s = setup()
        s.registration.onUpdate = () => Promise.reject(new TypeError('Failed to fetch'))
        const worker = new FakeWorker('new', 'installed', s.log)
        s.registration.waiting = worker
        takesOverWhenTold(s, worker)
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.log).toEqual(['listen controllerchange', `new post ${SKIP_WAITING}`, 'reload'])
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('2: when update() does not finish but a worker is waiting, lets it take over after the limit', async () => {
        const s = setup()
        s.registration.onUpdate = () => new Promise(() => {})
        const worker = new FakeWorker('new', 'installed', s.log)
        s.registration.waiting = worker
        takesOverWhenTold(s, worker)
        const answer = updateApp(s.environment)
        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_LIMIT_MS)
        expect(await answer).toBe('reloading')
        expect(worker.posted).toEqual([{type: 'SKIP_WAITING'}])
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('2: when update() does not finish, answers offline after the limit', async () => {
        const s = setup()
        s.registration.onUpdate = () => new Promise(() => {})
        const answer = updateApp(s.environment)
        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_LIMIT_MS - 1)
        let answered = false
        void answer.then(() => (answered = true))
        await settle()
        expect(answered).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect(await answer).toBe('offline')
        expect(s.reload).not.toHaveBeenCalled()
    })

    it('3 then 4: waits for the installing worker, then lets it take over and reloads', async () => {
        const s = setup()
        const worker = newWorkerOnUpdate(s)
        takesOverWhenTold(s, worker)
        const answer = updateApp(s.environment)
        await settle()
        expect(s.log).toEqual([])
        s.registration.advance(worker, 'installed')
        expect(await answer).toBe('reloading')
        expect(s.log).toEqual(['listen controllerchange', `new post ${SKIP_WAITING}`, 'reload'])
    })

    it('4: with a worker waiting, listens for controllerchange before posting SKIP_WAITING, and reloads on it', async () => {
        const s = setup()
        const worker = new FakeWorker('new', 'installed', s.log)
        s.registration.waiting = worker
        //the worker takes over inside postMessage: only a listener attached before can see it
        takesOverWhenTold(s, worker)
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.log).toEqual(['listen controllerchange', `new post ${SKIP_WAITING}`, 'reload'])
        expect(worker.posted).toEqual([{type: 'SKIP_WAITING'}])
        expect(s.reload).toHaveBeenCalledTimes(1)
        //nothing left listening
        expect(s.container.listeners.size).toBe(0)
        expect(worker.listeners.size).toBe(0)
    })

    it('4: reloads after 5 s when the controller never changes, and only once if it changes later', async () => {
        const s = setup()
        const worker = new FakeWorker('new', 'installed', s.log)
        s.registration.waiting = worker
        const answer = updateApp(s.environment)
        await settle()
        expect(worker.posted).toEqual([{type: 'SKIP_WAITING'}])
        await vi.advanceTimersByTimeAsync(TAKE_OVER_LIMIT_MS - 1)
        expect(s.reload).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(await answer).toBe('reloading')
        expect(s.reload).toHaveBeenCalledTimes(1)
        //the take-over coming late reloads nothing more
        s.registration.advance(worker, 'activating')
        s.container.changeController(worker)
        await vi.advanceTimersByTimeAsync(TAKE_OVER_LIMIT_MS * 2)
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('5: with none waiting or installing, reloads without posting anything', async () => {
        const s = setup()
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.registration.updates).toBe(1)
        expect(s.log).toEqual(['reload'])
        expect(s.old.posted).toEqual([])
    })
})

describe('updateApp: edge cases', () => {
    it('an installing worker that ends redundant (its install failed): reloads, posts nothing', async () => {
        const s = setup()
        const worker = newWorkerOnUpdate(s)
        const answer = updateApp(s.environment)
        await settle()
        s.registration.advance(worker, 'redundant')
        expect(await answer).toBe('reloading')
        expect(worker.posted).toEqual([])
        expect(s.log).toEqual(['reload'])
    })

    it('an installing worker replaced by a newer one that installs: waits for the newer, and lets it take over', async () => {
        const s = setup()
        const first = newWorkerOnUpdate(s, 'first')
        const answer = updateApp(s.environment)
        await settle()
        const second = new FakeWorker('second', 'installing', s.log)
        takesOverWhenTold(s, second)
        s.registration.advance(first, 'redundant')
        s.registration.installing = second
        await settle()
        s.registration.advance(second, 'installed')
        expect(await answer).toBe('reloading')
        expect(first.posted).toEqual([])
        expect(s.log).toEqual(['listen controllerchange', `second post ${SKIP_WAITING}`, 'reload'])
    })

    it('an install that never finishes: answers offline after the limit, reloads nothing', async () => {
        const s = setup()
        newWorkerOnUpdate(s)
        const answer = updateApp(s.environment)
        await vi.advanceTimersByTimeAsync(INSTALL_LIMIT_MS)
        expect(await answer).toBe('offline')
        expect(s.reload).not.toHaveBeenCalled()
    })

    it('a worker that goes from installing to waiting to activating by itself: reloads without posting', async () => {
        const s = setup()
        const worker = newWorkerOnUpdate(s)
        const answer = updateApp(s.environment)
        await settle()
        s.registration.advance(worker, 'installed')
        s.registration.advance(worker, 'activating')
        s.container.changeController(worker)
        expect(await answer).toBe('reloading')
        expect(worker.posted).toEqual([])
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('a page that sees no controllerchange: the worker becoming active is enough, without the 5 s', async () => {
        const s = setup()
        const worker = new FakeWorker('new', 'installed', s.log)
        s.registration.waiting = worker
        //this page has no controller, and the claim does not reach it: only the worker's state tells
        s.container.controller = null
        worker.onPost = () => {}
        const answer = updateApp(s.environment)
        await settle()
        s.registration.advance(worker, 'activating')
        expect(await answer).toBe('reloading')
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('controllerchange already fired before it listens (the worker already took over): reloads at once, posts nothing', async () => {
        const s = setup()
        const worker = new FakeWorker('new', 'activating', s.log)
        //read as waiting a moment before another tab's SKIP_WAITING took effect
        s.registration.waiting = worker
        s.container.controller = worker
        const answer = updateApp(s.environment)
        await settle()
        expect(await answer).toBe('reloading')
        expect(worker.posted).toEqual([])
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('the controller is already the waiting worker: reloads at once, posts nothing', async () => {
        const s = setup()
        const worker = new FakeWorker('new', 'installed', s.log)
        s.registration.waiting = worker
        s.container.controller = worker
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(worker.posted).toEqual([])
    })

    it('update() resolving with no new worker: reloads (case 5)', async () => {
        const s = setup()
        s.registration.onUpdate = () => Promise.resolve(undefined)
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.registration.updates).toBe(1)
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('a page with no controller (a hard reload) and a worker waiting: the claim changes the controller, and it reloads', async () => {
        const s = setup()
        s.container.controller = null
        const worker = new FakeWorker('new', 'installed', s.log)
        s.registration.waiting = worker
        takesOverWhenTold(s, worker)
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.log).toEqual(['listen controllerchange', `new post ${SKIP_WAITING}`, 'reload'])
    })

    it('a page with no controller and nothing new: reloads (the reload is served by the active worker)', async () => {
        const s = setup()
        s.container.controller = null
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.log).toEqual(['reload'])
    })

    it('a waiting worker that cannot be posted to: reloads', async () => {
        const s = setup()
        const worker = new FakeWorker('new', 'installed', s.log)
        worker.throwOnPost = true
        s.registration.waiting = worker
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.reload).toHaveBeenCalledTimes(1)
    })
})

describe('updateApp: called more than once', () => {
    it('two calls at once share one run: one update(), one SKIP_WAITING, one reload', async () => {
        const s = setup()
        const worker = new FakeWorker('new', 'installed', s.log)
        s.registration.waiting = worker
        const first = updateApp(s.environment)
        const second = updateApp(s.environment)
        expect(second).toBe(first)
        await settle()
        s.registration.advance(worker, 'activating')
        s.container.changeController(worker)
        expect(await Promise.all([first, second])).toEqual(['reloading', 'reloading'])
        expect(s.registration.updates).toBe(1)
        expect(worker.posted).toEqual([{type: 'SKIP_WAITING'}])
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('a call soon after a reload began shares it; one after the page refused to unload runs again', async () => {
        const s = setup()
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.reload).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(RELOAD_SHARED_MS)
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.reload).toHaveBeenCalledTimes(2)
        expect(s.registration.updates).toBe(2)
    })

    it('after offline, the next call tries again', async () => {
        const s = setup()
        s.registration.onUpdate = () => Promise.reject(new TypeError('Failed to fetch'))
        expect(await updateApp(s.environment)).toBe('offline')
        s.registration.onUpdate = () => Promise.resolve(s.registration)
        expect(await updateApp(s.environment)).toBe('reloading')
        expect(s.registration.updates).toBe(2)
        expect(s.reload).toHaveBeenCalledTimes(1)
    })

    it('runs on different environments do not share', async () => {
        const a = setup()
        const b = setup()
        const [first, second] = [updateApp(a.environment), updateApp(b.environment)]
        expect(second).not.toBe(first)
        await Promise.all([first, second])
        expect(a.reload).toHaveBeenCalledTimes(1)
        expect(b.reload).toHaveBeenCalledTimes(1)
    })
})
