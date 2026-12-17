// The feedback form (src/lib/feedback/FeedbackDialog.svelte) sends the App's Recent Errors as their
// own part of the message, unseen, with every message that has any (specy-services decision 0067):
// not as the errors.log Attachment it sent before, and the form discloses the attachment without displaying error contents.
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {RecentErrors} from '@specy/specy-client/errors'

interface Sent {
    readonly url: string
    readonly body: FormData
}

/**
 * The form mounted with a feedback address, its upload going through a stand-in fetch: modules are
 * loaded again after the address is set, Svelte's own with them, since the address is read as they load.
 */
async function openForm(before: (logs: typeof import('../src/lib/stores/LogsStore.svelte').logsStore) => void) {
    vi.stubEnv('PUBLIC_FEEDBACK_ORIGIN', 'https://feedback.test')
    // Without XMLHttpRequest the client sends with fetch, which the test reads.
    vi.stubGlobal('XMLHttpRequest', undefined)
    // jsdom has no media queries: the device details ask whether the App is installed.
    vi.stubGlobal('matchMedia', (query: string) => ({matches: false, media: query, addEventListener() {}, removeEventListener() {}}))
    const sent: Sent[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
        if (!(init.body instanceof FormData)) throw new Error('not a form')
        sent.push({url, body: init.body})
        return new Response(JSON.stringify({reference: '20261212000001'}), {status: 201})
    }))
    vi.resetModules()
    const {flushSync, mount} = await import('svelte')
    const {logsStore} = await import('../src/lib/stores/LogsStore.svelte')
    const {default: FeedbackDialog} = await import('../src/lib/feedback/FeedbackDialog.svelte')
    logsStore.clearLogs()
    before(logsStore)
    const target = document.createElement('div')
    const opener = document.createElement('button')
    document.body.append(opener, target)
    mount(FeedbackDialog, {target, props: {opener, bug: true, close: () => {}}})
    flushSync()
    const form = target.querySelector('form')
    const title = target.querySelector<HTMLInputElement>('input.app-input')
    const description = target.querySelector('textarea')
    if (form === null || title === null || description === null) throw new Error('no form')
    title.value = 'It broke'
    title.dispatchEvent(new Event('input', {bubbles: true}))
    description.value = 'The composer closed.'
    description.dispatchEvent(new Event('input', {bubbles: true}))
    flushSync()
    const shown = target.textContent ?? ''
    form.requestSubmit()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    return {sent: sent[0], shown, target, logsStore}
}

afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
})

describe('the feedback form', () => {
    it('sends the Recent Errors as their own part, unseen, and no errors.log', async () => {
        const {sent, shown} = await openForm(logs => {
            logs.capture(new TypeError('cannot read x of undefined'))
            logs.capture(new Error('quoted "Love letter to Anna" here'))
        })
        expect(sent.url).toBe('https://feedback.test/v1/submissions')
        expect(sent.body.getAll('attachment')).toEqual([])
        const errors = RecentErrors.parse(JSON.parse(String(sent.body.get('errors'))))
        expect(errors.errors.map(entry => [entry.kind, entry.name])).toEqual([
            ['logged', 'TypeError'],
            ['logged', 'Error'],
        ])
        expect(String(sent.body.get('errors'))).not.toContain('Anna')
        expect(shown).toContain('Your message includes device details and up to 30 recent errors')
        // The form never shows the contents of the errors.
        expect(shown).not.toContain('cannot read x')
        expect(shown).not.toContain('TypeError')
    })

    it('sends no errors part when the App has met no error', async () => {
        const {sent} = await openForm(() => {})
        expect(sent.body.has('errors')).toBe(false)
        expect(sent.body.getAll('attachment')).toEqual([])
        expect(JSON.parse(String(sent.body.get('submission')))).toMatchObject({title: 'It broke', category: 'bug'})
    })
})
