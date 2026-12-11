import {flushSync} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import {ListenStore, showsMiniPlayer, type ListenRequest} from '../src/lib/stores/ListenStore.svelte'
import type {ListenAudio} from '../src/lib/music/listen/playback'
import {playerStore} from '../src/lib/stores/PlayerStore.svelte'
import {logger} from '../src/lib/stores/LoggerStore.svelte'
import {music} from '../src/lib/music/switch.svelte'
import {musicAppStandIn} from '../src/lib/music/standIn'
import {i18n} from '../src/lib/i18n/i18n'
import {INSTRUMENTS, RecordedNote, RecordedSong} from './imports'

// What is being listened to (src/lib/stores/ListenStore.svelte.ts) and the rule of one at a time,
// with the audio stood in for: a clock the test moves, the transport's wakes fired by hand, and the
// store's own timers queued and run when a test says.

function songOf(muted = false) {
    const song = new RecordedSong('Listen test', [], [INSTRUMENTS[0]])
    song.pitch = 'C'
    song.instruments[0].muted = muted
    song.notes = [0, 500, 1000, 3000].map((time, index) => new RecordedNote(60 + index, time, 0, 0))
    return song
}

/** A promise the test settles. */
function later<T>() {
    let settle: (value: T) => void = () => {}
    let fail: (reason: unknown) => void = () => {}
    const promise = new Promise<T>((resolve, reject) => {
        settle = resolve
        fail = reject
    })
    return {promise, settle, fail}
}

function harness() {
    const clock = {t: 0}
    const counts = {loads: 0, sounds: 0, silenced: 0, released: 0, starts: 0}
    let teardown: (() => void) | null = null
    /** What each load was told about whether it is still wanted, in order. */
    const wanted: (() => boolean)[] = []
    /** Loads the test holds back, and how each start of the audio answers. */
    const held = {loads: [] as ((loaded: boolean) => void)[], holdLoads: false}
    let starting: () => Promise<void> = async () => {}
    const audio: ListenAudio = {
        now: () => clock.t,
        start: () => { counts.starts++; return starting() },
        load: (_tracks, isWanted) => {
            counts.loads++
            wanted.push(isWanted)
            if (!held.holdLoads) return Promise.resolve(true)
            return new Promise<boolean>(resolve => held.loads.push(resolve))
        },
        lengthS: event => (event.durationMs ?? 0) / 1000,
        sound: () => { counts.sounds++ },
        silence: () => { counts.silenced++ },
        retract: () => {},
        release: () => { counts.released++ },
        onTeardown: handler => {
            teardown = handler
            return () => { teardown = null }
        },
    }
    let nextId = 1
    const wakes = new Map<number, {handler: () => void, target: number}>()
    const timer = {
        setTimeout(handler: () => void, ms: number) {
            const id = nextId++
            wakes.set(id, {handler, target: clock.t + ms / 1000})
            return id
        },
        clearTimeout(id: number) {
            wakes.delete(id)
        },
    }
    const ticks = new Set<() => void>()
    const queued: {handler: () => void, ms: number}[] = []
    let elapsed = 0
    const store = new ListenStore({
        audio: () => audio,
        timer,
        every(handler) {
            ticks.add(handler)
            return () => ticks.delete(handler)
        },
        after(handler, ms) {
            const entry = {handler, ms: elapsed + ms}
            queued.push(entry)
            return () => {
                const at = queued.indexOf(entry)
                if (at !== -1) queued.splice(at, 1)
            }
        },
    })
    return {
        store, clock, counts, audio, wanted, held,
        /** Makes every later start of the audio answer as `answer` does. */
        startWith(answer: () => Promise<void>) { starting = answer },
        teardown: () => teardown?.(),
        ticking: () => ticks.size > 0,
        /** Moves the audio clock, waking the transport on the way and moving the shown position. */
        advanceTo(t: number) {
            for (;;) {
                const due = [...wakes.entries()]
                    .filter(([, wake]) => wake.target <= t + 1e-9)
                    .sort((a, b) => a[1].target - b[1].target)[0]
                if (due === undefined) break
                wakes.delete(due[0])
                clock.t = Math.max(clock.t, due[1].target)
                due[1].handler()
            }
            clock.t = t
            for (const tick of ticks) tick()
        },
        /** Lets `ms` pass on the store's own timers, running what comes due, in order. */
        runAfter(ms: number) {
            elapsed += ms
            const due = queued.filter(entry => entry.ms <= elapsed).sort((a, b) => a.ms - b.ms)
            queued.splice(0, queued.length, ...queued.filter(entry => entry.ms > elapsed))
            for (const entry of due) entry.handler()
        },
        /** How long each timer still waiting has left. */
        waiting: () => queued.map(entry => entry.ms - elapsed),
    }
}

function requestOf(key: string, song: () => Promise<unknown> = async () => songOf().serialize()): ListenRequest {
    return {key, name: 'Song ' + key, author: 'Ana', song}
}

/** Lets the store's awaits go on to where they wait next. */
const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
}
/** A navigation to the page of route `to`, which the test says when it has arrived. */
function leavingTo(to: string | null) {
    const arrival = later<void>()
    return {leaving: {to, arrived: arrival.promise}, arrive: async () => { arrival.settle(); await settle() }, fail: async () => { arrival.fail(new Error('cancelled')); await settle() }}
}

const text = (key: string) => i18n.t(key)
const toasts = () => logger.toasts.map(toast => (toast.text ?? toast.heading))

let h: ReturnType<typeof harness>

beforeEach(() => {
    music.service = musicAppStandIn({clock: Date, game: 'genshin'}).service
    playerStore.resetSong()
    logger.clearToasts()
    logger.hidePill()
    h = harness()
})

afterEach(() => {
    h.store.stop()
    music.service = null
    playerStore.resetSong()
})

describe('listening to a song', () => {
    it('loads the song and its instruments, saying so in the pill, then plays it', async () => {
        const file = later<unknown>()
        const listening = h.store.listen(requestOf('a', () => file.promise))
        expect(h.store.current).toMatchObject({key: 'a', name: 'Song a', author: 'Ana', phase: 'loading', durationS: 0})
        expect(logger.pillState).toMatchObject({visible: true, spinner: true, text: text('logs:loading_instruments')})
        // Started at the press, which is what lets a browser play.
        expect(h.counts.starts).toBe(1)
        file.settle(songOf().serialize())
        await listening
        expect(h.counts.loads).toBe(1)
        expect(h.store.current).toMatchObject({phase: 'playing', positionS: 0, durationS: 3})
        expect(logger.pillState.visible).toBe(false)
        h.advanceTo(1.1)
        expect(h.store.current?.positionS).toBeCloseTo(1)
    })

    it("pauses and resumes from the same song's button, where it was", async () => {
        await h.store.listen(requestOf('a'))
        h.advanceTo(0.6)
        h.store.toggle(requestOf('a'))
        expect(h.store.current).toMatchObject({phase: 'paused'})
        expect(h.store.current?.positionS).toBeCloseTo(0.5)
        expect(h.counts.silenced).toBe(1)
        expect(h.ticking()).toBe(false)
        h.advanceTo(5)
        h.store.toggle(requestOf('a'))
        await settle()
        expect(h.store.current?.phase).toBe('playing')
        expect(h.store.current?.positionS).toBeCloseTo(0.5)
        // A press while it loads does nothing more.
        const file = later<unknown>()
        void h.store.listen(requestOf('b', () => file.promise))
        h.store.toggle(requestOf('b'))
        expect(h.store.current).toMatchObject({key: 'b', phase: 'loading'})
    })

    it('moves to where the bar is let go', async () => {
        await h.store.listen(requestOf('a'))
        h.store.seek(2)
        expect(h.store.current).toMatchObject({phase: 'playing', positionS: 2})
        h.store.pause()
        h.store.seek(1)
        expect(h.store.current).toMatchObject({phase: 'paused', positionS: 1})
    })

    it('waits at its end, paused, once it ends, and plays from its start again', async () => {
        await h.store.listen(requestOf('a'))
        h.advanceTo(10)
        expect(h.store.current).toMatchObject({phase: 'paused', positionS: 3, durationS: 3})
        expect(h.ticking()).toBe(false)
        await h.store.resume()
        expect(h.store.current).toMatchObject({phase: 'playing', positionS: 0})
    })

    it('plays as the shape of its request says, and as the page reshapes it while it goes on', async () => {
        const shape = {speed: 0.5, fromS: 0.5, toS: 3, loop: false}
        await h.store.listen({...requestOf('a'), shape: () => shape})
        expect(h.store.current).toMatchObject({phase: 'playing', positionS: 0.5})
        expect(h.store.speedNow()).toBe(0.5)
        h.advanceTo(1.1)
        expect(h.store.current?.positionS).toBeCloseTo(1)
        // Another song's shape changes nothing here.
        h.store.reshape('b', {...shape, speed: 2})
        expect(h.store.speedNow()).toBe(0.5)
        h.store.reshape('a', {...shape, speed: 1})
        expect(h.store.speedNow()).toBe(1)
        expect(h.store.current?.positionS).toBeCloseTo(1)
        // The section's end: it waits there, and plays from the section's start again.
        h.advanceTo(10)
        expect(h.store.current).toMatchObject({phase: 'paused', positionS: 3})
        await h.store.resume()
        expect(h.store.current).toMatchObject({phase: 'playing', positionS: 0.5})
    })

    it('goes to a point of a song, starting its listen there or moving the one going on', async () => {
        const request = requestOf('a')
        h.store.goTo(request, 1)
        await settle()
        expect(h.store.current).toMatchObject({key: 'a', phase: 'playing', positionS: 1})
        h.store.pause()
        h.store.goTo(request, 0.5)
        await settle()
        expect(h.store.current).toMatchObject({phase: 'playing', positionS: 0.5})
        h.store.restart(request)
        expect(h.store.current).toMatchObject({phase: 'playing', positionS: 0})
    })

    it('stops when closed, and lets its instruments go', async () => {
        await h.store.listen(requestOf('a'))
        h.store.stop()
        expect(h.store.current).toBeNull()
        expect(h.counts.released).toBe(1)
        expect(h.ticking()).toBe(false)
    })

    it('pauses when the audio clock is replaced under it', async () => {
        await h.store.listen(requestOf('a'))
        h.teardown()
        expect(h.store.current?.phase).toBe('paused')
    })

    it('says so, and stops, when the song cannot be played', async () => {
        await h.store.listen(requestOf('a', async () => ({name: 'not a song'})))
        expect(h.store.current).toBeNull()
        expect(text('listen:cannot_play')).toBe('Couldn\'t play this song.')
        expect(toasts()).toContain(text('listen:cannot_play'))
        expect(logger.pillState.visible).toBe(false)

        await h.store.listen(requestOf('b', async () => { throw new Error('offline') }))
        expect(h.store.current).toBeNull()
        // The same news while it shows is one card, counted.
        expect(logger.toasts.filter(toast => (toast.text ?? toast.heading) === text('listen:cannot_play')).map(toast => toast.count)).toEqual([2])

        await h.store.listen(requestOf('c', async () => songOf(true).serialize()))
        expect(h.store.current).toBeNull()
        expect(toasts()).toContain(text('listen:nothing_to_play'))
    })

    it('goes on with what loaded when an instrument did not, as the Player does', async () => {
        h.audio.load = async () => false
        await h.store.listen(requestOf('a'))
        expect(h.store.current?.phase).toBe('playing')
        expect(toasts()).toContain(text('toast:instrument_not_loaded'))
    })
})

describe('one song at a time', () => {
    it('a listen stops the one before it, keeping the instruments the next one shares', async () => {
        await h.store.listen(requestOf('a'))
        await h.store.listen(requestOf('b'))
        expect(h.store.current).toMatchObject({key: 'b', phase: 'playing'})
        expect(h.counts.silenced).toBe(1)
        expect(h.counts.released).toBe(0)
        expect(h.counts.loads).toBe(2)
    })

    it('a listen still loading gives way to a later one', async () => {
        const first = later<unknown>()
        const a = h.store.listen(requestOf('a', () => first.promise))
        const b = h.store.listen(requestOf('b'))
        first.settle(songOf().serialize())
        await Promise.all([a, b])
        expect(h.store.current).toMatchObject({key: 'b', phase: 'playing'})
        expect(h.counts.loads).toBe(1)
        expect(logger.pillState.visible).toBe(false)
    })

    it("pauses the Player's song when a listen starts, as the Player's own pause button does", async () => {
        playerStore.play(songOf(), 0)
        expect(playerStore.paused).toBe(false)
        await h.store.listen(requestOf('a'))
        expect(playerStore.paused).toBe(true)
        flushSync()
        expect(h.store.current?.phase).toBe('playing')
    })

    it('stops when the Player starts a song, or goes on with its own', async () => {
        await h.store.listen(requestOf('a'))
        flushSync()
        playerStore.play(songOf(), 0)
        flushSync()
        expect(h.store.current).toBeNull()
        expect(h.counts.released).toBe(1)

        playerStore.setPaused(true)
        await h.store.listen(requestOf('b'))
        flushSync()
        playerStore.setPaused(false)
        flushSync()
        expect(h.store.current).toBeNull()

        playerStore.resetSong()
        await h.store.listen(requestOf('c'))
        playerStore.approaching(songOf(), 0, 4)
        flushSync()
        expect(h.store.current).toBeNull()
    })

    it('goes on while the Player only practises, which plays nothing by itself', async () => {
        await h.store.listen(requestOf('a'))
        flushSync()
        playerStore.practice(songOf(), 0, 4)
        flushSync()
        expect(h.store.current?.phase).toBe('playing')
    })

    it('stops when the switch turns off, and nothing is listened to while it is off', async () => {
        await h.store.listen(requestOf('a'))
        flushSync()
        music.service = null
        flushSync()
        expect(h.store.current).toBeNull()
        await h.store.listen(requestOf('b'))
        expect(h.store.current).toBeNull()
        expect(h.counts.loads).toBe(1)
    })
})

describe('leaving the page', () => {
    it('stops the listen, unless a mini player shows it', async () => {
        const releaseButton = h.store.holdButton('a')
        await h.store.listen(requestOf('a'))
        h.store.leavePage(leavingTo('/[library=library]').leaving)
        expect(h.store.current).toBeNull()
        expect(h.counts.released).toBe(1)
        releaseButton()
    })

    it('carries it to the next page in a mini player, while that page has one', async () => {
        const releaseMini = h.store.holdMini()
        const releaseButton = h.store.holdButton('a')
        await h.store.listen(requestOf('a'))
        const next = leavingTo('/[library=library]/song')
        h.store.leavePage(next.leaving)
        releaseButton()
        releaseMini()
        h.runAfter(0)
        expect(h.store.current?.phase).toBe('playing')
        await next.arrive()
        // The next page's mini player, loaded once that page shows.
        const releaseNext = h.store.holdMini()
        h.runAfter(1500)
        expect(h.store.current?.phase).toBe('playing')
        releaseNext()
    })

    it('stops it when the next page shows no mini player in its time, counted from when it shows', async () => {
        const releaseMini = h.store.holdMini()
        await h.store.listen(requestOf('a'))
        const next = leavingTo('/[library=library]')
        h.store.leavePage(next.leaving)
        releaseMini()
        h.runAfter(0)
        // A slow page: the time does not run while the navigation is still under way.
        h.runAfter(5000)
        expect(h.store.current?.phase).toBe('playing')
        expect(h.waiting()).toEqual([])
        await next.arrive()
        expect(h.waiting()).toEqual([1500])
        h.runAfter(1499)
        expect(h.store.current?.phase).toBe('playing')
        h.runAfter(1)
        expect(h.store.current).toBeNull()
    })

    it('each hand-over waits on its own: the first page\'s wait does not end the second', async () => {
        const first = h.store.holdMini()
        await h.store.listen(requestOf('a'))
        const toSecond = leavingTo('/[library=library]/song')
        h.store.leavePage(toSecond.leaving)
        first()
        h.runAfter(0)
        await toSecond.arrive()
        // The second page's mini player comes, and the person goes on to a third page at once.
        h.runAfter(700)
        const second = h.store.holdMini()
        h.runAfter(100)
        const toThird = leavingTo('/[library=library]/author')
        h.store.leavePage(toThird.leaving)
        second()
        h.runAfter(0)
        // Where the first hand-over's wait would have ended.
        h.runAfter(800)
        expect(h.store.current?.phase).toBe('playing')
        await toThird.arrive()
        const third = h.store.holdMini()
        h.runAfter(5000)
        expect(h.store.current?.phase).toBe('playing')
        third()
    })

    it('goes on where it was when the navigation does not happen', async () => {
        h.store.holdMini()
        await h.store.listen(requestOf('a'))
        const next = leavingTo('/[library=library]/song')
        h.store.leavePage(next.leaving)
        await next.fail()
        h.runAfter(5000)
        expect(h.store.current?.phase).toBe('playing')
    })

    it('stops at once, as the navigation begins, on the way to a page that plays', async () => {
        h.store.holdMini()
        for (const page of ['/player', '/composer', '/vsrg-composer', '/vsrg-player', '/zen-keyboard', '/', null]) {
            await h.store.listen(requestOf('a'))
            h.store.leavePage(leavingTo(page).leaving)
            expect(h.store.current, String(page)).toBeNull()
        }
        // The pages that show a mini player, and those under them.
        await h.store.listen(requestOf('a'))
        for (const page of ['/[library=library]', '/[library=library]/song', '/[account=account]']) {
            h.store.leavePage(leavingTo(page).leaving)
            expect(h.store.current?.phase, page).toBe('playing')
        }
        expect(showsMiniPlayer('/library-of-mine')).toBe(false)
        expect(showsMiniPlayer('/[library=library]-of-mine')).toBe(false)
    })

    it('stops it once nothing shows it: the buttons of a closed dialog', async () => {
        const one = h.store.holdButton('a')
        const two = h.store.holdButton('a')
        await h.store.listen(requestOf('a'))
        one()
        h.runAfter(0)
        expect(h.store.current?.phase).toBe('playing')
        two()
        h.runAfter(0)
        expect(h.store.current).toBeNull()
    })

    it('a mini player on the page keeps it when its buttons go, as a list changes', async () => {
        const mini = h.store.holdMini()
        const button = h.store.holdButton('a')
        await h.store.listen(requestOf('a'))
        button()
        h.runAfter(0)
        expect(h.store.current?.phase).toBe('playing')
        mini()
        h.runAfter(0)
        expect(h.store.current).toBeNull()
    })
})

describe('a load that is no longer wanted', () => {
    it('is told so while the instruments load, when a later listen comes, and the later one plays', async () => {
        h.held.holdLoads = true
        const a = h.store.listen(requestOf('a'))
        await settle()
        expect(h.wanted).toHaveLength(1)
        expect(h.wanted[0]()).toBe(true)
        h.held.holdLoads = false
        await h.store.listen(requestOf('b'))
        expect(h.wanted[0]()).toBe(false)
        expect(h.wanted[1]()).toBe(true)
        h.held.loads[0](true)
        await a
        expect(h.store.current).toMatchObject({key: 'b', phase: 'playing'})
        expect(h.counts.sounds).toBeGreaterThan(0)
    })

    it('is told so when the listen is stopped while the instruments load, and nothing plays', async () => {
        h.held.holdLoads = true
        const a = h.store.listen(requestOf('a'))
        await settle()
        h.store.stop()
        expect(h.wanted[0]()).toBe(false)
        h.held.loads[0](true)
        await a
        expect(h.store.current).toBeNull()
        expect(h.counts.sounds).toBe(0)
        expect(h.ticking()).toBe(false)
    })
})

describe('the audio starting', () => {
    it('resumes once the audio runs, read off its clock from then', async () => {
        await h.store.listen(requestOf('a'))
        h.advanceTo(0.6)
        h.store.pause()
        const audio = later<void>()
        h.startWith(() => audio.promise)
        const resuming = h.store.resume()
        await settle()
        // Still paused while the audio comes back: the clock stands still until then.
        expect(h.store.current?.phase).toBe('paused')
        h.advanceTo(3)
        audio.settle()
        await resuming
        expect(h.store.current?.phase).toBe('playing')
        h.advanceTo(3.2)
        expect(h.store.current?.positionS).toBeCloseTo(0.6)
    })

    it('stays paused when the audio is refused', async () => {
        await h.store.listen(requestOf('a'))
        h.store.pause()
        h.startWith(async () => { throw new Error('not allowed') })
        await h.store.resume()
        expect(h.store.current?.phase).toBe('paused')
        expect(h.ticking()).toBe(false)
    })

    it('a resume that a later press overtook gives up', async () => {
        await h.store.listen(requestOf('a'))
        h.store.pause()
        const slow = later<void>()
        h.startWith(() => slow.promise)
        const first = h.store.resume()
        // A newer listen while the first resume waits for the audio.
        h.startWith(async () => {})
        await h.store.listen(requestOf('b'))
        slow.settle()
        await first
        expect(h.store.current).toMatchObject({key: 'b', phase: 'playing'})
        // And a stop.
        h.store.pause()
        const slower = later<void>()
        h.startWith(() => slower.promise)
        const second = h.store.resume()
        h.store.stop()
        slower.settle()
        await second
        expect(h.store.current).toBeNull()
    })

    it('a first listen whose audio is refused while the song is fetched waits, paused, at its start', async () => {
        const refusal = later<void>()
        h.startWith(() => refusal.promise)
        const file = later<unknown>()
        const listening = h.store.listen(requestOf('a', () => file.promise))
        const unheard: unknown[] = []
        const onUnhandled = (reason: unknown) => { unheard.push(reason) }
        process.on('unhandledRejection', onUnhandled)
        try {
            refusal.fail(new Error('not allowed'))
            await new Promise(resolve => setTimeout(resolve, 0))
            file.settle(songOf().serialize())
            await listening
            await new Promise(resolve => setTimeout(resolve, 0))
        } finally {
            process.off('unhandledRejection', onUnhandled)
        }
        expect(unheard).toEqual([])
        expect(h.store.current).toMatchObject({key: 'a', phase: 'paused', positionS: 0, durationS: 3})
        expect(logger.pillState.visible).toBe(false)
        // The next press is one the browser may let start it.
        h.startWith(async () => {})
        await h.store.resume()
        expect(h.store.current?.phase).toBe('playing')
    })
})

describe('closing the mini player', () => {
    it('answers the control the listen was started from, for the focus to go back to', async () => {
        const button = document.createElement('button')
        await h.store.listen(requestOf('a'), button)
        expect(h.store.close()).toBe(button)
        expect(h.store.current).toBeNull()
        await h.store.listen(requestOf('b'))
        expect(h.store.close()).toBeNull()
    })
})
