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
import {backToPagesOwnEntry, withoutEntries} from '../src/lib/components/shell/closesOnBack.svelte'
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

    it('gives a menu that starts open with its page no entry, and one once it is opened again', async () => {
        const menu = openable({open: true, openWithPage: true})
        flushSync()
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(depth()).toBe(0)
        expect(goto).not.toHaveBeenCalled()
        menu.set(false)
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(window.history.go).not.toHaveBeenCalled()
        menu.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        await pressBack()
        expect(menu.open).toBe(false)
        expect(menu.closedByBack).toBe(1)
        menu.destroy()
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

    it('closes only the last opened on Back, and keeps what is over the one closed open, with its entry', async () => {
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
        // Opened twice, the dialog, and its entry put back on.
        await vi.waitFor(() => expect(goto).toHaveBeenCalledTimes(4))
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(depth()).toBe(1)
        expect(dialog.open).toBe(true)
        expect(dialog.closedByBack).toBe(1)
        await pressBack()
        expect(dialog.open).toBe(false)
        expect(depth()).toBe(0)
        menu.destroy()
        dialog.destroy()
    })

    it('leaves one entry, the new one\'s, when one closes as another opens by the same press', async () => {
        const first = openable()
        const second = openable()
        first.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        // A dropdown's row that opens a dialog: the dialog opens as the dropdown closes.
        second.set(true)
        first.set(false)
        await vi.waitFor(() => expect(goto).toHaveBeenCalledTimes(3))
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(depth()).toBe(1)
        expect(second.open).toBe(true)
        expect(first.closedByBack).toBe(0)
        expect(second.closedByBack).toBe(0)
        await pressBack()
        expect(second.open).toBe(false)
        expect(depth()).toBe(0)
        first.destroy()
        second.destroy()
    })

    it('keeps what is over the one closed open, without an entry, once the press is no longer active', async () => {
        const menu = openable()
        const dialog = openable()
        menu.set(true)
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(2))
        activation(false)
        menu.set(false)
        await vi.waitFor(() => expect(depth()).toBe(0))
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(dialog.open).toBe(true)
        dialog.set(false)
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(window.history.go).toHaveBeenCalledTimes(1)
        menu.destroy()
        dialog.destroy()
    })

    it('gives nothing opened while a navigation is decided an entry', async () => {
        const question = openable()
        let answer: (value: boolean) => void = () => {}
        const asked = withoutEntries(
            () =>
                new Promise<boolean>(resolve => {
                    answer = resolve
                    question.set(true)
                    flushSync()
                })
        )
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(goto).not.toHaveBeenCalled()
        question.set(false)
        answer(true)
        await asked
        const later = openable()
        later.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        later.set(false)
        await vi.waitFor(() => expect(depth()).toBe(0))
        question.destroy()
        later.destroy()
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

    it('keeps the entry\'s state over a reload, and names each opening by the load of the page it is of', async () => {
        const dialog = openable()
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        expect(goto).toHaveBeenCalledWith('', expect.objectContaining({shallow: true, persistState: true}))
        // Not `layer-1`, which an entry from before a reload would hold too.
        expect(testPage.state.layers?.[0]).toMatch(/^layer-[a-z0-9]+-\d+$/)
        dialog.set(false)
        await vi.waitFor(() => expect(depth()).toBe(0))
        dialog.destroy()
    })

    it('steps back to the page\'s own entry when the page was reloaded with two things open', async () => {
        // The page, a menu over it, a dropdown over the menu: reloaded there, with its state restored.
        history.entries = [{}, {layers: ['layer-before-1']}, {layers: ['layer-before-1', 'layer-before-2']}]
        history.at = 2
        testPage.state = history.entries[2]
        backToPagesOwnEntry()
        await vi.waitFor(() => expect(depth()).toBe(0))
        expect(window.history.go).toHaveBeenCalledTimes(1)
        expect(window.history.go).toHaveBeenCalledWith(-2)
        // What opens then has the one entry over the page's, and the first Back closes it.
        const dialog = openable()
        dialog.set(true)
        await vi.waitFor(() => expect(depth()).toBe(1))
        expect(testPage.state.layers).toHaveLength(1)
        await pressBack()
        expect(dialog.open).toBe(false)
        expect(depth()).toBe(0)
        dialog.destroy()
    })

    it('leaves the history alone at the start when the page was loaded with nothing open', async () => {
        backToPagesOwnEntry()
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(window.history.go).not.toHaveBeenCalled()
        expect(depth()).toBe(0)
    })

    it('holds nothing open from an entry left by a reload that was not stepped off', async () => {
        // The old menu's entry, under the page as loaded: its state was not restored.
        history.entries = [{}, {layers: ['layer-1']}]
        history.at = 1
        testPage.state = {}
        const menu = openable()
        menu.set(true)
        await vi.waitFor(() => expect(depth()).toBe(2))
        await pressBack()
        expect(depth()).toBe(1)
        expect(menu.open).toBe(false)
        expect(menu.closedByBack).toBe(1)
        menu.destroy()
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
