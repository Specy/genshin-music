// IndexedDB for every test, before anything loads Dexie: Dexie reads `indexedDB` from the global
// once, when it loads, and the App's library opens it through Dexie.
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import {afterEach} from 'vite-plus/test'

// jsdom has no ResizeObserver; SongFolder.svelte's height measurement attaches one, so any
// test that mounts a menu (e.g. playerMetronomeSync) needs at least an inert stand-in. It
// never fires - jsdom does no layout, so there is nothing truthful it could report anyway.
if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
    }
}

// Same story for IntersectionObserver: PlayerFramePopover watches its anchor with one to close
// itself when the frame scrolls out of the Sheet Card's clipped box. Inert for the same reason -
// jsdom does no layout, so every element would be "not intersecting" if it ever fired.
if (typeof globalThis.IntersectionObserver === 'undefined') {
    // @ts-expect-error inert stand-in: jsdom provides no layout for a real one to report on
    globalThis.IntersectionObserver = class IntersectionObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
    }
}

// Every App database and locale database a test opened is closed after it (plan task 2.11), so
// that no connection a test left open holds up a later test's version change or deletion of the
// same database (F11). The App's own library opens again by itself on its next call
// (AppDatabase.opened()), and the locale database too (it is closed with Dexie's auto-open kept).
//
// The list is kept on the global, not in a module: test/musicDemo.test.ts loads the App's modules
// anew several times inside one test (vi.resetModules()), and each load makes databases of its own,
// which a list in a module of that load would forget. Dexie itself is one per test file whatever
// the module loads (its import wrapper keeps it under Symbol.for('Dexie')), so its `open` is where
// every database of every load is seen. Only the App's two kinds are listed (by their class,
// src/lib/core/Services/Database/appDatabase.ts and localeDatabase.ts); a Dexie a test makes itself
// is that test's to close.
const OPENED = Symbol.for('genshin-music.test.openedDatabases')
const WRAPPED = Symbol.for('genshin-music.test.openWrapped')
const APP_KINDS = ['AppDatabase', 'LocalesDexie']

type Registry = {[OPENED]?: Set<Dexie>}
const registry = globalThis as typeof globalThis & Registry
const opened: Set<Dexie> = registry[OPENED] ??= new Set()

const prototype = Dexie.prototype as Dexie & {[WRAPPED]?: true}
if (!prototype[WRAPPED]) {
    const open = prototype.open
    prototype.open = function (this: Dexie) {
        if (APP_KINDS.includes(this.constructor.name)) opened.add(this)
        return open.call(this)
    }
    prototype[WRAPPED] = true
}

afterEach(() => {
    for (const db of opened) {
        // Auto-open kept: an open running now is not cancelled (an AppDatabase would read that as a
        // failed open and wait for Try again), and the next call opens again.
        db.close({disableAutoOpen: false})
    }
    opened.clear()
})
