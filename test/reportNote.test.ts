import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import ReportNote from '../src/lib/components/music/ReportNote.svelte'
import {reportDialog, type ReportAnswer, type ReportRequest} from '../src/lib/music/report.svelte'

// The report's dialog (src/lib/components/music/ReportNote.svelte) as a screen reader and the keys
// meet it: the reasons are one choice among several, a radio group whose arrow keys move the
// choice; the dialog is named by its title; the note's field is named by its label. The whole report, sent through the service: songPage.test.ts and profilePages.test.ts.

let target: HTMLDivElement
let note: ReturnType<typeof mount> | null = null
let answers: (ReportAnswer | null)[] = []

function open() {
    const request: ReportRequest = {
        question: 'Why are you reporting "Remix"?',
        reasons: [
            {value: 'broken', text: 'Broken or invalid song', description: 'The song is empty or won\'t play'},
            {value: 'spam', text: 'Spam or misleading', description: 'The title or description misrepresents the song'},
            {value: 'other', text: 'Something else', description: 'Something not listed here'},
        ],
        note: '',
        returnFocus: null,
        close(answer) {
            if (reportDialog.open === request) reportDialog.open = null
            answers.push(answer)
        },
    }
    reportDialog.open = request
    flushSync()
}

const dialog = () => target.querySelector<HTMLElement>('[role="dialog"]')
const radios = () => [...target.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] [role="radio"]')]
const checked = () => radios().map(one => one.getAttribute('aria-checked'))
const tabStops = () => radios().map(one => one.tabIndex)
const key = (on: Element | null, name: string) => {
    const event = new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true})
    on?.dispatchEvent(event)
    flushSync()
    return event
}

beforeEach(() => {
    target = document.createElement('div')
    document.body.append(target)
    answers = []
    note = mount(ReportNote, {target})
})

afterEach(() => {
    reportDialog.open?.close(null)
    if (note !== null) unmount(note)
    note = null
    target.remove()
})

describe('the reasons of a report', () => {
    it('offers the legal takedown page on both steps', () => {
        open()
        const legalLink = () => dialog()?.querySelector<HTMLAnchorElement>('.report-legal-link a')
        expect(legalLink()?.textContent?.trim()).toBe('Copyright or legal takedown?')
        expect(legalLink()?.href).toBe('https://specy.app/legal/copyright')
        radios()[0].click()
        flushSync()
        const next = [...(dialog()?.querySelectorAll('button') ?? [])]
            .find(button => button.textContent?.trim() === 'Continue')
        next?.click()
        flushSync()
        expect(dialog()?.querySelector('textarea')).not.toBeNull()
        expect(legalLink()?.href).toBe('https://specy.app/legal/copyright')
    })

    it('are one radio group, named by the question, each a radio that says whether it is chosen', () => {
        open()
        const group = target.querySelector('[role="radiogroup"]')
        expect(group?.getAttribute('aria-label')).toBe('Why are you reporting "Remix"?')
        expect(document.getElementById(dialog()?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Why are you reporting "Remix"?')
        expect(radios()).toHaveLength(3)
        expect(target.querySelector('.report-reason[aria-pressed]')).toBeNull()
        // None chosen: Tab reaches the first alone.
        expect(checked()).toEqual(['false', 'false', 'false'])
        expect(tabStops()).toEqual([0, -1, -1])
        radios()[1].click()
        flushSync()
        expect(checked()).toEqual(['false', 'true', 'false'])
        expect(tabStops()).toEqual([-1, 0, -1])
    })

    it('the arrow keys move the choice and the focus, round from the ends; Home and End go to them', () => {
        open()
        radios()[0].focus()
        const down = key(radios()[0], 'ArrowDown')
        expect(down.defaultPrevented).toBe(true)
        expect(checked()).toEqual(['false', 'true', 'false'])
        expect(document.activeElement).toBe(radios()[1])
        key(radios()[1], 'ArrowRight')
        expect(checked()).toEqual(['false', 'false', 'true'])
        key(radios()[2], 'ArrowDown')
        expect(checked()).toEqual(['true', 'false', 'false'])
        expect(document.activeElement).toBe(radios()[0])
        key(radios()[0], 'ArrowUp')
        expect(checked()).toEqual(['false', 'false', 'true'])
        key(radios()[2], 'Home')
        expect(checked()).toEqual(['true', 'false', 'false'])
        key(radios()[0], 'End')
        expect(checked()).toEqual(['false', 'false', 'true'])
        expect(document.activeElement).toBe(radios()[2])
        // Other keys are left alone.
        expect(key(radios()[2], 'a').defaultPrevented).toBe(false)
        expect(checked()).toEqual(['false', 'false', 'true'])
    })

    it('the reason chosen shows by a radio\'s mark, not by a colour alone, and the step shows on both steps', () => {
        open()
        const marks = () => radios().map(one => one.querySelector('.report-reason-mark'))
        expect(marks().every(mark => mark !== null && mark.getAttribute('aria-hidden') === 'true')).toBe(true)
        expect(target.querySelector('.prompt-footer')?.textContent?.trim()).toBe('Step 1 of 2')
        radios()[1].click()
        flushSync()
        // The mark is drawn filled for the radio chosen, which alone carries the class that fills it.
        expect(radios().map(one => one.classList.contains('report-reason-chosen'))).toEqual([false, true, false])
        const go = [...target.querySelectorAll<HTMLButtonElement>('button')].find(one => one.textContent?.trim() === 'Continue')
        go?.click()
        flushSync()
        expect(target.querySelector('.prompt-footer')?.textContent?.trim()).toBe('Step 2 of 2')
    })

    it('the note\'s field is named by its label, with no line of who reads it, and the report is sent with the reason chosen by the keys', () => {
        open()
        radios()[0].focus()
        key(radios()[0], 'ArrowDown')
        const go = [...target.querySelectorAll<HTMLButtonElement>('button')].find(one => one.textContent?.trim() === 'Continue')
        go?.click()
        flushSync()
        const field = target.querySelector<HTMLTextAreaElement>('textarea')
        // The label alone: no line under the field says who reads the note.
        expect(field?.hasAttribute('aria-describedby')).toBe(false)
        expect(dialog()?.textContent).not.toContain('read this note')
        expect(document.querySelector(`label[for="${field?.id}"]`)?.textContent?.trim()).toBe('Note (optional)')
        const send = [...target.querySelectorAll<HTMLButtonElement>('button')].find(one => one.textContent?.trim() === 'Send report')
        send?.click()
        expect(answers).toEqual([{reason: 'spam', note: ''}])
    })
})
