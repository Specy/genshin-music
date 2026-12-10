// noOtherTabs (src/lib/core/Services/Database/otherTabs.ts): the wait, before the open that changes
// the database's version, until the service worker says no other tab of the App is open (plan:
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, F12, F21, task 2.1).
//
// Every part of the browser it touches is played by a fake environment: the service worker container
// and its workers, the message channel the answer comes back on, the timers (a clock moved by hand)
// and the page's focus. Nothing here waits on real time but for a flush of pending promises.
import {describe, expect, it} from 'vite-plus/test'
import {
    ASK_AGAIN_MS,
    ASK_LIMIT_MS,
    noOtherTabs,
    type OtherTabsContainer,
    type OtherTabsEnvironment,
    type OtherTabsPort,
    type OtherTabsRegistration,
    type OtherTabsWorker,
} from '$core/Services/Database/otherTabs'

/** What a fake worker answers each time it is asked: an answer, nothing at all, or a throw. */
type Answer = {data: unknown} | 'silent' | 'throw'

type FakeWorker = OtherTabsWorker & {asked: unknown[]}

/** A worker that answers each ask with the next of `answers` (the last one again once they run out). */
function fakeWorker(...answers: Answer[]): FakeWorker {
    const asked: unknown[] = []
    return {
        asked,
        postMessage(message, transfer) {
            const answer = answers[Math.min(asked.length, answers.length - 1)]
            asked.push(message)
            if (answer === 'throw') throw new DOMException('cannot post', 'InvalidStateError')
            if (answer === 'silent') return
            const port = transfer[0] as unknown as FakeReplyPort
            // a real answer comes in a later task
            setTimeout(() => port.reply(answer.data), 0)
        },
    }
}

const others = (hasOtherClients: unknown): Answer => ({data: {currentClientIsStale: false, hasOtherClients}})

type FakeReplyPort = {reply(data: unknown): void}

function fakeEnvironment(container: OtherTabsContainer | undefined) {
    let now = 0
    let nextTimer = 1
    const timers = new Map<number, {at: number, run: () => void}>()
    const focus = new Set<() => void>()
    const ports: (OtherTabsPort & {closed: boolean})[] = []
    const environment: OtherTabsEnvironment = {
        serviceWorker: container,
        channel() {
            let onAnswer: ((data: unknown) => void) | null = null
            const port1 = {
                closed: false,
                listen(listener: (data: unknown) => void) {
                    onAnswer = listener
                },
                close() {
                    this.closed = true
                    onAnswer = null
                },
            }
            ports.push(port1)
            const port2: FakeReplyPort = {
                reply(data) {
                    onAnswer?.(data)
                },
            }
            return {port1, port2: port2 as unknown as Transferable}
        },
        setTimeout(run, ms) {
            const id = nextTimer++
            timers.set(id, {at: now + ms, run})
            return id
        },
        clearTimeout(timer) {
            timers.delete(timer as number)
        },
        onFocus(listener) {
            focus.add(listener)
            return () => focus.delete(listener)
        },
    }
    return {
        environment,
        ports,
        /** How many timers and focus listeners are still set. */
        pending: () => timers.size + focus.size,
        /** Moves the clock by `ms`, running each timer that falls due, in order, with the promises it starts. */
        async advance(ms: number) {
            const end = now + ms
            for (;;) {
                await flush()
                const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
                if (!due) break
                timers.delete(due[0])
                now = due[1].at
                due[1].run()
            }
            now = end
            await flush()
        },
        async focus() {
            for (const listener of [...focus]) listener()
            await flush()
        },
    }
}

/** Lets every pending promise and the fake workers' answers (a 0 ms timer) run. */
async function flush() {
    for (let i = 0; i < 3; i++) await new Promise(resolve => setTimeout(resolve, 0))
}

/** A container with `controller`, and a registration asked for at an address that is recorded. */
function container(controller: OtherTabsWorker | null, registration?: () => Promise<OtherTabsRegistration | undefined>) {
    const addresses: (string | undefined)[] = []
    const value: OtherTabsContainer & {addresses: typeof addresses, controller: OtherTabsWorker | null} = {
        addresses,
        controller,
        getRegistration(...args: [string?]) {
            addresses.push(args.length === 0 ? undefined : args[0])
            return registration ? registration() : Promise.resolve(undefined)
        },
    }
    return value
}

/** Where `promise` stands now, after a flush. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
    let done = false
    void promise.then(() => done = true)
    await flush()
    return done
}

describe('noOtherTabs', () => {
    it('goes on at once with no service worker', async () => {
        const fake = fakeEnvironment(undefined)
        let waiting = 0
        await noOtherTabs({environment: fake.environment, onWaiting: () => waiting++})
        expect(waiting).toBe(0)
        expect(fake.pending()).toBe(0)
    })

    it('goes on when the controller answers that no other tab is open, asking GET_UPDATE_STATUS once', async () => {
        const worker = fakeWorker(others(false))
        const fake = fakeEnvironment(container(worker))
        let waiting = 0
        const wait = noOtherTabs({environment: fake.environment, onWaiting: () => waiting++})
        expect(await settled(wait)).toBe(true)
        expect(worker.asked).toEqual([{type: 'GET_UPDATE_STATUS'}])
        expect(waiting).toBe(0)
        expect(fake.ports.every(port => port.closed)).toBe(true)
        expect(fake.pending()).toBe(0)
    })

    it('waits while the answer is true, telling once that it waits, and asks again every 2 s', async () => {
        const worker = fakeWorker(others(true), others(true), others(false))
        const fake = fakeEnvironment(container(worker))
        let waiting = 0
        const wait = noOtherTabs({environment: fake.environment, onWaiting: () => waiting++})

        expect(await settled(wait)).toBe(false)
        expect(waiting).toBe(1)
        expect(worker.asked).toHaveLength(1)
        await fake.advance(ASK_AGAIN_MS - 1)
        expect(worker.asked).toHaveLength(1)
        await fake.advance(1)
        expect(worker.asked).toHaveLength(2)
        expect(await settled(wait)).toBe(false)
        expect(waiting).toBe(1)

        await fake.advance(ASK_AGAIN_MS)
        expect(worker.asked).toHaveLength(3)
        expect(await settled(wait)).toBe(true)
        expect(waiting).toBe(1)
        expect(fake.ports.every(port => port.closed)).toBe(true)
        expect(fake.pending()).toBe(0)
    })

    it('asks again at once when the page gets focus', async () => {
        const worker = fakeWorker(others(true), others(false))
        const fake = fakeEnvironment(container(worker))
        const wait = noOtherTabs({environment: fake.environment})
        expect(await settled(wait)).toBe(false)
        await fake.focus()
        expect(worker.asked).toHaveLength(2)
        expect(await settled(wait)).toBe(true)
        // the 2 s timer and the focus listener are both gone
        expect(fake.pending()).toBe(0)
    })

    it('asks the registration\'s active worker when the page has no controller (F21), by the App\'s base address with its trailing slash', async () => {
        for (const [appBase, address] of [
            ['/genshinMusic', '/genshinMusic/'],
            ['/genshinMusic/', '/genshinMusic/'],
            ['', '/'],
            ['https://example.test/skyMusic', 'https://example.test/skyMusic/'],
            [undefined, undefined],
        ] as const) {
            const active = fakeWorker(others(true), others(false))
            const serviceWorker = container(null, async () => ({active}))
            const fake = fakeEnvironment(serviceWorker)
            let waiting = 0
            const wait = noOtherTabs({environment: fake.environment, appBase, onWaiting: () => waiting++})
            expect(await settled(wait), String(appBase)).toBe(false)
            expect(waiting).toBe(1)
            await fake.advance(ASK_AGAIN_MS)
            expect(await settled(wait), String(appBase)).toBe(true)
            expect(active.asked).toHaveLength(2)
            expect(serviceWorker.addresses, String(appBase)).toEqual([address, address])
        }
    })

    it('takes the worker afresh on every ask', async () => {
        const controller = fakeWorker(others(true))
        const active = fakeWorker(others(false))
        const serviceWorker = container(controller, async () => ({active}))
        const fake = fakeEnvironment(serviceWorker)
        const wait = noOtherTabs({environment: fake.environment, appBase: '/app'})
        expect(await settled(wait)).toBe(false)
        // the controller went away (its worker was replaced and this page is not claimed)
        serviceWorker.controller = null
        await fake.advance(ASK_AGAIN_MS)
        expect(await settled(wait)).toBe(true)
        expect(controller.asked).toHaveLength(1)
        expect(active.asked).toHaveLength(1)
        expect(serviceWorker.addresses).toEqual(['/app/'])
    })

    it('goes on with no registration, no active worker, or a registration that cannot be read', async () => {
        const cases: [string, () => Promise<OtherTabsRegistration | undefined>][] = [
            ['no registration', async () => undefined],
            ['no active worker', async () => ({active: null})],
            ['a refusal', () => Promise.reject(new DOMException('insecure', 'SecurityError'))],
        ]
        for (const [what, registration] of cases) {
            const fake = fakeEnvironment(container(null, registration))
            let waiting = 0
            const wait = noOtherTabs({environment: fake.environment, appBase: '', onWaiting: () => waiting++})
            expect(await settled(wait), what).toBe(true)
            expect(waiting, what).toBe(0)
            expect(fake.pending(), what).toBe(0)
        }
    })

    it('goes on when no answer comes within 1 s', async () => {
        const worker = fakeWorker('silent')
        const fake = fakeEnvironment(container(worker))
        let waiting = 0
        const wait = noOtherTabs({environment: fake.environment, onWaiting: () => waiting++})
        expect(await settled(wait)).toBe(false)
        await fake.advance(ASK_LIMIT_MS - 1)
        expect(await settled(wait)).toBe(false)
        await fake.advance(1)
        expect(await settled(wait)).toBe(true)
        expect(waiting).toBe(0)
        expect(fake.ports.every(port => port.closed)).toBe(true)
    })

    it('goes on when a registration does not answer within 1 s either', async () => {
        const fake = fakeEnvironment(container(null, () => new Promise(() => {})))
        const wait = noOtherTabs({environment: fake.environment, appBase: ''})
        expect(await settled(wait)).toBe(false)
        await fake.advance(ASK_LIMIT_MS)
        expect(await settled(wait)).toBe(true)
    })

    it('goes on when the answer is not one, or the worker cannot be asked', async () => {
        const answers: [string, Answer][] = [
            ['a string', {data: 'yes'}],
            ['a word for true', others('true')],
            ['null', {data: null}],
            ['a throw', 'throw'],
        ]
        for (const [what, answer] of answers) {
            const fake = fakeEnvironment(container(fakeWorker(answer)))
            let waiting = 0
            const wait = noOtherTabs({environment: fake.environment, onWaiting: () => waiting++})
            expect(await settled(wait), what).toBe(true)
            expect(waiting, what).toBe(0)
            expect(fake.pending(), what).toBe(0)
        }
    })

    it('goes on in this test environment\'s own browser, which has no service worker', async () => {
        await noOtherTabs({appBase: ''})
    })
})
