// `.svelte.ts` so that what is open is reactive, as it is in the App. Not collected as a suite (vitest's include is `test/**/*.test.ts`).
import {flushSync} from 'svelte'
import {closesOnBack} from '../src/lib/components/shell/closesOnBack.svelte'

/** Something that opens and closes over the page, as a dialog or a menu does. */
export function openable({open = false, openWithPage = false} = {}) {
    const s = $state({open, closedByBack: 0})
    const stop = $effect.root(() => {
        closesOnBack(
            () => s.open,
            () => {
                s.open = false
                s.closedByBack += 1
            },
            {openWithPage}
        )
    })
    return {
        get open() {
            return s.open
        },
        get closedByBack() {
            return s.closedByBack
        },
        set(open: boolean) {
            s.open = open
            flushSync()
        },
        destroy() {
            stop()
            flushSync()
        },
    }
}
