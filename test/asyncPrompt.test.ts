import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import AsyncPrompt from '../src/lib/components/shell/AsyncPrompt.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'

// The App's own questions (src/lib/components/shell/AsyncPrompt.svelte): every question it asks
// keeps the behaviour it had, and a question that removes something can ask for the safe one: the
// safe answer has focus when it opens, Enter presses the button that has focus, and focus goes back
// where it was once it is answered.

let target: HTMLDivElement
let mounted: ReturnType<typeof mount> | null = null
let opener: HTMLButtonElement

const settle = async () => {
    flushSync()
    await new Promise(resolve => setTimeout(resolve, 0))
    flushSync()
}
const enter = () => {
    const on = document.activeElement ?? document.body
    on.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
}
const focusedText = () => document.activeElement?.textContent?.trim() ?? ''
function pressFocused() {
    // What the browser does with Enter on a focused button, which jsdom does not.
    const focused = document.activeElement
    if (!(focused instanceof HTMLButtonElement)) throw new Error('no button has focus')
    focused.click()
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    mounted = mount(AsyncPrompt, {target})
    flushSync()
    opener = document.createElement('button')
    opener.textContent = 'Sign out'
    document.body.append(opener)
    opener.focus()
})

afterEach(() => {
    asyncPromptStore.clearAll()
    if (mounted !== null) unmount(mounted)
    mounted = null
    target.remove()
    opener.remove()
})

describe('the App\'s questions as they were', () => {
    it('a confirm takes focus from what had it, and Enter answers Yes', async () => {
        const answer = asyncPromptStore.confirm('Delete the folder?')
        await settle()
        expect(document.activeElement).toBe(document.body)
        enter()
        expect(await answer).toBe(true)
    })

    it('a select takes focus from what had it, and Enter answers nothing', async () => {
        const answer = asyncPromptStore.select('Which one?', [{value: 'a', text: 'A'}, {value: 'b', text: 'B'}])
        await settle()
        expect(document.activeElement).toBe(document.body)
        enter()
        await settle()
        expect(asyncPromptStore.selectState.deferred).not.toBeNull()
        asyncPromptStore.answerSelect('b')
        expect(await answer).toBe('b')
    })
})

describe('the prompt for a text, as it was', () => {
    const write = (value: string) => {
        const input = target.querySelector<HTMLInputElement>('.prompt-input')
        if (input === null) throw new Error('no prompt is open')
        input.value = value
        input.dispatchEvent(new Event('input', {bubbles: true}))
        flushSync()
        return input
    }

    it('Enter in its field answers what was written', async () => {
        const answer = asyncPromptStore.prompt('Name the folder')
        await settle()
        write('Festival').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
        expect(await answer).toBe('Festival')
    })

    it('Enter elsewhere answers what was written, even on one of its buttons', async () => {
        const answer = asyncPromptStore.prompt('Name the folder')
        await settle()
        write('Festival').blur()
        enter()
        expect(await answer).toBe('Festival')
        const again = asyncPromptStore.prompt('Name the folder')
        await settle()
        write('Lanterns')
        const cancel = [...target.querySelectorAll('button')].find(one => one.textContent?.trim() === 'Cancel')
        cancel?.focus()
        enter()
        expect(await again).toBe('Lanterns')
    })

    it('Escape answers nothing', async () => {
        const answer = asyncPromptStore.prompt('Name the folder')
        await settle()
        write('Festival').blur()
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))
        expect(await answer).toBeNull()
    })
})

describe('a question that removes something', () => {
    it('has No focused when it opens, and Enter presses No, not Yes', async () => {
        const answer = asyncPromptStore.confirm('Sign out of this App?', true, {safe: true})
        await settle()
        expect(focusedText()).toBe('No')
        enter()
        await settle()
        // The window's own Enter answered nothing: the browser presses the focused button.
        expect(asyncPromptStore.confirmState.deferred).not.toBeNull()
        pressFocused()
        expect(await answer).toBe(false)
        await settle()
        expect(document.activeElement).toBe(opener)
    })

    it('answers Yes only when Yes is pressed, and gives focus back', async () => {
        const answer = asyncPromptStore.confirm('Sign out of this App?', true, {safe: true})
        await settle()
        const yes = [...target.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Yes')
        yes?.focus()
        pressFocused()
        expect(await answer).toBe(true)
        await settle()
        expect(document.activeElement).toBe(opener)
    })

    it('a select focuses the option it names, and gives focus back', async () => {
        const answer = asyncPromptStore.select(
            'Keep them on this device?',
            [{value: 'keep', text: 'Keep them'}, {value: 'remove', text: 'Remove them'}, {value: 'cancel', text: 'Cancel'}],
            true,
            {focus: 'cancel'},
        )
        await settle()
        expect(focusedText()).toBe('Cancel')
        pressFocused()
        expect(await answer).toBe('cancel')
        await settle()
        expect(document.activeElement).toBe(opener)
    })

    it('leaves focus where the person put it since', async () => {
        const answer = asyncPromptStore.confirm('Sign out of this App?', true, {safe: true})
        await settle()
        const elsewhere = document.createElement('input')
        document.body.append(elsewhere)
        elsewhere.focus()
        asyncPromptStore.answerConfirm(null)
        expect(await answer).toBeNull()
        await settle()
        expect(document.activeElement).toBe(elsewhere)
        elsewhere.remove()
    })
})

describe('a question that holds only while its signal has not aborted', () => {
    it('closes unanswered when it aborts, gives focus back, and leaves a question asked after it open', async () => {
        const ended = new AbortController()
        const answer = asyncPromptStore.confirm('Take down "Starfall Overture"?', true, {safe: true, signal: ended.signal})
        await settle()
        expect(target.textContent).toContain('Take down "Starfall Overture"?')
        ended.abort()
        expect(await answer).toBeNull()
        expect(asyncPromptStore.confirmState.deferred).toBeNull()
        await settle()
        expect(document.activeElement).toBe(opener)

        // Aborted once another question took its place: the other one stays.
        const first = new AbortController()
        const replaced = asyncPromptStore.confirm('First?', true, {signal: first.signal})
        const second = asyncPromptStore.confirm('Second?')
        expect(await replaced).toBeNull()
        first.abort()
        expect(asyncPromptStore.confirmState.deferred).not.toBeNull()
        asyncPromptStore.answerConfirm(true)
        expect(await second).toBe(true)

        // Already aborted: nothing is asked.
        expect(await asyncPromptStore.confirm('Never shown?', true, {signal: AbortSignal.abort()})).toBeNull()
        expect(asyncPromptStore.confirmState.deferred).toBeNull()
    })
})
