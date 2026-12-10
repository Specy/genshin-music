import {createRawSnippet, flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import DialogFrame from '../src/lib/components/shell/DialogFrame.svelte'
import AsyncPrompt from '../src/lib/components/shell/AsyncPrompt.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'

// The App's dialog frame (src/lib/components/shell/DialogFrame.svelte) with a body of the caller's
// own, as the list for moving songs, the choice between two versions and the report use it: the
// title, the decoration, a footer of a way back, a line and the answers, what holds it modal (focus
// in and back, Tab kept inside, Escape and focus only for the topmost, keys kept from the page), and
// its two ways to close that are off unless asked for: a close button and a press beside it.
// Where only a real layout shows what it does (the body's least height, the rings drawn inside),
// the pictures of each dialog are where it is checked; jsdom lays nothing out.

let target: HTMLDivElement
let opener: HTMLButtonElement
let mounted: ReturnType<typeof mount>[] = []

const snippet = (html: string) => createRawSnippet(() => ({render: () => html}))

interface FrameOptions {
    keysStayInside?: boolean
    button?: boolean
    backdrop?: boolean
    disabled?: boolean
    title?: string
    shown?: boolean
    /** Drawn over everything, the screen that asks to turn the device included (DialogModal.foremost). */
    foremost?: boolean
    /** Where it is mounted, when not at the end of the page. */
    into?: HTMLElement
}

function frame(more: FrameOptions = {}) {
    const onclose = vi.fn()
    const back = vi.fn()
    const into = more.into ?? target
    mounted.push(mount(DialogFrame, {
        target: into,
        props: {
            head: {title: more.title ?? 'Move to account', text: 'The songs you choose are kept in your account.'},
            look: {width: 'wide', actions: 'end'},
            close: {onclose, button: more.button, backdrop: more.backdrop, disabled: more.disabled},
            modal: {returnFocus: opener, keysStayInside: more.keysStayInside, foremost: more.foremost},
            back: {text: 'Change reason', onclick: back},
            footer: 'Chosen: 2 of 3',
            children: snippet('<div class="frame-body-content"><input class="first-stop"></div>'),
            actions: snippet('<span><button class="cancel">Cancel</button><button class="last-stop">Move</button></span>'),
            shown: more.shown,
        },
    }))
    flushSync()
    const dialogs = into.querySelectorAll<HTMLElement>('[role="dialog"]')
    const dialog = dialogs[dialogs.length - 1]
    if (dialog === undefined) throw new Error('no dialog')
    return {dialog, onclose, back}
}

const tab = (shiftKey = false) => {
    const event = new KeyboardEvent('keydown', {key: 'Tab', shiftKey, bubbles: true, cancelable: true})
    ;(document.activeElement ?? document.body).dispatchEvent(event)
    return event.defaultPrevented
}
const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))
/** The z-index a frame is drawn at: the higher, the nearer the top. */
const layerOf = (inside: Element) => Number(inside.closest<HTMLElement>('.prompt-overlay')?.style.zIndex)

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    opener = document.createElement('button')
    opener.textContent = 'Move to account'
    document.body.append(opener)
    opener.focus()
})

afterEach(() => {
    asyncPromptStore.clearAll()
    asyncPromptStore.answerConfirm(null)
    for (const one of mounted) unmount(one)
    mounted = []
    target.remove()
    opener.remove()
})

describe('a dialog with a body of its own, in the App\'s frame', () => {
    it('has the title, the decoration, the body between them, and a footer of a way back, a line and the answers on the right', () => {
        const {dialog, back} = frame()
        expect(dialog.getAttribute('aria-modal')).toBe('true')
        const card = dialog.closest('.floating-prompt')
        expect(card?.classList.contains('floating-prompt-wide')).toBe(true)
        expect(card?.querySelectorAll(':scope > svg')).toHaveLength(4)
        // In order: the head, the body, the footer.
        expect([...dialog.children].map(one => one.className.split(' ')[0])).toEqual(['prompt-head', 'prompt-body', 'prompt-row'])
        expect(dialog.querySelector('.prompt-body .frame-body-content')).not.toBeNull()
        const row = dialog.querySelector('.prompt-row')
        expect(row?.classList.contains('prompt-row-end')).toBe(true)
        expect([...(row?.children ?? [])].map(one => one.className.split(' ')[0])).toEqual(['prompt-back', 'prompt-footer', 'prompt-actions'])
        expect(row?.querySelector('.prompt-footer')?.textContent).toBe('Chosen: 2 of 3')
        row?.querySelector<HTMLButtonElement>('.prompt-back')?.click()
        expect(back).toHaveBeenCalledTimes(1)
        // Under the App's questions, which may open over it.
        expect(layerOf(dialog)).toBe(999)
    })

    it('ties its title and its line to the dialog itself, with ids of its own for each dialog', () => {
        const first = frame().dialog
        const second = frame({title: 'Report: Spam or misleading'}).dialog
        const named = (dialog: HTMLElement) => document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent
        const described = (dialog: HTMLElement) => document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent
        expect(named(first)).toBe('Move to account')
        expect(described(first)).toBe('The songs you choose are kept in your account.')
        expect(named(second)).toBe('Report: Spam or misleading')
        expect(first.getAttribute('aria-labelledby')).not.toBe(second.getAttribute('aria-labelledby'))
    })

    it('takes focus as it opens, keeps Tab inside, brings back focus that leaves, and gives it back as it closes', () => {
        const {dialog} = frame()
        expect(document.activeElement).toBe(dialog)
        expect(tab()).toBe(true)
        expect(document.activeElement).toBe(target.querySelector('.first-stop'))
        target.querySelector<HTMLElement>('.last-stop')?.focus()
        expect(tab()).toBe(true)
        expect(document.activeElement).toBe(target.querySelector('.first-stop'))
        expect(tab(true)).toBe(true)
        expect(document.activeElement).toBe(target.querySelector('.last-stop'))
        opener.focus()
        expect(document.activeElement).toBe(dialog)
        for (const one of mounted) unmount(one)
        mounted = []
        flushSync()
        expect(document.activeElement).toBe(opener)
    })

    it('Escape closes it while it is the topmost, and leaves it to a question opened over it', async () => {
        mounted.push(mount(AsyncPrompt, {target}))
        const {onclose} = frame()
        escape()
        expect(onclose).toHaveBeenCalledTimes(1)
        const asked = asyncPromptStore.confirm('Delete the folder?')
        flushSync()
        escape()
        expect(await asked).toBeNull()
        expect(onclose).toHaveBeenCalledTimes(1)
    })

    it('of two open at once, only the topmost answers Escape and holds the focus', () => {
        const under = frame()
        const over = frame({title: 'Report: Spam or misleading'})
        expect(document.activeElement).toBe(over.dialog)
        escape()
        expect(over.onclose).toHaveBeenCalledTimes(1)
        expect(under.onclose).not.toHaveBeenCalled()
        // Focus put in the one under it goes back to the topmost, and is not pulled back and forth.
        under.dialog.querySelector<HTMLElement>('.first-stop')?.focus()
        expect(document.activeElement).toBe(over.dialog)
        // Once the topmost closes, the one under it is the topmost again.
        const top = mounted.pop()
        if (top !== undefined) unmount(top)
        flushSync()
        escape()
        expect(under.onclose).toHaveBeenCalledTimes(1)
        opener.focus()
        expect(document.activeElement).toBe(under.dialog)
    })

    it('no key reaches the page behind it unless it says so: with keysStayInside false, keys go on as before', () => {
        const heard = vi.fn()
        document.addEventListener('keydown', heard)
        try {
            frame()
            document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', bubbles: true}))
            target.querySelector('.first-stop')?.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', bubbles: true}))
            expect(heard).not.toHaveBeenCalled()
            // Escape too: it closes the dialog, and goes no further.
            window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
            document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
            expect(heard).not.toHaveBeenCalled()
            for (const one of mounted) unmount(one)
            mounted = []
            frame({keysStayInside: false})
            document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', bubbles: true}))
            expect(heard).toHaveBeenCalledTimes(1)
        } finally {
            document.removeEventListener('keydown', heard)
        }
    })
})

describe('which one is on top: the one drawn on top holds the focus and the keyboard, in every order', () => {
    it('a dialog opened later is drawn over one opened before it, whatever their places in the page', () => {
        // The second is mounted earlier in the page than the first: drawn in the order of the page,
        // it would be under the first while it holds the focus and Escape.
        const before = document.createElement('div')
        target.before(before)
        try {
            const first = frame()
            const second = frame({title: 'Report: Spam or misleading', into: before})
            expect(second.dialog.compareDocumentPosition(first.dialog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
            expect(layerOf(second.dialog)).toBeGreaterThan(layerOf(first.dialog))
            expect(document.activeElement).toBe(second.dialog)
            escape()
            expect(second.onclose).toHaveBeenCalledTimes(1)
            expect(first.onclose).not.toHaveBeenCalled()
        } finally {
            for (const one of mounted) unmount(one)
            mounted = []
            before.remove()
        }
    })

    it('a dialog mounted but not shown neither takes the focus nor answers the keyboard', () => {
        const hidden = frame({shown: false})
        expect(document.activeElement).toBe(opener)
        escape()
        expect(hidden.onclose).not.toHaveBeenCalled()
    })

    it('a foremost dialog is drawn over the screen that asks to turn the device and over every frame, opened before or after it, and stays the topmost', async () => {
        // AppInit's `.rotate-screen` and the bar of a page loading are drawn at this z-index.
        const ROTATE_SCREEN_LAYER = 1000
        mounted.push(mount(AsyncPrompt, {target}))
        flushSync()
        const under = frame({title: 'Opened before'})
        const foremost = frame({title: 'Out of date', foremost: true, button: true})
        expect(layerOf(foremost.dialog)).toBeGreaterThan(ROTATE_SCREEN_LAYER)
        expect(layerOf(foremost.dialog)).toBeGreaterThan(layerOf(under.dialog))
        // A question and a dialog opened after it go under it, and take neither the focus nor the keys.
        const asked = asyncPromptStore.confirm('Delete the folder?')
        const settled = vi.fn()
        void asked.then(settled)
        flushSync()
        await new Promise(resolve => setTimeout(resolve, 0))
        flushSync()
        const question = [...target.querySelectorAll<HTMLElement>('[role="dialog"]')].find(one => one.textContent?.includes('Delete the folder?'))
        if (question === undefined) throw new Error('no question')
        const after = frame({title: 'Opened after'})
        expect(layerOf(question)).toBeLessThan(layerOf(foremost.dialog))
        expect(layerOf(after.dialog)).toBeLessThan(layerOf(foremost.dialog))
        // The frames under it keep their own order: the question over both dialogs.
        expect(layerOf(question)).toBeGreaterThan(layerOf(after.dialog))
        expect(layerOf(after.dialog)).toBeGreaterThan(layerOf(under.dialog))
        // The question dropped the focus as it opened; the foremost dialog took it back.
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(foremost.dialog.contains(document.activeElement)).toBe(true)
        escape()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(foremost.onclose).toHaveBeenCalledTimes(1)
        expect(settled).not.toHaveBeenCalled()
        expect(under.onclose).not.toHaveBeenCalled()
        expect(after.onclose).not.toHaveBeenCalled()
        asyncPromptStore.answerConfirm(null)
    })

    it('of two questions, the one asked later is on top, and only it answers Escape and Enter, in either order', async () => {
        mounted.push(mount(AsyncPrompt, {target}))
        flushSync()
        // The confirm's frame comes before the select's in the page; asked after it, it is on top.
        const chosen = asyncPromptStore.select('Which format?', [{value: 'wav', text: 'WAV'}, {value: 'mp3', text: 'MP3'}])
        const settledSelect = vi.fn()
        void chosen.then(settledSelect)
        flushSync()
        await new Promise(resolve => setTimeout(resolve, 0))
        flushSync()
        const agreed = asyncPromptStore.confirm('Delete the folder?')
        flushSync()
        await new Promise(resolve => setTimeout(resolve, 0))
        flushSync()
        const card = (text: string) => {
            const found = [...target.querySelectorAll<HTMLElement>('[role="dialog"]')].find(one => one.textContent?.includes(text))
            if (found === undefined) throw new Error(`no question "${text}"`)
            return found
        }
        expect(layerOf(card('Delete the folder?'))).toBeGreaterThan(layerOf(card('Which format?')))
        escape()
        expect(await agreed).toBeNull()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(settledSelect).not.toHaveBeenCalled()
        expect(asyncPromptStore.selectState.deferred).not.toBeNull()
        // And a confirm under a select: Enter, which answers a confirm, does not answer it.
        const under = asyncPromptStore.confirm('Delete the folder?')
        const settledConfirm = vi.fn()
        void under.then(settledConfirm)
        flushSync()
        asyncPromptStore.answerSelect(null)
        void asyncPromptStore.select('Which format?', [{value: 'wav', text: 'WAV'}])
        flushSync()
        await new Promise(resolve => setTimeout(resolve, 0))
        flushSync()
        expect(layerOf(card('Which format?'))).toBeGreaterThan(layerOf(card('Delete the folder?')))
        document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(settledConfirm).not.toHaveBeenCalled()
        // A question is drawn over a dialog with a body, opened before or after it.
        const dialog = frame()
        expect(layerOf(card('Which format?'))).toBeGreaterThan(layerOf(dialog.dialog))
        asyncPromptStore.answerSelect(null)
        asyncPromptStore.answerConfirm(null)
    })

    it('a question is a dialog for a screen reader, named by its question, and holds Tab', async () => {
        mounted.push(mount(AsyncPrompt, {target}))
        flushSync()
        void asyncPromptStore.confirm('Delete the folder?')
        flushSync()
        await new Promise(resolve => setTimeout(resolve, 0))
        flushSync()
        const question = [...target.querySelectorAll<HTMLElement>('[role="dialog"]')].find(one => one.textContent?.includes('Delete the folder?'))
        if (question === undefined) throw new Error('the confirm is not a dialog')
        expect(question.getAttribute('aria-modal')).toBe('true')
        expect(document.getElementById(question.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Delete the folder?')
        const [no, yes] = [...question.querySelectorAll<HTMLButtonElement>('.prompt-row button')]
        // From the page, Tab goes into the question; from its last answer, back to its first.
        opener.focus()
        expect(tab()).toBe(true)
        expect(document.activeElement).toBe(no)
        yes.focus()
        expect(tab()).toBe(true)
        expect(document.activeElement).toBe(no)
        expect(tab(true)).toBe(true)
        expect(document.activeElement).toBe(yes)
        asyncPromptStore.answerConfirm(null)
    })
})

describe('the two ways to close it, off unless asked for', () => {
    const backdropOf = (dialog: HTMLElement) => {
        const overlay = dialog.closest<HTMLElement>('.prompt-overlay')
        if (overlay === null) throw new Error('no backdrop')
        return overlay
    }

    it('neither is there unless asked: no close button, and a press beside it does nothing', () => {
        const {dialog, onclose} = frame()
        expect(dialog.querySelector('.prompt-close')).toBeNull()
        backdropOf(dialog).click()
        expect(onclose).not.toHaveBeenCalled()
    })

    it('a close button in the head\'s corner, after the words, named for a screen reader', () => {
        const {dialog, onclose} = frame({button: true})
        const head = dialog.querySelector('.prompt-head')
        const close = head?.querySelector<HTMLButtonElement>(':scope > .prompt-close')
        expect(close?.getAttribute('aria-label')).toBe('Close')
        // Last in the head, after the words and the dialog's own controls.
        expect(head?.lastElementChild).toBe(close)
        close?.click()
        expect(onclose).toHaveBeenCalledTimes(1)
    })

    it('a press on the backdrop closes it, and a press inside it does not', () => {
        const {dialog, onclose} = frame({backdrop: true})
        dialog.querySelector<HTMLElement>('.frame-body-content')?.click()
        expect(onclose).not.toHaveBeenCalled()
        backdropOf(dialog).click()
        expect(onclose).toHaveBeenCalledTimes(1)
    })

    it('while disabled, none of them closes it, Escape included', () => {
        const {dialog, onclose} = frame({button: true, backdrop: true, disabled: true})
        expect(dialog.querySelector<HTMLButtonElement>('.prompt-close')?.disabled).toBe(true)
        backdropOf(dialog).click()
        escape()
        expect(onclose).not.toHaveBeenCalled()
    })
})
