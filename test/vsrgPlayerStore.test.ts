import {readFileSync} from 'node:fs'
import {beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {vsrgPlayerStore} from '../src/lib/stores/VsrgPlayerStore.svelte'
import {VsrgSong} from '../src/lib/core/Songs/VsrgSong.svelte'
import {flushEffects, observeSignal} from './signals.svelte'

// vsrgPlayerStore is a module-level singleton (matches the old mobx store's own singleton export,
// same convention as playerControlsStore.test.ts) - reset the sub-state each test actually reads
// before every test so execution order never matters.
beforeEach(() => {
    vsrgPlayerStore.resetScore()
    vsrgPlayerStore.setLayout([])
    vsrgPlayerStore.stopSong()
})

describe('incrementScore (combo/score math)', () => {
    it('accumulates combo and uses the baseScoreMap product on a run of the same hit type', () => {
        // resetScore() baseline: combo 0, score 0
        vsrgPlayerStore.incrementScore('amazing') // combo 0->1, score += 300*1
        expect(vsrgPlayerStore.score.amazing).toBe(1)
        expect(vsrgPlayerStore.score.combo).toBe(1)
        expect(vsrgPlayerStore.score.score).toBe(300)

        vsrgPlayerStore.incrementScore('amazing') // combo 1->2, score += 300*2
        expect(vsrgPlayerStore.score.amazing).toBe(2)
        expect(vsrgPlayerStore.score.combo).toBe(2)
        expect(vsrgPlayerStore.score.score).toBe(900)
    })

    it('scores every hit type by its exact baseScoreMap product (300/200/100/50/25/0)', () => {
        vsrgPlayerStore.incrementScore('perfect') // combo 0->1, +200*1 = 200
        expect(vsrgPlayerStore.score.score).toBe(200)
        vsrgPlayerStore.incrementScore('great')   // combo 1->2, +100*2 = 200 -> 400
        expect(vsrgPlayerStore.score.score).toBe(400)
        vsrgPlayerStore.incrementScore('good')    // combo 2->3, +50*3 = 150 -> 550
        expect(vsrgPlayerStore.score.score).toBe(550)
        vsrgPlayerStore.incrementScore('bad')     // combo 3->4, +25*4 = 100 -> 650
        expect(vsrgPlayerStore.score.score).toBe(650)
        expect(vsrgPlayerStore.score).toMatchObject({perfect: 1, great: 1, good: 1, bad: 1})
    })

    it('resets combo to 0 on a miss and awards zero points regardless of the pre-miss combo', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('amazing')
        expect(vsrgPlayerStore.score.combo).toBe(2)
        expect(vsrgPlayerStore.score.score).toBe(900)

        vsrgPlayerStore.incrementScore('miss') // combo forced to 0, getScore('miss')=0 -> +0
        expect(vsrgPlayerStore.score.combo).toBe(0)
        expect(vsrgPlayerStore.score.miss).toBe(1)
        expect(vsrgPlayerStore.score.score).toBe(900)

        vsrgPlayerStore.incrementScore('amazing') // combo restarts at 1 after the miss
        expect(vsrgPlayerStore.score.combo).toBe(1)
        expect(vsrgPlayerStore.score.score).toBe(1200)
    })

    it('records lastScore with the post-increment type and combo', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('good')
        expect(vsrgPlayerStore.score.lastScore.type).toBe('good')
        expect(vsrgPlayerStore.score.lastScore.combo).toBe(2)
        expect(typeof vsrgPlayerStore.score.lastScore.timestamp).toBe('number')
    })
})

/**
 * The peak combo a run reached, which is what the end-of-song panel prints where it used to print
 * the live one. It is the only number on that panel that cannot be recomputed after the fact: the
 * grade and the accuracy are derived from the tallies on every read (vsrgGrade.ts), but a combo is a
 * property of the ORDER the judgments arrived in, and a tally is an unordered count.
 *
 * What silently breaks without these:
 * - the peak goes down with the live combo. Both are written from the same local in incrementScore,
 *   and that local is forced to 0 on a miss - so the panel would report the streak the run happened
 *   to end on rather than its best, and 0 for every run whose last note was dropped, which is
 *   exactly the reading this replaced.
 * - the peak leaks into the next run. resetScore's literal is the only reset path there is (both
 *   callers reach it: VsrgPlayerRenderer.onSongPick, which the panel's own Retry button ends at, and
 *   the route's teardown), and a field left out of it is carried over by the Object.assign in
 *   silence, so a fresh chart would open showing the previous one's best.
 */
describe('maxCombo (the peak a run reached)', () => {
    it('keeps the peak across the miss that zeroes the live combo', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('amazing')
        expect(vsrgPlayerStore.score.maxCombo).toBe(2)

        vsrgPlayerStore.incrementScore('miss')
        expect(vsrgPlayerStore.score.combo).toBe(0)
        expect(vsrgPlayerStore.score.maxCombo).toBe(2)
    })

    it('is never pulled down by a shorter streak that follows', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('miss')
        vsrgPlayerStore.incrementScore('good') // a new streak, one long
        expect(vsrgPlayerStore.score.combo).toBe(1)
        expect(vsrgPlayerStore.score.maxCombo).toBe(3)
    })

    it('rises again once the new streak passes the old peak', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('miss')
        vsrgPlayerStore.incrementScore('great')
        vsrgPlayerStore.incrementScore('great')
        expect(vsrgPlayerStore.score.maxCombo).toBe(2)
    })

    it('equals the final combo on a run with no misses', () => {
        //`bad` is a judgment, not a break - only `miss` cuts the combo, so a run without one holds a
        //single streak from its first note to its last and the two numbers have to agree
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('bad')
        vsrgPlayerStore.incrementScore('perfect')
        expect(vsrgPlayerStore.score.combo).toBe(3)
        expect(vsrgPlayerStore.score.maxCombo).toBe(3)
    })

    it('is back to 0 for a new run - the path Retry takes', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.showScore()

        vsrgPlayerStore.resetScore()
        expect(vsrgPlayerStore.score.maxCombo).toBe(0)

        //and the fresh run counts from there rather than resuming the old peak
        vsrgPlayerStore.incrementScore('good')
        expect(vsrgPlayerStore.score.maxCombo).toBe(1)
    })
})

describe('resetScore (full-shape reset)', () => {
    it('resets every field back to its zero/empty shape, including scoreVisible and lastScore', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('miss')
        vsrgPlayerStore.showScore()
        expect(vsrgPlayerStore.score.scoreVisible).toBe(true)

        vsrgPlayerStore.resetScore()

        expect(vsrgPlayerStore.score).toEqual({
            scoreVisible: false,
            combo: 0,
            maxCombo: 0,
            score: 0,
            amazing: 0,
            perfect: 0,
            great: 0,
            good: 0,
            bad: 0,
            miss: 0,
            lastScore: {timestamp: 0, type: '', combo: 0, timing: ''},
        })
        //the run's press errors go with it: a new run's results must not average the last one's
        expect(vsrgPlayerStore.timingSummary()).toBeNull()
    })
})

describe('early and late (incrementScore errorMs)', () => {
    it('says which way a judged press was off, but not of an Amazing, a miss or a hold tick', () => {
        vsrgPlayerStore.incrementScore('great', -60)
        expect(vsrgPlayerStore.score.lastScore.timing).toBe('early')
        vsrgPlayerStore.incrementScore('good', 90)
        expect(vsrgPlayerStore.score.lastScore.timing).toBe('late')
        vsrgPlayerStore.incrementScore('amazing', 12)
        expect(vsrgPlayerStore.score.lastScore.timing).toBe('')
        vsrgPlayerStore.incrementScore('miss')
        expect(vsrgPlayerStore.score.lastScore.timing).toBe('')
        //a hold's periodic Perfect carries no press, so no error
        vsrgPlayerStore.incrementScore('perfect')
        expect(vsrgPlayerStore.score.lastScore.timing).toBe('')
    })

    it('summarizes only the judged presses, by mean and median (positive is late)', () => {
        for (const error of [10, 20, 30, 400]) vsrgPlayerStore.incrementScore('great', error)
        vsrgPlayerStore.incrementScore('miss', 999)
        vsrgPlayerStore.incrementScore('perfect')
        const summary = vsrgPlayerStore.timingSummary()
        expect(summary?.count).toBe(4)
        expect(summary?.medianMs).toBe(25)
        expect(summary?.meanMs).toBe(115)
    })
})

/**
 * A judgment writes the score in place and publishes it with one counter (VsrgPlayerStore.score).
 * These pin that the arithmetic came through that unchanged, step by step over a run that has every
 * kind of judgment in it, and the cases at the edges: a press exactly on its moment that is not an
 * Amazing is called late, an error that is not a number is no press error at all, and a miss carries
 * none whatever it is handed.
 */
describe('a run of judgments, field by field', () => {
    it('adds what it always added, and records the latest judgment and the press errors', () => {
        const now = vi.spyOn(Date, 'now')
        const steps: [Parameters<typeof vsrgPlayerStore.incrementScore>, Record<string, unknown>][] = [
            [['amazing', 5], {combo: 1, maxCombo: 1, score: 300, amazing: 1, timing: ''}],
            [['perfect', -20], {combo: 2, maxCombo: 2, score: 700, perfect: 1, timing: 'early'}],
            [['great', 35], {combo: 3, maxCombo: 3, score: 1000, great: 1, timing: 'late'}],
            [['miss'], {combo: 0, maxCombo: 3, score: 1000, miss: 1, timing: ''}],
            [['miss'], {combo: 0, maxCombo: 3, score: 1000, miss: 2, timing: ''}],
            //a hold's periodic Perfect: no press, so no error and no Early/Late
            [['perfect'], {combo: 1, maxCombo: 3, score: 1200, perfect: 2, timing: ''}],
            [['good', 0], {combo: 2, maxCombo: 3, score: 1300, good: 1, timing: 'late'}],
            [['bad', -90], {combo: 3, maxCombo: 3, score: 1375, bad: 1, timing: 'early'}],
            [['amazing', Number.NaN], {combo: 4, maxCombo: 4, score: 2575, amazing: 2, timing: ''}],
            [['miss', 999], {combo: 0, maxCombo: 4, score: 2575, miss: 3, timing: ''}],
        ]
        const tally = {amazing: 0, perfect: 0, great: 0, good: 0, bad: 0, miss: 0}
        try {
            steps.forEach(([args, expected], i) => {
                now.mockReturnValue(1000 + i)
                vsrgPlayerStore.incrementScore(...args)
                const {timing, ...fields} = expected
                Object.assign(tally, fields)
                expect(vsrgPlayerStore.score, `after step ${i}`).toEqual({
                    scoreVisible: false,
                    combo: fields.combo,
                    maxCombo: fields.maxCombo,
                    score: fields.score,
                    ...tally,
                    lastScore: {timestamp: 1000 + i, type: args[0], combo: fields.combo, timing},
                })
            })
        } finally {
            now.mockRestore()
        }
        //five presses carried an error a number: -90, -20, 0, 5, 35
        expect(vsrgPlayerStore.timingSummary()).toEqual({count: 5, meanMs: -14, medianMs: 0})
    })

    it('answers a read made straight after a judgment with the new values, as miss() reads the combo', () => {
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('amazing')
        //VsrgPlayerRenderer.miss(): the combo the miss is about to break, read synchronously
        const broken = vsrgPlayerStore.score.combo
        vsrgPlayerStore.incrementScore('miss')
        expect(broken).toBe(2)
        expect(vsrgPlayerStore.score.combo).toBe(0)
        expect(vsrgPlayerStore.score.lastScore.combo).toBe(0)
    })
})

/**
 * WHAT A JUDGMENT COSTS. It lands 10 to 20 times a second in a dense stream, at the moments a run
 * must not hitch. The score used to be a deep `$state` object assigned a new literal with a new
 * `lastScore` (which the proxy wrapped in a Proxy of its own) on every judgment, and each of its
 * readers serialized the whole score to JSON to learn that it had changed, then copied it.
 *
 * In the manner of the steady frame test in test/vsrgPlayerRenderer.test.ts: with a reader of every
 * field alive, a stream of judgments and the flushes after them call none of the operations that
 * would make a snapshot or a copy, make no Proxy, and leave the score and its `lastScore` the very
 * objects they were. A heap measurement would not do instead, for the reason that test gives.
 */
describe('a judgment makes no snapshot and no copy of the score', () => {
    it('serializes, copies and proxies nothing, judgment after judgment', async () => {
        const runs: number[] = []
        //told of every change, as the readouts are (VsrgPlayerStore.score)
        const unsubscribe = vsrgPlayerStore.subscribeScore(() => {
            const score = vsrgPlayerStore.score
            //every field, as the readouts and the results panel together read them
            runs.push(score.score + score.combo + score.maxCombo + score.amazing + score.perfect +
                score.great + score.good + score.bad + score.miss + Number(score.scoreVisible) +
                score.lastScore.combo + score.lastScore.timestamp + score.lastScore.type.length +
                score.lastScore.timing.length)
        })
        //and a reader of the score in an effect, which a judgment does not run (it writes no signal)
        const observer = observeSignal(() => vsrgPlayerStore.score)
        await flushEffects()
        const effectRuns = observer.runs()
        const score = vsrgPlayerStore.score
        const lastScore = score.lastScore
        const before = runs.length

        let proxiesMade = 0
        const OriginalProxy = Proxy
        vi.stubGlobal('Proxy', new Proxy(OriginalProxy, {
            construct(target, args: [object, ProxyHandler<object>]) {
                proxiesMade++
                return new target(...args)
            },
        }))
        const spies = [
            vi.spyOn(JSON, 'stringify'),
            vi.spyOn(Object, 'assign'),
            vi.spyOn(Object, 'keys'),
            vi.spyOn(Object, 'values'),
            vi.spyOn(Object, 'entries'),
            vi.spyOn(Object, 'fromEntries'),
            vi.spyOn(globalThis, 'structuredClone'),
            vi.spyOn(Array, 'from'),
            vi.spyOn(Array.prototype, 'map'),
            vi.spyOn(Array.prototype, 'filter'),
            vi.spyOn(Array.prototype, 'slice'),
            vi.spyOn(Array.prototype, 'concat'),
            vi.spyOn(Array.prototype, 'reduce'),
        ]
        const types = ['amazing', 'perfect', 'great', 'miss', 'good', 'bad', 'miss', 'miss'] as const
        for (let i = 0; i < 40; i++) {
            vsrgPlayerStore.incrementScore(types[i % types.length], (i % 7) * 10 - 30)
            //every other judgment told on its own, the rest in pairs, as frames would take them. A
            //microtask is all the telling takes; a task would let the test runner's own timers run
            //under the spies, which count everything that calls them
            if (i % 3 !== 1) await Promise.resolve()
        }
        await Promise.resolve()
        const calls: number[] = []
        for (let i = 0; i < spies.length; i++) calls.push(spies[i].mock.calls.length)
        for (let i = 0; i < spies.length; i++) spies[i].mockRestore()
        vi.stubGlobal('Proxy', OriginalProxy)
        unsubscribe()
        //a task for the effect, had a judgment scheduled it
        await flushEffects()
        const judgmentEffectRuns = observer.runs() - effectRuns
        observer.dispose()

        //not vacuous: the listener was told of the judgments, and they were counted
        expect(runs.length).toBeGreaterThan(before + 20)
        expect(judgmentEffectRuns).toBe(0)
        expect(vsrgPlayerStore.score.amazing + vsrgPlayerStore.score.miss).toBe(5 + 15)
        expect(calls).toEqual(spies.map(() => 0))
        expect(proxiesMade).toBe(0)
        expect(vsrgPlayerStore.score).toBe(score)
        expect(vsrgPlayerStore.score.lastScore).toBe(lastScore)
    })
})

/**
 * Retry ends at VsrgPlayerRenderer.onSongPick, whose first act is resetScore(); so does picking
 * another song. Everything a run left behind has to be gone, the run's own press errors included,
 * and the readers told, while the score stays the one object the readers read.
 */
describe('a retry starts from a clean score', () => {
    it('leaves nothing of the previous run, and the next run counts from nothing', async () => {
        const score = vsrgPlayerStore.score
        vsrgPlayerStore.incrementScore('amazing', 12)
        vsrgPlayerStore.incrementScore('great', 40)
        vsrgPlayerStore.incrementScore('miss')
        vsrgPlayerStore.showScore()
        const observer = observeSignal(() => vsrgPlayerStore.score.scoreVisible)
        await flushEffects()
        const baseline = observer.runs()

        vsrgPlayerStore.resetScore()
        await flushEffects()
        expect(observer.runs()).toBe(baseline + 1)
        observer.dispose()
        expect(vsrgPlayerStore.score).toBe(score)
        expect(vsrgPlayerStore.score).toEqual({
            scoreVisible: false, combo: 0, maxCombo: 0, score: 0,
            amazing: 0, perfect: 0, great: 0, good: 0, bad: 0, miss: 0,
            lastScore: {timestamp: 0, type: '', combo: 0, timing: ''},
        })
        expect(vsrgPlayerStore.timingSummary()).toBeNull()

        vsrgPlayerStore.incrementScore('great', -50)
        expect(vsrgPlayerStore.score).toMatchObject({combo: 1, maxCombo: 1, score: 100, great: 1, amazing: 0, miss: 0})
        expect(vsrgPlayerStore.timingSummary()).toEqual({count: 1, meanMs: -50, medianMs: -50})
    })
})

describe('setLayout (index/key assignment)', () => {
    it('assigns sequential index and the key string, every entry unpressed', () => {
        vsrgPlayerStore.setLayout(['A', 'S', 'D', 'G'])
        expect(vsrgPlayerStore.keyboard).toEqual([
            {key: 'A', index: 0, isPressed: false},
            {key: 'S', index: 1, isPressed: false},
            {key: 'D', index: 2, isPressed: false},
            {key: 'G', index: 3, isPressed: false},
        ])
    })

    it('replaces the layout (including shrinking) on a second call', () => {
        vsrgPlayerStore.setLayout(['A', 'S', 'D', 'G', 'H', 'J'])
        vsrgPlayerStore.setLayout(['A', 'S'])
        expect(vsrgPlayerStore.keyboard).toEqual([
            {key: 'A', index: 0, isPressed: false},
            {key: 'S', index: 1, isPressed: false},
        ])
    })
})

describe('pressKey / releaseKey (keyboard-listener emission)', () => {
    beforeEach(() => {
        vsrgPlayerStore.setLayout(['A', 'S'])
    })

    it('emits exactly one "down" then exactly one "up" per call, to every registered listener', () => {
        const listener1 = vi.fn()
        const listener2 = vi.fn()
        vsrgPlayerStore.addKeyboardListener({id: 'l1', callback: listener1})
        vsrgPlayerStore.addKeyboardListener({id: 'l2', callback: listener2})

        vsrgPlayerStore.pressKey(0)
        expect(vsrgPlayerStore.keyboard[0].isPressed).toBe(true)
        expect(listener1).toHaveBeenCalledTimes(1)
        expect(listener1).toHaveBeenLastCalledWith({key: 'A', index: 0, isPressed: true}, 'down')
        expect(listener2).toHaveBeenCalledTimes(1)
        expect(listener2).toHaveBeenLastCalledWith({key: 'A', index: 0, isPressed: true}, 'down')

        vsrgPlayerStore.releaseKey(0)
        expect(vsrgPlayerStore.keyboard[0].isPressed).toBe(false)
        expect(listener1).toHaveBeenCalledTimes(2)
        expect(listener1).toHaveBeenLastCalledWith({key: 'A', index: 0, isPressed: false}, 'up')
        expect(listener2).toHaveBeenCalledTimes(2)
        expect(listener2).toHaveBeenLastCalledWith({key: 'A', index: 0, isPressed: false}, 'up')

        vsrgPlayerStore.removeKeyboardListener({id: 'l1'})
        vsrgPlayerStore.removeKeyboardListener({id: 'l2'})
    })

    it('removeKeyboardListener stops further emission for that listener only', () => {
        const removed = vi.fn()
        const kept = vi.fn()
        vsrgPlayerStore.addKeyboardListener({id: 'removed', callback: removed})
        vsrgPlayerStore.addKeyboardListener({id: 'kept', callback: kept})

        vsrgPlayerStore.pressKey(0)
        vsrgPlayerStore.removeKeyboardListener({id: 'removed'})
        vsrgPlayerStore.releaseKey(0)

        expect(removed).toHaveBeenCalledTimes(1) // only the press, before removal
        expect(kept).toHaveBeenCalledTimes(2) // both press and release

        vsrgPlayerStore.removeKeyboardListener({id: 'kept'})
    })

    it('presses/releases a second key independently, each targeting only its own index', () => {
        const listener = vi.fn()
        vsrgPlayerStore.addKeyboardListener({id: 'independent', callback: listener})

        vsrgPlayerStore.pressKey(1)
        expect(vsrgPlayerStore.keyboard[0].isPressed).toBe(false)
        expect(vsrgPlayerStore.keyboard[1].isPressed).toBe(true)
        expect(listener).toHaveBeenLastCalledWith({key: 'S', index: 1, isPressed: true}, 'down')

        vsrgPlayerStore.removeKeyboardListener({id: 'independent'})
    })
})

/**
 * `keyboard` is `$state.raw` (see the field's comment: the player's renderer indexes it per hit
 * object per frame, so its elements have to be plain), and it is a LAYOUT: setLayout assigns it, and
 * a press writes its key in place and publishes nothing reactive, so that the 10 to 20 presses a
 * second of a dense run schedule no Svelte work. What shows a press hears of it from the keyboard
 * listeners, handed the key itself (VsrgPlayerKeyboard's pressed look, test/vsrgPlayerKeyboard.test.ts).
 *
 * Each of these fails on a different regression: a press that goes back to assigning the array (or
 * installing a new key) would schedule Svelte's work on every press again; one that stopped writing
 * the key would leave the renderer, which reads `isPressed` per frame, holding no key down.
 */
describe('a press writes its key in place, and is told, not published', () => {
    beforeEach(() => {
        vsrgPlayerStore.setLayout(['A', 'S'])
    })

    it('setLayout installs a new array of new keys', () => {
        const before = vsrgPlayerStore.keyboard
        vsrgPlayerStore.setLayout(['A', 'S', 'D', 'G'])
        expect(vsrgPlayerStore.keyboard).not.toBe(before)
        expect(vsrgPlayerStore.keyboard[0]).not.toBe(before[0])
    })

    it('a press keeps the array and the key, and writes the key', () => {
        const before = vsrgPlayerStore.keyboard
        const key = before[0]
        const listener = vi.fn()
        vsrgPlayerStore.addKeyboardListener({id: 'in-place', callback: listener})
        vsrgPlayerStore.pressKey(0)
        expect(vsrgPlayerStore.keyboard).toBe(before)
        expect(vsrgPlayerStore.keyboard[0]).toBe(key)
        expect(key.isPressed).toBe(true)
        //the listeners are handed the very key
        expect(listener.mock.calls[0][0]).toBe(key)
        vsrgPlayerStore.releaseKey(0)
        expect(key.isPressed).toBe(false)
        vsrgPlayerStore.removeKeyboardListener({id: 'in-place'})
    })

    it('a subscriber reading a key through the array is not run by a press, only by a layout', async () => {
        //optional-chained so a failing run reports the count rather than crashing the effect on the
        //next test's empty layout - the effect outlives a failed assertion, dispose() is below it
        const observer = observeSignal(() => vsrgPlayerStore.keyboard[0]?.isPressed)
        await flushEffects()
        const baseline = observer.runs()
        vsrgPlayerStore.pressKey(0)
        await flushEffects()
        vsrgPlayerStore.releaseKey(0)
        await flushEffects()
        expect(observer.runs()).toBe(baseline)
        vsrgPlayerStore.setLayout(['A', 'S'])
        await flushEffects()
        expect(observer.runs()).toBe(baseline + 1)
        observer.dispose()
    })
})

describe('playSong / stopSong / showScore', () => {
    it('playSong stores a CLONE of the song (not the same reference) and sets type to "play"', () => {
        const song = new VsrgSong('Test song')
        vsrgPlayerStore.playSong(song)
        expect(vsrgPlayerStore.currentSong.type).toBe('play')
        expect(vsrgPlayerStore.currentSong.song).not.toBeNull()
        expect(vsrgPlayerStore.currentSong.song).not.toBe(song)
        expect(vsrgPlayerStore.currentSong.song?.name).toBe('Test song')
    })

    it('stopSong clears the song back to null and type to "stop"', () => {
        vsrgPlayerStore.playSong(new VsrgSong('Test song'))
        vsrgPlayerStore.stopSong()
        expect(vsrgPlayerStore.currentSong).toEqual({song: null, type: 'stop'})
    })

    it('showScore sets scoreVisible without touching any other score field', () => {
        vsrgPlayerStore.incrementScore('amazing')
        const before = {...vsrgPlayerStore.score}
        vsrgPlayerStore.showScore()
        expect(vsrgPlayerStore.score).toEqual({...before, scoreVisible: true})
    })
})

// The two surfaces that print a combo read DIFFERENT fields now - the corner takes `lastScore.combo`
// (the live streak) and the end-of-song panel takes `maxCombo` (the peak) - and only the panel's
// carries a label. Nothing zeroes the corner one when a run ends: the 800ms timeout in
// VsrgLatestScore blanks the judgment only, and `resetScore` does not run until the next song pick,
// so without the guard below both numbers sit on screen at once, disagreeing.
describe('only one combo is on screen once the run is over', () => {
    //test/vsrgLatestScore.test.ts mounts the readout and watches the corner go blank; this pins the
    //rule in the source, where it is one line to delete
    it('the corner readout is gated on the result panel being closed', () => {
        const latestScore = readFileSync(
            'src/lib/components/pages/VsrgPlayer/VsrgLatestScore.svelte', 'utf8')
        expect(latestScore).toMatch(/combo > 0 && !score\.scoreVisible \? `\$\{combo\}x` : ''/)
    })

    it('the panel prints the peak, which is the only combo left up at that point', () => {
        const panel = readFileSync(
            'src/lib/components/pages/VsrgPlayer/VsrgPlayerScore.svelte', 'utf8')
        expect(panel).toMatch(/vsrg_player:max_combo.*\}x/s)
        expect(panel).not.toMatch(/vsrgPlayerStore\.score\.combo\b/)
    })
})
