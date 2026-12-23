// `.svelte.ts` so vite-plugin-svelte rune-compiles this module. Not collected as a suite (vitest's
// include is `test/**/*.test.ts`).
//
// A stand-in for PlayerNote that draws nothing and records the row of approach circles each key is
// handed. PlayerKeyboard passes a key its row through a `$derived`, and a derived only wakes its
// readers when its value is a different array - so the effect below runs exactly when the key's
// own `{#each}` of circles would have had to run again.
import {untrack} from 'svelte'
import type {ObservableNote} from '../src/lib/audio/Instrument.svelte'
import type {ApproachingNote} from '../src/lib/core/Songs/SongClasses'

/** Every row each key has been handed, oldest first: one entry per row the key was woken with. */
export const rowsHanded = new Map<ObservableNote, ApproachingNote[][]>()

export default function PlayerNoteProbe(
    _anchor: unknown,
    props: {note: ObservableNote, approachingNotes: ApproachingNote[]},
) {
    $effect.pre(() => {
        const row = props.approachingNotes
        //the key itself is not what is being watched; only its row may wake this
        const note = untrack(() => props.note)
        const handed = rowsHanded.get(note) ?? []
        handed.push(row)
        rowsHanded.set(note, handed)
    })
}
