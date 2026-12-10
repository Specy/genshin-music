// The build's library: the one place that binds storage to the game the build is for. Everything
// under ./Database is told the database's name and the game, and knows neither by itself (plan R7);
// the services take their storages from here.
//
// Since task 2.11 of the plan (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md)
// it is the Dexie library, handed out with its own type: the App's start calls `start()`, Try again
// `retry()`, sign-out waits for `purged()`, and the backup and error pages read `copy` and
// `integrity`. Making it opens nothing: the database is opened by `start()` or the first call, so
// the server can render pages with no IndexedDB.
import {APP_NAME} from "$core/legacyConfig"
import {storageNameOf} from "$lib/music/demoChoice"
import {appBase} from "$lib/utils/appPathname"
//tier-1 registry: JSON metadata for every game, DOM-free (see its header)
import {gamesMeta} from "$lib/games/registry"
import {openLibrary, type StorageStatus} from "./Database/songStorage"
import type {DexieLibrary, LibraryEvent} from "./Database/dexieStorage"
import {localeDatabase} from "./locales"

/** Every game a song's `data.appName` may name, by the id its files carry. */
const knownGames: readonly string[] = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)

let listener: (event: LibraryEvent) => void = () => {}

/**
 * Hands every event the library tells (LibraryEvent: the move's, the copy's, the integrity
 * check's) to `next` from now on, in place of the one before. Nothing hears them until something
 * sets it (telemetry, task 2.8). A listener that throws is caught by the library.
 */
export function hearLibraryEvents(next: (event: LibraryEvent) => void): void {
    listener = next
}

export const library: DexieLibrary = openLibrary(storageNameOf(APP_NAME), {
    game: APP_NAME,
    knownGames,
    // The App's base address, where its service worker is registered: the library asks it whether
    // other tabs of the App are open before it changes the database's version (F21).
    appBase: appBase(),
    // The v4 locales are copied into the locale cache's database once, after the move.
    locales: localeDatabase(),
    onEvent: event => listener(event),
})

/**
 * Calls `run` once, as soon as the library's state is `ready`: at once when it is, otherwise at the
 * first change to it (after `opening`, `waiting`, `moving` or a Try again). Answers what stops the
 * wait; `run` is then never called. A library that becomes `newer` is never `ready` again.
 */
export function onceReady(run: () => void, status: StorageStatus = library.status): () => void {
    if (status.state === "ready") {
        run()
        return () => {}
    }
    let waiting = true
    const stop = status.watch(state => {
        if (state !== "ready" || !waiting) return
        waiting = false
        stop()
        run()
    })
    return () => {
        waiting = false
        stop()
    }
}

/** Resolves once the library's state is `ready` (onceReady); never, for a library that never is. */
export function libraryReady(status: StorageStatus = library.status): Promise<void> {
    return new Promise(resolve => {
        onceReady(resolve, status)
    })
}
