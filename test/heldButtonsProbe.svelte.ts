// `.svelte.ts` so that its deriveds are real ones. Not collected as a suite (vitest's include is
// `test/**/*.test.ts`).
//
// Composer.svelte's held-buttons chain, rebuilt from the same parts in the same shape - the
// `longestSpanByTrack` derived of `song.columns`, and the `heldButtons` derived that reads it through
// a HeldButtonsReader behind the `noteStatesCleared` gate - over a song, a layer and a gate the test
// holds. The page itself needs the App's audio, canvas and services, which no test here stands up
// (see test/composerUndoWiring.test.ts); test/composerHeldButtons.test.ts pins the page's own text
// to this shape.
import type {Pitch} from '$lib/games/types'
import type {ComposedSong} from '../src/lib/core/Songs/ComposedSong.svelte'
import {
    HeldButtonsReader,
    longestSpansByTrack,
    type HeldButtonsQuery,
} from '../src/lib/components/pages/Composer/heldButtons'

export function heldButtonsProbe(
    initial: ComposedSong,
    keyboard: HeldButtonsQuery['keyboard'],
    pitch: Pitch,
    empty: ReadonlySet<number>
) {
    let song: ComposedSong = $state.raw(initial)
    let layer = $state(0)
    let cleared = $state(false)
    let longestRuns = 0
    const notStarted = (): never => {
        throw new Error('the probe has not started')
    }
    //one reader per derived: reading one must not read the other, which is the point of the gate
    let readHeld: () => ReadonlySet<number> = notStarted
    let readLongest: () => ReadonlyMap<number, number> = notStarted
    const reader = new HeldButtonsReader(empty)
    const dispose = $effect.root(() => {
        const longestSpanByTrack = $derived.by(() => {
            longestRuns++
            return longestSpansByTrack(song.columns)
        })
        const heldButtons = $derived.by(() => {
            if (cleared) return empty
            return reader.read({
                columns: song.columns,
                selected: song.selected,
                track: layer,
                longestSpan: longestSpanByTrack.get(layer) ?? 0,
                keyboard,
                pitch,
            })
        })
        readHeld = () => heldButtons
        readLongest = () => longestSpanByTrack
    })
    return {
        get held() { return readHeld() },
        get longest() { return readLongest() },
        /** How many times the longest spans were computed. */
        get longestRuns() { return longestRuns },
        get song() { return song },
        set song(next: ComposedSong) { song = next },
        set layer(next: number) { layer = next },
        set cleared(next: boolean) { cleared = next },
        dispose,
    }
}
