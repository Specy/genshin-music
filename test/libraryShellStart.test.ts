import {afterEach, describe, expect, it, vi} from 'vite-plus/test'

// A library page the service worker answered with the library's shell, with no connection
// (src/service-worker.ts): no server rendered it, so its first load reads nothing for the server's
// page (src/lib/music/library/pageLoads.ts), and the page draws itself from what the App kept.

vi.mock('$app/environment', () => ({browser: true, dev: true, building: false}))
vi.mock('../src/lib/music/switch.svelte', () => ({musicExpected: () => true}))

import {readsForServer, startedFromShell} from '../src/lib/music/library/pageLoads'
import {LIBRARY_SHELL_MARK} from '../src/lib/offlinePage'

afterEach(() => document.documentElement.removeAttribute(LIBRARY_SHELL_MARK))

describe('the first load of a library page', () => {
    it('reads for the page the server rendered, but not in the library\'s shell', () => {
        expect(startedFromShell()).toBe(false)
        expect(readsForServer()).toBe(true)
        document.documentElement.setAttribute(LIBRARY_SHELL_MARK, '')
        expect(startedFromShell()).toBe(true)
        expect(readsForServer()).toBe(false)
    })
})
