// A device of its own for a test of the App's library (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.11).
//
// HOW A TEST GETS A CLEAN LIBRARY. The App's library (src/lib/core/Services/library.ts) is one
// object per load of the App's modules, made when library.ts is first imported, and it keeps what a
// page load keeps: the database it opened, and that its move out of the v4 stores is done. Within one
// test file every test that imports the App's modules statically shares that one library and its
// database, as the tabs of one browser share theirs (each test file has an IndexedDB of its own, as
// before). A test that needs a library of its own, empty or holding a v4 database it builds first,
// asks `newDevice()` here: a new, empty IndexedDB, and the App's modules loaded anew over it
// (vi.resetModules()), as a first page load on a new device. It then imports what it needs from
// `device.load`, never statically, and puts the IndexedDB back with `leave()` (in afterEach).
//
// Dexie reads `indexedDB` from the global once, when it loads, into Dexie.dependencies, and every
// App database is made from that (appDatabase.ts, localeDatabase.ts); zangodb (the v4 fixture) and
// the raw reads (rawReader.ts) read the global at every call. Both are pointed at the new IndexedDB.
// test/setup.ts closes the databases the test opened after it.
import {vi} from 'vite-plus/test'
import Dexie from 'dexie'
import {IDBFactory} from 'fake-indexeddb'

export type Device = {
    /** The device's IndexedDB: the global's while the device is in use. */
    readonly factory: IDBFactory
    /** Imports a module of the App anew for this device: `device.load(() => import('...'))`. */
    load<T>(module: () => Promise<T>): Promise<T>
    /** Puts the IndexedDB the test file had back. */
    leave(): void
}

/**
 * A new device: an empty IndexedDB, made the global one and Dexie's. Build what it should hold
 * (buildV4Database) before the first `load`, which loads the App's modules anew.
 */
export function newDevice(): Device {
    const factory = new IDBFactory()
    const kept = {global: globalThis.indexedDB, dexie: Dexie.dependencies.indexedDB}
    globalThis.indexedDB = factory
    Dexie.dependencies.indexedDB = factory
    let reset = false
    return {
        factory,
        async load(module) {
            if (!reset) {
                vi.resetModules()
                reset = true
            }
            return module()
        },
        leave() {
            globalThis.indexedDB = kept.global
            Dexie.dependencies.indexedDB = kept.dexie
        },
    }
}
