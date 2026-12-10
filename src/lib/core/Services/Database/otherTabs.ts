// Waits until no other tab of the App is open, as the service worker sees it. The open that changes
// the database's version must not be issued while another tab of the App is open: with that open
// pending, every new connection the other tab opens waits behind it, so an old tab's saves would
// hang with no error, and be lost when it closes (plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, F12, F21, task 2.1).
//
// The service worker answers GET_UPDATE_STATUS with `hasOtherClients` (src/service-worker.ts, and
// $lib/serviceWorkerClients for which windows count). It does not tell old tabs from new ones: two
// new tabs each wait for the other to close, once per device, which keeps the rule simple.
//
// Asking is a courtesy, never a lock: with no service worker, no active worker, or no answer within
// ASK_LIMIT_MS, it goes on. Every ask takes the worker afresh: the page's controller, or with none
// (a hard-reloaded page, F21) the active worker of the registration at the App's base address. That
// address is passed in: nothing under Database/ imports `$app/*` or knows the build (R7).
//
// Everything it touches (the service worker container, the message channel, the timers and the
// page's focus) comes from an OtherTabsEnvironment, so a test can play each part.

/** How long one ask may take before it counts as no answer, and the open goes on. */
export const ASK_LIMIT_MS = 1_000
/** While other tabs are open, how often to ask again. The page getting focus asks at once too. */
export const ASK_AGAIN_MS = 2_000

/** What is read of a service worker: it is posted the question, with the port to answer on. */
export type OtherTabsWorker = {
    postMessage(message: unknown, transfer: Transferable[]): void
}

/** What is read of a service worker registration. */
export type OtherTabsRegistration = {
    readonly active: OtherTabsWorker | null
}

/** What is read of `navigator.serviceWorker`. */
export type OtherTabsContainer = {
    readonly controller: OtherTabsWorker | null
    getRegistration(clientURL?: string): Promise<OtherTabsRegistration | undefined>
}

/** The end of a message channel the answer comes back on. */
export type OtherTabsPort = {
    /** Hands every message that arrives to `onAnswer`, from now until `close()`. */
    listen(onAnswer: (data: unknown) => void): void
    close(): void
}

/** Everything noOtherTabs touches. */
export type OtherTabsEnvironment = {
    /** `navigator.serviceWorker`; undefined where the browser has none (or not here: an insecure page). */
    readonly serviceWorker: OtherTabsContainer | undefined
    /** A new message channel: `port1` is listened on here, `port2` is sent to the worker. */
    channel(): {port1: OtherTabsPort, port2: Transferable}
    setTimeout(run: () => void, ms: number): unknown
    clearTimeout(timer: unknown): void
    /** Calls `listener` whenever the page gets focus; the function it answers stops that. */
    onFocus(listener: () => void): () => void
}

export type NoOtherTabsOptions = {
    /**
     * The App's base address: SvelteKit's `base` ('' or '/genshinMusic'), or a whole URL. A trailing
     * slash is added when missing: the single-domain Beta's home page (`…/genshinMusic`) is outside
     * the worker's scope, and a registration asked for by the page's own address answers nothing
     * there (F21). Without it, the registration of the page's own address is asked.
     */
    appBase?: string
    /** Called once, when the first answer says other tabs are open and the wait begins. */
    onWaiting?: () => void
    /** The browser's own, unless a test plays it. */
    environment?: OtherTabsEnvironment
}

const browser: OtherTabsEnvironment = {
    get serviceWorker() {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined
        return navigator.serviceWorker ?? undefined
    },
    channel: () => {
        const {port1, port2} = new MessageChannel()
        return {
            port1: {
                listen: onAnswer => {
                    port1.onmessage = event => onAnswer(event.data)
                },
                close: () => {
                    port1.onmessage = null
                    port1.close()
                },
            },
            port2,
        }
    },
    setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
    clearTimeout: timer => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
    onFocus: listener => {
        if (typeof window === 'undefined') return () => {}
        window.addEventListener('focus', listener)
        return () => window.removeEventListener('focus', listener)
    },
}

/**
 * Resolves once the service worker says no other tab of the App is open, or cannot say. While it
 * says they are, calls `onWaiting` (once) and asks again every ASK_AGAIN_MS and whenever the page
 * gets focus. It never rejects.
 */
export async function noOtherTabs(options: NoOtherTabsOptions = {}): Promise<void> {
    const environment = options.environment ?? browser
    const address = registrationAddress(options.appBase)
    let told = false
    while (await othersOpen(environment, address)) {
        if (!told) {
            told = true
            options.onWaiting?.()
        }
        await askAgain(environment)
    }
}

/** The address to ask a registration for: the base with its trailing slash, or the page's own. */
function registrationAddress(appBase: string | undefined): string | undefined {
    if (appBase === undefined) return undefined
    return appBase.endsWith('/') ? appBase : `${appBase}/`
}

/**
 * True only when a worker answered that other tabs of the App are open. No worker, a failure, an
 * answer that is not one, or no answer within ASK_LIMIT_MS: false.
 */
function othersOpen(environment: OtherTabsEnvironment, address: string | undefined): Promise<boolean> {
    return new Promise(resolve => {
        let settled = false
        let port: OtherTabsPort | null = null
        const finish = (others: boolean) => {
            if (settled) return
            settled = true
            environment.clearTimeout(timer)
            port?.close()
            resolve(others)
        }
        const timer = environment.setTimeout(() => finish(false), ASK_LIMIT_MS)
        const ask = (worker: OtherTabsWorker | null | undefined) => {
            if (settled) return
            if (!worker) return finish(false)
            const channel = environment.channel()
            port = channel.port1
            port.listen(data => {
                const others = typeof data === 'object' && data !== null
                    && (data as {hasOtherClients?: unknown}).hasOtherClients === true
                finish(others)
            })
            // The message the update prompt sends too; only `hasOtherClients` of the answer is read.
            worker.postMessage({type: 'GET_UPDATE_STATUS'}, [channel.port2])
        }
        try {
            const container = environment.serviceWorker
            if (!container) return finish(false)
            if (container.controller) return ask(container.controller)
            // A hard-reloaded page has no controller, though the registration has an active worker (F21).
            const registration = address === undefined ? container.getRegistration() : container.getRegistration(address)
            registration.then(found => {
                try {
                    ask(found?.active)
                } catch {
                    finish(false)
                }
            }, () => finish(false))
        } catch {
            // A browser that refuses service workers here (a private window, say) has no other tab to ask about.
            finish(false)
        }
    })
}

/** Settles after ASK_AGAIN_MS, or sooner when the page gets focus. */
function askAgain(environment: OtherTabsEnvironment): Promise<void> {
    return new Promise(resolve => {
        let settled = false
        let stopFocus = () => {}
        const finish = () => {
            if (settled) return
            settled = true
            environment.clearTimeout(timer)
            stopFocus()
            resolve()
        }
        const timer = environment.setTimeout(finish, ASK_AGAIN_MS)
        const stop = environment.onFocus(finish)
        if (settled) stop()
        else stopFocus = stop
    })
}
