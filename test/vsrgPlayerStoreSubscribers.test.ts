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
 * The score has no subscriber function: reading `vsrgPlayerStore.score` in a template, `$derived` or
 * `$effect` is the subscription, through the store's one change counter (see the field's comment).
 * What these pin is what the two JSON-snapshot subscribers it replaced guaranteed their readers,
 * and what the judgment pop needs beyond that:
 * - a change made with ZERO delay after the reader is created is not lost (the race the header
 *   above describes; an effect's first run is deferred, and it must still end up having seen it);
 * - several changes in one synchronous stretch (judgments landing in one frame) are one settled run;
 * - two identical judgments in a row are two runs, though no field a reader shows differs (two
 *   misses: combo 0 both times), so that each one pops;
 * - showScore reaches the readers once, as it did (the QUIRK in VsrgLatestScore: the panel opening
 *   shows the last judgment again), and a second showScore, which changes nothing, does not;
 * - a reset reaches them, so a new run's readouts go blank.
 */
describe('reading the score subscribes to every change', () => {
    //an effect that reads the score through the store, as every reader in the app does
    function reader() {
        const seen: {combo: number; type: string; scoreVisible: boolean}[] = []
        const observer = observeSignal(() => {
            const score = vsrgPlayerStore.score
            seen.push({combo: score.combo, type: score.lastScore.type, scoreVisible: score.scoreVisible})
        })
        return {seen, dispose: observer.dispose}
    }

    it('sees a judgment made with zero delay after it was created', async () => {
        vsrgPlayerStore.resetScore()
        const {seen, dispose} = reader()
        vsrgPlayerStore.incrementScore('perfect') // no await before this - the race case
        await realDelay(30)
        expect(seen.at(-1)).toEqual({combo: 1, type: 'perfect', scoreVisible: false})
        dispose()
    })

    it('runs once for several judgments in one stretch, with the settled values', async () => {
        vsrgPlayerStore.resetScore()
        const {seen, dispose} = reader()
        await realDelay(30)
        const before = seen.length
        vsrgPlayerStore.incrementScore('amazing')
        vsrgPlayerStore.incrementScore('great', 40)
        vsrgPlayerStore.incrementScore('good', -70)
        await realDelay(30)
        expect(seen.length).toBe(before + 1)
        expect(seen.at(-1)).toEqual({combo: 3, type: 'good', scoreVisible: false})
        dispose()
    })

    it('runs for each of two identical judgments in a row', async () => {
        vsrgPlayerStore.resetScore()
        const {seen, dispose} = reader()
        await realDelay(30)
        const before = seen.length
        vsrgPlayerStore.incrementScore('miss')
        await realDelay(30)
        vsrgPlayerStore.incrementScore('miss')
        await realDelay(30)
        expect(seen.length).toBe(before + 2)
        expect(seen.at(-1)).toEqual(seen.at(-2))
        dispose()
    })

    it('runs once as the panel opens, and not for a second showScore', async () => {
        vsrgPlayerStore.resetScore()
        vsrgPlayerStore.incrementScore('perfect')
        const {seen, dispose} = reader()
        await realDelay(30)
        const before = seen.length
        vsrgPlayerStore.showScore()
        await realDelay(30)
        expect(seen.length).toBe(before + 1)
        //the latest judgment is untouched by it
        expect(seen.at(-1)).toEqual({combo: 1, type: 'perfect', scoreVisible: true})
        vsrgPlayerStore.showScore()
        await realDelay(30)
        expect(seen.length).toBe(before + 1)
        dispose()
    })

    it('runs on a reset, and sees the blank score', async () => {
        vsrgPlayerStore.resetScore()
        vsrgPlayerStore.incrementScore('perfect')
        vsrgPlayerStore.showScore()
        const {seen, dispose} = reader()
        await realDelay(30)
        const before = seen.length
        vsrgPlayerStore.resetScore()
        await realDelay(30)
        expect(seen.length).toBe(before + 1)
        expect(seen.at(-1)).toEqual({combo: 0, type: '', scoreVisible: false})
        dispose()
    })

    it('stops running once disposed', async () => {
        vsrgPlayerStore.resetScore()
        const {seen, dispose} = reader()
        await realDelay(30)
        const before = seen.length
        dispose()
        vsrgPlayerStore.incrementScore('perfect')
        await realDelay(30)
        expect(seen.length).toBe(before)
    })
})
