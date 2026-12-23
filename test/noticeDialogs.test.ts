import {afterEach, describe, expect, it} from 'vite-plus/test'
import {BROWSER_DIALOGS, NoticeDialogs, SETTLE_MS, type DialogParts} from '../src/lib/music/noticeDialogs.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'
import {reactiveProps} from './signals.svelte'

// The dialogs the App shows on its own when it opens (src/lib/music/noticeDialogs.svelte.ts): one
// at a time, after the welcome and the update prompts, never over another question, each once.

function parts(options: {welcomed?: boolean, open?: number, since?: number} = {}) {
    const log: string[] = []
    let time = options.since ?? 0
    let openFor = options.open ?? 0
    const given: DialogParts = {
        sinceOpen: () => time,
        async sleep(ms) {
            log.push(`sleep ${ms}`)
            time += ms
            openFor = Math.max(0, openFor - ms)
        },
        welcomed: () => options.welcomed ?? true,
        questionOpen: () => openFor > 0,
        async show(text) {
            log.push(`show ${text}`)
            return 'closed'
        },
    }
    return {given, log}
}

describe('NoticeDialogs', () => {
    it('waits for the App to settle, then shows each in turn and marks it done', async () => {
        const {given, log} = parts({since: 1000})
        const dialogs = new NoticeDialogs(given)
        const done: string[] = []
        void dialogs.add('a', () => 'first', () => done.push('a'))
        await dialogs.add('b', () => 'second', () => done.push('b'))
        expect(log).toEqual([`sleep ${SETTLE_MS - 1000}`, 'show first', 'show second'])
        expect(done).toEqual(['a', 'b'])
    })

    it('waits while another question is open', async () => {
        const {given, log} = parts({since: SETTLE_MS, open: 900})
        await new NoticeDialogs(given).add('a', () => 'notice', () => {})
        expect(log).toEqual(['sleep 500', 'sleep 500', 'show notice'])
    })

    it('shows nothing on the visit that still has the welcome to read, and marks nothing done', async () => {
        const {given, log} = parts({welcomed: false, since: SETTLE_MS})
        const done: string[] = []
        await new NoticeDialogs(given).add('a', () => 'notice', () => done.push('a'))
        expect(log).toEqual([])
        expect(done).toEqual([])
    })

    it('adds each key once, and goes on after a dialog that failed', async () => {
        const {given, log} = parts({since: SETTLE_MS})
        const dialogs = new NoticeDialogs({...given, show: async text => {
            if (text === 'broken') throw new Error('no dialog')
            log.push(`show ${text}`)
            return 'closed'
        }})
        void dialogs.add('a', () => 'broken', () => {})
        void dialogs.add('a', () => 'again', () => {})
        await dialogs.add('b', () => 'next', () => {})
        expect(log).toEqual(['show next'])
    })
})

describe('NoticeDialogs with the App\'s own questions', () => {
    // The App's prompt store as the App uses it; only the clock and the welcome are the test's.
    const quick: DialogParts = {
        ...BROWSER_DIALOGS,
        sinceOpen: () => SETTLE_MS,
        sleep: ms => new Promise(resolve => setTimeout(resolve, Math.min(ms, 5))),
        welcomed: () => true,
    }
    const notice = () => asyncPromptStore.selectState.deferred !== null && asyncPromptStore.selectState.question === 'A notice'
    const flush = () => new Promise(resolve => setTimeout(resolve, 20))

    afterEach(() => asyncPromptStore.clearAll())

    it('waits while another question is open, and shows after it, until the person closes it', async () => {
        const done: string[] = []
        const confirmed = asyncPromptStore.confirm('Sign out?')
        const shown = new NoticeDialogs(quick).add('a', () => 'A notice', () => done.push('a'))
        await flush()
        expect(notice()).toBe(false)
        asyncPromptStore.answerConfirm(false)
        await confirmed
        await expect.poll(notice).toBe(true)
        expect(asyncPromptStore.selectState.focus).toBe(0)
        expect(done).toEqual([])
        asyncPromptStore.answerSelect('ok')
        await shown
        expect(done).toEqual(['a'])
    })

    it('steps aside when another question opens over it, is not marked read, and comes back after', async () => {
        const done: string[] = []
        const shown = new NoticeDialogs(quick).add('a', () => 'A notice', () => done.push('a'))
        await expect.poll(notice).toBe(true)
        const confirmed = asyncPromptStore.confirm('Sign out?')
        await expect.poll(() => asyncPromptStore.selectState.deferred).toBeNull()
        expect(asyncPromptStore.confirmState.deferred).not.toBeNull()
        expect(done).toEqual([])
        asyncPromptStore.answerConfirm(false)
        await confirmed
        await expect.poll(notice).toBe(true)
        // Another select put in its place pushes it out too, unread.
        const other = asyncPromptStore.select('Pick one', [{value: 'x', text: 'X'}])
        await flush()
        expect(done).toEqual([])
        asyncPromptStore.answerSelect('x')
        await other
        await expect.poll(notice).toBe(true)
        asyncPromptStore.answerSelect(null)
        await shown
        // Escape or a click beside it closes it as OK does.
        expect(done).toEqual(['a'])
    })

    it('goes away unshown, and unread, once it is no longer current', async () => {
        const done: string[] = []
        // Reactive, as the Account signed in and the switch are in the App.
        const account = reactiveProps({current: true})
        const dialogs = new NoticeDialogs(quick)
        const shown = dialogs.add('a', () => 'A notice', () => done.push('a'), () => account.current)
        await expect.poll(notice).toBe(true)
        // The sign-in of its Account ends, or the switch goes off: it is withdrawn at once.
        account.current = false
        await shown
        expect(notice()).toBe(false)
        expect(done).toEqual([])
        // Waiting behind another question, a notice that stops being current is not shown at all.
        const asked = asyncPromptStore.confirm('Sign out?')
        let later = true
        const waiting = dialogs.add('b', () => 'Another notice', () => done.push('b'), () => later)
        await flush()
        later = false
        asyncPromptStore.answerConfirm(false)
        await asked
        await waiting
        expect(asyncPromptStore.selectState.deferred).toBeNull()
        expect(done).toEqual([])
    })
})
