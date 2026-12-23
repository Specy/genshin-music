// `.svelte.ts` so that what is open is reactive, as it is in the App. Not collected as a suite (vitest's include is `test/**/*.test.ts`).
import {flushSync} from 'svelte'
import {
    closesOnBack,
    type SurfaceClosing,
    type SurfaceName,
} from '../src/lib/components/shell/closesOnBack.svelte'

/** Something that opens and closes over the page, as a dialog or a menu does. */
export function openable({
    open = false,
    openWithPage = false,
    surface = 'test.dialog' as SurfaceName,
    shown = undefined as (() => boolean) | undefined,
    hidden = undefined as (() => boolean) | undefined,
} = {}) {
    const s = $state({open, closedByBack: 0})
    let closing: SurfaceClosing | null = null
    const stop = $effect.root(() => {
        closing = closesOnBack(
            surface,
            () => s.open,
            () => {
                s.open = false
                s.closedByBack += 1
            },
            {openWithPage, shown, hidden}
        )
    })
    return {
        get open() {
            return s.open
        },
        /** How often its close was called: by Back, or by Escape. */
        get closedByBack() {
            return s.closedByBack
        },
        /** Says how the next close is made, as a caller does just before it closes. */
        closing(how: Parameters<SurfaceClosing['closing']>[0]) {
            closing?.closing(how)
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
