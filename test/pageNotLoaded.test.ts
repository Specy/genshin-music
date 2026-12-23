import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {NOT_FETCHED, codeNotFetched} from '../src/lib/pageNotLoaded'
import {handleError} from '../src/hooks.client'

// The client's handleError marks an error as a page whose code could not be fetched (for the root
// error page, src/routes/+error.svelte, to say so) only with no connection, and only by the words
// each browser says for a module, or the build's loader for a stylesheet, that could not be
// fetched. Every other error is given as SvelteKit gives it.

/** What each says, word for word, when a page's code or stylesheet could not be fetched. */
const SAID: Record<(typeof NOT_FETCHED)[number], Error> = {
    'Failed to fetch dynamically imported module': new TypeError('Failed to fetch dynamically imported module: https://app.example/_app/immutable/nodes/5.CbQ2x1.js'),
    'error loading dynamically imported module': new TypeError('error loading dynamically imported module: https://app.example/_app/immutable/nodes/5.CbQ2x1.js'),
    'Importing a module script failed': new TypeError('Importing a module script failed.'),
    'Unable to preload CSS for': new Error('Unable to preload CSS for /_app/immutable/assets/5.D4f1.css'),
}

/** Errors that are not a page's code not fetched, though some are TypeErrors about a fetch. */
const OTHERS: unknown[] = [
    new TypeError("Cannot read properties of undefined (reading 'id')"), // a bug in a page's code
    new TypeError('Failed to fetch'), // Chromium: a fetch of data
    new TypeError('NetworkError when attempting to fetch resource.'), // Firefox: a fetch of data
    new TypeError('Load failed'), // Safari: a fetch of data
    new Error('a bug'),
    'Failed to fetch dynamically imported module', // not an Error
]

afterEach(() => vi.restoreAllMocks())

describe('a page whose code was not fetched', () => {
    it("is told by Chromium's, Firefox's and Safari's words for a module, and the loader's for a stylesheet, with no connection", () => {
        expect(Object.keys(SAID)).toEqual([...NOT_FETCHED])
        for (const words of NOT_FETCHED) expect(codeNotFetched(SAID[words], false), words).toBe(true)
    })

    it("is not marked while online: a page's code not found after a deploy keeps what the framework does", () => {
        for (const words of NOT_FETCHED) expect(codeNotFetched(SAID[words], true), words).toBe(false)
    })

    it('is never a bug in a page, nor a failed fetch of data, online or offline', () => {
        for (const error of OTHERS) {
            expect(codeNotFetched(error, false), String(error)).toBe(false)
            expect(codeNotFetched(error, true), String(error)).toBe(false)
        }
    })
})

describe("the client's handleError", () => {
    // SvelteKit 3 hands the hook what it caught, with its kind, and keeps its own status and
    // message for whatever the hook does not return.
    const event = {url: new URL('https://app.example/composer'), params: {}, route: {id: '/composer'}}
    const handle = (error: unknown, kind: 'unknown' | 'app' | 'framework' = 'unknown') =>
        handleError({kind, error, event} as Parameters<typeof handleError>[0])

    it('marks a page whose code was not fetched with no connection, and logs it as SvelteKit does', () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const notFetched = SAID['Failed to fetch dynamically imported module']
        expect(handle(notFetched)).toEqual({notLoaded: true})
        expect(logged).toHaveBeenCalledWith(notFetched)
    })

    it("gives every other error as SvelteKit does: a bug with no connection, and a page's code not found while online", () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        const bug = new TypeError("Cannot read properties of undefined (reading 'id')")
        expect(handle(bug)).toBeUndefined()
        onLine.mockReturnValue(true)
        expect(handle(SAID['Failed to fetch dynamically imported module'])).toBeUndefined()
        expect(logged).toHaveBeenCalledWith(bug)
    })

    it("neither logs nor marks an expected error, a page's own error(...) or a page not found, which SvelteKit 3 hands it too", () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
        expect(handle({status: 404, message: 'Not Found'}, 'framework')).toBeUndefined()
        expect(handle({message: 'No such post'}, 'app')).toBeUndefined()
        expect(logged).not.toHaveBeenCalled()
    })
})
