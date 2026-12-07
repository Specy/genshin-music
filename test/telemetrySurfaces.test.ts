// Surfaces and tabs ($lib/telemetry/surfaces.ts, ADR-0022): every opening of what closes on Back is
// counted, entry or not, with how long it stayed open and how it closed; tabs are counted as chosen.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {flushSync} from 'svelte'

vi.mock('$app/state', async () => ({page: (await import('./closesOnBackPage.svelte')).testPage}))

/** The history of the page drawn, as SvelteKit's shallow goto and the browser's Back move it. */
const history = vi.hoisted(() => ({entries: [] as App.PageState[], at: 0}))
vi.mock('$app/navigation', () => ({
    goto: vi.fn(async (_to: string, options: {shallow?: boolean; state?: App.PageState} = {}) => {
        const {testPage} = await import('./closesOnBackPage.svelte')
        history.entries.splice(history.at + 1)
        history.entries.push(options.state ?? {})
        history.at += 1
        testPage.state = options.state ?? {}
    }),
}))

import {openable} from './closesOnBackHarness.svelte'
import {testPage} from './closesOnBackPage.svelte'
import {setSinks, type TelemetryEvent} from '$lib/telemetry'
import {
    CLOSE_CODES,
    OTHER_SURFACE,
    pageChanging,
    resetSurfaces,
    SurfaceWatch,
    tabChosen,
    tabWord,
} from '$lib/telemetry/surfaces'

function travel(delta: number) {
    setTimeout(() => {
        history.at += delta
        testPage.state = history.entries[history.at]
        flushSync()
        window.dispatchEvent(new PopStateEvent('popstate'))
    }, 0)
}

async function pressBack() {
    travel(-1)
    await new Promise(resolve => setTimeout(resolve, 5))
    flushSync()
}

function activation(isActive: boolean) {
    Object.defineProperty(navigator, 'userActivation', {value: {isActive}, configurable: true})
}

const moment = () => new Promise(resolve => setTimeout(resolve, 5))

let sent: TelemetryEvent[] = []
const surfaceEvents = () => sent.filter(event => event.name.startsWith('surface.'))

beforeEach(() => {
    history.entries = [{}]
    history.at = 0
    testPage.state = {}
    activation(true)
    vi.spyOn(window.history, 'go').mockImplementation(travel)
    sent = []
    setSinks([{send: event => sent.push(event)}])
    resetSurfaces()
})

afterEach(async () => {
    vi.useRealTimers()
    // A closing counted a moment later lands in this test, not the next one.
    await moment()
    setSinks([])
    vi.restoreAllMocks()
})

describe('a surface watch', () => {
    function watch(name = 'player.song-menu') {
        let now = 1000
        const events: TelemetryEvent[] = []
        const one = new SurfaceWatch(
            name as `${string}.${string}`,
            (eventName, extra) => events.push({...extra, name: eventName}),
            () => now
        )
        return {
            one,
            events,
            later(ms: number) {
                now += ms
            },
        }
    }

    it('counts an opening, and its closing with the ms it was open and how', () => {
        const {one, events, later} = watch()
        one.opened()
        later(1234)
        one.closing('escape')
        one.closed()
        expect(events).toEqual([
            {name: 'surface.open', detail: 'player.song-menu'},
            {name: 'surface.close', detail: 'player.song-menu', value: 1234, value2: CLOSE_CODES.escape},
        ])
    })

    it('counts one opening however often it is said to open, and no closing of what is not open', () => {
        const {one, events} = watch()
        one.closed()
        one.opened()
        one.opened()
        one.closing('backdrop')
        one.closed()
        one.closed()
        expect(events.map(event => event.name)).toEqual(['surface.open', 'surface.close'])
        expect(events[1].value2).toBe(CLOSE_CODES.backdrop)
    })

    it('calls a close nothing was said of a button, a moment later', async () => {
        vi.useFakeTimers()
        const {one, events} = watch()
        one.opened()
        one.closed()
        expect(events).toHaveLength(1)
        vi.runAllTimers()
        expect(events[1]).toMatchObject({name: 'surface.close', value2: CLOSE_CODES.button})
    })

    it('calls a close replaced when another surface opens by the same press, before or after it', async () => {
        vi.useFakeTimers()
        const menu = watch('player.song-menu')
        const dialog = watch('app.confirm')
        menu.one.opened()
        menu.one.closed()
        dialog.one.opened()
        vi.runAllTimers()
        expect(menu.events[1]).toMatchObject({name: 'surface.close', value2: CLOSE_CODES.replaced})

        const other = watch('library.filters')
        const after = watch('app.select')
        other.one.opened()
        after.one.opened()
        other.one.closed()
        expect(other.events[1]).toMatchObject({value2: CLOSE_CODES.replaced})
    })

    it('forgets a way of closing said long before the close', async () => {
        vi.useFakeTimers()
        const {one, events, later} = watch()
        one.opened()
        one.closing('escape')
        later(5000)
        one.closed()
        vi.runAllTimers()
        expect(events[1]).toMatchObject({value2: CLOSE_CODES.button})
    })

    it('calls what closes while another page is gone to closed with its page', () => {
        const {one, events} = watch()
        one.opened()
        pageChanging(true)
        one.closed()
        pageChanging(false)
        expect(events[1]).toMatchObject({value2: CLOSE_CODES.page})
    })

    it('counts a name the Collector would refuse as other', () => {
        const {one, events} = watch('Not A Word.x')
        one.opened()
        expect(events[0].detail).toBe(OTHER_SURFACE)
    })
})

describe('closesOnBack counts what opens over the page', () => {
    it('counts an opening and its closing by Back', async () => {
        const dialog = openable({surface: 'composer.layer-settings'})
        dialog.set(true)
        await vi.waitFor(() => expect(history.at).toBe(1))
        expect(surfaceEvents()).toEqual([{name: 'surface.open', detail: 'composer.layer-settings'}])
        await pressBack()
        expect(dialog.open).toBe(false)
        const close = surfaceEvents()[1]
        expect(close).toMatchObject({name: 'surface.close', detail: 'composer.layer-settings', value2: CLOSE_CODES.back})
        expect(close.value).toBeGreaterThanOrEqual(0)
        dialog.destroy()
    })

    it('counts an opening that gets no entry, and its closing by a button', async () => {
        activation(false)
        const dialog = openable({surface: 'player.frame-menu'})
        dialog.set(true)
        dialog.set(false)
        await moment()
        expect(history.at).toBe(0)
        expect(surfaceEvents()).toEqual([
            {name: 'surface.open', detail: 'player.frame-menu'},
            expect.objectContaining({name: 'surface.close', detail: 'player.frame-menu', value2: CLOSE_CODES.button}),
        ])
        dialog.destroy()
    })

    it('counts how the caller says it closed', async () => {
        const dialog = openable({surface: 'library.filters'})
        dialog.set(true)
        dialog.closing('escape')
        dialog.set(false)
        await moment()
        expect(surfaceEvents()[1]).toMatchObject({name: 'surface.close', value2: CLOSE_CODES.escape})
        dialog.destroy()
    })

    it('counts a close by the Escape key as Escape', async () => {
        const dialog = openable({surface: 'composer.duration'})
        dialog.set(true)
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', cancelable: true}))
        flushSync()
        await moment()
        expect(dialog.open).toBe(false)
        expect(surfaceEvents()[1]).toMatchObject({name: 'surface.close', value2: CLOSE_CODES.escape})
        dialog.destroy()
    })

    it('counts the closing of what closes with its component', async () => {
        const popover = openable({surface: 'composer.duration'})
        popover.set(true)
        popover.destroy()
        await moment()
        expect(surfaceEvents().map(event => event.name)).toEqual(['surface.open', 'surface.close'])
    })

    it('counts no opening of a menu that starts open with its page, and one once it is opened again', async () => {
        const menu = openable({open: true, openWithPage: true, surface: 'vsrg-player.menu'})
        flushSync()
        menu.set(false)
        await moment()
        expect(surfaceEvents()).toEqual([])
        menu.set(true)
        expect(surfaceEvents()).toEqual([{name: 'surface.open', detail: 'vsrg-player.menu'}])
        menu.destroy()
    })

    it('counts what is shown when that is wider than what Back closes, with no entry', async () => {
        // A dialog that cannot be closed: never open for Back, but shown while it lives.
        const dialog = openable({surface: 'sync.move-songs', shown: () => true})
        flushSync()
        await moment()
        expect(history.at).toBe(0)
        expect(surfaceEvents()).toEqual([{name: 'surface.open', detail: 'sync.move-songs'}])
        dialog.destroy()
        await moment()
        expect(surfaceEvents().map(event => event.name)).toEqual(['surface.open', 'surface.close'])
    })
})

describe('tabs', () => {
    it('makes a tab name a word', () => {
        expect(tabWord('Songs')).toBe('songs')
        expect(tabWord('No selection')).toBe('no-selection')
        expect(tabWord('???')).toBeNull()
    })

    it('counts a tab chosen with what it is in', () => {
        const events: TelemetryEvent[] = []
        tabChosen('player.menu', 'Songs', (name, extra) => events.push({...extra, name}))
        tabChosen('library', 'all-best', (name, extra) => events.push({...extra, name}))
        expect(events).toEqual([
            {name: 'surface.tab', detail: 'player.menu.songs'},
            {name: 'surface.tab', detail: 'library.all-best'},
        ])
    })
})
