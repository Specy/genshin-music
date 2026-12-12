import {beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {logger, toastDuration} from '../src/lib/stores/LoggerStore.svelte'
import {homeStore} from '../src/lib/stores/HomeStore.svelte'
import {logsStore} from '../src/lib/stores/LogsStore.svelte'

describe('LoggerStore', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        logger.clearToasts()
    })
    it('a toast leaves after its display time and is removed once it has faded', () => {
        logger.success('hello')
        expect(logger.toasts.map(toast => [toast.heading, toast.text, toast.type, toast.visible])).toEqual([['hello', undefined, 'success', true]])
        vi.advanceTimersByTime(3999)
        expect(logger.toasts[0].visible).toBe(true)
        vi.advanceTimersByTime(1)
        expect(logger.toasts[0].visible).toBe(false)
        vi.advanceTimersByTime(300)
        expect(logger.toasts).toEqual([])
    })
    it('works the display time out from the type and the length', () => {
        expect(toastDuration('Song saved', 'success')).toBe(4000)
        expect(toastDuration('Song saved', 'info')).toBe(4000)
        expect(toastDuration('Failed', 'error')).toBe(7000)
        expect(toastDuration('x'.repeat(100), 'success')).toBe(7500)
        expect(toastDuration('x'.repeat(100), 'warn')).toBe(8500)
        expect(toastDuration('x'.repeat(1000), 'success')).toBe(10000)
        expect(toastDuration('x'.repeat(1000), 'error')).toBe(15000)
        expect(toastDuration('Song deleted', 'success', true)).toBe(8000)
        logger.warn('Careful', undefined, {duration: 1000})
        expect(logger.toasts[0].duration).toBe(1000)
    })
    it('counts the same news on the card already showing, and starts its time again', () => {
        logger.error('Could not save')
        vi.advanceTimersByTime(5000)
        logger.error('Could not save')
        logger.warn('Could not save')
        expect(logger.toasts.map(toast => [toast.type, toast.count])).toEqual([['error', 2], ['warn', 1]])
        expect(logger.toasts[0].run).toBe(1)
        vi.advanceTimersByTime(6999)
        expect(logger.toasts[0].visible).toBe(true)
        vi.advanceTimersByTime(1)
        expect(logger.toasts[0].visible).toBe(false)
    })
    it('keeps a heading and the text under it, and counts a repeat only with the same text', () => {
        logger.error('Song not imported', 'Error importing song "One"')
        logger.error('Song not imported', 'Error importing song "One"')
        logger.error('Song not imported', 'Error importing song "Two"')
        expect(logger.toasts.map(toast => [toast.heading, toast.text, toast.count])).toEqual([
            ['Song not imported', 'Error importing song "One"', 2],
            ['Song not imported', 'Error importing song "Two"', 1],
        ])
        expect(logger.announcement.text).toBe('Song not imported. Error importing song "Two"')
    })
    it('never merges toasts with buttons', () => {
        logger.success('Song deleted', undefined, {actions: [{text: 'Undo', onClick: () => {}}]})
        logger.success('Song deleted', undefined, {actions: [{text: 'Undo', onClick: () => {}}]})
        expect(logger.toasts.length).toBe(2)
    })
    it('stops every toast while paused, and goes on with the time each had left', () => {
        logger.success('one')
        vi.advanceTimersByTime(3000)
        logger.pause('pointer')
        logger.pause('hidden')
        expect(logger.paused).toBe(true)
        vi.advanceTimersByTime(60_000)
        expect(logger.toasts[0].visible).toBe(true)
        logger.resume('pointer')
        vi.advanceTimersByTime(60_000)
        expect(logger.toasts[0].visible).toBe(true)
        logger.resume('hidden')
        expect(logger.paused).toBe(false)
        vi.advanceTimersByTime(999)
        expect(logger.toasts[0].visible).toBe(true)
        vi.advanceTimersByTime(1)
        expect(logger.toasts[0].visible).toBe(false)
    })
    it('ends the pointer and focus pauses once no card is left', () => {
        logger.success('one')
        logger.pause('pointer')
        logger.pause('focus')
        logger.dismiss(logger.toasts[0].id)
        expect(logger.paused).toBe(false)
        logger.success('two')
        logger.pause('hidden')
        logger.dismiss(logger.toasts.at(-1)!.id)
        expect(logger.paused).toBe(true)
        logger.resume('hidden')
    })
    it('keeps the place of a card that leaves while the pointer is on the stack, until the pointer leaves', () => {
        logger.success('one')
        logger.success('two')
        logger.pause('pointer')
        logger.dismiss(logger.toasts[0].id)
        expect(logger.toasts.map(toast => [toast.heading, toast.visible, toast.keepsPlace])).toEqual([
            ['one', false, true],
            ['two', true, false],
        ])
        vi.advanceTimersByTime(60_000)
        expect(logger.toasts.map(toast => toast.heading)).toEqual(['one', 'two'])
        logger.resume('pointer')
        expect(logger.toasts.map(toast => toast.heading)).toEqual(['two'])
    })
    it('lets a card given up mid fade finish it, and keeps no place for a card that leaves by itself', () => {
        logger.success('one')
        logger.success('two')
        logger.pause('pointer')
        logger.dismiss(logger.toasts[0].id)
        vi.advanceTimersByTime(100)
        logger.resume('pointer')
        expect(logger.toasts.map(toast => [toast.heading, toast.keepsPlace])).toEqual([['one', false], ['two', false]])
        vi.advanceTimersByTime(200)
        expect(logger.toasts.map(toast => toast.heading)).toEqual(['two'])
        vi.advanceTimersByTime(4000)
        expect(logger.toasts[0]).toMatchObject({visible: false, keepsPlace: false})
        vi.advanceTimersByTime(300)
        expect(logger.toasts).toEqual([])
    })
    it('gives the kept places up when another toast comes, or the last card leaves', () => {
        logger.success('one')
        logger.success('two')
        logger.pause('pointer')
        logger.dismiss(logger.toasts[0].id)
        vi.advanceTimersByTime(300)
        logger.success('three')
        expect(logger.toasts.map(toast => toast.heading)).toEqual(['two', 'three'])
        logger.dismiss(logger.toasts[0].id)
        logger.dismiss(logger.toasts[1].id)
        expect(logger.toasts.map(toast => toast.keepsPlace)).toEqual([false, false])
        vi.advanceTimersByTime(300)
        expect(logger.toasts).toEqual([])
    })
    it('keeps a held toast until it is tapped', () => {
        logger.error('Could not save')
        const id = logger.toasts[0].id
        logger.hold(id)
        vi.advanceTimersByTime(60_000)
        expect(logger.toasts[0].visible).toBe(true)
        logger.dismiss(id)
        expect(logger.toasts[0].visible).toBe(false)
    })
    it('keeps three cards up, pushing out the oldest that is not an error', () => {
        logger.error('first error')
        logger.success('first news')
        logger.error('second error')
        logger.success('second news')
        expect(logger.toasts.filter(toast => toast.visible).map(toast => (toast.text ?? toast.heading)))
            .toEqual(['first error', 'second error', 'second news'])
        logger.error('third error')
        expect(logger.toasts.filter(toast => toast.visible).map(toast => (toast.text ?? toast.heading)))
            .toEqual(['first error', 'second error', 'third error'])
        // All errors: the oldest goes.
        logger.error('fourth error')
        expect(logger.toasts.filter(toast => toast.visible).map(toast => (toast.text ?? toast.heading)))
            .toEqual(['second error', 'third error', 'fourth error'])
    })
    it('runs a pressed button and closes its toast', () => {
        const undo = vi.fn()
        const action = {text: 'Undo', onClick: undo}
        logger.success('Song deleted', undefined, {actions: [action]})
        logger.act(logger.toasts[0].id, action)
        expect(undo).toHaveBeenCalledTimes(1)
        expect(logger.toasts[0].visible).toBe(false)
    })
    it('announces each toast, an error assertively, and a repeat again', () => {
        logger.success('Saved')
        const first = logger.announcement.id
        expect(logger.announcement).toMatchObject({text: 'Saved', assertive: false})
        logger.success('Saved')
        expect(logger.announcement.id).not.toBe(first)
        logger.error('Broken')
        expect(logger.announcement).toMatchObject({text: 'Broken', assertive: true})
    })
    it('pill shows and hides', () => {
        logger.showPill('working')
        expect(logger.pillState).toEqual({visible: true, text: 'working', spinner: false, actions: []})
        logger.hidePill()
        expect(logger.pillState.visible).toBe(false)
    })
    it('showPill resets spinner and actions the options omit', () => {
        logger.showPill('rendering', {spinner: true, actions: [{text: 'Cancel', onClick: () => {}}]})
        expect(logger.pillState.spinner).toBe(true)
        expect(logger.pillState.actions.length).toBe(1)
        logger.showPill('loading')
        expect(logger.pillState.spinner).toBe(false)
        expect(logger.pillState.actions).toEqual([])
    })
})

describe('HomeStore', () => {
    it('open/close set the old flag semantics', () => {
        vi.useFakeTimers()
        homeStore.open()
        expect(homeStore.state.visible).toBe(true)
        expect(homeStore.state.isInPosition).toBe(false)
        homeStore.close()
        expect(homeStore.state.isInPosition).toBe(true)
        vi.advanceTimersByTime(151)
        expect(homeStore.state.visible).toBe(false)
    })
})

describe('LogsStore', () => {
    it('keeps each error toast as an entry, and sends no Error Report for it', async () => {
        const {setSinks} = await import('../src/lib/telemetry')
        const report = vi.fn(() => null)
        setSinks([], {report, snapshot: () => ({steps: [], state: null, screen: null})})
        logsStore.clearLogs()
        logger.error('Couldn\'t save "Song" to your account. It stays on this device.')
        logger.warn('Only a warning')
        expect(logsStore.logs.map(log => [log.source, log.message.split('\n')[0]])).toEqual([
            ['toast', 'Toast: places:not_taken_song'],
        ])
        expect(logsStore.logs[0].code).toBeUndefined()
        expect(report).not.toHaveBeenCalled()
        setSinks([])
    })

    it('folds the same error object into one entry', () => {
        logsStore.clearLogs()
        const err = new Error('x')
        logsStore.capture(err)
        logsStore.capture(err, {source: 'console'})
        expect(logsStore.logs.map(log => log.count)).toEqual([2])
    })
})

describe('async prompts', () => {
    it('asyncConfirm resolves via answer and cancels prior prompt', async () => {
        const {asyncConfirm, asyncPromptStore} = await import('../src/lib/stores/AsyncPromptStore.svelte')
        const first = asyncConfirm('first?')
        const second = asyncConfirm('second?')
        expect(await first).toBe(null)          // superseded
        asyncPromptStore.answerConfirm(true)
        expect(await second).toBe(true)
    })
    it('asyncSelect resolves via answer and cancels prior select', async () => {
        const {asyncSelect, asyncPromptStore} = await import('../src/lib/stores/AsyncPromptStore.svelte')
        const first = asyncSelect('first?', [{value: 'wav', text: 'WAV'}])
        const second = asyncSelect('second?', [
            {value: 'wav', text: 'WAV'},
            {value: 'mp3', text: 'MP3', description: 'smaller', disabled: true},
        ])
        expect(await first).toBe(null)          // superseded
        expect(asyncPromptStore.selectState.question).toBe('second?')
        expect(asyncPromptStore.selectState.options).toHaveLength(2)
        asyncPromptStore.answerSelect('mp3')
        expect(await second).toBe('mp3')
    })
    it('asyncSelect answers null for anything that is not one of its own options', async () => {
        //the store's own narrowing: an answer is looked up among the options that call supplied,
        //so a value from nowhere is a cancel rather than a value handed back untyped
        const {asyncSelect, asyncPromptStore} = await import('../src/lib/stores/AsyncPromptStore.svelte')
        const pending = asyncSelect('pick?', [{value: 'wav', text: 'WAV'}])
        asyncPromptStore.answerSelect('flac')
        expect(await pending).toBe(null)
    })
    it('resolves an object-valued option that the dialog read back out of the store', async () => {
        //$state deep-proxies what it holds, so the option the dialog clicks is NOT the caller's
        //own object - a lookup against the captured array would miss it and answer a cancel
        const {asyncSelect, asyncPromptStore} = await import('../src/lib/stores/AsyncPromptStore.svelte')
        const wav = {extension: 'wav'}
        const pending = asyncSelect('pick?', [{value: wav, text: 'WAV'}])
        asyncPromptStore.answerSelect(asyncPromptStore.selectState.options[0].value)
        expect(await pending).toBe(wav)
    })
    it('clearAll cancels a pending select alongside the other two', async () => {
        const {asyncConfirm, asyncPrompt, asyncSelect, asyncPromptStore} = await import('../src/lib/stores/AsyncPromptStore.svelte')
        const confirm = asyncConfirm('confirm?')
        const prompt = asyncPrompt('prompt?')
        const select = asyncSelect('select?', [{value: 'wav', text: 'WAV'}])
        asyncPromptStore.clearAll()
        expect(await confirm).toBe(null)
        expect(await prompt).toBe(null)
        expect(await select).toBe(null)
    })
})
