import {describe, expect, it} from 'vite-plus/test'
import {subscribeCurrentVsrgSong, vsrgPlayerStore} from '../src/lib/stores/VsrgPlayerStore.svelte'
import {VsrgSong} from '../src/lib/core/Songs/VsrgSong.svelte'
import {observeSignal} from './signals.svelte'

// The `$effect.root`-based subscriber on `vsrgPlayerStore` shares the same novel mechanism (and the
// same fixed race condition) as `subscribeTheme` - see that function's header comment in
// ThemeProvider.svelte.ts for the full story. Extra, non-brief-mandated coverage (global
// constraints permit new tests for new logic) specifically because a plain "skip the first
// $effect run" boolean was PROVEN unsafe here during implementation (a real mutation made with
// zero delay after subscribing was silently dropped) before being replaced with the
// snapshot-comparison approach these tests exercise.
function realDelay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
}

describe('subscribeCurrentVsrgSong', () => {
    it('does NOT call back synchronously at subscribe time (unlike subscribeTheme - old never primed this one either)', async () => {
        vsrgPlayerStore.stopSong()
        const calls: unknown[] = []
        const dispose = subscribeCurrentVsrgSong(data => calls.push(data))
        expect(calls.length).toBe(0)
        await realDelay(30)
        expect(calls.length).toBe(0) // subscribing alone is not a "change" - still nothing
        dispose()
    })

    it('fires with the LIVE currentSong object on a real change, even with ZERO delay before the mutation (the race case)', async () => {
        vsrgPlayerStore.stopSong()
        const calls: unknown[] = []
        const dispose = subscribeCurrentVsrgSong(data => calls.push(data))
        vsrgPlayerStore.playSong(new VsrgSong('race test')) // no await before this - the race case
        await realDelay(30)
        expect(calls.length).toBe(1)
        expect(calls[0]).toBe(vsrgPlayerStore.currentSong) // live reference, preserved old quirk
        dispose()
        vsrgPlayerStore.stopSong()
    })

    it('stops firing once dispose() has run', async () => {
        vsrgPlayerStore.stopSong()
        const calls: unknown[] = []
        const dispose = subscribeCurrentVsrgSong(data => calls.push(data))
        dispose()
        vsrgPlayerStore.playSong(new VsrgSong('after dispose'))
        await realDelay(30)
        expect(calls.length).toBe(0)
        vsrgPlayerStore.stopSong()
    })
})

/**
 * The score's listeners (`vsrgPlayerStore.subscribeScore`) are how the readouts that change with
 * every judgment hear of one, since a judgment writes no signal (see the field's comment). What
 * these pin is what the two JSON-snapshot subscribers the store once had guaranteed their readers,
 * and what the judgment pop needs beyond that:
 * - a change made with ZERO delay after the listener is added is not lost;
 * - several changes in one synchronous stretch (judgments landing in one frame) are one call, with
 *   the settled values, after the stretch;
 * - two identical judgments in a row are two calls, though no field a reader shows differs (two
 *   misses: combo 0 both times), so that each one pops;
 * - showScore reaches the listeners once (the QUIRK in VsrgLatestScore: the panel opening shows the
 *   last judgment again), and a second showScore, which changes nothing, does not;
 * - a reset reaches them, so a new run's readouts go blank.
 * And reading `vsrgPlayerStore.score` in an effect subscribes to the reset and the panel opening,
 * never to a judgment.
 */
describe('the score tells its listeners of every change', () => {
    function listener() {
        const seen: {combo: number; type: string; scoreVisible: boolean}[] = []
        const unsubscribe = vsrgPlayerStore.subscribeScore(() => {
            const score = vsrgPlayerStore.score
            seen.push({combo: score.combo, type: score.lastScore.type, scoreVisible: score.scoreVisible})
        })
        return {seen, dispose: unsubscribe}
    }

    it('sees a judgment made with zero delay after it was added, and not synchronously', async () => {
        vsrgPlayerStore.resetScore()
        await realDelay(30)
        const {seen, dispose} = listener()
        vsrgPlayerStore.incrementScore('perfect') // no await before this - the race case
        expect(seen).toEqual([])
        await realDelay(30)
        expect(seen).toEqual([{combo: 1, type: 'perfect', scoreVisible: false}])
        dispose()
    })

    it('is called once for several judgments in one stretch, with the settled values', async () => {
        vsrgPlayerStore.resetScore()
        await realDelay(30)
        const {seen, dispose} = listener()
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('great', 40)
        vsrgPlayerStore.incrementScore('good', -70)
        await realDelay(30)
        expect(seen).toEqual([{combo: 3, type: 'good', scoreVisible: false}])
        dispose()
    })

    it('is called for each of two identical judgments in a row', async () => {
        vsrgPlayerStore.resetScore()
        await realDelay(30)
        const {seen, dispose} = listener()
        vsrgPlayerStore.incrementScore('miss')
        await realDelay(30)
        vsrgPlayerStore.incrementScore('miss')
        await realDelay(30)
        expect(seen.length).toBe(2)
        expect(seen.at(-1)).toEqual(seen.at(-2))
        dispose()
    })

    it('is called once as the panel opens, and not for a second showScore', async () => {
        vsrgPlayerStore.resetScore()
        vsrgPlayerStore.incrementScore('perfect')
        await realDelay(30)
        const {seen, dispose} = listener()
        vsrgPlayerStore.showScore()
        await realDelay(30)
        expect(seen.length).toBe(1)
        //the latest judgment is untouched by it
        expect(seen.at(-1)).toEqual({combo: 1, type: 'perfect', scoreVisible: true})
        vsrgPlayerStore.showScore()
        await realDelay(30)
        expect(seen.length).toBe(1)
        dispose()
    })

    it('is called on a reset, and sees the blank score', async () => {
        vsrgPlayerStore.resetScore()
        vsrgPlayerStore.incrementScore('perfect')
        vsrgPlayerStore.showScore()
        await realDelay(30)
        const {seen, dispose} = listener()
        vsrgPlayerStore.resetScore()
        await realDelay(30)
        expect(seen).toEqual([{combo: 0, type: '', scoreVisible: false}])
        dispose()
    })

    it('is not called once unsubscribed', async () => {
        vsrgPlayerStore.resetScore()
        await realDelay(30)
        const {seen, dispose} = listener()
        dispose()
        vsrgPlayerStore.incrementScore('perfect')
        await realDelay(30)
        expect(seen).toEqual([])
    })

    it('runs an effect reading the score on a reset and the panel opening, never on a judgment', async () => {
        vsrgPlayerStore.resetScore()
        const observer = observeSignal(() => vsrgPlayerStore.score.scoreVisible)
        await realDelay(30)
        const before = observer.runs()
        vsrgPlayerStore.incrementScore('perfect')
        await realDelay(30)
        vsrgPlayerStore.incrementScore('miss')
        await realDelay(30)
        expect(observer.runs()).toBe(before)
        vsrgPlayerStore.showScore()
        await realDelay(30)
        expect(observer.runs()).toBe(before + 1)
        vsrgPlayerStore.resetScore()
        await realDelay(30)
        expect(observer.runs()).toBe(before + 2)
        observer.dispose()
    })
})
