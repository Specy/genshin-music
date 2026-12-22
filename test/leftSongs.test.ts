import {afterEach, describe, expect, it} from 'vite-plus/test'
import {LeftSongs} from '../src/lib/music/leftSongs'
import {BROWSER_DIALOGS, SETTLE_MS} from '../src/lib/music/noticeDialogs.svelte'
import {asyncPromptStore} from '../src/lib/stores/AsyncPromptStore.svelte'

// The question about the songs of an Account that another one took the place of on this device
// (src/lib/music/leftSongs.ts): whatever is not the answer "Remove songs" keeps them.

const asked = () => asyncPromptStore.selectState.deferred !== null

function leftSongs() {
    const settled: boolean[] = []
    const account = {
        leftSongs: ['one'] as readonly string[],
        settleLeftSongs: async (remove: boolean) => {
            settled.push(remove)
            account.leftSongs = []
        },
    }
    const dialog = new LeftSongs(account, {
        ...BROWSER_DIALOGS,
        sinceOpen: () => SETTLE_MS,
        sleep: () => new Promise(resolve => setTimeout(resolve, 1)),
        welcomed: () => true,
    })
    return {dialog, settled}
}

afterEach(() => asyncPromptStore.clearAll())

describe('the songs another Account left', () => {
    it.each([['keep', false], ['remove', true], [null, false]] as const)('answered %s, remove is %s', async (answer, remove) => {
        const {dialog, settled} = leftSongs()
        const done = dialog.ask()
        await expect.poll(asked).toBe(true)
        expect(asyncPromptStore.selectState.options.map(option => option.text)).toEqual(['Keep on this device', 'Remove songs'])
        expect(asyncPromptStore.selectState.focus).toBe(0)
        asyncPromptStore.answerSelect(answer)
        await done
        expect(settled).toEqual([remove])
        await dialog.ask()
        expect(asked()).toBe(false)
    })

    it('settles nothing while another question takes its place, and comes back after it', async () => {
        const {dialog, settled} = leftSongs()
        const done = dialog.ask()
        await expect.poll(asked).toBe(true)
        const other = asyncPromptStore.confirm('Save the song?')
        await expect.poll(asked).toBe(false)
        expect(settled).toEqual([])
        asyncPromptStore.answerConfirm(true)
        await other
        await expect.poll(asked).toBe(true)
        asyncPromptStore.answerSelect('keep')
        await done
        expect(settled).toEqual([false])
    })
})
