import {beforeEach, describe, expect, it} from 'vite-plus/test'
import {BROWSER_DIALOGS, SETTLE_MS, type DialogParts} from '../src/lib/music/noticeDialogs.svelte'
import {OutOfDate, TRIED_KEY} from '../src/lib/music/outOfDate'
import type {AppUpdateOutcome} from '../src/lib/appUpdate'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'

// What the App says once the service no longer serves this build (src/lib/music/outOfDate.ts): one
// dialog, whose Update runs the App's own update, and which never leads to itself.

const quick: DialogParts = {
    ...BROWSER_DIALOGS,
    sinceOpen: () => SETTLE_MS,
    sleep: () => new Promise((resolve) => setTimeout(resolve, 1)),
    welcomed: () => true,
}
const asked = () => asyncPromptStore.selectState.deferred !== null
const question = () => asyncPromptStore.selectState.question
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

/** One load of the App at `build`, whose update ends as `outcomes` say, one after another. */
function load(build: string, outcomes: AppUpdateOutcome[] = []) {
    const updates: (string | null)[] = []
    const outOfDate = new OutOfDate(async () => {
        updates.push(localStorage.getItem(TRIED_KEY))
        return outcomes.shift() ?? 'reloading'
    }, build, quick)
    return {say: outOfDate.say, updates}
}

/** The dialog shows at a load of `build`, and is put off. */
async function askedAt(build: string) {
    const said = load(build).say()
    await expect.poll(asked).toBe(true)
    asyncPromptStore.answerSelect('later')
    await said
}

beforeEach(() => localStorage.removeItem(TRIED_KEY))

describe('the word that this version is out of date', () => {
    it('is asked once in a page load, however many calls end so, and can be put off', async () => {
        const app = load('6.0.0+1')
        const said = app.say()
        void app.say()
        await expect.poll(asked).toBe(true)
        expect(question()).toContain('out of date')
        expect(asyncPromptStore.selectState.options.map((option) => option.text)).toEqual(['Update', 'Not now'])
        asyncPromptStore.answerSelect('later')
        await said
        await app.say()
        await settle()
        expect(asked()).toBe(false)
        expect(app.updates).toEqual([])
        // Put off, it is asked again the next time the App opens.
        await askedAt('6.0.0+1')
    })

    it('waits for a question that is open, and does not take its place', async () => {
        const answered = asyncPromptStore.confirm('Save the song?')
        const said = load('6.0.0+1').say()
        await settle()
        expect(asked()).toBe(false)
        asyncPromptStore.answerConfirm(true)
        expect(await answered).toBe(true)
        await expect.poll(asked).toBe(true)
        asyncPromptStore.answerSelect(null)
        await said
    })

    it('updates, and is not shown again to the same build, while a newer one that is too old too is told', async () => {
        const app = load('6.0.0+1')
        const said = app.say()
        await expect.poll(asked).toBe(true)
        asyncPromptStore.answerSelect('update')
        await said
        // Remembered before the update began, since the page may be gone before it answers.
        expect(app.updates).toEqual(['6.0.0+1'])
        await load('6.0.0+1').say()
        await settle()
        expect(asked()).toBe(false)
        await askedAt('6.0.0+2')
    })

    it('offers the update again when it could not be downloaded, and then at the next start', async () => {
        const app = load('6.0.0+1', ['offline', 'offline'])
        const said = app.say()
        await expect.poll(asked).toBe(true)
        asyncPromptStore.answerSelect('update')
        await expect.poll(question).toContain('could not be downloaded')
        asyncPromptStore.answerSelect('update')
        await expect.poll(() => app.updates.length).toBe(2)
        await expect.poll(asked).toBe(true)
        asyncPromptStore.answerSelect('later')
        await said
        await askedAt('6.0.0+1')
    })
})
