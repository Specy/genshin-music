import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {flushSync} from 'svelte'

vi.mock('$app/state', async () => ({page: (await import('./closesOnBackPage.svelte')).testPage}))

/** The history of the page drawn, as SvelteKit's shallow goto and the browser's Back move it. */
const history = vi.hoisted(() => ({entries: [] as App.PageState[], at: 0}))
vi.mock('$app/navigation', () => ({
    goto: vi.fn(async (_to: string, options: {shallow?: boolean; state?: App.PageState} = {}) => {
        if (options.shallow !== true) throw new Error('only shallow entries here')
        const {testPage} = await import('./closesOnBackPage.svelte')
        history.entries.splice(history.at + 1)
        history.entries.push(options.state ?? {})
        history.at += 1
        testPage.state = options.state ?? {}
    }),
}))

import {goto} from '$app/navigation'
import {openable} from './closesOnBackHarness.svelte'
import {testPage} from './closesOnBackPage.svelte'

/** Moves through the history as the browser does: later, then saying so with popstate. */
function travel(delta: number) {
    setTimeout(() => {
        history.at += delta
        testPage.state = history.entries[history.at]
        flushSync()
        window.dispatchEvent(new PopStateEvent('popstate'))
    }, 0)
}

/** The person pressing Back (the button, a phone's back gesture). */
async function pressBack() {
    travel(-1)
    await new Promise(resolve => setTimeout(resolve, 5))
    flushSync()
}

function activation(isActive: boolean) {
    Object.defineProperty(navigator, 'userActivation', {value: {isActive}, configurable: true})
}

const depth = () => history.at

beforeEach(() => {
    history.entries = [{}]
    history.at = 0
    testPage.state = {}
    activation(true)
    vi.spyOn(window.history, 'go').mockImplementation(travel)
    vi.mocked(goto).mockClear()
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe('Back closes what is open over the page', () => {
    it('gives what the person opens an entry, and Back takes it off and closes it', async () => {
        const dialog = openable()
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        expect(testPage.state.layers).toHaveLength(1)
        await pressBack()
        expect(dialog.open).toBe(false)
        expect(dialog.closedByBack).toBe(1)
        expect(depth()).toBe(0)
        dialog.destroy()
    })

    it('takes its own entry off as it is closed any other way, so Back goes where it went before', async () => {
        const dialog = openable()
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        dialog.set(false)
        await vi.waitFor(() => expect(depth()).toBe(0))
        expect(window.history.go).toHaveBeenCalledWith(-1)
        expect(dialog.closedByBack).toBe(0)
        dialog.destroy()
    })

    it('takes its entry off as it closes with its component, as a dialog drawn only while open does', async () => {
        const dialog = openable()
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        dialog.destroy()
        await vi.waitFor(() => expect(depth()).toBe(0))
    })

    it('gives nothing opened with no click or key behind it an entry, and leaves Back as it was', async () => {
        activation(false)
        const dialog = openable()
        dialog.set(true)
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(goto).not.toHaveBeenCalled()
        dialog.set(false)
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(window.history.go).not.toHaveBeenCalled()
        dialog.destroy()
    })

    it('closes only the last opened on Back, and both when the one under it is closed', async () => {
        const menu = openable()
        const dialog = openable()
        menu.set(true)
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(2))
        await pressBack()
        expect(dialog.open).toBe(false)
        expect(menu.open).toBe(true)
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(2))
        menu.set(false)
        await vi.waitFor(() => expect(depth()).toBe(0))
        expect(dialog.open).toBe(false)
        menu.destroy()
        dialog.destroy()
    })

    it('holds nothing open from an entry Forward goes back to, and closes the opening after it on Back', async () => {
        const dialog = openable()
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        await pressBack()
        // Forward: the old opening's entry again, with nothing open in it.
        travel(1)
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(dialog.open).toBe(false)
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(2))
        await pressBack()
        expect(dialog.open).toBe(false)
        expect(dialog.closedByBack).toBe(2)
        dialog.destroy()
    })

    it('leaves the history alone when it closes because another page was gone to', async () => {
        const dialog = openable()
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        // The other page's own entry, on top: SvelteKit's page.state is that entry's.
        history.entries.push({})
        history.at += 1
        testPage.state = {}
        flushSync()
        dialog.destroy()
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(window.history.go).not.toHaveBeenCalled()
        expect(depth()).toBe(2)
    })
})
