import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import AsyncPrompt from '../src/lib/components/shell/AsyncPrompt.svelte'
import {asyncPrompt, asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'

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
            'Keep on this device?',
            [{value: 'keep', text: 'Keep them'}, {value: 'remove', text: 'Remove songs'}, {value: 'cancel', text: 'Cancel'}],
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

    it('puts the words it is given on its answers, the safe one still focused and answering No', async () => {
        const answer = asyncPromptStore.confirm('Sign out of this App?', true, {safe: true, labels: {yes: 'Sign out', no: 'Cancel'}})
        await settle()
        const words = [...target.querySelectorAll('button')].map(button => button.textContent?.trim())
        expect(words).toContain('Sign out')
        expect(words).toContain('Cancel')
        expect(words).not.toContain('Yes')
        expect(words).not.toContain('No')
        expect(focusedText()).toBe('Cancel')
        pressFocused()
        expect(await answer).toBe(false)
        // The next question without words of its own has Yes and No again.
        const next = asyncPromptStore.confirm('Remove this folder?')
        await settle()
        const again = [...target.querySelectorAll('button')].map(button => button.textContent?.trim())
        expect(again).toContain('Yes')
        expect(again).toContain('No')
        asyncPromptStore.answerConfirm(null)
        expect(await next).toBeNull()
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

// What only a real layout shows (the height bounded by the screen, the body scrolling with a least
// height of its own, the focus rings drawn inside each button in its own text colour) is checked in
// the pictures of every question, at 800x360 first; jsdom lays nothing out and draws no ring. Here:
// what is rendered, where, and in which order.
describe('every question, in the App\'s dialog frame', () => {
    const card = () => [...target.querySelectorAll<HTMLElement>('.floating-prompt')].find(one => !one.classList.contains('floating-prompt-hidden'))
    const shown = () => {
        const found = card()
        if (found === undefined) throw new Error('no question is shown')
        return found
    }

    it('puts the options in the body that scrolls, between the question and the footer', async () => {
        const many = Array.from({length: 40}, (_, at) => ({value: at, text: `Option ${at}`, description: 'A second line'}))
        void asyncPromptStore.select('Which one?', many, true, {footer: 'Forty to choose from'})
        await settle()
        const frame = shown()
        const dialog = frame.querySelector('.prompt-frame')
        // In order: the question, the body with every option, the footer; the question outside the
        // part that scrolls.
        expect([...(dialog?.children ?? [])].map(one => one.className.split(' ')[0])).toEqual(['prompt-head', 'prompt-body', 'prompt-row'])
        expect(frame.querySelector('.prompt-head')?.textContent?.trim()).toBe('Which one?')
        expect(frame.querySelectorAll('.prompt-body .prompt-select-option')).toHaveLength(40)
        expect(frame.querySelector('.prompt-row .prompt-footer')?.textContent).toBe('Forty to choose from')
        // With a body under it, the question and the body share the room between them.
        expect(dialog?.classList.contains('prompt-frame-body')).toBe(true)

        // A confirm's and a prompt's answers sit in the footer, outside the body, too.
        asyncPromptStore.answerSelect(null)
        void asyncPromptStore.prompt('Name the folder')
        await settle()
        const prompt = shown()
        expect(prompt.querySelector('.prompt-body .prompt-input')).not.toBeNull()
        expect(prompt.querySelector('.prompt-body button')).toBeNull()
        expect([...prompt.querySelectorAll('.prompt-row button')].map(one => one.textContent?.trim())).toEqual(['Cancel', 'Ok'])
    })

    it('keeps the decoration at its corners, on the card, outside the part that scrolls', async () => {
        void asyncPromptStore.confirm('Delete the folder?')
        await settle()
        const frame = shown()
        expect(frame.querySelectorAll(':scope > svg')).toHaveLength(4)
        expect(frame.querySelector('.prompt-head svg, .prompt-body svg')).toBeNull()
    })

    it('a question with nothing under it has the room alone; one with a body shares it with the body', async () => {
        // How they share it is a layout, which jsdom does not do: the pictures of a long question,
        // alone and over a long list, are where it is seen. Here: which frames share.
        void asyncPromptStore.confirm('Delete the folder?')
        await settle()
        expect(shown().querySelector('.prompt-frame')?.classList.contains('prompt-frame-body')).toBe(false)
        expect(shown().querySelector('.prompt-body')).toBeNull()
        asyncPromptStore.answerConfirm(null)
        void asyncPromptStore.prompt('Name the folder')
        await settle()
        expect(shown().querySelector('.prompt-frame')?.classList.contains('prompt-frame-body')).toBe(true)
    })

    it('the text field is named by the question for a screen reader', async () => {
        void asyncPromptStore.prompt('Name the folder')
        await settle()
        const input = shown().querySelector<HTMLInputElement>('.prompt-input')
        expect(document.getElementById(input?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Name the folder')
    })

    it('the empty text field says what it is for: the placeholder asked, or a word of its own', async () => {
        void asyncPromptStore.prompt('Name the folder', true, {placeholder: 'Folder name'})
        await settle()
        expect(shown().querySelector<HTMLInputElement>('.prompt-input')?.placeholder).toBe('Folder name')
        asyncPromptStore.answerPrompt(null)
        // a prompt that asks none still shows its field for one
        void asyncPromptStore.prompt('Name the folder')
        await settle()
        expect(shown().querySelector<HTMLInputElement>('.prompt-input')?.placeholder).toBe('Write here')
        asyncPromptStore.answerPrompt(null)
        // a song's name, as every page asks it
        void asyncPromptStore.promptSong('Name the song', null, {placeholder: 'Song name'})
        await settle()
        expect(shown().querySelector<HTMLInputElement>('.prompt-input')?.placeholder).toBe('Song name')
        // and how it looks is still only the look it asked
        expect(asyncPromptStore.promptState.look).toEqual({})
    })

    it('a press beside a question closes it only where it can be closed unanswered, as it always did', async () => {
        const closable = asyncPromptStore.confirm('Delete the folder?')
        await settle()
        shown().closest<HTMLElement>('.prompt-overlay')?.click()
        expect(await closable).toBeNull()
        await settle()
        const kept = asyncPrompt('Name the folder', false)
        await settle()
        shown().closest<HTMLElement>('.prompt-overlay')?.click()
        expect(asyncPromptStore.promptState.deferred).not.toBeNull()
        asyncPromptStore.answerPrompt('Festival')
        expect(await kept).toBe('Festival')
    })

    it('takes every colour from the theme: no fixed white, red or teal; a confirm\'s Yes in the accent and No plain', async () => {
        const layer = ThemeProvider.layer('primary', 0.2)
        const onLayer = ThemeProvider.getTextColorFromBackground(layer).toString()
        const written = document.createElement('div')
        written.style.backgroundColor = layer.toString()
        void asyncPromptStore.confirm('Delete the folder?')
        await settle()
        const [no, yes] = [...shown().querySelectorAll<HTMLButtonElement>('.prompt-row button')]
        // Plain, as every answer that is not emphasised: never the secondary colour, which is the
        // accent itself in some themes and louder than it in others.
        expect(no.style.backgroundColor).toBe(written.style.backgroundColor)
        expect(no.getAttribute('style')).toContain(onLayer)
        expect([yes.style.backgroundColor, yes.style.color]).toEqual(['var(--accent)', 'var(--accent-text)'])
        asyncPromptStore.answerConfirm(null)
        void asyncPromptStore.prompt('Name the folder')
        await settle()
        for (const button of shown().querySelectorAll<HTMLButtonElement>('.prompt-row button')) {
            expect(button.style.backgroundColor).toBe(written.style.backgroundColor)
            expect(button.getAttribute('style')).toContain(onLayer)
        }
        for (const button of target.querySelectorAll<HTMLElement>('button'))
            expect(button.getAttribute('style') ?? '').not.toMatch(/white|rgb\(169, 82, 90\)|rgb\(98, 140, 131\)/)
    })

    it('as it was unless asked: the usual width, the answers apart, no line in the footer', async () => {
        void asyncPromptStore.prompt('Name the folder')
        await settle()
        const frame = shown()
        expect(frame.classList.contains('floating-prompt-wide')).toBe(false)
        expect(frame.querySelector('.prompt-row')?.classList.contains('prompt-row-apart')).toBe(true)
        expect(frame.querySelector('.prompt-footer')).toBeNull()
    })

    it('wide, with the answers on the right, the main one emphasised, and a line in the footer', async () => {
        const answer = asyncPromptStore.prompt('Name the folder', true, {width: 'wide', actions: 'end', emphasis: 'main', footer: 'Folders: 3 of 10'})
        await settle()
        const frame = shown()
        expect(frame.classList.contains('floating-prompt-wide')).toBe(true)
        const row = frame.querySelector('.prompt-row')
        expect(row?.classList.contains('prompt-row-end')).toBe(true)
        expect(row?.querySelector('.prompt-footer')?.textContent?.trim()).toBe('Folders: 3 of 10')
        const [cancel, ok] = [...(row?.querySelectorAll<HTMLButtonElement>('.prompt-actions button') ?? [])]
        expect(ok.textContent?.trim()).toBe('Ok')
        expect(ok.style.backgroundColor).toBe('var(--accent)')
        expect(cancel.style.backgroundColor).not.toBe('var(--accent)')
        asyncPromptStore.answerPrompt(null)
        expect(await answer).toBeNull()
    })

    it('the safe answer emphasised, in a prompt and in a confirm', async () => {
        void asyncPromptStore.prompt('Name the folder', true, {emphasis: 'safe'})
        await settle()
        const [cancel, ok] = [...shown().querySelectorAll<HTMLButtonElement>('.prompt-row button')]
        expect(cancel.style.backgroundColor).toBe('var(--accent)')
        expect(ok.style.backgroundColor).not.toBe('var(--accent)')
        asyncPromptStore.answerPrompt(null)
        // A confirm asked with a safe answer emphasises it, the one that has the focus.
        void asyncPromptStore.confirm('Sign out of this App?', true, {safe: true})
        await settle()
        const [no, yes] = [...shown().querySelectorAll<HTMLButtonElement>('.prompt-row button')]
        expect(no.style.backgroundColor).toBe('var(--accent)')
        expect(yes.style.backgroundColor).not.toBe('var(--accent)')
        expect(yes.getAttribute('style')).not.toContain('secondary')
        expect(document.activeElement).toBe(no)
        asyncPromptStore.answerConfirm(null)
    })

    it('a select\'s options may be the main one or a quiet one', async () => {
        void asyncPromptStore.select('Keep them?', [
            {value: 'all', text: 'Move all', tone: 'main'},
            {value: 'choose', text: 'Choose songs…'},
            {value: 'later', text: 'Not now', tone: 'quiet'},
        ])
        await settle()
        const [all, choose, later] = [...shown().querySelectorAll<HTMLButtonElement>('.prompt-select-option')]
        expect(all.style.backgroundColor).toBe('var(--accent)')
        expect(choose.style.backgroundColor).not.toBe('var(--accent)')
        expect(later.classList.contains('prompt-select-quiet')).toBe(true)
        expect(later.style.backgroundColor).toBe('')
    })
})
