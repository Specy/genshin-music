# Local song storage: implementation plan

**Date:** 2026-12-09 **Status:** phases 0 and 1 built 2026-12-10 (phase 1 still needs the owner's browser checks and wording choice, see 1.11); phase 2 built on branch `storage-dexie` (2.1 to 2.9 and 2.11 done; reviewed three times, fuzzed, and the findings fixed; 2.7's wording and its translations await the owner; 2.9 not run in WebKit; 2.10 is the owner's) **Requested by:** Specy

This is the step-by-step plan for the design in `2026-12-09-local-song-storage.md`. Read that first for the reasons.
Where the two differ, **this file wins.**

**Reviewed three times on 2026-12-09:** by a Fable agent and by Antigravity on Gemini 4 Neon, then again by
Antigravity after the rewrite. Every finding used below was confirmed first, by rerunning the reviewer's test or
reading the code. "What the reviews changed" lists them.

**Answered by the owner 2026-12-09:** Beta and production never share a host name (D1). The owner also plans one
App for every game, on a single host name with a picker, **in which songs and folders are shared between the games**
and themes and settings stay per game. "Ready for one App for every game" says what this plan does about it.
And what sync removes from the device, and what "Delete all" removes, is removed from the v4 copy too, **but a
failure to remove it from the copy must never stop the deletion itself** (D2).

**Answered by the owner 2026-12-10:** zangodb gets no kept connection in phase 1 (D3), so task 1.10 is not done.

## Goal

Replace zangodb with Dexie 4 for the App's own database (`Genshin` / `Sky`), storing each song as two records
(details and notes), without losing or changing any song, folder or theme of any player.

Done, for the whole plan, means:

- Every song, folder and theme a player had before the update is there after it, with the same content and in the
  same order.
- Showing or refreshing a song list reads no notes. Saving a song reads and writes only that song.
- An old build can never write to a database a newer build changed, and can never change its shape.
- The v4 stores zangodb made are left as they were, for two releases, as the copy to restore from.

## What was tested

Run on 2026-12-09 with Dexie 4.4.7, `@insertish/zangodb@1.0.12-nomemo` and `fake-indexeddb` in node, and in headless
Chromium where marked. Nothing was run in Firefox or Safari.

Since 2026-12-10 `test/storageFacts.test.ts` asserts F1 to F6, F8, F9, F11, F13 to F16, F19 and F20 in node, and
`test/storageHazards.test.ts` asserts F17. Three of them are simulated there, and each test says how: F14 (the raw
connection closed with no event), F15 (a dispatched `pagehide`, and fake-indexeddb's forced close) and F19 (the
transaction aborted with a quota error).

| #   | Fact                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | What it means for the plan                                                                                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | **Dexie deletes every object store its schema does not name.** A v4 database opened with only the new stores declared lost `songs`, `folders`, `themes` and `translation`.                                                                                                                                                                                                                                                                                                                                 | The schema names the four v4 stores (`'++_id'`), in every version, for good (see F13).                                                                  |
| F2  | With the v4 stores declared as `'++_id'`, Dexie opens the zangodb database, raises native version 4 to 10 (`db.version(1)`), and leaves the old records untouched.                                                                                                                                                                                                                                                                                                                                         | The version change needs no change to the old stores.                                                                                                   |
| F3  | An upgrade function that throws leaves the database at native version 4 with every store as it was.                                                                                                                                                                                                                                                                                                                                                                                                        | The plan has no upgrade function in version 1.                                                                                                          |
| F4  | A zangodb build opening the upgraded database fails with "An attempt was made to open a database using a lower version". zangodb's wrapper drops the error's name.                                                                                                                                                                                                                                                                                                                                         | Old zangodb builds cannot read or write. They detect it by reading the installed version, not by the error (task 1.8).                                  |
| F5  | **An old Dexie build opens a database a newer build upgraded, and writes to it.** Dexie 4 adapts to the installed version. `db.verno` still answers the build's own version, so the installed one is read from `backendDB().version` or with raw IndexedDB.                                                                                                                                                                                                                                                | Every build must refuse a database newer than itself (task 2.1).                                                                                        |
| F6  | **Awaiting anything that is not a Dexie call inside a transaction commits half of it.** `put`, `await setTimeout`, `put` failed with `TransactionInactiveError` and the first `put` stayed written.                                                                                                                                                                                                                                                                                                        | Transaction bodies contain Dexie calls only. `patch`'s `change` must be synchronous, and the storage rejects one that returns a promise before writing. |
| F7  | (Chromium) Copying 100 songs of 306 KB in one upgrade transaction took **7.9 s**, and 500 songs **28.8 s**.                                                                                                                                                                                                                                                                                                                                                                                                | The copy is done after the version change, one song per transaction, and resumes (task 2.3).                                                            |
| F8  | `Collection.each()` does not wait for an async callback.                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Loops read the keys first, then `get` and `put` one record at a time with `await`.                                                                      |
| F9  | A transaction over both stores that throws leaves both unchanged. Fields whose value is `undefined` come back as own keys.                                                                                                                                                                                                                                                                                                                                                                                 | `join(split(song))` can be exact.                                                                                                                       |
| F10 | (Chromium) After the split, with 100 songs of 306 KB: listing details 12–16 ms, reading one song 40–47 ms, writing one 26–55 ms.                                                                                                                                                                                                                                                                                                                                                                           | The speed goal holds.                                                                                                                                   |
| F11 | An old tab on zangodb blocks the version change: Dexie's `blocked` fires and `open()` stays pending until that tab's connections close.                                                                                                                                                                                                                                                                                                                                                                    | See F12.                                                                                                                                                |
| F12 | (Chromium) **While that open is pending, every new connection the old tab opens waits behind it.** zangodb opens one per operation, so the old tab's saves hang with no error, and closing the tab loses them. A write through a connection that was already open still works. Terminating a worker that issued the pending open does not release it.                                                                                                                                                      | The open that would upgrade is not issued while other tabs of the App are open (task 2.1).                                                              |
| F13 | **A stale Dexie build changes a newer database's shape before `open()` returns.** When a store or index its schema names is missing, Dexie re-creates it and raises the native version by 1 (20 became 21). The newest build then saw a version above its own. A newer version that only added things did not trigger this.                                                                                                                                                                                | Check the installed version **before** Dexie opens. Later versions only ever add (R13). Compare `Math.floor(native / 10)`.                              |
| F14 | Dexie reopens on its own after a connection is closed under a transaction, without passing through any wrapper. A sticky `db.on('ready')` subscriber that throws stops that open, and nothing is written. The call that caused the reopen is rejected with the subscriber's own error, not wrapped. The subscriber's own state is not set unless it sets it.                                                                                                                                               | The version check also lives in a `ready` subscriber, which sets the `newer` state itself before it throws.                                             |
| F15 | Dexie closes the database on `pagehide` (back/forward cache) and on the connection's `close` event (a suspended iOS tab). With `autoOpen: false` it stays closed until `open()` is called.                                                                                                                                                                                                                                                                                                                 | `opened()` reopens on the next call. The move treats it as an interruption.                                                                             |
| F16 | `orderBy(index)` **leaves out** records whose index key is not valid (`NaN`, `undefined`, `null`): `count()` 6, `orderBy` 3. `Table.get(null)` and `where(':id').above(undefined)` are refused: each returns a promise rejected with Dexie's own `TypeError`. It is not a synchronous throw and not IndexedDB's `DataError`.                                                                                                                                                                               | Lists use `toArray()` and sort in memory. `order` is checked on every write. Missing ids are answered before Dexie is called.                           |
| F17 | zangodb today: an `update` of an id that is not stored writes nothing; `$set` of `undefined` leaves an own key and `$unset` removes it; and `ensureMigration` **hangs forever** when two id-less songs share a name, because its update carries `_id`: each update sets its own `_id` on the other song's record too, `IDBCursor.update` throws `DataError`, the transaction aborts, and zangodb listens for `error` but never for `abort`, so its promise never settles. Both records stay without an id. | Design hazard 1 is a hang, not shared ids. Task 0.3 asserts it as it is.                                                                                |
| F18 | Dexie creates one extra database, `__dbnames`, in a browser without `indexedDB.databases()`.                                                                                                                                                                                                                                                                                                                                                                                                               | Expected. Tests that list databases allow it.                                                                                                           |
| F19 | **A full disk at commit time arrives as `AbortError`**, with `QuotaExceededError` only in `error.inner`. The outer error's message repeats the inner error's name, but its `name` does not.                                                                                                                                                                                                                                                                                                                | The move looks at `inner` too, and looks for the quota error first (task 2.3).                                                                          |
| F20 | Two equal IndexedDB keys that are dates or arrays are not `===`. `indexedDB.cmp(a, b) === 0` is the test.                                                                                                                                                                                                                                                                                                                                                                                                  | Cursors are compared with `indexedDB.cmp`.                                                                                                              |
| F21 | (Chromium) A page that was hard-reloaded has no `navigator.serviceWorker.controller`, though its registration has an active worker. On the single-domain Beta the home page's address has no trailing slash, so it is outside the worker's scope.                                                                                                                                                                                                                                                          | `noOtherTabs()` asks the registration's active worker when there is no controller, and task 1.8 fixes the scope test.                                   |

## What changed from the design, and why

1. **The song copy is not inside the upgrade transaction.** (F7.) The version change only creates the new, empty
   stores. A move then copies one song per transaction and records how far it got in the same transaction. It can be
   interrupted at any point and resumes. The App does not use its storage until the move has finished.
2. **The v4 stores must be declared in the Dexie schema, or Dexie deletes them.** (F1.)
3. **A details record is an envelope:** `{ id, order, game, song, stored, derived }`. The song's own light fields
   sit under `song`, so no song field can collide with a storage field. Folders and themes get the same envelope.
4. **List order is stored.** "Date created" order and sync both rely on the order zangodb's `_id` gave. Each
   record gets `order`: its position in the v4 store for moved records, then `max(Date.now(), highest + 1)`.
5. **Saving does not work out derived fields.** `put` writes `derived: { version: 0 }`. The refresher that fills
   them in comes in phase 5, when something first reads them.

## What the reviews changed

From the first two reviews:

6. **The version change waits until no other tab of the App is open.** (F12.) The design said an old tab "keeps
   working until it closes". It does not: with the new tab's open pending, the old tab's saves hang.
7. **The guard runs before Dexie opens, and again on every open.** (F13, F14.)
8. **Later schema versions only add.** (F13.) The cleanup release empties the v4 stores and keeps them declared.
9. **A light song can never be written as a whole song.** `SerializedSong` declares no note field, so a song
   without its notes has the same TypeScript type as a whole one. With `put` replacing instead of merging, writing one
   back would delete the notes. Light songs carry a brand, and every write refuses it.
10. **Restore is not an import.** An import gives new ids, converts the format, refuses unreadable songs, and would
    bring back songs deleted on purpose and old versions of songs edited since.
11. **One song that cannot be moved does not block the library.** After three failures on the same v4 record it
    is skipped, listed, and kept in the copy.
12. **The integrity check only reports.** It writes nothing.
13. **Phase 1 adds a read-only survey** of real libraries, so the facts the move relies on are known before the
    step that cannot be undone.
14. **The publish page keeps reading whole songs.** It works out complexity, Keyboard Fit and note count from the
    notes. Only the other six Song Library lookups use light songs.
15. **Phase 2 is built on a branch, and the switch is its last task**, because a push to `Dev` deploys Beta.

From the third review, of the rewritten plan:

16. **Sync does not start until storage is ready.** The sync engine takes locks that every tab shares, then reads
    the device's songs. A new tab waiting for storage would hold those locks, and the old tab's saves, which need
    the same lock, would hang: F12 again by another road.
17. **A full disk is recognised when it arrives as an abort** (F19), and interruptions are retried a limited number
    of times. The earlier text would have retried a full disk forever.
18. **Restoring a damaged song repairs it in place.** The earlier text ran the move's id rule, which would have
    made a second song and left the damaged one damaged. A skipped song goes back to its own place in the list.
19. **The move reads the v4 store inside its transaction again.** The pluggable source added for a future merge
    put the read outside the transaction and opened races between tabs. It is dropped. A merge of two games'
    libraries needs rules of its own anyway (order, times, the same song twice).
20. **A save of a song that is not stored still writes nothing.** The earlier text made it add the song. The sync
    engine relies on it writing nothing (`writeNoted`), and would have been left with a song it has no record of.
    Phase 1 therefore has one deliberate change of behaviour, not two.
21. **The locale cache gets a small database of its own.** Kept inside the App's database, it had to wait behind
    the guard and the move, and a wait there either stalled every start or lost the cache when offline.
22. **The gate does not cover a page that needs no songs when storage has failed.** The blog, the public Song
    Library and the error page stay reachable.
23. **Asking the service worker about other tabs was wrong in two real cases** (F21), and the "Update" button
    could hang. Both are specified more carefully (tasks 1.8 and 2.1).
24. **The brand was not enforced on every write, or in the zangodb `patch`.** A stray `_light` could have been
    stored in phase 1 and tripped the move in phase 2.

## Ready for one App for every game

The owner plans a single App for all games, on one host name, with a picker on the home page (said 2026-12-09, not
scheduled). In it:

- **Songs and folders are one library, shared between the games.** A song made for Sky can be played in Genshin,
  and the other way round. Each game decides what to show and how to filter.
- **Themes and settings stay per game.**

This plan does not build that. It makes three choices now so that the records need no rewriting when it comes.

What exists today that it will build on:

- **A song already says which game it was made for:** `data.appName`. `parseSong` converts a song of another game
  when it reads one (ADR-0011).
- **A library can already be brought across host names.** The `/transfer` page asks the App at the old address for
  its data (`protocol/appProtocol.ts`) and imports it.
- **Settings are already per game,** by the prefix of their keys.

Built in now:

1. **Every record says which library it came from.** Song details, folders and themes each carry `game` beside
   `id` and `order`.
   - **What it is for:** a song whose `appName` is missing or not a known game is read today as the game of the
     App it is in. In a shared library "the App it is in" no longer answers that, and the song would be read as the
     wrong game. `game` keeps the answer with the song. For a song with a known `appName`, the two agree.
   - **The rule:** `game` is the song's `data.appName` when that is a known game; otherwise the `game` its record
     already has; otherwise the game of the library it is being written into.
   - **What it is not:** it does not override what the song says about itself. Two cases are read by their own
     rules whatever `game` says, as today: a song in the oldest format (`songNotes`, no `data`) is Sky's by
     definition, and an old VSRG chart converted from another game keeps that game's `appName`.
   - On a folder, `game` only records where it came from. On a theme, it is what keeps themes per game.
2. **Nothing under `Database/` knows which game the build is for.** `openLibrary(databaseName, { game, knownGames })`
   gives the storages of one database. The services bind it to the build's game in one place outside that folder.
   The same code can then serve a database that holds every game's songs.
3. **A new song's place in the list is the time it was made** (`order` is `max(Date.now(), highest + 1)`, and
   `stored.createdAt` is kept). Songs made after this refactor can be merged across libraries in the order they were
   made. Songs from before it have only their place in their own library.

Until the one App exists, each game's library is still its own database (`Genshin`, `Sky`), because the games live
on different host names.

Left for that project, on purpose:

- **Merging the libraries into one shared database on the new host name.** IndexedDB belongs to a host name, so
  the songs at `genshin-music.specy.app` and `sky-music.specy.app` do not follow the App to a new one.
  - Today's transfer is started by the person and is an import: new ids, converted formats, the whole library in
    one message.
  - An automatic merge needs the old addresses to answer one record at a time, with its id and its `game`. They
    keep getting builds until the new App launches, so that answer can ship in any release before it.
  - The merge needs rules of its own: where each library's old songs go in the shared order, two folders of the
    same name, the same song present in both libraries. The move of task 2.3 is not built to be that merge.
- **Reading a song of another game from the library.** `parseSong` falls back to the build's game for a song with
  no `appName`; it must take the record's `game` there. The Composer's loader calls the song classes directly, not
  `parseSong`, so it does not convert a song of another game today.
- **What saving does to a song opened in another game:** whether it stays a Sky song or becomes a Genshin one.
- **"Can this game play it" as something lists can filter on.** Keyboard Fit for each game is a natural derived
  field (phase 5).
- **Themes per game inside a shared database** need the theme storage to filter by `game`.
- **The Account.** Each game has its own sign-in and its own sync memory today.
- Making the game a choice while the App runs, everywhere else. `APP_NAME` is fixed when the App is built.

**This refactor should not wait for it.** It fixes the cost of saving now, and a library already in the new shape
can be read one song at a time, which is what a merge needs.

Assumed, to be corrected if wrong: the one App is on a new host name.

## Decisions the owner must make

| #   | Decision                                                     | Recommendation                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | ~~Do Beta and production ever share a host name?~~           | **Answered 2026-12-09: never.** (`game.json` lists `genshin-music.specy.app` and `beta.genshin-music.specy.app`, and the same for Sky.)                                                                                                                                                                                                                                                             |
| D2  | ~~What the v4 copy keeps of what is removed on purpose.~~    | **Answered 2026-12-09: yes, and it must not block.** What sync removes from the device (at sign-out, or because it was deleted on another device) and what "Delete all" removes is removed from the copy too. Removing it from the copy is a separate, later step: if it fails, the deletion has still happened. A song deleted by hand on this device stays in the copy until the copy is emptied. |
| D3  | ~~Give zangodb one kept connection in phase 1 (task 1.10).~~ | **Answered 2026-12-10: no.** Task 1.10 is skipped. Task 2.1's wait covers the common case, and the case left over is described under "Risks that remain".                                                                                                                                                                                                                                           |
| D4  | The wording of the messages in task 2.7.                     | Drafts are there to choose from.                                                                                                                                                                                                                                                                                                                                                                    |
| D5  | The waiting times between releases.                          | In the release table.                                                                                                                                                                                                                                                                                                                                                                               |

## Rules for every task (read before touching anything)

- **R1.** Never delete or rewrite a record of the v4 stores (`songs`, `folders`, `themes`, `translation`). They are
  read only. The one exception is D2: a record is deleted from them when what it holds was removed by sync or by
  "Delete all", through `fromCopyToo` and `copyToo` and nothing else.
- **R2.** Never delete a player's data automatically: no orphan cleanup, no "repair" that removes a record. Never
  call `indexedDB.deleteDatabase` on the App's database.
- **R3.** Inside a transaction, `await` only Dexie calls (F6). No `fetch`, no `crypto.subtle`, no timers, no
  `parseSong`.
- **R4.** Only files in `src/lib/core/Services/Database/` import `dexie`. ESLint skips `.ts` files and Oxlint
  skips `src/lib/core/`, so a lint rule would not see it: task 1.7 enforces it with a test.
- **R5.** `songService.parseSong` writes on its input. Always pass a copy (`{ ...stored }`), as
  `sync/serviceSong.ts` does.
- **R6.** A test that builds a v4 database with zangodb must close every connection zangodb opened. zangodb never
  closes them, and they block the version change. Wrap `indexedDB.open` and close what it returned.
- **R7.** Config-driven: no branch on the game's id anywhere in this work. And nothing under `Database/` imports
  `$game`, `$core/legacyConfig` or `demoChoice`: the database's name and the game are passed in. Phase 1's
  `zangoStorage.ts` is the one exception, because it wraps the existing `Database.ts` and is deleted in phase 5.
- **R8.** Tests import App code through `test/imports.ts` where it exports what they need, and straight from
  `$core` or `$lib` otherwise, as the neighbouring tests do. Run `pnpm run test:genshin`, then `pnpm run test:sky`,
  never both at once and not beside a dev server.
- **R9.** After each task: `pnpm run check`, `pnpm run lint`, `pnpm exec vp fmt --check <changed files>`, and the
  storage tests. Full suites at the end of each phase.
- **R10.** Svelte files go through the Svelte MCP `svelte-autofixer` until it reports nothing (`AGENTS.md`).
- **R11.** Text a player reads is drafted with the `user-facing-text` skill and shown to the owner as options before
  it is translated into the twelve languages. No middle dots or em dashes in UI text.
- **R12.** One commit per task. No `Co-Authored-By` trailer. Other sessions work in this checkout: do not revert
  changes you did not make.
- **R13.** A later schema version only adds stores and indexes. It never removes or renames one, and never changes
  a key. A store that is no longer wanted is emptied and stays declared. (F13: an older build would re-create
  whatever is missing and raise the version.)
- **R14.** Never pass a light song to anything that writes a whole song. Changes to light fields go through `patch`.
- **R15.** Phase 2 is built on a branch and reaches `Dev` only when all of its tasks are done.
- **R16.** Nothing takes a lock shared between tabs and then waits for storage. Today the only such locks are the
  sync engine's (`<game>-sync` and `<game>-sync-songs`, `stores/SyncStore.svelte.ts`), so sync starts only once
  storage is ready.
- **R17.** A storage call never fails because storage is not ready yet: it waits. It fails only for an error of its
  own, or with `StorageNewer` once a newer build has changed the database.
- **R18.** Removing something from the v4 copy never decides whether a deletion happens. The deletion is its own
  transaction and touches neither the v4 stores nor `meta`. The copy is dealt with afterwards, and a failure there is
  recorded and tried again later, never reported as a failed deletion.

## Target shape

### Files

New, all under `src/lib/core/Services/Database/`:

| File                | Holds                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `songRecords.ts`    | Pure. `NOTE_FIELDS`, the record types, `split`, `join`, `newId`. Imports nothing but types.                                                                        |
| `songStorage.ts`    | The `SongStorage`, `FolderStorage` and `ThemeStorage` interfaces, and `openLibrary(databaseName, { game, knownGames })`, which gives the storages of one database. |
| `zangoStorage.ts`   | Phase 1's implementation over zangodb. Moves to `test/` in phase 2 and is deleted in phase 5.                                                                      |
| `appDatabase.ts`    | The Dexie class, its schema, `installedVersion`, `opened`, the newer-build guard.                                                                                  |
| `otherTabs.ts`      | Asks the service worker whether other tabs of the App are open.                                                                                                    |
| `dexieStorage.ts`   | Phase 2's implementation of the three interfaces.                                                                                                                  |
| `moveFromV4.ts`     | The resumable copy from the v4 stores.                                                                                                                             |
| `integrity.ts`      | The startup check that both song stores hold the same ids. Reports only.                                                                                           |
| `legacyCopy.ts`     | Reads the v4 stores, for restore and for "Download the copy".                                                                                                      |
| `localeDatabase.ts` | The locale cache, in a database of its own (`<name>_locales`).                                                                                                     |

New elsewhere:

| File                                          | Holds                                                                                                                                                                                                                |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/core/Services/library.ts`            | The one place that binds storage to the build's game: `openLibrary(storageNameOf(APP_NAME), { game: APP_NAME, knownGames })`, with the known games read from the registry. The services take their storages from it. |
| `src/lib/core/Services/storageSurvey.ts`      | Phase 1's read-only survey of the v4 stores.                                                                                                                                                                         |
| `src/lib/stores/StorageStore.svelte.ts`       | The storage state the shell shows: opening, waiting, moving (position / total), blocked, newer, failed, ready; the ids found damaged; the songs skipped.                                                             |
| `src/lib/components/shell/StorageGate.svelte` | The message for each state that needs one.                                                                                                                                                                           |
| `src/lib/appUpdate.ts`                        | `updateApp()`: makes a newer service worker take over, then reloads.                                                                                                                                                 |

Changed: `SongService.ts`, `FolderService.ts`, `ThemeService.ts`, `i18n/i18nCache.ts`, `sync/browserDevice.ts`,
`sync/device.ts`, `sync/engine.ts`, `sync/rules.ts`, `stores/SongsStore.svelte.ts`, `stores/ThemeStore.svelte.ts`,
six Song Library lookups (`music/library/publish.svelte.ts` ×2, `download.ts` ×2, `ownDownloads.svelte.ts`,
`songActions.ts`), `components/music/library/PublishPage.svelte`, `Composer.svelte`,
`components/pages/Player/playerSongFiles.ts`, `protocol/appProtocol.ts`, `core/Services/FileService.ts`,
`routes/backup/+page.svelte`, `routes/error/+page.svelte`, `routes/+layout.svelte`,
`components/shell/AppInit.svelte`, `service-worker.ts`, `telemetry/catalog/app.ts`, `test/imports.ts`,
`test/setup.ts`, `package.json`.

Deleted in phase 5: `Database.ts`, `Collection.ts`, `zangoStorage.ts`, and the `@insertish/zangodb` and `events`
dependencies.

### Records

```ts
// songRecords.ts
export const NOTE_FIELDS = [
  'tracks',
  'columns',
  'notes',
  'columnTempos',
  'songNotes',
  'composedSong',
] as const;
export type NoteField = (typeof NOTE_FIELDS)[number];

/**
 * The song's own fields except its notes, as the storage hands them out. `_light` marks it as not
 * a whole song: it survives a spread, every write of a whole song refuses it, and it is never stored.
 */
export type LightSong = Omit<SerializedSong, NoteField> & { id: string; readonly _light: true };
/** What anything that writes a whole song takes: a light song does not fit. */
export type WholeSong = SerializedSong & { _light?: never };

export type StoredFields = {
  createdAt: number | null; // null for a song moved from the v4 stores
  writtenAt: number | null;
  revision: number; // raised by every put and patch
  fromV4: IDBValidKey | null; // the v4 record this song was moved from
};
export type DerivedFields = { version: number } & Record<string, unknown>; // a cache, never the truth

export type SongDetailsRecord = {
  id: string; // primary key, always equal to song.id
  order: number; // list order, always a finite number
  game: string; // the library this song came from (see "Ready for one App for every game")
  song: Omit<LightSong, '_light'>;
  stored: StoredFields;
  derived: DerivedFields;
};
export type SongNotesRecord = { id: string; fields: Partial<Record<NoteField, unknown>> };
export type FolderRecord = {
  id: string;
  order: number;
  game: string;
  fromV4: IDBValidKey | null;
  folder: SerializedFolder;
};
export type ThemeRecord = {
  id: string;
  order: number;
  game: string;
  fromV4: IDBValidKey | null;
  theme: SerializedTheme;
};

export function split(song: WholeSong & { id: string }): {
  song: SongDetailsRecord['song'];
  fields: SongNotesRecord['fields'];
};
export function join(
  song: SongDetailsRecord['song'],
  fields: SongNotesRecord['fields']
): SerializedSong;
export function newId(): string; // what DbInstance.generateId() does today
```

- `split` walks the song's own keys once. A key in `NOTE_FIELDS` goes to `fields`, every other key to `song`. It
  copies nothing deeply. It throws when the song carries `_light`.
- `join` is `{ ...song, ...fields }`. The key order of the result can differ from what was stored. Nothing may depend
  on key order: `canonicalJson` sorts keys, and that is what content comparison uses.
- `composedSong` and `songNotes` are the note fields of the oldest formats (`test-songs/old-format-composed.json`).
- In a folder or theme envelope, the value's own `id` always equals the envelope's `id`, and it holds no `_id`.

### The storage interface

```ts
// songStorage.ts
export type SongInfo = {
  readonly game: string;
  readonly song: LightSong;
  readonly stored: StoredFields;
  readonly derived: DerivedFields;
};
type Id = string | null | undefined;

export interface SongStorage {
  /**
   * The whole song, or null. Both records read in one transaction. Null for a missing or empty id.
   * Rejects with SongDamaged when the details are there and the notes are not: never a song without notes.
   */
  get(id: Id): Promise<SerializedSong | null>;
  /** The light part only. Never reads notes. */
  info(id: Id): Promise<SongInfo | null>;
  /** Every song's light part, in list order. Never reads notes, and never leaves a song out. */
  allInfo(): Promise<SongInfo[]>;
  /** Adds a song under a new id, last in list order, and answers the id. */
  add(song: WholeSong): Promise<string>;
  /**
   * Writes the whole song under song.id, replacing what is stored: nothing is merged. Answers whether it wrote.
   * - A song that is not stored is added, last in list order; with `onlyIfStored`, nothing is written.
   * - `keepLibrary` keeps the stored song's `library` field, as an editor's save does.
   * - Rejects, before any transaction, a song with no id or with `_light`.
   */
  put(
    song: WholeSong & { id: string },
    options?: { keepLibrary?: boolean; onlyIfStored?: boolean }
  ): Promise<boolean>;
  /**
   * Changes light fields only, read and written in one transaction. `change` must be synchronous and must not
   * change the id or add a note field; it answers undefined to leave the song as it is. False with no such song.
   */
  patch(id: Id, change: (song: LightSong) => LightSong | undefined): Promise<boolean>;
  /**
   * Removes the song. With `fromCopyToo`, the v4 record it was moved from is removed afterwards, in a step
   * of its own that cannot fail the removal (D2, R18).
   */
  remove(id: Id, options?: { fromCopyToo?: boolean }): Promise<void>;
  /** Removes every song. With `copyToo`, the v4 store is emptied afterwards, in the same way (D2, R18). */
  clear(options?: { copyToo?: boolean }): Promise<void>;
  /**
   * Visits every whole song in list order, one in memory at a time. Not one transaction. A damaged song
   * is not visited; the answer lists the ids that were left out.
   */
  each(visit: (song: SerializedSong) => void | Promise<void>): Promise<{ damaged: string[] }>;
}
```

`FolderStorage` and `ThemeStorage` have `all()` (in list order), `get(id)`, `add(value)`, `put(value)`,
`remove(id, options)` and `clear(options)`, with the same two options. They take and return the folder or theme
itself; the envelope stays inside. `put` of one that is stored keeps its `order`; of a new one, puts it last. `get`
answers null for a missing or empty id (`ThemeProvider.load()` asks for the theme `''`).

The locale cache is not part of a library. `localeDatabase.ts` gives `get(id)` and `put(record)` over its own
database.

### The schema

```ts
// appDatabase.ts
this.version(1).stores({
  // The v4 stores, made by zangodb. Named here because Dexie deletes any store its schema does not
  // name (F1), and they stay named in every later version (R13). This build never writes them.
  songs: '++_id',
  folders: '++_id',
  themes: '++_id',
  translation: '++_id',
  songDetails: 'id, order',
  songNotes: 'id',
  folderRecords: 'id, order',
  themeRecords: 'id, order',
  meta: 'key',
});
```

No `.upgrade()` function. `db.version(1)` is native version 10. The `order` indexes are used only to find the
highest `order`. Lists never read through them (F16).

## Phase 0: the safety net

Nothing the App does changes in this phase.

**Built 2026-12-10:** `dexie@^4.4.7` in `dependencies`, `test/storageV4Fixture.ts` with its own test,
`test/storageFacts.test.ts` (23 tests), `test/storageHazards.test.ts` (5 tests) and `scripts/bench/saveCost.mjs`.
What it found is written into the facts table (F5, F14, F16, F17, F19), task 0.2's list (recorded v1 and VSRG v1 and
v2 can be stored too) and task 0.4 (the save cost).

### 0.1 Dexie's behaviour as tests

- Add `dexie@^4.4.7` to `dependencies`. No App code imports it yet.
- `test/storageFacts.test.ts`: one test for each of F1, F2, F5, F6, F8, F9, F13, F14, F15, F16, F19 and F20,
  against a v4 database built by task 0.2. These fail the build if a Dexie update changes what the plan relies on.
  - F13 is tested with a newer version that **removes** a store, which is what triggers it. A newer version that
    only adds does not, and is a separate test.
- **Done when** the tests pass in both games.

### 0.2 A real v4 database to test against

- `test/storageV4Fixture.ts`: `buildV4Database(name, options)` creates the database **with zangodb itself**, as
  `Database.ts` does (version 4, four stores, no indexes), fills it, closes every connection (R6), and returns what
  it inserted, in order. It holds:
  - one song of every type and format version that can be stored: composed v1 to v5, recorded v1 to v4, VSRG v1 to
    v3, and the oldest format with `songNotes` and `composedSong`. Take them from `test/fixtures/<Game>` and
    `test-songs/`, or build them with `test/builders.ts`;
  - one legacy song with no `id`, no `type` and no `folderId`;
  - a song with no `data.appName`, one whose `appName` is not a known game, and one whose `appName` is the other
    game's;
  - two songs that share an `id`;
  - a song whose `id` is a number, and one whose `id` is an empty string;
  - a record whose `_id` is a string, and one whose `_id` is a date;
  - a song stored as v3 and then saved as v5 through zangodb's `update`, so it carries leftover `columns`;
  - a song the App cannot read (`version: 999`), one with a field whose value is `undefined`, and one that
    carries a stray `_light: true`;
  - songs in two folders, a VSRG chart whose `audioSongId` is another song, a song with a `library` note;
  - folders, one of them with no `id`; themes, one in the legacy shape with its id under `other.id`, one with no
    `other` at all;
  - a `translation` record.
- With `options.sameNameLegacy`, it also holds two id-less songs with the same name. They are an option because
  they make today's `getSongs()` hang (F17).
- A second builder, `buildLargeV4Database(name, count, bytes)`, for the timing tests.
- **Done when** a test reads the fixture back with zangodb and gets what was inserted.

### 0.3 Today's behaviour, written down as tests

- `test/storageHazards.test.ts`, against the current `songService`. Each test **asserts what happens today**, with
  a comment naming the task that flips it. Do not use `it.fails`: it would also pass on a timeout.
  - With two id-less songs of the same name, `getSongs()` has not resolved after 2 s (flips in 2.11: both are
    listed, under different ids).
  - A rename that reads, then a save, then the rename's write: the old notes come back (changes in 1.3: `patch`
    never writes notes, so the saved notes stay, and only the save's light fields are lost until 2.11).
  - A save leaves the fields the song no longer has (flips in 1.3, when `updateSong` moves onto `put`).
  - Reading the songs of a library with one id-less song writes to the database (flips in 2.11).
  - `updateSong` of an id that is not stored writes nothing. **This one never flips:** the sync engine relies on
    it.
- **Done when** all five pass as written.

### 0.4 The save benchmark, kept

- Commit the 2026-12-09 benchmark as `scripts/bench/saveCost.mjs` with a short header on how to run it: a production
  build of one game, Save clicked 20 times, with 1 song and with 100 songs stored. Record today's numbers in the
  header (7 ms and 515 ms of CPU for a 41 KB song with 1 and 77 songs stored).
- **Done when** it runs from a clean checkout following its header.
- **Measured 2026-12-10, and the number to compare later phases with:** about 7 ms of CPU per save with 1 song
  stored and about 110 ms with 100 (56 MB allocated per save, 180 ms from click to saved, no task over 50 ms). Sky:
  8 ms and 130 ms. **The 515 ms of 2026-12-09 did not come back:** the same throwaway script, rerun unchanged, gave
  89 ms with 91 songs, and its 2026-12-09 trace shows a machine that was busy (the page's idle time alone cost three
  times as much). The script's header has the details, and prints thread time beside CPU time so a busy machine
  shows.

## Phase 1: one storage interface, zangodb underneath

Ships on its own. Nothing on disk changes shape. **One behaviour changes on purpose: a save replaces the stored
song** instead of merging into it, so fields the song no longer has are removed.

### 1.1 `songRecords.ts`

- Write the types, `split`, `join` and `newId` as above. `DbInstance.generateId()` calls `newId`.
- `test/storageRecords.test.ts`:
  - `join(split(song))` equals `song` for every fixture song and for 500 generated songs (random types, random
    extra fields, `undefined` values);
  - `split(song).song` holds no note field and `fields` holds only note fields;
  - a song with none of the note fields gives empty `fields`;
  - `split` of a song carrying `_light` throws;
  - a type test: a `LightSong` is not assignable to `WholeSong`.
- **Done when** the tests pass.

### 1.2 The interface and its zangodb implementation

- `songStorage.ts`: the interfaces and `openLibrary(databaseName, { game, knownGames })`. `zangoStorage.ts`: the
  implementation over the existing `DbInstance`. `library.ts` binds the build's game. In this phase `openLibrary`
  can only answer for the build's own database, because `Database.ts` opens that one when it is imported.
  - `get`, `info`, `patch`, `remove` answer null or false for a missing or empty id without calling zangodb.
    (Today `Composer.svelte` and `FileService.prepareSongDownload` pass a null id and rely on "no such song".)
  - `add` and `put` reject `_light`. `put` rejects a song with no id.
  - `put` replaces: fields the stored song has and the new one does not are removed with `$unset`, which leaves no
    key behind (F17). A song that is not stored is inserted, or, with `onlyIfStored`, left alone.
  - `patch` reads the whole stored song, hands `change` its light part with `_light`, and writes the answer's
    fields over the stored song **with `_light` removed and the note fields kept**. Light fields the answer no
    longer has are removed with `$unset`. It is not yet one transaction; say so in a comment.
  - `allInfo` and `each` read everything, as today, in `_id` order. `ensureMigration` moves here unchanged.
    `allInfo` removes the note fields and adds `_light`.
  - `info`'s `game` follows the rule of "Ready for one App for every game", worked out as it is read: nothing is
    stamped on the v4 records.
  - `info`'s `stored` is `{ createdAt: null, writtenAt: null, revision: 0, fromV4: null }` and `derived` is
    `{ version: 0 }`.
  - `fromCopyToo` and `copyToo` do nothing here: the v4 stores are the library.
- `test/storageContract.ts`: one suite, `describeStorage(name, make)`, that any implementation must pass:
  - add, get, put replacing, put adding, put with `onlyIfStored` of a song that is not stored (nothing written,
    answers false), `keepLibrary`, remove, clear;
  - patch, and its three refusals (a promise, another id, a note field); **after a patch the stored record has no
    `_light` and its notes are unchanged**;
  - **`put(info.song)`, `put({ ...info.song, name: 'x' })` and `add(info.song)` reject, and the stored notes are
    still there**;
  - list order after adds, removes and a `put` of a stored song (it keeps its place);
  - `each` visiting everything once; `get`, `info`, `patch`, `remove` with `null`, `undefined` and `''`;
  - a song with `undefined` fields;
  - `info.game`: a song with a known `appName` has it; one with none, or an unknown one, has the library's game;
    and (from phase 2) a song saved again with no `appName` keeps the `game` it had;
  - folders and themes: add, put, **rename keeps its place**, remove, clear, order, `get('')`.
- `test/storageZango.test.ts` runs it against `zangoStorage`.
- The hazard tests of 0.3 do not change here: they test `songService`, which moves in 1.3.
- **Done when** the contract suite passes on zangodb.
- **As built (2026-12-10), where the plan left room:**
  - `put` and `patch` pick the stored record by its `_id` and change that record only. When two records share an
    `id`, the second is left as it is. (Today's update by `id` overwrites both with the same song.) `remove` still
    removes every record with that `id`.
  - `patch` answers `true` when `change` answers `undefined`: the song is there and was left as asked.
  - A field whose value is `undefined` is written as an own key; only a field that is absent is removed.
  - A stray stored `_light` is not handed out, and the next `put` or `patch` removes it from the record.
  - `put` and `patch` refuse a field name that zangodb would read as a path (one holding a `.`, starting with `$`,
    or `__proto__`).
  - `add` does not change the object it is given. The services set the id on it, as they always did.
  - Folders and themes share one `ValueStorage<T>` interface. Its `put` replaces, and adds one that is not stored.

### 1.3 The services move onto the interface

- `src/lib/core/Services/library.ts` exports the build's library. Every service below takes its storage from it, so
  the game is bound in this one file.
- `SongService`: keep every public method name, so the 46 source files and 35 test files that call it compile
  unchanged. Inside:
  - `getSongById` → `storage.get`; `addSong` → `storage.add`; `removeSong` → `storage.remove`;
    `_clearAll` → `storage.clear`;
  - `updateSong(id, data)` → `storage.put({ ...data, id }, { onlyIfStored: true })`, and `updateEditedSong` the
    same with `keepLibrary`. **A save of a song that is not stored writes nothing, as today.**
  - `renameSong`, `setSongFolder`, `setSongLibrary` → `storage.patch`;
  - `getSongs` → collects `storage.each`; `getStorableSongs` → `storage.allInfo` mapped to `SongStorable`;
  - new: `getSongInfo(id)`, `getSongInfos()` and `eachSong(visit)`.
  - Its write methods take `WholeSong`, so a light song does not compile there.
  - **`settingsService.setLastStateEdit(Date.now())` stays exactly where it is today:** in `addSong`, and in
    `updateSong` and everything that goes through it (rename, folder, library note, an editor's save). It drives the
    reminder to back up.
  - Remove the public `songCollection` field.
- `SongsStore.updateSong` with a song that has no id calls `this.addSong(song)`, so that sync hears of the new
  song. Today that branch calls `updateSong(null!, …)`.
- `FolderService` gains `putFolder(folder)` and loses `foldersCollection`.
- `ThemeService` moves to its storage; its legacy-id reading stays, with `theme.other?.id`: today it throws on a
  theme with no `other`. **Remove `ThemeService.removeTheme(query)` and `ThemeStore.removeTheme(query)`**: they take
  a zangodb query, and nothing calls them.
- `I18nCache` keeps its store in this phase. It moves in task 2.2.
- `sync/browserDevice.ts` uses the **storages directly**, not the services, so that what sync writes does not reset
  the backup reminder (as today):
  - `writeSong` → `songStorage.put` (it adds a song that is not stored, as its own insert-or-update does today);
    its gone-fields code is deleted;
  - `writeFolder` → `folderStorage.put` (it must be able to add a folder under an id the Account gave);
  - `removeFolder` → `folderStorage.remove`, then `songStorage.allInfo()` and a `patch` of `folderId` for each song
    in it. Today it reads every whole song and writes each back whole;
  - `removeSong` → `songStorage.remove(id, { fromCopyToo: true })` and `removeFolder` the same (D2);
    `copySong` stays on `songService`.
- "Delete all songs and folders" and "Delete all themes" (`_DANGEROUS_CLEAR_ALL_SONGS`,
  `_DANGEROUS_CLEAR_ALL_FOLDERS`, the theme store's) pass `copyToo`. A song, folder or theme deleted by hand
  (`SongsStore.removeAsked` and the like) does not pass `fromCopyToo`.
- **Done when** `Database.ts` is imported only by `zangoStorage.ts` and `i18nCache.ts`, and both suites pass.
- **As built (2026-12-10):**
  - A null or empty id means "no such item" for every read, write and removal. Before, zangodb's `{ id: null }`
    matched every record with no id, so removing a folder with a null id removed every folder that had none. A song
    stored under the id `''` is listed but cannot be opened, renamed or removed until the move of phase 2 gives it
    an id. No data is lost in either case.
  - `updateFolder` and `updateTheme` write `{ ...stored, ...data }` and write nothing when nothing is stored under
    that id. That includes a theme in the legacy shape, whose id is only under `other.id`: its changes are dropped,
    as before. The move of phase 2 fixes it by giving every theme its own `id`.
  - A library note that becomes empty is stored as an own `library: undefined`, the shape every earlier build wrote.
  - `SongsStore.updateSong` of a song with no id adds it and sets the id on the song, so its next save writes over
    it. Before, that branch merged the save into every stored song that had no id.
  - `browserDevice.removeFolder` takes a song out of the folder only if it is still in it when the patch runs.
  - Pinned by `test/storageServices.test.ts`, with every case of the reminder to back up.

### 1.4 Lists stop asking for whole songs

- `SongsStore.sync` uses `getSongInfos()`. Its work runs inside a debouncer, so today a failed read is an unhandled
  rejection that `AppInit`'s `.catch` never sees. Catch inside the debounced function and hand the error to
  `StorageStore` (task 1.8).
- Six Song Library lookups read `id`, `name` and `library` from `getSongInfos()`: `publish.svelte.ts` ×2,
  `download.ts` ×2, `ownDownloads.svelte.ts`, `songActions.ts`. Tests that spy on `songService.getSongs` for one of
  them (`test/publish.test.ts` does, for `forgetPublished`) spy on `getSongInfos`.
- **`PublishPage.svelte` keeps whole songs.** Its picker runs `workedOutFacts(song)`, which needs the notes. Move
  it to `eachSong`, which gives it one song at a time.
- The import matcher's `DeviceItems.songs` becomes an `each`-style visitor, so it hashes one song at a time.
- `playerSongFiles.ts` (backup download), `appProtocol.ts` and `routes/backup/+page.svelte` keep reading whole
  songs, through `eachSong`. The backup download tells the person when `each` left damaged songs out. (In phase 1
  nothing can be damaged, so the list only reaches the caller's code. The message is written with the others of
  task 2.7.)
- With zangodb underneath this changes no speed yet. It is the change that phase 2 makes fast.
- **Done when** a test with a counting fake storage shows that showing the song list, and each of the six
  lookups, calls `allInfo` and never `get` or `each`, and the publish picker still shows each song's facts.
- **As built (2026-12-10):**
  - `getSongs()` has no caller left under `src/`. `SongsStore.sync` already read through `getStorableSongs()`,
    which is built on `allInfo`.
  - The song list reads inside a debouncer. Its failure, and the folder list's, now reach
    `storageStore.readFailed` with the list's own read, which **Try again** runs. The theme list's other failures
    are not told to the store: the `failed` message speaks of songs.
  - Six `getSongById` callers read only a name or "is it there" (`FoldersStore`, `Composer` at its rename,
    `share.svelte.ts`, `VsrgGenerateDialog`, `editorGone`, `sharedSong`). They were left on the whole read on
    purpose: in phase 2 `get` refuses a damaged song where `info` does not, and that difference should be chosen
    for each, not fallen into.
  - The import matcher keeps one old oddity: a stored song that cannot be hashed fails the whole matching, while a
    read that fails matches nothing.
  - The backup page hands the stored song itself to `parseSong`, which writes on it, and that object goes into the
    backup (against R5). Unchanged, because a copy would change what the backup holds. To be decided.

### 1.5 The editors' save path

- `Composer.svelte` `updateSong`: replace `songService.getSongById(songToSave.id!)` with
  `songService.getSongInfo(songToSave.id)` for "does it exist, and which folder is it in". A song with no id is
  "not stored", as today.
- `routes/vsrg-composer/+page.svelte` needs no change: it saves through `songsStore.updateSong`.
- **Done when** `test/composer*.test.ts` and `test/editorSignedOut.test.ts` pass.

### 1.6 Sync reads light songs where it only needs light songs

- `sync/rules.ts`: narrow the parameter types of `movingTogether`, `foldersOfSyncedSongs`, `folderLeftEffect` and
  `chartSongOf` to `Pick<SerializedSong, 'id' | 'folderId' | 'type'> & { audioSongId?: unknown }`. The compiler then
  proves they read no notes.
- `sync/device.ts`: add `infos(): Promise<LightSong[]>` and `patchSong(id, change)` to `DeviceLibrary`, in
  `browserDevice` and in the in-memory device the tests use. `writeSong` and `copySong` take `WholeSong`.
  - **The in-memory `infos()` removes the note fields and adds `_light`; its `writeSong` and `copySong` reject
    `_light`; its `patchSong` removes `_light` and keeps the notes.** A call site that writes a light song back
    then fails a test.
- `sync/engine.ts`: the ten `this.device.songs()` calls (lines 910, 1106, 1131, 1230, 1773, 1787, 2160, 2207, 2218,
  2293 on 2026-12-09) become `this.device.infos()`. At 1773–1779, the songs leaving a folder are written with
  `patchSong(id, song => ({ ...song, folderId: null }))`, not a whole-song write. `device.song(id)` calls stay.
  `writeNoted` is not changed.
- **Done when** `test/sync*.test.ts`, `test/versionChoice.test.ts`, `test/musicDemo.test.ts` and
  `test/musicSwitch.test.ts` pass, and `songs()` has no caller left in the engine.
- **As built (2026-12-10):** none of the ten sites needed whole songs. `songs()` is gone from `DeviceLibrary` and
  `browserDevice`, and stays on the in-memory device for the tests to look at it. The folder-leave patch no longer
  brings back a song deleted meanwhile, and leaves a song that moved to another folder where it is.
  `test/syncLightReads.test.ts` counts the engine's reads, so a slide back to whole reads fails.

### 1.7 The import boundary, as a test

- `test/storageBoundary.test.ts`: reads every file under `src/` and fails when:
  - one outside `src/lib/core/Services/Database/` imports `dexie`, `@insertish/zangodb`, `Database.ts` or
    `Collection.ts` (`i18nCache.ts` is allowed `Database.ts` until task 2.2);
  - one inside it, other than `zangoStorage.ts`, `Database.ts` and `Collection.ts`, imports `$game`,
    `$core/legacyConfig` or `demoChoice` (R7).
- **Done when** it passes, and fails when a stray import is added.

### 1.8 A build that cannot open the database says so, and can update

After phase 2 ships, a tab still on this build fails to open the database (F4). Today that shows an empty list.

- `installedVersion(name)`, in a small module of its own that phase 2 reuses: `indexedDB.databases()` where the
  browser has it. Otherwise a raw `indexedDB.open(name)` with no version: when `onupgradeneeded` fires the database
  did not exist, so abort that transaction and answer `undefined`. It never deletes anything (R2). An empty shell
  left behind by a browser that does not clean up after the abort is harmless: the next open creates the stores.
  **As built:** it answers `undefined` only when it knows the database is missing. When IndexedDB fails or does not
  answer within 3 s (a raw open can queue behind another tab's pending version change, F12), it rejects with
  `InstalledVersionUnknown`. A caller decides what "could not tell" means: it is never read as "newer".
- `zangoStorage`: when any call fails, read `installedVersion`. Above 4 means a newer build changed the database:
  set `StorageStore` to `newer`. Do not match on the error's text.
- `src/lib/appUpdate.ts`, `updateApp()`. A plain reload is not enough: a waiting worker only takes over when told
  to (`serviceWorkerRegistration.ts`). (Online, the pages are fetched network-first, so a plain reload usually does
  reach the new build; offline, or when the network fails, the old worker goes on serving the old one.) In order:
  1. No service worker support, or no registration: reload.
  2. `registration.update()`. If it fails (no connection), say so and stop: "Connect to the internet, then try
     again." **As built:** unless a worker from an earlier visit is already waiting, which then takes over with no
     network (step 4).
  3. If a worker is `installing`, wait until it is `installed`.
  4. If a worker is `waiting`: listen for `controllerchange` **first**, then post `SKIP_WAITING`, and reload when
     the controller changes, or after 5 s whichever comes first.
  5. If none is waiting or installing, the newest worker already controls the page: reload.
  - **As built:** `updateApp()` shows nothing. It answers `'reloading'` or `'offline'` and the caller says it.
    Every wait has a limit (30 s for the check, 60 s for an install, 5 s for the takeover), and calls made while
    one runs share it. It does not set the `_repeat_update_notice` flag the old update prompt sets.
- `service-worker.ts`, `reportUpdateStatus`, which task 2.1 will ask about other tabs (F21):
  - count a window at the scope's address **without its trailing slash** too (the single-domain Beta's home page);
  - when it cannot tell which window asked, answer `hasOtherClients: false`, so that a tab is never made to wait
    for itself.
- `StorageGate.svelte`, mounted in `routes/+layout.svelte`, shows for `newer`: that this is an older version of the
  App, that the songs are safe, and an **Update** button that calls `updateApp()`. Draft wording (R11): "This is an
  older version of the App. Your songs are safe. Update to see them."
- **Done when** a test that raises the database's version first shows the message; in a browser the button
  reaches a newer build in each of the cases 3, 4 and 5; and no list shows empty without the message.
- **As built (2026-12-10):**
  - `Library` has a `status` (`state`, `watch`), typed with every state of task 2.1. This build only makes `ready`
    and `newer`. `StorageStore` follows it and adds `failed` for a list that could not be read (`readFailed`,
    `retry`).
  - `newer` covers the App with a dialog that cannot be closed: every save would fail, so the one useful thing is
    **Update**. `failed` is a notice across the top that stays until a try reads the lists; playing, settings and
    help keep working under it.
  - Seen in headless Chromium on a production build: with the database raised to 10, the cover appears and the
    records are untouched.
  - Both are drawn over the "rotate your device" screen (owner, 2026-12-10). The cover is a foremost dialog
    (`DialogModal.foremost`, new in `DialogFrame`): over that screen and over every other frame, and it keeps the
    focus when a question opens under it. The notice is lifted over that screen only while that screen is up.
  - **Wording (R11):** the owner kept the wording below on 2026-12-10, and the eight strings were translated into
    the eleven other languages the same day (by Antigravity on Gemini 4 Hydrogen, each checked against the file's
    own words for the App, songs, update and try again).
    - Heading: "This version is out of date" / "Update to see your songs" / "Update needed".
    - Text: "A newer version of the App has been opened on this device. Your songs are safe. Update to see them."
      / "This is an older version of the App. Your songs are safe. Update to see them." / "Your songs are safe, but
      this page is too old to read them. Update to see them."
    - Button: "Update", and "Updating…" while it runs.
    - When the update cannot be fetched: "The update could not be downloaded. Check your connection, then try
      again." / "Connect to the internet, then try again."
    - `failed`: "Couldn't load your songs" with "They have not been deleted. Try again to load them." and the
      button "Try again".
  - **Still to do in a browser, by a person:** the Update button reaching a newer build in cases 3, 4 and 5 (two
    deploys are needed), the offline line, a phone in both orientations, a screen reader.

### 1.9 A read-only survey of real libraries

The move in phase 2 cannot be undone. This task measures, on real devices, the things it relies on.

- `src/lib/core/Services/storageSurvey.ts` (outside `Database/`, because it uses `parseSong`): once per device,
  when the page is idle after start, visit the v4 songs one at a time and count:
  - songs, folders and themes; total size and the largest song, each as a size band;
  - songs with no `id`, with an `id` that is not a non-empty string, and ids shared by more than one song;
  - records whose `_id` is not a number;
  - songs for which `join(split(song))` does not equal the song, and songs that carry `_light`;
  - songs `parseSong` cannot read (R5), and songs with leftover note fields of an older format;
  - songs whose `data.appName` is missing, is not a known game, or is another known game. The first two are the
    songs that depend on the `game` stamp.
- It writes nothing to the database. It sends the counts, and nothing else, as `app.storage.survey.*` events, under
  the player's telemetry choice. A flag in `localStorage` stops it from running twice.
- **Done when** it runs on the fixture of 0.2 and reports each count correctly.
- **As built (2026-12-10):**
  - It reads through `Database/rawReader.ts`: the database opened with no version, read-only, one record per
    transaction, closed on `versionchange`. Phase 2's `legacyCopy.ts` can read the v4 copy with it.
  - It starts 20 s after the shell mounts. Each song is two steps, its checks and its `parseSong`, and each step
    waits for an idle period with at least 20 ms of room, so a page that is animating (a song playing) is left
    alone. A step is let through after 2 s at the latest. A browser with no idle callback gets one step every
    250 ms.
  - Every count is sent as a band word (`none`, `one`, `few`, `many`; `upto10` … `over500`; sizes `upto1k` …
    `over100m`) with the exact count beside it as the event's value. Sizes are bands only. Two more events:
    `app.storage.survey.took` (the time it cost) and `app.storage.survey.failed`.
  - The flag is `<database>_storage_survey` in `localStorage`. A try is counted before anything is read, and after
    three tries it stops for good, so a library that breaks the survey cannot rerun it forever.
  - Usage events have no off switch in the App: they carry the visit, not the person, and the person's choice only
    decides whether a device ID goes with them. The survey sends through the same `emit`, so it follows that rule.
    A build with no Collector reads nothing and sends nothing.
  - The Collector keeps these events as it is: it has no list of names (`collector/src/features/events/rules.ts`).
  - "Leftover note fields" means a note field the song's own format does not read: `columns` on a composed v4 or
    v5, `notes` on a recorded v3 or v4, and so on. The oldest format is left out of the three `appName` counts,
    because it is Sky's by definition.

### 1.10 (Skipped: D3 was answered no) One kept connection for zangodb

Not done. Kept here so the task numbers stay as the reviews cite them.

- Give the `ZangoDb.Db` instance a `_getConn` that opens once and hands the same connection to every operation, and
  reopens when the connection's `close` event fires.
- Test: with a version-10 open pending from a second connection, a save still completes (F12's last line).

### 1.11 Phase 1 verification

- Both suites, `check`, lint, format check.
- The benchmark of 0.4 gives the same numbers as before, within noise.
- **Results (2026-12-10):**
  - `check` 0 errors, lint clean, the changed files formatted. Both suites pass except tests of three files that
    other sessions were changing at the time (`profilePages`, `songSheet`, and the slow
    `composerInstrumentPanel` audition test on Sky, which passes alone).
  - The benchmark is faster, not the same: about 7.8 ms with 1 song stored and **75 ms with 100** (it was 110),
    38 MB allocated per save (56), 119 ms from click to saved (182). A save now scans the library twice instead of
    three times, and writes by the record's key. One run, on a quiet machine.
  - In headless Chromium, on a production build of Genshin: 100 songs imported on the backup page, opened and
    saved in the Composer; an old-format song saved once is stored in the current format with the old fields gone,
    under the same key; a song with no id gets one when the lists are read; the cover of task 1.8.
  - **Not done, and the owner's:** the same in Sky; rename, folder, delete, backup download and the publish picker
    through the interface; everything signed in with sync on; Firefox and Safari.
  - **Not committed.** R12 asks for one commit per task, but other sessions' unfinished work shares the checkout
    and three of these files (`Composer.svelte`, the English locale, `static/locales/en.json`).
- In a browser, in both games: make, save, rename, move to a folder, delete, import a backup, download a backup,
  publish a song with the picker. Signed in with sync on: save, rename, delete on another device, sign out.

## Phase 2: Dexie, the two stores, and the move from v4

Built on a branch (R15). Ships after phase 1 has been on main and the survey of 1.9 has been read. This is the
phase that touches players' data.

### 2.1 The database, the guard, and waiting for other tabs

- `appDatabase.ts`: the Dexie class with the schema above, made for a database name it is given, with
  `autoOpen: false`. `VERSION = 1`. Its guard state belongs to the instance, so two libraries can be open at once.
  `StorageStore` follows the library the App uses.
- `opened()`, called by every storage method. **One run at a time:** calls made while it is running share its
  promise.
  1. If the state is `newer`, reject with `StorageNewer`.
  2. If the database is open, answer it.
  3. Read `installedVersion` (task 1.8). If `Math.floor(installed / 10) > VERSION`, set `newer` and reject. **Dexie
     has not touched the database yet** (F13).
  4. If the database exists and its version is below this build's, the open would change the version. Wait for
     `noOtherTabs()` first (below).
  5. `db.open()`. If it fails for any reason but `StorageNewer`, set the state to `failed`, **stay pending**, and try
     again when the player presses **Try again** (R17). The reads the App makes at start then complete by themselves.
- `db.on('ready', …, true)`: the same version check on `db.backendDB().version`. It **sets the `newer` state
  itself**, then throws `StorageNewer`. This covers the opens Dexie makes on its own (F14).
- `db.on('versionchange', …)`: close with `{ disableAutoOpen: true }`, set `newer`, return `false`.
- `db.on('blocked', …)`: set the state to `blocked`.
- A storage call that fails with `DatabaseClosedError` (F15) is tried once more after `opened()`. Writes are
  safe to repeat: each is one transaction, and `add` makes its id before the transaction. A repeat can raise
  `revision` by two; nothing reads it as a count. `each` repeats the one read that failed, never the whole visit.
- `otherTabs.ts`, `noOtherTabs()`:
  - On every ask, take `navigator.serviceWorker.controller`, or with none the registration's `active` worker
    (F21). Ask for the registration **by the App's base address with its trailing slash**: on the single-domain
    Beta's home page (`…/genshinMusic`, outside the worker's scope) `getRegistration()` with no address answers
    nothing. Send it the existing `GET_UPDATE_STATUS` message, which answers `hasOtherClients`.
  - While it answers true, set the state to `waiting` and ask again every 2 s and when the page gets focus.
  - With no service worker, no active worker, or no answer within 1 s, go on.
  - It does not tell old tabs from new ones. Two new tabs each wait for the other to close. That costs one
    needless wait, once per device, and keeps the rule simple.
  - While the state is not `ready`, `AppInit` does not raise its "update available" question: it would open over
    the gate.
- Tests:
  - F5's two cases (a tab open while a newer build upgrades; a fresh stale instance): nothing is written;
  - F13, against a newer version that **removed** a store: refused before opening, and the native version and the
    stores are unchanged. And against one that only added: refused, by either check;
  - F14: a raw `db.open()` on a stale instance is refused by the `ready` subscriber, **and the state is `newer`
    afterwards**;
  - F15: after `db.close({ disableAutoOpen: false })`, the next storage call works;
  - twenty storage calls made at once before the first open cause one `installedVersion` read and one `db.open()`;
  - an open that fails, then succeeds on **Try again**: a call made before the failure completes;
  - `installedVersion` of a database that does not exist creates none;
  - `noOtherTabs` with a fake service worker: waits while true, goes on when false, goes on with none, and uses the
    registration's active worker when there is no controller.
- **Done when** those tests pass.
- **As built (2026-12-10):**
  - `AppDatabase` (`appDatabase.ts`) exports `VERSION`, `SCHEMA`, and the class: `new AppDatabase(name, options)`,
    `status` (a `StorageStatusCell` of its own, starting at `opening`), `opened(): Promise<this>`, `retry(): boolean`
    and `call(work)`. Options, all optional: `indexedDB` and `IDBKeyRange` (Dexie's own by default; the installed
    version is read from the same factory), `installedVersion`, `waitForOtherTabs(onWaiting)`, and `appBase` for the
    default wait. `LibraryOptions` gained `appBase`, and `Library` gained `retry()` (it does nothing on zangodb).
  - **`opened()` never sets `ready`.** The guard sets `newer` at any time, and `waiting`, `blocked` and `failed`
    only while one of its opens runs. When the open works it puts back the state it found when the open began, if
    one of its own is in its place: the first open leaves `opening`, a reopen after a close (F15) leaves `ready` or
    `moving` as they were, with the same `progress`. A failed reopen is `failed`, and Try again puts the earlier
    state back while it opens again. The move (2.3) sets `moving`, `ready` and its own `failed` on `status`; a state
    it sets while an open runs is left alone.
  - `StorageStatus` gained `failure` (kept only with `failed`) and `progress` (kept only with `moving`), both set
    through `status.set(state, {failure, progress})`. `watch` listeners hear a change of any of the three.
  - `installedVersion` rejecting (`InstalledVersionUnknown`) is a failed open: `failed`, and Dexie opens nothing.
  - After a wait for other tabs, the installed version is read again before Dexie opens: another tab may have
    changed it meanwhile. A wait that did not wait (no other tabs) costs no second read.
  - `call()` runs `work` once more only after `DatabaseClosedError`. After Dexie's own reopen of a dead connection
    (F14) a call is rejected with `StorageNewer` straight from the `ready` check, as F14 says.
  - **The `versionchange` handler sets `newer` only for a deletion or a version beyond this build's major.** The
    plan said always. A change within the major (only a build breaking R13 makes one, F13) is not a newer build,
    and calling it one would lock the newest build out with an Update that cannot help. It closes, and the next call
    reopens through `opened()`. This also matters inside one page: Dexie fires `versionchange` on every other
    instance of the same name when an open is blocked (`_fireOnBlocked`), with the version that open asked for.
  - **Where the plan was wrong:** "a raw `db.open()` on a stale instance" can only be tested on a fresh instance.
    On an instance whose connection died with no event, `db.open()` answers at once without opening (Dexie still
    holds the dead connection); the reopen comes on the next table call, through Dexie's own InvalidStateError
    path. Both are tested. And fake-indexeddb's forced close fires `close` only once the connection's transactions
    are over, so a test must wait for it.
  - `otherTabs.ts`, `noOtherTabs({appBase, onWaiting, environment})`: `appBase` is SvelteKit's `base` or a URL, and
    a trailing slash is added. With none, the registration of the page's own address is asked. It posts
    `{type: 'GET_UPDATE_STATUS'}` with no `clientVersion` (the worker then calls the client stale; only
    `hasOtherClients === true` is read, and anything else goes on). The 1 s limit covers `getRegistration` too.
    `onWaiting` is called once. Every browser part (container, channel, timers, focus) is in `environment`.
  - Tests: `test/storageAppDatabase.test.ts` (27) and `test/storageOtherTabs.test.ts` (11). `vp fmt` ignores
    `src/lib/core/` and `test/`, so the format check has nothing to check there; the files follow their neighbours.

### 2.2 The Dexie implementation

- `dexieStorage.ts`. Song methods start with `await opened()` and `await moved()` (task 2.3). `moved()` **never
  rejects** (R17): while the move has failed it stays pending, and it resolves when a retry finishes.
  - Folder and theme methods wait only for step A of the move.
- The methods:
  - `get`: one read transaction over `songDetails` and `songNotes`; `join`. With details and no notes, reject with
    `SongDamaged`.
  - `info`, `allInfo`: `songDetails` only. `allInfo` is `toArray()` sorted in memory by `order`, then `id`. It adds
    `_light`.
  - `add`, `put`: reject a missing id (`put`) or `_light` first. `split` outside the transaction. Then one `rw`
    transaction over both stores:
    - read the existing details record; with none and `onlyIfStored`, write nothing and answer false;
    - `order` = the existing one, or `max(Date.now(), highest order + 1)`, the highest read through the index
      inside the transaction. Throw if the result is not a finite number;
    - `stored` = `createdAt` and `fromV4` kept, or now and null; `writtenAt` now; `revision` + 1;
    - `derived` = `{ version: 0 }`;
    - `game` by the rule: the song's `data.appName` when it is one of `knownGames`, else the existing record's
      `game`, else the library's;
    - `song.library` from the existing record when `keepLibrary`;
    - `put` both records.
  - `patch`: one `rw` transaction over `songDetails`. Reject before writing when `change` returns a thenable, a
    different id, or a note field. Remove `_light` before writing.
  - `remove`, `clear`: both stores in one transaction. That transaction is the deletion, and it touches nothing
    else (R18).
  - **Removing from the v4 copy** (`fromCopyToo`, `copyToo`), apart from the deletion:
    1. Read `stored.fromV4`. With no key there (a song made after the move), there is nothing more to do.
    2. Note the intent: one transaction adds the key to the list `copyToRemove` in `meta` (or sets `copyToClear`
       for a store). **If this fails, go on anyway.**
    3. The deletion, in its own transaction. Once it has committed, `remove` answers. **It does not wait for what
       follows**, and nothing that follows can fail it.
    4. A further transaction deletes that v4 record (or empties the v4 store) and takes it off the list.
    5. At every start after the move, the list is gone through again. A key is removed from the copy only when no
       details record still has it as `fromV4`: if the deletion of step 3 never happened, the copy keeps the
       record and the key is taken off the list.
    - Steps 2, 4 and 5 are logged and counted when they fail. None of them is reported as a failed deletion.
    - The same for folders and themes, by their `fromV4`.
    - `purged()` answers when the steps after the deletion have settled, for the tests and for sign-out's own
      "done".
  - `each`: read the ids in order, then `get` one at a time, leaving out and listing the damaged.
- `localeDatabase.ts`: a Dexie database of its own, `<name>_locales`, with one store `locales: 'id'`. `I18nCache`
  moves to it. It waits for nothing else: not the guard, not the move, not the gate. After the move is done, copy
  the v4 `translation` records into it once, so that a player who is offline keeps their language.
- Tests:
  - `test/storageDexie.test.ts` runs the contract suite of 1.2.
  - `test/storageDifferential.test.ts`: 200 seeded random sequences of operations run against `zangoStorage` and
    `dexieStorage`; after every step `get` of every id, and `allInfo` (ids, order, songs), must be equal.
  - A write that throws between the two `put`s leaves both stores as they were. So does a `patch` whose `change`
    throws.
  - Counting reads: `allInfo` and `info` never touch `songNotes`.
  - A details record written by hand with `order: NaN` is still listed (last), and is counted in telemetry.
  - A details record with no notes record: `get` rejects with `SongDamaged`, `each` leaves it out and names it.
  - **Removal from the copy never blocks** (R18), with the v4 store made to fail:
    - `remove(id, { fromCopyToo: true })` resolves, the song is gone from both stores, and its v4 key is in
      `copyToRemove`;
    - with `meta` made to fail as well, `remove` still resolves and the song is still gone;
    - at the next start the v4 record is removed and the list is empty;
    - the page closed right after the deletion committed: the next start removes the v4 record;
    - the intent noted but the deletion failed: the song and its v4 record are both still there after the next
      start, and the list is empty;
    - `remove(id)` with no option leaves the v4 record;
    - `remove` resolves before the purge has finished (a purge that never settles does not hold it);
    - `clear({ copyToo: true })` the same, with `copyToClear`.
  - **Two libraries open at once** (`openLibrary('Genshin', …)` and `openLibrary('Sky', …)` in one test, whichever
    game the test run is for): a write to one is not in the other, and each moves from its own v4 fixture.
  - The locale cache answers while the library is `waiting`, `moving` and `failed`.
- **Done when** all of them pass in both games.
- **As built (2026-12-10), first half:** the storage itself. Removal from the v4 copy and the locale database
  came in the second half, below.
  - `dexieStorage.ts` exports `openDexieLibrary(name, options): DexieLibrary`. `DexieLibrary` is `Library` plus
    `db` (the `AppDatabase`), `move` (the `MoveFromV4`), `start()`, `retry(): boolean` (`db.retry() ||
    move.retry()`) and `close()`. The options are `LibraryOptions`, what `AppDatabase` takes but `appBase`, the
    move's `beforeStep`, and `onEvent(event: LibraryEvent)`: the move's events as they are, and
    `{type: 'invalidOrder', list: 'songs' | 'folders' | 'themes', records}`, told the first time a list is read
    with such records in a page load, and again only when their count changes. Nothing is opened before
    `start()` or the first call, so a test can add a Dexie middleware first.
  - Song methods wait for `moved()`, then run in `db.call()`; folder and theme methods wait for step A. A
    missing or empty id, or one that is not a string, is answered before anything is waited for: `put` refuses
    one, `get` answers null. (zangodb could find the number id `4242`; the move gives that song a new id.)
  - Where the plan was silent:
    - A record whose `order` is not finite is listed last, by id. Its next `put` gives it a place at the end; a
      `patch` keeps it. The highest order is the highest finite one: `Infinity` is a valid index key and would
      otherwise make every later order `Infinity`.
    - `add` refuses, rather than overwrites, when its new id is taken. A new song's `revision` is 1.
    - `_id` is removed from what `add` and `put` write, and `patch` refuses it, as zangodb does. A stray
      `_light` stored by hand is never handed out.
    - `allInfo` and `each` fill a missing `folderId` (null) and `type` in memory, as zangodb's list read does;
      `get` and `info` do not, as in zangodb.
    - `patch` calls `change` inside its transaction, so a repeat after `DatabaseClosedError` calls it again.
    - `each` reads every details record to know the order, then each song in a `call` of its own.
    - `remove` and `clear` go through `Core.deleting(fromCopy, deletion)`, the one place the next task hooks in.
      With `fromCopyToo` the `fromV4` key is read first, in a read of its own; nothing writes to `meta` or the
      v4 stores yet.
  - Where it differs from zangodb on purpose: `stored` and `derived`; `game` kept on a save with no known
    `appName`, and kept through a `patch` that changes `appName`; field names zangodb reads as paths (`a.b`,
    `$x`, `__proto__`) are stored instead of refused. `test/storageDifferential.test.ts` leaves exactly these out.
  - **Where the plan was wrong:** the two-libraries test cannot use `openLibrary('Genshin', …)`, which stays on
    zangodb until 2.11; it opens two Dexie libraries under fresh names, with two games.
  - Tests: `test/storageDexie.test.ts` (81 in each game: the contract with `gameKeptOnResave`, and 19 of its own,
    among them the v4 fixture read through both builds), `test/storageDifferential.test.ts` (200 sequences of 24
    steps, about 18 s; `DIFFERENTIAL_SEED=n` runs one), and the three `it.todo` of `test/storageMove.test.ts`.
- **As built (2026-12-10), second half:** removal from the v4 copy, a fix to `patch`, and the locale database.
  - `copyRemoval.ts` holds the steps, and is the one file that ever writes to a v4 store (R1's exception).
    `meta` keeps `copyToRemove` (`{songs, folders, themes}`, each a list of v4 keys) and `copyToClear` (`{songs,
    folders, themes}`, each a flag). Every change to them is in a transaction that reads them first.
  - `Core.deleting(fromCopy, deletion)` in `dexieStorage.ts` runs them. `deletion` reads the `fromV4` of what
    it deletes inside its own transaction and answers it, so step 4 removes what was really deleted. Step 1's
    read is a read of its own before it, for step 2. A failure of step 1 or 2 is logged and told, and the
    deletion goes on. The deletion's own failure is the caller's, as before. Step 4 is not awaited.
  - **Step 4 does not look for the key in the new store.** The deletion has committed, the move gives each v4
    key to one record only, and nothing else writes a `fromV4`, so the check would only cost a read of every
    details record per deletion (sign-out removes songs one by one). Step 4 removes the v4 record even when step 2
    could not list its key. Emptying a v4 store (`copyToo`) also drops that store's listed keys, and empties the
    whole store, **the songs the move skipped included**: task 2.6's restore of a skipped song then finds no v4
    record and must say so.
  - Step 5 (`retryRemoval`) runs once per page load in the library's **start's pass**, which waits for
    `moved()` and is started by `start()` or by the first call. One transaction per list, over `meta`, the v4
    store and the new store, and only for a list with something listed (the pass first reads both records, so a
    start with nothing listed only reads `meta`). It reads every record of the new store to know the `fromV4`
    keys still held. Then the pass copies the v4 locales, when the library was given `locales`.
  - `LibraryEvent` gained `copyFailed` (`{step: 'note' | 'remove' | 'retry', list, name}`, for each failure;
    `list` is null when the pass could not read `meta`) and `copyUnremoved` (`{records, stores}`, told once
    after the start's step 5 when either is above zero: listed keys, and stores still flagged). When what is left
    cannot be read, nothing is told; it is logged. `StorageNewer` is never told as a failure of the copy.
  - `DexieLibrary` gained `purged()` (never rejects; waits for every step 4 and for the start's pass, so also for
    the move once the pass was started). `DexieLibraryOptions` gained `locales` and, for tests,
    `beforeCopyRemoval` (awaited before each step 4, outside any transaction). `close()` leaves the steps not yet
    begun until a later call.
  - **`patch` now writes `derived: { version: 0 }`, as `put` does.** It kept the record's `derived`; but
    `derived` is a cache of facts about the song at one revision, and some will come from light fields a patch
    changes (the name, the format). A `patch` whose `change` answers undefined writes nothing, so keeps it.
  - `localeDatabase.ts`: `LocaleDatabase<R>` over `<name>_locales` (one store, `locales: 'id'`), with `get(id)`
    (null when missing), `put(record)` and `putIfMissing(record)` (one transaction), and `close()`. Dexie opens
    it on the first call; it waits for nothing and deletes nothing. `copyV4Locales(appDatabase, locales)` does
    nothing and answers null before the move's record says `done`, or once `meta` has `localesCopiedFromV4`;
    otherwise it copies every v4 `translation` record with a usable id, without `_id`, never over one the
    locale database has, in key order, then writes that key. A failure before the key is written leaves it to
    the next start, which keeps only what is missing.
  - `src/lib/core/Services/locales.ts` binds the build's locale database (`storageNameOf(APP_NAME)`, made on the
    first ask). `I18nCache` keeps in it through `get` and `put` (it called `findOne`, `insert` and `update`).
    `test/storageBoundary.test.ts` no longer lets i18n import `Database.ts`.
  - **Until 2.11 a player's kept locales are not carried over:** the App still runs on zangodb, and only the
    Dexie library's pass copies them. Nothing of this branch ships before 2.11 (R15).
  - Tests: `test/storageDexie.test.ts` (99 in each game: 17 for the removal from the copy, and the `patch`
    one), `test/storageLocales.test.ts` (12), `test/i18nCache.test.ts` (3).

### 2.3 The move from the v4 stores

- `moveFromV4.ts`. Progress lives in `meta` under key `moveFromV4`:
  `{ key, startedAt, visits, small, cursor, position, copied, total, generatedIds, repairedIds, skipped, tries, done, finishedAt }`.
  - `cursor` is the key of the last v4 song dealt with. `position` counts the v4 songs dealt with, copied or
    skipped, so it is each song's place in the v4 store. `skipped` is a list of `{ key, position }`.
  - **Every change to this record happens in a transaction that reads it first.** Cursors are compared with
    `indexedDB.cmp` (F20).
- **Step A, one transaction** (`meta`, the v4 `folders` and `themes`, `folderRecords`, `themeRecords`):
  - Read the move's record. If `small` is set, stop.
  - Copy every folder and theme in key order into `{ id, order, game, fromV4, folder }` and
    `{ id, order, game, fromV4, theme }`, with `order` counting from 1, `game` the library's, and `fromV4` its key.
  - A folder or theme with no usable `id` gets `newId()`. A theme's id is `id`, else `other?.id`. A second record
    with an id already taken gets `newId()`.
  - Inside the envelope, the value has no `_id`, and its `id` is the envelope's.
  - Count the v4 songs into `total`. Set `small`.
- **Step B, repeated, one transaction per song** (`meta`, the v4 `songs`, `songDetails`, `songNotes`):
  1. Read the move's record.
  2. Read the next v4 song: with no `cursor`, `orderBy(':id').first()`; else `where(':id').above(cursor).first()`.
     With none: set `done` and `finishedAt`, and stop.
  3. Work out its id: its own `id` when that is a non-empty string and `songDetails` has no record under it;
     otherwise `newId()`. Count the first reason in `generatedIds` and the second in `repairedIds`. So the song with
     the lowest key keeps a shared id.
  4. As today's `ensureMigration` does: a missing `folderId` becomes `null`, a missing `type` is read from
     `data.isComposedVersion`. Drop `_id`, and a stray `_light` if there is one.
  5. `split`, and put:
     - details `{ id, order: position + 1, game, song, stored: { createdAt: null, writtenAt: null, revision: 0,
       fromV4: <its key> }, derived: { version: 0 } }`, with `game` by the rule and the library's game as the last
       resort;
     - notes `{ id, fields }`.
  6. Set `cursor` to its key, `position` + 1, `copied` + 1, `tries` to 0.
- **Why a step can be repeated or run by two tabs at once:** everything it reads and writes is in one transaction,
  and IndexedDB runs read-write transactions on the same stores one after another, in every tab. So each v4 song is
  copied exactly once. **Take no lock around the loop**: a suspended tab holding one would stall every other tab.
- **When a step fails.** Look at the error's `name` **and** `inner?.name` (F19), in this order:
  1. `QuotaExceededError` in either: stop, state `failed` with that name. Nothing is skipped. **Try again** goes on
     from the cursor.
  2. `DatabaseClosedError`, or an abort with no quota error inside (the tab was suspended, F15): reopen and go
     on. After 5 of these in a row with no song copied in between, stop with state `failed`.
  3. Anything else: in a transaction of its own, read the move's record; **only if its `cursor` is still the one
     the failed step started from**, raise `tries`. At 3, add `{ key, position: position + 1 }` to `skipped`, set
     `cursor` to that key, `position` + 1, `tries` to 0, and go on. The record stays in the v4 store, and task 2.6
     can copy it later, to its own place.
- `moved()` resolves once `done` is set. `StorageStore` shows `moving` with `position` and `total`.
- A new player has empty v4 stores: step A and the first step B set `done` at once, and no telemetry is sent
  for a move of nothing.
- Tests, `test/storageMove.test.ts`, on the fixture of 0.2:
  - after it finishes, every v4 song is there once, `join`ed equal to the v4 record without `_id` (plus the
    `folderId` and `type` of step 4), in v4 key order, with `order` 1, 2, 3…;
  - the two same-id songs both exist, the first under the id; with `sameNameLegacy`, both songs exist under
    different ids;
  - the number id, the empty id, the string `_id` and the date `_id` are handled; the unreadable song, the leftover
    `columns` and the `undefined` field are copied as they are; the song with a stray `_light` is copied without
    it;
  - every song, folder and theme carries the library's `game`, except the song whose `appName` is the other
    game's, which carries that one;
  - folders and themes keep their order, and each one's own `id` is its envelope's; a rename after the move keeps
    the folder's place; an import still matches a theme that was moved;
  - the v4 stores are record for record what they were (compare every record before and after);
  - **interruption:** for every `k`, stop after `k` steps, build a new `AppDatabase` on the same data, finish, and
    get the same result as an uninterrupted run;
  - **a record that always fails:** it is skipped after three tries, the rest of the library is there, the songs
    after it have the `order` they would have had, and it is listed in `skipped` with its place;
  - **a full disk, both ways it arrives:** the `put` of song `k` rejects with `QuotaExceededError`; and the
    transaction of song `k` aborts with `QuotaExceededError` (F19). Either way the cursor stays, nothing of song `k`
    is stored, nothing is skipped, the state is `failed`, and a retry finishes;
  - the database closed from outside halfway: the move goes on; closed every time: it stops at `failed` after 5;
  - two runners at once give the same result as one, a failing record and the last song included;
  - no song call returns before `done`.
- **Done when** all of them pass in both games.
- **As built (2026-12-10):**
  - `moveFromV4.ts` exports `MoveFromV4`: `new MoveFromV4(db, {game, knownGames, onEvent, beforeStep})`, with
    `start()` (once per page load; the two promises call it too), `foldersAndThemesMoved()` (step A),
    `moved()`, `retry(): boolean` and `record()`. Also `copyV4Song(db, v4Record, {order, game, knownGames})`,
    steps 3 to 5 for task 2.6's `restoreSkipped`, which must call it inside a `rw` transaction over
    `songDetails` and `songNotes`; and `MOVE_KEY`, `MoveRecord`, `MoveEvent`.
  - The two promises reject with `StorageNewer` as soon as the state is `newer`, also while the move waits at
    `failed`. A step A promise already resolved stays resolved; the folder call after it is refused by
    `db.call()`. `Library.retry()` calls `db.retry()` and the move's `retry()`.
  - States: a move already `done`, and a library with no v4 song, go from `opening` to `ready`. Otherwise
    `moving` from just after step A, at position 0. A failure is `failed`, and Try again puts back `opening` (if
    step A had not been done) or `moving`, with the count of interruptions cleared.
  - The record is made by step A, which also counts the page load in `visits` (a page load that finds the move
    `done` counts none). `started` is told by the page load whose step A made the record, with songs to move.
    `finished`, then `skipped` and `idsRepaired` when there is something, are told once per device, by the page
    load that set `done`, from the record's totals. `failed` is told each time the move stops. Nothing is told
    when the move had no song. `finished` also carries `visits`.
  - Rule 3 holds a failure against a song only when the step had read that song. A failure before it (the move's
    record, a store, the last step that sets `done`) stops at `failed`: otherwise a fault that is not the song's
    would skip the songs one after the other.
  - **Where the plan was incomplete:** an abort does not always arrive as an abort. When the transaction is
    aborted under the step while it still writes, the next write is refused with `InvalidStateError` (or
    `TransactionInactiveError`) before Dexie has heard of the abort, and that is what the step fails with. Both
    count as interruptions. A body that breaks R3 fails the same way for every song, so it stops at `failed`
    after five and skips nothing.
  - The quota error is also looked for among the failures of a `BulkError` (step A writes with `bulkPut`).
  - `db.call()` itself runs a step once more after `DatabaseClosedError`, so five interruptions can be up to ten
    closes.
  - The missing `type` is read by `storedSongType` (`src/lib/core/Songs/songType.ts`), which `Song.getSongType`
    now calls. The oldest format gets `type: null`, as today's read gives it.
  - Cursors are compared with Dexie's `cmp`: IndexedDB's own order, and it does not depend on the factory the
    database was opened with.
  - A theme in the legacy shape gets its `other.id` as its `id`; `other` is kept as it was.
  - Tests: `test/storageMove.test.ts`, 34 in each game and 5 left as `it.todo` for task 2.2 (a rename keeps the
    folder's place, an import matches a moved theme, no song call before `done`), about 6 s. fake-indexeddb's
    forced close does not abort a running transaction, so the tests abort it themselves, as a browser's forced
    close does. They do it during the step and at its commit.

### 2.4 Sync and the ids the move changed

- A song that gets a new id in the move (it had none, or shared one) is a song sync has no record of.
- Test, with the engine and its in-memory memory, signed in: a library where two songs share an id, one of them a
  Synced Song. After the move and one pass of the engine:
  - the song that kept the id is still the Synced Song, unchanged;
  - the other is a song only on this device, and nothing was sent or deleted for it.
- **Done when** the test passes. If it does not, stop and bring it to the owner before going on.
- **As built (2026-12-10):** the test passed as written, with no change to the engine or the move.
  - `test/storageSyncIds.test.ts` (1 in each game). Before the update, an engine over an in-memory device holding
    the fixture's first shared-id song moves it to the Account (the stand-in), with an in-memory sync memory. Then
    the App's own library on a new device (`newDevice()`) moves the v4 fixture, and a second engine with the same
    memory and the same Account, over `browserDevice()`, starts and runs one `syncNow()`.
  - It checks: the song that kept the id is `up-to-date`, its memory record and the Account's version are what
    they were, and the library holds it equal to the v4 record; the other song of that id, and the legacy song
    that had no id, have no memory record, no mark and nothing in the Account, and are stored as they were under
    their new ids; the pass read the Account's changes (`changes.read`) and made no `songs.put`, `songs.delete`,
    `songs.makeLocal`, `folders.put` or `folders.remove`; every v4 song is still listed.
  - The Synced Song is the first of the two, the one the move keeps the id for, as the plan's test says. A device
    whose sync had taken the second of two songs sharing an id is not tested: after the move the id is the first
    song's.

### 2.5 Integrity check: report only

- `integrity.ts`, run after the move is done and at every start after that. **One read transaction** over both
  stores reads their primary keys (keys only) and compares. It writes nothing.
  - Details with no notes: the ids go to `StorageStore.damaged`. `get` already refuses such a song
    (`SongDamaged`), so it cannot be opened and saved over. The song's row needs no change: opening it shows "This
    song is damaged. You can restore it from the backup page." (draft, R11).
  - Notes with no details: counted. `integrity.orphanNotes()` reads them one at a time, for the download below.
- The backup and error pages list the damaged songs by name, with **Restore them** (task 2.6), and offer the
  orphan notes as a file, as they are.
- Send the two counts to telemetry when either is above zero.
- Tests: each case; a healthy library reads no song; a song added by another tab between two checks is never
  reported.
- **Done when** the tests pass.
- **As built (2026-12-10):**
  - `integrity.ts` exports `checkIntegrity(db): Promise<IntegrityReport>` (`{damaged, orphanNotes, checkedAt}`;
    `damaged` is the ids in key order), `orphanNotes(run)` and `IntegrityKeeper`. The check reads both stores'
    `primaryKeys()` in one read transaction and walks the two lists in key order with Dexie's `cmp`. A notes
    record is never read to know that it exists.
  - `DexieLibrary.integrity`: `last` (null before the first check of the page load), `check()` (waits for the
    move, then answers and keeps the answer), `watch(listener)` (every later answer) and `orphanNotes()` (an async
    generator: the orphan keys in one read, then each record in a read of its own over both stores, left out if
    its details came back meanwhile). `StorageStore` (2.7, 2.11) reads `last` and `watch`; nothing under
    `Database/` knows of it.
  - It runs in the start's pass **after step 5** of the removal from the copy, then the locales are copied. Run
    before step 5 it moved step 5's read of what is listed later, after a deletion made meanwhile (four tests of
    2.2 failed on it); see "Risks that remain" for the race it found, since closed for the deletions of the
    same page load.
  - `LibraryEvent` gained `{type: 'integrity', damaged, orphanNotes}` (the counts), told once per page load by the
    start's check only, when either is above zero. A check run again (a restore runs one) does not tell, so that
    telemetry counts starts, not clicks.
  - Tests: `test/storageIntegrity.test.ts` (8 in each game): each case, both at the next start, keys only and no
    write, a second `AppDatabase` adding songs between and during checks, no check before the move is done.

### 2.6 The v4 copy: restore, download, and removal

- `legacyCopy.ts` reads the v4 stores one record at a time: through the Dexie tables when the database is open, and
  otherwise through a raw open with no version, used only after an open has failed.
- `restoreDamaged(id)`, one transaction: read the details record and the v4 record under its `stored.fromV4`.
  Under the same id, in place, and no new song is made. Then run the integrity check again.
  - Never written since the move (`stored.revision` 0): write **only the notes record**, from that v4 record's
    note fields. The details are not touched.
  - Written since: write **the whole song as it was in the copy**: the v4 record's light fields made as the move
    makes them, with the current `id`, `name`, `folderId` and `library`; the notes from the v4 record; the
    record's `id`, `order`, `game`, `createdAt` and `fromV4` kept, `revision` raised, `writtenAt` set, `derived`
    reset. Why: after a save the details belong to notes that are gone (format, instruments, tempo changes), and
    old notes under them can make a song that cannot be read, or reads wrong and is then saved that way.
- `restoreSkipped(key)`, one transaction: read the move's record; if `key` is no longer in `skipped`, stop. Copy the
  v4 record as step B does (steps 3 to 5), with `order` the `position` saved with it, and remove it from `skipped`.
- Neither brings back a song the person deleted, nor adds an old version of a song edited since.
- `downloadCopy()`: the v4 records as they are, without `_id`, **not parsed**, written as a file from one piece
  per song so that the whole library is never one string in memory. An unreadable song does not stop it.
  (`downloadSongsBackup` parses every song and fails whole on one it cannot read, so it cannot be used here.)
- D2: `browserDevice.removeSong` and `removeFolder` pass `fromCopyToo`; "Delete all songs and folders" and "Delete
  all themes" pass `copyToo`; `SongsStore.removeAsked` does not. Test each caller: after sign-out, the Synced Songs
  and their folders are in neither the library nor the copy, and the songs only on this device are still in both.
- **Download the copy** and the restores read the copy as it is then, so what was removed from it is not in them.
- `routes/backup/+page.svelte` and `routes/error/+page.svelte`: a section shown while the v4 copy holds songs, with
  the date of the move, **Download the copy**, and, when there are skipped or damaged songs, their names and
  **Restore them**.
- Tests:
  - a damaged song never written since the move gets only its notes back, its details as they were; one renamed
    and moved to a folder since, and one saved since in another format, come back whole and readable as the v4
    song, with their current name, folder and `library`, under the same id and in the same place; the library
    has no more songs than before;
  - a skipped song restored is the song the move would have made, in its own place; restoring it twice adds
    nothing;
  - a song deleted after the move is not restored; a song edited after the move is not touched;
  - the download holds every v4 song, the unreadable one too.
- **Done when** the tests pass and both pages show the section in a browser.
- **As built (2026-12-10), the storage's part:** no page and no caller changed (2.7, 2.11).
  - `legacyCopy.ts` gives `DexieLibrary.copy` (`LegacyCopy`): `summary()`, `pieces()`, `restoreDamaged(id)` and
    `restoreSkipped(key)`. Nothing in it writes a v4 store (R1); a restore's transaction only reads `songs`.
  - **Which way the copy is read:** through Dexie once the database is open; raw (`rawReader.ts`, on the factory
    the database was made with, now `AppDatabase.factory`) when the state is `failed` and the database is not
    open. Before either, it waits for whichever comes first. With `newer` it rejects with `StorageNewer`: the raw
    path is for a failed open only, as the plan says. `summary()` and `pieces()` do not wait for the move.
  - The restores answer `{restored: true, id}` or `{restored: false, reason}`, `reason` one of `noSuchSong`,
    `notDamaged`, `noFromV4`, `notInCopy`, `notSkipped`. Both wait for the move. `restoreDamaged` tells a song has
    notes by counting its key, and runs the check again after every call, whatever it answered. `restoreSkipped`
    of a key whose v4 record is gone takes it off `skipped` and answers `notInCopy`; it leaves the move's
    `copied` as it was. `LibraryEvent` gained `{type: 'restored', from: 'damaged' | 'skipped'}`, one per song.
  - **Corrected 2026-12-10 (review):** a damaged song written since the move (`revision` above 0) first got only
    the v4 record's notes, under details that may belong to other notes (a save in a newer format), which can make
    a song that cannot be read. It now gets the whole song as it was in the copy, with its current name, folder
    and `library`, as the task's text above now says. `stored.revision` counts puts and patches alike, so a
    rename is restored the same way. The answer says which it did: `{restored: true, id, what}`, `what` being
    `notes` or `song` (a skipped song is `song`); with `song` the page says "as it was before the update". The
    light fields are made by `v4SongParts` (`moveFromV4.ts`), which `copyV4Song` uses too.
  - `summary()` answers in one call: `read` (`dexie` or `raw`), `songs` and `folders` in the copy now, `movedAt`
    (the move's `finishedAt`, null before `done`), `skipped` (`{key, position, name, inCopy}`, the name from the
    v4 record) and `damaged` (`{id, name}`, the name from the details, by a check run for it). `damaged` is null
    when read raw or before the move is done: a check is one transaction through Dexie.
  - **The file** (`src/lib/core/Services/legacyCopyDownload.ts`): `copyFile(copy)`, `copyFileName()` and
    `downloadCopy(copy, hand?)`, which hands it through `FileDownloader` as every file of the App. It is the
    backup's shape, which the import page reads: one JSON array, the v4 folders, then the v4 songs, each
    `JSON.stringify` of the record without `_id`, in key order, one `Blob` per record. **Themes are not in it**:
    the songs backup has none, and the backup page downloads themes on their own. A record with no JSON is left
    out and listed in `leftOut` (none is known). With nothing in the copy no file is handed (`file` null). The
    name is `<APP_NAME>_Copy_<date>.<app>backup`. It says nothing to the person: the messages are 2.7's.
  - **Left for 2.7:** the section and its messages; "Restore them" calls the two restores one song at a time; the
    orphan notes as a file (`integrity.orphanNotes()` gives the records, nothing makes the file yet); the error
    page calls `downloadCopy(library.copy)`. **For 2.11:** `copy` and `integrity` are on `DexieLibrary`, not on
    `Library`, so the App's library must hand out the Dexie type, or the two must join `Library`.
  - Tests: `test/storageLegacyCopy.test.ts` (15 in each game since the correction): the plan's list, the refusals writing nothing, the
    summary through Dexie and raw, the file through Dexie (keys first, one `get` per record) and raw on a database
    Dexie could not open (version 4 and its four stores unchanged), an empty copy making no database, what was
    removed from the copy left out, and the v4 stores record for record after each.
- **As built (2026-12-10), the callers of D2** (done with task 2.11, which made them reach the copy):
  - Checked, not assumed: `browserDevice.removeSong` and `removeFolder` pass `fromCopyToo`; "Delete all songs and
    folders" (`songService._clearAll`, `_folderService._deleteAllFolders`) and "Delete all themes"
    (`_themeService._clearAll`) pass `copyToo`; `songService.removeSong` (under `removeAsked` and `removeManyAsked`),
    `_folderService.removeFolder` and `_themeService.removeThemeById` pass nothing. All of it was wired in phase 1;
    nothing changed here.
  - The error page's "Delete all songs" calls the same `_DANGEROUS_CLEAR_ALL_SONGS` as the backup page, so it
    empties the v4 `songs` store too. That follows D2 as written, but it is the page a person reaches when the App
    is broken, where the copy may be what is left: **for the owner to confirm.**
  - Sign-out's own "done" is `AccountStore.signOut` and `finishSignOut`: when the outcome is `signed-out`, each
    awaits `library.purged()` before it answers. The engine is not changed: it knows the device, not the library.
  - Tests: `test/storageCopyCallers.test.ts` (4 in each game), on the App's own library moved from the v4 fixture:
    after sign-out the Synced Songs (Folder A's two) and Folder A are in neither the library nor the copy, and every
    other song and folder is in both; songs, a folder and a theme deleted by hand are gone from the library and
    still in the copy; "Delete all" leaves the library and the three v4 stores empty and `translation` as it was.
    `test/storageAppLibrary.test.ts` holds sign-out's "done" back until `purged()` answers.

### 2.7 What the player sees

`StorageGate.svelte`. Draft wording, to settle with the owner (D4):

| State                               | Covers the page                                    | Message                                                                                                | Buttons                      |
| ----------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `opening`                           | no                                                 | none                                                                                                   | none                         |
| `waiting`                           | yes                                                | "Close the App's other tabs to finish updating. If you have unsaved work in one, save it first."       | none; it continues by itself |
| `moving`                            | yes                                                | "Updating your songs. {{position}} of {{total}}. Keep the App open."                                   | none                         |
| `blocked`                           | yes                                                | "Close the App's other tabs to finish updating."                                                       | none; it continues by itself |
| `newer`                             | yes                                                | "This is an older version of the App. Your songs are safe. Update to see them."                        | Update                       |
| `failed`                            | **no**: a notice that stays until it is dealt with | "The update could not finish. Your songs are safe on this device."                                     | Try again, Download my songs |
| `failed`, with `QuotaExceededError` | no, as above                                       | "There is not enough free space to update your songs. Free some space on this device, then try again." | Try again, Download my songs |

- With `failed`, pages that need no songs stay usable: the blog, the public Song Library, the error page. Pages
  that need songs show them loading until a retry works.
- After a move that skipped songs, a notice once the App is open: "{{count}} songs could not be updated. They are
  kept, and you can restore them from the backup page."
- **Download my songs** is `legacyCopy.downloadCopy()`: it needs nothing but the v4 stores.
- **Done when** each state is reachable in a test and shows what the table says, and the twelve locales have the
  strings.
- **As built (2026-12-10):** the wording below is wired in English only. It **awaits the owner's choice (D4) and
  then the translations**; until then the eleven other languages fall back to English, and
  `check:translations` names the new keys as missing.
  - **Wording as wired** (key: text):
    - `storage:waiting_title` / `blocked_title`: "Close the App's other tabs"; `storage:waiting_text`: "Your songs
      are about to be updated, and that can only start when no other tab or window of the App is open. If you
      have unsaved work in one, save it first. This page continues by itself."; `storage:blocked_text`: "The
      update of your songs is waiting for them. This page continues by itself once they are closed."
    - `storage:moving_title`: "Updating your songs"; `storage:moving_progress`: "Song {{position}} of
      {{total}}"; `storage:moving_text`: "This is done once. If you close the App, it continues the next time you
      open it."
    - `storage:update_failed_title`: "The update of your songs could not finish"; `storage:update_failed_text`:
      "Your songs are safe on this device. Try again, or download them to keep a copy."; `storage:no_space_title`:
      "Not enough free space to update your songs"; `storage:no_space_text`: "Free some space on this device, then
      try again. Your songs are safe."; `storage:download_songs`: "Download my songs" (Try again is the existing
      `storage:try_again`).
    - `toast:songs_downloaded` "Downloaded your songs", `toast:no_songs_to_download` "There are no songs to
      download", `toast:songs_not_downloaded` "Couldn't download your songs".
    - `toast:songs_not_updated` "Some songs could not be updated"; `storage:skipped_text+one` "{{number}} song was
      kept as it was. You can restore it from the Backup page.", `+other` "{{number}} songs were kept as they
      were. You can restore them from the Backup page."
    - `toast:song_damaged` "This song is damaged"; `storage:damaged_text` "You can restore it from the Backup
      page."; `publish:song_damaged` (added) "This song is damaged. You can restore it from the Backup page."
    - `backup:copy_title` "Your songs from before the update"; `backup:copy_text_dated` "On {{date}} the App
      changed how it keeps your songs. A copy of them as they were is still on this device."; `backup:copy_text`
      the same without the date; `backup:download_copy` "Download the copy"; `backup:copy_skipped_title` "Songs
      that could not be updated"; `backup:copy_damaged_title` "Damaged songs"; `backup:restore_copy` "Restore
      them"; `backup:restoring_copy` (added) "Restoring…"; `backup:copy_restored+one/+other` "Restored
      {{number}} song(s)"; `backup:copy_restored_whole` "{{song_name}} was restored as it was before the update";
      `backup:copy_not_restored+one/+other` "{{number}} song could not be restored" / "{{number}} songs could not
      be restored"; `backup:copy_orphan_notes+one/+other` "Notes of {{number}} song(s) were found without the rest
      of the song. You can download them as a file."; `backup:download_orphan_notes` "Download them".
    - Added: `menu:songs_loading` "Loading your songs…"; `toast:notes_downloaded` "Notes downloaded",
      `toast:notes_not_downloaded` "Notes not downloaded".
  - **The store** (`StorageStore`) holds all the gate reads, so a test hands the gate a store: `progress`,
    `libraryFailed`, `noSpace` (`failureWord(status.failure) === 'quotaexceedederror'`), `skipped` (read once, at
    the first `ready`, from `library.move.record()`), `damaged` (the integrity check's `last` and `watch`) and
    `downloadSongs()` (`downloadCopy(library.copy)`). It tells the skipped songs through `tellSkipped`, which the
    App's store sets to `saySongsSkippedOnce` (`$stores/storageMessages.ts`, flag `<APP>_storage_skipped_told`).
    The gate sends no telemetry.
  - **The gate:** `opening` draws nothing. `waiting`, `blocked` and `moving` are foremost dialogs like `newer`
    (DialogFrame's titled head, icons `window-restore` and `arrows-rotate`), with no button and no close, and go
    when the state changes. `moving` has the explanation as the head's text and, under it, a progress bar
    (`role="progressbar"`, its value text the count) with "Song {{position}} of {{total}}". `failed` stays the
    notice: the library's own failure has its words and **Download my songs** beside **Try again** (the focus goes
    to Try again); a full disk its own words and the `hard-drive` icon; a list's read is as before.
  - **Lists show loading:** `SongMenu` (every "your songs" panel and the error page's list) shows "Loading your
    songs…" over its folders, and no folder's "No songs here", while `songsStore.loaded` is false and the list is empty, or while the folders
    were never read (`folderStore.loaded`, new) and a song listed names a folder. Under `failed` the songs are
    never read, so it stays loading.
  - **A damaged song opened:** `readStoredSong(read, missing)` and `sayIfDamaged(error)`
    (`$stores/storageMessages.ts`) say toast "This song is damaged" / "You can restore it from the Backup page."
    Used by the song rows of the Composer, Player, VSRG Player, VSRG Composer (and its background-song row), Sheet
    Visualizer and error page; `SavedSongRow` (folder change, download); the Composer's start with `?id`; the
    Player's hand-over (`PlayerSongRoute`); the Song Library tab's Downloaded song; Share; the selection's
    download; the VSRG Player's made chart and background song; the VSRG Composer's background song (the chart
    opens without it and keeps its id); the publish page (a state of its own, "This song is damaged. You can
    restore it from the Backup page."). AppInit's catch of unhandled rejections says it for any other read
    (Player and panel audio export, a folder's download). `editorGone`, `sharedSong` and a folder's removal now
    ask `songExists` / `getSongInfo`, which read no notes, so a damaged song no longer throws there.
  - **The section** (`src/lib/components/pages/SongsCopySection.svelte`), on the Backup page as a panel after
    "Backup as" and on the error page as a block before the song list: shown while `copy.summary().songs > 0`;
    the date (`movedAt`, long date in the page's language); **Download the copy** with the toasts of Download my
    songs; the skipped and the damaged songs by name; **Restore them**, only when read through Dexie: every
    skipped song, then every damaged one, one at a time, then a status line ("Restored N songs", "X was restored
    as it was before the update" for each damaged song restored with `what: 'song'`, "N songs could not be
    restored"), `songsStore.sync()` when one was restored, and the summary read again. The notes found without
    their song (`integrity.last.orphanNotes`, through Dexie only) are offered as a file
    (`downloadOrphanNotes`, `legacyCopyDownload.ts`: one Blob per record, `<APP>_Notes_<date>.json`). Raw (error
    page with `failed`): the skipped names, no damaged list, no Restore, the download works. "Delete all" is
    unchanged on both pages.
  - **Found in the browser:** `copy.summary()` answers as soon as the database is open, so a Backup page opened
    under the `moving` cover read the copy before the move was done (no date, no damaged list). The section reads
    it again, once, at the library's first `ready`.
  - **Seen in headless Chromium** (dev server, Genshin): `moving` on 600 v4 songs with the count going up and
    going away by itself; `blocked` by a raw connection in another page, gone once it closed; a failed open (the
    version change aborted): the notice, Download my songs handing `Genshin_Copy_<date>.genshinbackup`, and the
    error page's section read raw; the skipped notice once; a damaged song opened from the Composer's list and by
    `?songId=`; the Backup page's section restoring a skipped and a damaged song. Not seen: `waiting` (needs a
    service worker with another client), a full disk, a phone, a screen reader.
  - Where the plan was silent: the section is shown only while the copy holds songs, so orphan notes on a device
    whose copy is empty are not offered; the restore outcomes are a status line in the section, not toasts; plural
    strings follow the file's `+one`/`+other` with `{{number}}` (and `{{song_name}}` for a name).
  - Tests: `test/storageGate.test.ts` (the store's new parts, each state of the table, the skipped notice once per
    device, Download my songs' three outcomes) and `test/storagePages.test.ts` (loading before the first read and
    under `failed`; a damaged song in the Composer's and the Player's lists; the section: hidden, the date, the
    names, restores one at a time with their outcomes, the notes file, the raw case).

### 2.8 Telemetry

- In `telemetry/catalog/app.ts`:
  - `app.storage.move.started`; `.finished` (value = songs, value2 = seconds); `.visits` (value = page loads the
    move took); `.failed` (value = songs copied); `.skipped` (value = count);
  - `app.storage.ids.repaired` (value = count);
  - `app.storage.integrity` (value = details without notes, value2 = notes without details);
  - `app.storage.order.invalid` (value = records listed with an invalid `order`);
  - `app.storage.waiting`, `app.storage.blocked`, `app.storage.newer`;
  - `app.storage.restore` (value = songs restored);
  - `app.storage.copy.unremoved` (value = records still waiting to be removed from the copy after a start's
    retry).
- **An event's detail must be a lowercase word** (the Collector's `EventWord`), or the client drops the event
  without a sound. An error's name goes through `eventWord(error.name) ?? 'unknown'` (`telemetry/index.ts`). For
  `.failed`, use the quota name when it is in `inner` (F19).
- `started` is sent once per device, by the page load that creates the move's record, and not at all when the v4
  stores were empty. Over all devices, started minus finished is the number of moves not yet done. No song names,
  ids or content.
- Test each event through the Collector's own check (`UsageEvent.safeParse`), not only by spying on `emit`:
  `QuotaExceededError` as a detail must arrive.
- **Done when** each fires once in its test and passes the Collector's check.
- **As built (2026-12-10):**
  - `src/lib/telemetry/storageEvents.ts`: `storageUsageEvents(event)` gives the Usage Events of a `LibraryEvent`,
    `sendStorageEvent(event, send = emit)` sends them, `errorWord(name)` is `eventWord(name) ?? 'unknown'`, and
    `failureWord(failure)` is `quotaexceedederror` when the quota error is the failure, its `inner` (F19) or one of
    a `BulkError`'s `failures`, and `errorWord` of its name otherwise. `telemetry/start.ts` calls
    `hearLibraryEvents(event => sendStorageEvent(event))` in `startTelemetry()`, which the shell runs before it
    starts the library, and puts back a listener that does nothing when telemetry stops.
  - `StorageStore` counts `waiting`, `blocked`, `newer` and `failed`, each the first time it is shown in a page
    load. `failed` takes `failureWord` of the library's `status.failure` when the library is `failed`, of the
    list's error otherwise, so a full disk is `quotaexceedederror` either way.
  - Where the plan was silent: `move.started` carries value = the songs to move; `move.finished`'s seconds are
    rounded; `move.visits` is sent with `finished`, from its `visits`; `ids.repaired` is value = all songs given a
    new id, value2 = those with none, value3 = those whose id was shared; `order.invalid` has detail = the list
    (`songs`, `folders`, `themes`); `restore` is one event per song, value 1, detail `damaged` or `skipped`;
    `copy.unremoved` has value2 = stores still flagged to be emptied, and leaves out what a deletion of this page
    load is still removing. `copyFailed` sends nothing: it is logged, and what it leaves is `copy.unremoved`.
  - Tests: `test/storageTelemetry.test.ts` (12 in each game): every event through `UsageEvent.safeParse`; from real
    libraries on the v4 fixture a move that skips a song, a damaged song and a record with `order: NaN` at the next
    start, the copy left after a start's retry, and a full disk aborting a song's commit (F19), each event once and
    none told again by the next page load; the shell's states once each; a full disk from the library and from a
    list's read; the events through `emit` and the Collector's client as a body `UsageEvents` takes, the quota
    detail included; and the App's own `startTelemetry()` hearing the App's library move a v4 fixture.

### 2.9 Tests in real browsers

- `scripts/bench/upgradeFromV4.mjs` (Playwright). Serve over `http://localhost`, so that the service worker
  registers. Serve the last phase-1 build, make a library through the App (import `test-songs/` and a generated
  100 × 300 KB backup), download a backup. Then serve the phase-2 build on the same origin, wait for `ready`,
  download a backup again, and compare the two backups song by song with `canonicalJson`.
- **The two-tab case (F12):** with the phase-1 build open in a second page holding an unsaved song, the new page
  shows `waiting` and issues no open; the song is saved in the old page; the old page closes; the new page moves the
  library, and the saved song is in it. Run it once more **signed in with sync on** (R16): the save in the old page
  must not hang.
- The same case with the new page **hard-reloaded**, and from the single-domain Beta's home address (F21).
- A page closed halfway through the move, then opened again: it goes on, and the backups are equal.
- `installedVersion` of a database that does not exist leaves none behind, or only an empty one (task 1.8).
- Run all of them in Chromium, Firefox and WebKit. Only Chromium could be run while this plan was written: the
  Playwright Firefox build did not match and WebKit is not installed. Record the move's time for 100 × 300 KB.
- **Done when** all three browsers give equal backups in both games.
- **As built (2026-12-10, extended 2026-12-11):** `scripts/bench/upgradeFromV4.mjs` (its header says how to run
  it). It serves the build from before phase 2 (commit `0becd797`) and the build with it, one after the other, on
  one origin, and starts every case from a copy of the browser profile the "before" build made.
  - **The library:** 100 generated songs of about 400 KB each as stored, one small one, and the songs of
    `test-songs/`, imported on the backup page; two folders written into the v4 store as the App writes them,
    with three songs in them. 107 songs in all.
  - **Compared:** every moved song (details and notes joined) against its v4 record by a digest of a canonical
    form, its place and its id; the folders; the v4 stores record for record, `translation` included; and the
    backup downloaded after the update against the one from before, item by item.
  - **Ran on the final code of the branch, all checks passed** (131 in Chromium, 80 in Firefox, per game), Sky
    built at the root and Genshin built under `/genshinMusic` (the single-domain Beta's layout):

    | Case                                                                                | Chromium 153 | Firefox 155 |
    | ----------------------------------------------------------------------------------- | ------------ | ----------- |
    | The upgrade: backups equal, songs and folders equal, v4 stores untouched            | both games   | both games  |
    | The "before" build afterwards: out of date, writes nothing, Update reaches          | both games   | both games  |
    | A page closed partway (at song 26 of 107), then opened again                        | both games   | both games  |
    | An old tab open: the cover, no version change, its save completes, then the move    | both games   | both games  |
    | The same after a hard reload (a new document with no controller, F21)               | both games   | not run     |
    | Opened at `/genshinMusic` with no trailing slash (F21)                              | Genshin      | Genshin     |
    | Odd songs written raw into the v4 store (below)                                     | both games   | both games  |
    | The disk full from the start, and full partway through the move                     | both games   | not run     |
    | A phone held upright: the covers over the turn-your-device screen                   | both games   | not run     |
    | The browser's answer to the open `installedVersion.ts` makes for a missing database | yes          | yes         |

  - **Odd songs:** 23 records added raw to the v4 store, from a page of the origin that is not the App: every
    stored version `test/fixtures` holds of a recorded song, a composed song and a VSRG chart; the oldest format
    of `test-songs/`; and a song with no id, type or folder, an empty id, a number as id, a null id, two sharing
    an id, a stray `_light`, an own `undefined`, a folder that is not there, an unknown game, another format's
    notes left over, and a record that is no song. Each was moved once, in order; nothing of any changed but its
    id, a missing type and a missing folder; 123 kept their id and 7 were given one. A composed song of the
    oldest stored version then opened in the Composer and saved, and the save wrote that song and no other.
  - **A full disk** (the site's storage capped through Chromium's protocol, before the App opens: a cap set
    while the move runs is not enforced). Capped below what the site uses: the page says there is not enough
    free space, nothing is moved, and with the cap lifted Try again moves everything. Capped with room for about
    40 MB: the move stops at song 62 or 63 of 107 with nothing skipped and every moved song whole, and Try again
    finishes it.
  - **Time** (Chromium, Sky, the move's own record; one desktop, busy with other work):

    | Library     | Processor      | The move |
    | ----------- | -------------- | -------- |
    | 107 songs   | as it is       | 3.6 s    |
    | 107 songs   | 4 times slower | 13.5 s   |
    | 107 songs   | 6 times slower | 20.8 s   |
    | 507 songs   | as it is       | 18.5 s   |
    | 1,007 songs | as it is       | 37.4 s   |
    | 507 songs   | 4 times slower | 71.8 s   |

    About 37 ms a song of 400 KB, in step with the number of songs. The page's JavaScript memory peaked at 10 MB
    whatever the size. Firefox: 6.1 to 6.9 s for the 107. The larger libraries were made by writing copies of one
    generated song raw into the v4 store (`--raw-songs`), and compared without the backups (`--no-backup`).

  - The old tab's save, made while the new tab waited, changed its v4 record, and the moved library holds the
    record as saved.
  - **Not run:** WebKit. Playwright's build is downloaded, but the machine lacks libraries it needs, and three of
    their packages cannot be fetched without refreshing the package index as root
    (`sudo npx playwright install-deps webkit`, then `--browser webkit`). The hard reload, the full disk and the
    phone outside Chromium (they need its protocol). The two-tab case signed in with sync on (R16): it needs a
    music service, and is the owner's. Phones (task 2.10).

### 2.10 Device tests (the owner)

Each from a profile that has real songs on the phase-1 build, once with an old tab left open and once without:
Chrome desktop, Firefox desktop, Safari on macOS, Safari on iOS in the browser, the App installed to the iOS home
screen, Chrome on Android, the Android TWA.

On each: the count of songs before and after, three songs opened and played, a save, a rename, a backup download.
On one phone: put the App in the background halfway through the move and return; it continues from where it was.

### 2.11 The switch (last)

- `songStorage.ts` exports the Dexie implementations. `zangoStorage.ts`, `Database.ts` and `Collection.ts` move
  under `test/` for the differential and fixture tests; no source file imports zangodb any more (task 1.7's test
  now checks that too).
- `AppInit`:
  - start `opened()` and the move before the stores' first `sync()`. The stores, `ThemeProvider.load()` and
    `setupProtocol()` need no change: their storage calls wait, and complete when storage is ready;
  - **`startMusic()` runs only once the storage state is `ready`** (R16).
- `test/setup.ts` closes every `AppDatabase` after each test. The list of open ones is kept on `globalThis`,
  because `test/musicDemo.test.ts` resets modules five times inside one test, which would empty a list kept in a
  module.
- Flip the three tests of 0.3 that this phase changes.
- **Done when** both suites pass with Dexie as the App's storage.
- **As built (2026-12-10):**
  - **Order on the branch:** the switch was done before tasks 2.4, 2.7 and 2.8, so that they are built and tested
    on the App as it will ship. R15 still holds: nothing of `storage-dexie` reaches `beta` before every task of
    phase 2 is done.
  - `openLibrary` answers the Dexie library (`DexieLibrary`, with its own options). `library.ts` exports it as
    `DexieLibrary`, so the App has `start()`, `retry()`, `purged()`, `move`, `copy` and `integrity` with honest
    types; `Library` stays the interface every storage implements, and is not widened. It is given `appBase`
    (`appBase()` of `$lib/utils/appPathname`, SvelteKit's `resolve('/')`: this SvelteKit no longer exports
    `base`), `locales: localeDatabase()` and an `onEvent` that forwards to the one listener set with
    `hearLibraryEvents(listener)` (nothing by default; task 2.8 sets it). Making it opens nothing: a production
    build renders its pages with no IndexedDB.
  - `library.ts` also has `onceReady(run)` and `libraryReady()`: `run` once, at the first `ready`. `AppInit` calls
    `library.start()` before the stores' first `sync()`, and through `onceReady` starts `startMusic()` (R16) and
    schedules the survey; the "update available" question awaits `libraryReady()`. The other `startMusic()`
    callers are the Try again buttons of the music pages, shown only after a start that ran once storage was ready.
  - The survey: `rawReader.ts` closes its connection on `versionchange` and on the browser's `close`, so it never
    holds up a version change. Started at `ready` only, its open never waits behind one either (F12).
  - The reads `AppInit` starts (the three lists, `ThemeProvider.load()`, the protocol's answers) wait, and complete
    at `ready` (R17); none needed a change. **A list shows empty, not loading, until then:** the song list has
    `songsStore.loaded`, but only the publish picker reads it. While the state is `opening` that is a moment; while
    `waiting`, `moving` or `blocked` it is the gate of task 2.7 that must cover the page (its table says so).
    `failed` already shows the notice.
  - `StorageStore.retry()` calls `library.retry()` (the option `retryLibrary`) when the library's own state is
    `failed`, then does what it did for a list read that failed. Its `app.storage.failed` count reads the list's
    error only, so a failed open or move is counted as `unknown`: task 2.8's to change.
  - `Database.ts`, `Collection.ts` and `zangoStorage.ts` are in `test/zango/`, their imports rewritten to `$core`.
    `test/storageBoundary.test.ts` refuses zangodb, those three (at either place) and anything under `test/` to
    every file under `src/`, inside `Database/` too, and checks the three files are gone from it.
  - **How a test gets a clean library:** within one test file the App's library is one object, as before (each file
    has its own IndexedDB, and every test that imports the App statically shares it). A test that needs a library of
    its own calls `newDevice()` (`test/appDevice.ts`): a new IndexedDB, made the global one and Dexie's
    (`Dexie.dependencies.indexedDB`, which every App database is made from), then `vi.resetModules()` and the App's
    modules imported anew from it. A v4 database built before the first import is moved by that library, as on a
    player's first page load. `storageHazards`, `storageServices`, `storageCopyCallers`, `storageAppLibrary` and
    the App half of `syncLightReads` use it.
  - `test/setup.ts` closes every `AppDatabase` and locale database after each test. Dexie is one per test file
    whatever the module loads (its import wrapper keeps it under `Symbol.for('Dexie')`), so `setup.ts` wraps
    `Dexie.prototype.open` and lists each database of those two classes on the global. They are closed with
    auto-open kept: closing an `AppDatabase` whose open runs would otherwise cancel it, which the guard reads as a
    failed open; the next call opens again.
  - The three flipped tests of `test/storageHazards.test.ts`: two id-less songs of one name are both listed, under
    two ids, at once; a save started inside a rename's transaction waits for it and keeps its notes and its tempo
    (the save, written last, is the stored song); reading writes nothing (the move gave the id once, the v4 record
    keeps none). The other two are rewritten onto the new records, unchanged in what they assert.
  - Behaviour that changed, in `test/storageServices.test.ts`: two v4 songs that shared an id are two songs, so a
    write and a removal of the id reach the first only; a v4 folder with no id is listed with the id the move gave
    it; the legacy theme is found by, and written under, its `other.id`. Each test says so.
  - Tests changed outside the storage tests: `test/songPage.test.ts` ("Edit a copy" of a recorded song) added a
    song through `songService` without telling `songsStore`, and relied on zangodb's slower read landing after the
    write; it now syncs the store, as the App's own adds do. `test/storageListFailures.test.ts` starts the library
    and waits for `ready` first: the Dexie library starts at `opening`, and a list read can only fail once it is
    ready.

### What the review of the build found (2026-12-10)

An outside review of phase 2 as built. Each finding below was reproduced first, and each fix has a test that
fails without it.

1. **The move could skip a healthy song.** A try of a song step after an interruption kept what the try before
   it had read, so a failure before it read the song was held against that song (rule 3), and after three such
   rounds the song was skipped; a failure of the step that sets `done` could raise the last song's `tries`. Every
   try now starts with nothing seen (`moveFromV4.ts`); both sequences are in `test/storageMove.test.ts`.
2. **Try again could wedge.** With a list's read waiting on an open that failed again, `retrying` stayed true
   and every later press did nothing. Every press now retries the library while it is `failed`, and the reads
   are still started once (`StorageStore.retry`, `test/storageAppLibrary.test.ts`).
3. **A backup that left damaged songs out said nothing.** The Player's Songs panel's backup and the Backup page's
   two song downloads still hand the file over, and now say in a warning how many damaged songs were left out
   and that they can be restored from the Backup page: `toast:songs_left_out`, `storage:damaged_left_out_text`
   (English only, awaiting the owner's wording with D4). `test/storageBackupLeftOut.test.ts`.
4. **The public Song Library was unusable while storage had failed.** `AppInit` started all of `startMusic()`
   only at `ready`. The music service and the account now start at once; only `syncStore.start` waits for
   `libraryReady()` (`music/start.ts`), and never runs for a start stopped meanwhile or a library that became
   `newer`, so R16 holds. A sign-in asked before sync has started waits for it (`SyncStore.whenStarted`), so
   that the end of a sign-out is still told first. Until sync starts the person reads as signed out, and the
   account's pages show loading.
5. **A custom folder said "The folder is empty" while its songs were loading.** It now hides the hint while
   loading, as the default folders do (`SongMenu.svelte`, `test/songMenuLoading.test.ts`).
6. **A newer build racing the open showed `failed`.** When Dexie's open rejects with `VersionError` and the
   installed version then reads newer than this build, the state is `newer` (`appDatabase.ts`); a version that
   cannot be read keeps it a failed open. `test/storageAppDatabase.test.ts`.
7. **Nothing tested the App's start.** `test/appStart.test.ts` mounts `AppInit` with the library held: the
   library starts before the lists are read, the music service starts before storage is ready, and the survey,
   the update question and sync start once at `ready` and never when it becomes `newer`.

8. **Sync did not expect a damaged song.** The engine read songs as "a song or null". A damaged one made the
   storage reject, which stopped every pass, showed sync offline, kept a version from the Account from healing
   it, and made a rename or a folder's removal throw.
   - The device now answers a damaged song as such (`DamagedSong`, with its details), and the engine reads every
     song through one helper. "Damaged" is never taken for "gone": nothing is deleted, forgotten or uploaded for
     it.
   - Each pass takes the Account's version of a damaged Synced Song the Account holds, written whole over it,
     keeping a name or folder given to it on this device. A song the Account never had waits, its record kept.
   - Renames, folder changes and deletions of a damaged song work signed in or not. Sign-out treats it as any
     Synced Song.
   - **Restore them** takes the Account's version first (`syncHooks.fromAccount`): it is newer than the copy from
     before the update. Otherwise it restores from the copy as an edit sync is told of, so the song shows as
     waiting and is sent, never "up-to-date" while the device and the Account differ. A second device then gets
     the song as it was before the update, by the engine's usual rules for a song changed elsewhere.
   - `test/syncDamaged.test.ts`. English only, awaiting the owner's wording: `backup:copy_restored_account`.
9. **The v4 copy's section did not come back, and hid the notes with no song.** Opened while storage had failed,
   it never read again once storage was ready; it now reads again unless its first read was complete. The notes
   without their song are offered whenever the integrity check counts any, even with an empty copy, under their
   own heading (`backup:orphan_notes_title`). `test/storagePages.test.ts`.

The "As built" note under 2.11 still says `startMusic()` runs only once storage is `ready`: item 4 above is what
it does now.

### What the second review and the two untested cases found (2026-12-11)

The same reviewer went over the fixes above, and two cases that had only been reasoned about were put to the
test. Six of the nine fixes were sound. What was not, each reproduced first and fixed with a test that fails
without the fix:

1. **A song the move skipped was read as a song that is gone.** (The handling described in this item was taken
   out again by the third review's rule, below; what stayed is that the move keeps a skipped record's id.) A skipped Synced Song with an edit not yet sent
   was replaced, at the first pass, by the Account's older version, and the edit survived only in the copy. A
   skipped song is now "not here yet": the device answers `SkippedSong`.
   - While something of it waits to be sent (an edit, or its first send), sync holds everything as it is, and a
     version arriving from the Account is held beside it. After **Restore them** the edit is sent, or the player
     is asked. A restore under an id sync has a record of is told to sync (`syncHooks.restored`).
   - With nothing waiting, the Account's version is taken under its id, as before.
   - Restoring a skipped song whose id already holds the same content adds nothing (`alreadyThere`); different
     content still makes a second song.
   - What sync removes (sign-out, a deletion on another device) also removes the skipped record from the copy and
     from `skipped`, through the existing removal from the copy. A deletion by hand leaves the copy as it is.
   - The move keeps the id of a skipped record: another song that shared it gets a new one.
   - `test/storageSyncSkipped.test.ts`, `test/syncSkipped.test.ts`.
2. **Two songs sharing an id cannot go wrong.** The builds before the move and the move itself pick the record
   with the lowest v4 key, so sync never held the other song's content. Five states, against both earlier builds:
   `test/storageSyncSharedId.test.ts`.
3. **Sync's handling of a damaged song had roads that lost data.** Every way into the engine is now listed with
   what it does for a damaged and for a skipped song (the table in `engine.ts`; a test per row in
   `test/syncDamagedRoads.test.ts`):
   - moving a damaged Synced Song back to this device takes the Account's version first, and is refused when the
     Account cannot be reached: `makeLocal` is never sent for a song this device holds damaged;
   - an editor's save over a damaged song goes through the conflict rules, and is kept apart when the song
     changed meanwhile;
   - healing keeps this device's name and folder only when the Account's version is the one it had; a newer
     version is taken whole;
   - a pick of "this device" or "both" in a conflict answers "it changed" for a damaged song;
   - a deletion made while a heal fetches stands;
   - heal on demand respects the service's wait and notes a limit, a sign-out or a refusal as a pass does;
   - a damaged song the Account holds is healed at the short delay, not at the 30-minute read.
4. **Restore them could put the copy from before the update over newer content in the Account.** A damaged song
   the Account holds and cannot be reached now is not restored from the copy: the page says it is in the account
   and needs a connection (`backup:copy_needs_connection`), and the next pass heals it.
5. **The copy's section hid damaged songs when the copy held no song.** They are listed with **Restore them**
   whenever there are any.
6. **A sign-in hung for ever while storage had failed, and a Song Library song never showed its sheet.** A wait
   for sync now ends when sync starts, when the run stops, or when storage is `failed` or `newer`, and a sign-in
   asked then is refused at once. `music.syncWaits` says that sync is waiting for storage; a song's page reads
   its sheet then, as for nobody signed in. After Try again, sync starts once and the pages catch up.
   `test/appStart.test.ts`, `test/songPage.test.ts`.
7. **The move's `failed` event said 0 songs copied on a resumed page load.** It tells the count already copied.
8. **Four checks of the browser script could pass with the App broken.** The hard reload waits for the new
   document and requires that it has no controller; the old tab's save must have changed its record; all three
   failure notices are looked for; the v4 `translation` store and the move's record are part of "wrote nothing".

Open, for the owner:

- A sign-in refused because storage has failed says "Couldn't reach the service. Check your connection and try
  again." It needs words of its own (with D4).
- A move back to this device refused because the Account cannot be reached says the song "changed before it
  could move. Try again.": the same.
- English only, awaiting the owner's wording: `backup:copy_already_there`, `backup:copy_needs_connection`.

With every fix of this section joined: both suites pass (Genshin 6,505 tests, Sky 6,501), `check` has 0 errors and
lint is clean; the browser cases of task 2.9 were run again on a build of that code.

### Fuzzing the move and the storage (2026-12-11)

`test/storageFuzz.test.ts` (with `test/storageFuzzLibrary.ts`): seeded libraries of 0 to about 40 songs, each from
a real song of one stored format, then changed at random.

- **Formats:** composed v1 to v5, recorded v1 to v4, VSRG v1 to v3, both oldest formats, a v3 song saved as v5
  by zangodb's update, and the other game's songs of the versions there are files of.
- **Changes:** notes grown or trimmed; names empty, long, shared; ids missing, null, empty, a number, shared;
  `folderId` and `type` missing or wrong; `data.appName` of this game, the other, an unknown one, missing;
  unknown fields; own `undefined` keys; a stray `_light`; another format's note fields left beside the song's
  own; numbers at their edges; records that are no song. Folders with no id or a shared one; themes in the old
  shape.
- **Properties:** nothing lost or made up; each song exactly its v4 record but for what this plan names; the v4
  stores unchanged; what the App reads and parses is what the zangodb build read and parsed from the same
  library; a save and a patch round trip; the same stores after a move cut at random steps and hit by ten kinds
  of fault; the integrity check clean; the move's events.
- **Result:** 4,000 seeds per game, and 2,000 more per game after the second review's fixes, with no fault in the
  storage. Fourteen faults put into the App's code on purpose, one at a time, were each caught within 17 seeds.
  300 seeds run by default, in about 35 s per game. `STORAGE_FUZZ_SEEDS`, `STORAGE_FUZZ_SEED` and
  `STORAGE_FUZZ_SHRINK=1` run more, one, or shrink a failing library.
- **Two faults it found outside the storage**, there before this refactor, left alone and named in the test's
  header: a song whose stored `name` is not a string cannot be saved again once opened (`Song.name` is state, and
  IndexedDB refuses the proxy it serializes to); and `parseSong` never finishes on an oldest-format composed song
  with a `bpm` of 0 or a very large one. Both are for changes of their own.
- **What it made plain without a failing seed:**
  - A folder the move gives a new id (its own was missing, not a string, or another folder's) no longer holds the
    songs that pointed at the shared id: they all show in the first folder, where the zangodb build showed them in
    both. Nothing is lost.
  - A song with no id keeps its `folderId` in the move, where the zangodb build's write-back set it to null.
  - F17's hang is wider than two id-less songs of the same name: a song with no id hangs the zangodb build's
    list when its name is any other record's, one with an id included.

### What the third review found, and the rule that replaced the skipped-song handling (2026-12-11)

A third pass over the second review's fixes. Most of the damaged-song fixes held. Fourteen new findings, nearly all
in the handling of skipped songs added the round before: a skipped song sharing an id with a Synced Song could be
removed from the copy with it; a removal that failed could still remove a skipped song at the next start; a synced
folder could be removed from the Account because its only song was skipped; a skipped song kept from an earlier
sign-out could be written over. Three rounds had each found their faults in the special cases written for the
round before, so the handling was not patched again. It was replaced by one rule:

**Sync does not start while the update has left songs behind.**

- While the move's `skipped` list holds any song, no engine runs: nothing reaches the service and no lock is
  taken (`music/start.ts` waits on `library.copy.watchSkipped`, with `SyncStore.holdBack` and `music.syncWaits`).
  The person reads as signed out, the App is usable, and a sign-in is refused at once.
- A notice stays for as long as songs wait (`StorageGate`, fed by `StorageStore`), with a way to the Backup page.
  There the person chooses **Restore them**, or **Continue without them**, which asks first and says what it
  means.
- **Restore them** puts each song back under its own id (the move reserves it). Sync then starts, and what waited
  is sent, or the person is asked, by the engine's usual rules.
- **Continue without them** (`copy.leaveSkipped()`) moves the entries to `MoveRecord.left` and leaves the v4
  records. Sync then treats those songs as any song this device does not hold: the Account's version comes
  back, a change not yet sent is not kept (the copy still has it), a song never sent is forgotten.
- Removed: `SkippedSong` and every skipped branch of the engine, `syncHooks.restored`, `skippedIds`,
  `alreadyThere`, and every removal of a skipped record from the copy on `fromCopyToo`. D2 does not reach a song
  left in the copy: it goes when the copy is emptied.
- Emptying the copy ("Delete all") also empties `skipped` and `left`.

Fixed beside it, each with a test that fails without the fix:

- **No folder is left in a pass while a Synced Song with a record is missing from the device.** It may be about to
  be fetched, and its folder is not known. (Before, the folder was removed from the Account and the song came
  out of it on every other device.)
- **`fromAccount` answers `unreachable` while accounts are on and sync is not running**, so a damaged Synced Song
  is never restored from the copy behind sync's back.
- **A move back to this device checks the session, the question and a pick to make before it heals anything**; an
  ended sign-in counts as out of reach.
- **A Published Song's file that arrives while sync starts is kept**, not thrown away after it was counted: the
  song's page showed "Couldn't load the sheet" for good. A refusal is still never said to another person. Sync
  starting for a signed-out player announces no change of session.
- **A wait for sync that saw storage ready keeps waiting** when storage fails in the instant before sync starts.
- `songSaved` and `songRemoved`, which nothing called, are gone.
- **The fuzz test** checks a restored song with its real id, `writtenAt` as a number, the interrupted move's
  `failed` count, and has a property for the removal from the copy. 2,000 seeds per game.

Known and left:

- A page load that cannot read the move's record at all reports 0 songs copied in its `failed` event.
- The wait for skipped songs does not hear a restore made in another tab; a reload does.
- If the count of skipped songs cannot be read, sync starts, so that it is never held for good.
- English only, awaiting the owner's wording (D4): the notice (`storage:skipped_notice_*`, `storage:open_backup`)
  and the Backup page's choice (`backup:leave_skipped*`, `backup:skipped_left`, `backup:copy_left`,
  `backup:skipped_not_left`).

With this section joined (commit `00debfd8`): `check` has 0 errors, lint is clean, both suites pass (Genshin 6,505
tests, Sky 6,501), and every browser case of task 2.9 passes again on a build of that code (131 checks per game in
Chromium, 80 in Firefox).

### Meeting the Library Receipt and the Last Editor (2026-12-11)

While this branch was reviewed, beta gained ADR 0027: a song now says who it is by and who edited it (a Library
Receipt in `library.receipt` and inside `publishedAs`, a Last Editor in `editedBy`, and `createdAt` and
`updatedAt`), and the device remembers two things of its own in `localStorage` (who signed in here, and the
moments of the edits made while nobody was signed in). Beta was merged into this branch (commit `d47e1bd1`).

- **The merge itself:** one conflict, two imports side by side in `Song.svelte.ts`. The merged code checked with 0
  errors before anything else was changed.
- **Why so little:** the new fields are a song's own keys, and `split` sends every key that is no note field to the
  light record. So they are stored, listed without the notes, and moved from the v4 stores as they are, with no
  line written for them. Beta added no IndexedDB store, so the upgrade has none to lose (F1).
- **Two names that look alike and are not:** `song.createdAt` and `song.updatedAt` are what the song says of
  itself and travel with its file; `stored.createdAt` and `stored.writtenAt` are when this device's record was
  made and written. The move, a restore and sync never touch the song's own.

Three places where beta's code read what only this storage has, each fixed here and tested in
`test/storageAuthorship.test.ts`:

- **A damaged Download said "this song is damaged" with no press.** The Songs panel asks of every Download it
  lists whether it is as it was Downloaded (`askUnedited`), which read the whole song; a damaged one rejected, the
  rejection reached the shell's catch, which says a damaged song as a press that opened it, and the Downloads
  after it were not asked about. A damaged song is now not known, as a song that is not stored: nothing is said,
  and its menu offers no publishing. (The read was there before ADR 0027; the three reviews missed it.)
- **A damaged song stopped the receipts from being brought up to date.** `refreshReceipts` read each whole song
  for the one field the light record holds. It reads the light record now: no notes are read behind a listing, and
  a damaged song gets its receipt as any other.
- **A song the update left behind lost "Edited by you".** The record of signed-out edits is pruned of every moment
  no listed song has, and a skipped song is in no list, so an hour later its moment was gone, and restored from
  the Backup page it read as nobody's edit. Nothing is pruned while a song waits to be restored (the same list
  that holds sync back), nor when that list cannot be counted. The count is asked before the songs are listed: it
  waits for the move, and no song is skipped after it, so a 0 holds for that listing.

In the tests:

- **The fuzz test makes the new fields**, well formed and malformed, from a stream of choices of its own, so every
  seed gives the library it gave before with these on top. A fault put in on purpose (`split` dropping
  `updatedAt`) failed 29 of 80 seeds.
- **Its two allowances are gone.** Both faults of the song model it found are fixed on beta (a name that is not
  text; a tempo of 0 or a huge one), so properties 5 and 6 run on every song.
- **`test/appStart.test.ts` waits up to 10 s for the music service**, not vi.waitFor's own second: the first open
  imports the demo service, about 0.7 s alone and more than a second in a full run.

Known and left:

- A song the person chose to continue without (`left`) is not counted: its moment is pruned, and a copy of it
  downloaded and imported later reads as nobody's edit.
- `askUnedited` still reads a whole song to fingerprint its notes, once per Download per session. The fingerprint
  belongs in `derived` (phase 5, item 4), keyed by `stored.revision`; then nothing behind a listing reads notes.
- The browser script of 2.9 ran against the build before ADR 0027. Before this reaches Beta it should run again
  from a build of today's beta, whose songs carry receipts and the new fields.
- The 11 translations were complete on beta and lack this branch's strings again (49 to 76 each).

With this section joined: `check` has 0 errors, lint is clean, and both suites pass (Genshin 6,778 tests, Sky
6,774; the song format package 338). `test/musicSwitch.test.ts`'s first test to start the switch got the 30 s
limit `musicDemo` has, after it ran past 5 s in one full run. No browser case of 2.9 was run on this code.

### The cuts (2026-12-11)

Two reviewers, asked only whether phase 2 was over-engineered, both said yes for the same three parts. They were
cut back the same day: `2026-12-11-local-song-storage-cuts.md` has the measurement that decided it (what a browser
answers when a stored song can no longer be read, F22 to F26), the plan, and what was built. Where this document
says otherwise, that one holds. In short:

- **R18 and the five steps of "Removing from the v4 copy" (task 2.2) are gone.** A deletion that must leave the
  copy too takes the v4 store in its own transaction: both happen or neither does. D2 still holds; its "separate,
  later step" does not (D6).
- **A song the move skips is not restored, and nothing waits for it** (task 2.6, and the rule of the third review
  that held sync back). The move reads a song's key before its record and skips at once a record the browser can
  no longer read; sync starts as always, and a skipped song that is in the account comes back from there (D7).
- **A damaged song is also one whose notes cannot be read**, not only one whose notes record is missing (task
  2.5). Sync leaves a damaged song alone; the healing of task 2.4's reviews is gone but for one rule, that a move
  back to the device is sent only once the device holds the song whole. On the Backup page a damaged song that is
  in the account is fetched again from there, and only one that is not is restored from the copy (D8).
- **The notes found without their song are counted and no longer offered as a file.**

### Meeting beta again (2026-12-14)

After the cuts were pushed, beta gained 83 commits (the shared error log and its Error Reports, the feedback form,
"Sync now", asking to keep the storage at a save, loading a newer version at a change of page, the Composer's and
the VSRG canvases' drawing, undo in the VSRG Composer, link preview images). Beta at `840cb5da` was merged into
this branch. Four files conflicted, and one change of beta's reached no file of this branch at all.

What had to be added, each with what goes wrong without it:

- **Saves ask the browser to keep the storage** (beta `46551bdc`, `keepStorage.ts`). Beta wrote the ask into the
  zangodb storage's five writes, a file this branch keeps only under `test/zango/`. Git merges that with no word,
  and the App would then ask at the welcome card alone. The Dexie storage makes the same five asks (a song's add,
  put and patch; a folder's or a theme's add and put) and the test copy makes none. The move asks nothing: it runs
  at start. `test/storageKeepAsk.test.ts` fails when an ask is lost.
- **The shell no longer catches errors** (beta `8afd5e54`: the error log hears the window's errors itself). That
  catch was also where a damaged song read by a press that catches nothing was said. AppInit keeps one listener
  for that alone; `test/appStart.test.ts` tests it.
- **The VSRG Composer reads a chart's background song in two places** (beta `f24d9b58`: at the opening of a chart,
  and after an undo or redo). In both, a damaged background song is said, none is shown, and the chart keeps
  naming it for when it is restored; nothing is written, so no edit is counted. Left as beta wrote it, the read
  after an undo rejected with nothing caught and the background of before stayed on screen.
- **"Sync now"** (beta `fe41ce99`): a press under way is ended in `halt`, which a new start calls as `stop` does.
- **`test/appStart.test.ts` gives jsdom a `matchMedia`**, which AppInit asks at mount since beta.

What was checked and needed nothing:

- **Beta added no store to the App's database** (F1). The memory of sync and the share notes are databases of
  their own; the error log is in `localStorage`.
- **A stored song has no new field.** The VSRG Composer's Undo Steps live in memory and are not serialized.
- **The memory of sync opens its database again when the browser closes the connection** (beta `7f2ea1b9`). This
  storage does already (F15, `call`), and Dexie reopens at an InvalidStateError by itself (PR1398 in its source).
- **Error Reports.** Every `console.error` outside localhost and every unhandled rejection is now sent, five a page
  load at most. Of this storage's messages one carries an ID (`SongDamaged`), which the client's cleaning removes
  (tried: "The song [removed] has no notes that can be read"). A report's trail carries the names of the events
  sent before it, so the storage's own (`app.storage.*`) are in it with no mark added.
- **The newer version at a change of page** (beta `22608d80`): the `newer` dialog keeps its Update, untouched.

With this section joined: `check` has 0 errors, lint is clean, and both suites pass (Genshin 7,229 tests in 312
files, Sky 7,227 in 313; the song format package 338). One full Genshin run beside the dev servers, the machine at
a load of 11, failed in two files: a 5 s limit passed in `test/storageMove.test.ts`, whose fixture then refused
the 21 tests after it, and one timing check of `test/playerLibraryTab.test.ts`. Both files passed alone three
times, and the next full run passed.

Known and left:

- No test opens the VSRG Composer's page, so its damaged background song is read here and not run; it was not
  tried in a browser either.
- The browser script of 2.9 was not run on the merged code.
- The 11 translations lack this branch's strings still.

## Phase 3: other tabs see changes

- Subscribe to Dexie's `storagemutated` in `SongsStore` and `FoldersStore`: a write from another tab refreshes the
  list, debounced.
- An editor whose open song was written by another tab shows a notice. It does not reload the song under the
  person. `storagemutated` also fires for this tab's own writes: tell them apart, or the editor announces its own
  saves.
- **Done when** a two-instance test shows the list of one updating after a write in the other, and no notice after
  the editor's own save.

## Phase 4: two tabs editing one song

Design first, in a short note of its own, then code. The note must read `music/editorSync.svelte.ts` and the
engine's `SongWrites` marks, and place the local revision under them, not beside them.

- `put` gains `ifRevision`: it writes only when `stored.revision` is still that number, and otherwise answers the
  stored revision without writing.
- The Composer and the VSRG Composer remember the revision they opened and save with it. On a refusal the person's
  version is saved as a copy, with the wording sync's "kept apart" already uses.
- **Done when** a two-instance test shows neither save lost.

## Phase 5: cleanup, and what the new storage allows

1. Delete `Database.ts`, `Collection.ts`, `zangoStorage.ts` and the tests that compare against zangodb. Remove
   `@insertish/zangodb` and `events`. Keep `test/storageV4Fixture.ts` working by building the v4 database with raw
   IndexedDB in the same shape; assert once, before removing zangodb, that both builders give equal databases.
2. Measure the bundle before and after.
3. Run `scripts/bench/saveCost.mjs`. Target: a save with 100 songs stored costs what it costs with one.
   - **Measured on the phase 2 branch (2026-12-10, Sky, the same machine and day):** the phase 1 build 6.0 ms
     with 1 song stored and 74.4 ms with 100 (38 MB allocated per save); the phase 2 build 3.4 ms and 5.6 ms
     (1.3 MB), wall 7 ms in both. The script had to be taught the new layout first: a song's name is on the
     `song` of its details record.
4. Derived fields, `src/lib/core/Services/songDerived.ts`:
   - `DERIVED_VERSION = 1` and `deriveDetails(song)`: `formatVersion`, `readable`, `noteCount`, `leftoverFields`,
     and `digest` (the SHA-256 of `songContentKey(inCurrentFormat(song))`).
   - The refresher: when the page is idle, take one song whose `derived.version` is below `DERIVED_VERSION`, `get`
     it, derive outside any transaction, and write `derived` **only if `stored.revision` is still what was read**
     (a new storage method, `setDerived(id, revision, derived)`).
   - The import matcher uses `digest` and reads no notes.
   - The publish picker's facts (complexity, Keyboard Fit, length) are the next candidates, and Keyboard Fit for
     each game is what "can this game play it" would filter on.
5. Auto save: after a 2 s pause, at least every 30 s, and when the page is hidden. Its own change, with its own
   tests.
6. Two releases after phase 2 reached main, and only with no restores in telemetry (and never on a device whose
   `skipped` list still holds songs: the upgrade leaves the v4 `songs` store alone there): `db.version(2)` with the same
   stores and an upgrade function that **empties** `songs`, `folders`, `themes` and `translation`. They stay
   declared (R13). Remove `legacyCopy.ts` and its two page sections. This is its own release.

## Order of release, and what must be true before each

| Before                 | Must be true                                                                                                                                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1 to Beta        | Phase 0 merged. Both suites green. The benchmark unchanged.                                                                                                                                                                                                                                                           |
| Phase 1 to main        | A week on Beta with no storage report.                                                                                                                                                                                                                                                                                |
| Phase 2 to Beta        | The survey of 1.9 read: every count the move relies on is known, and anything surprising has a test. Tasks 2.1 to 2.11 done. The real-browser tests equal in Chromium, Firefox and WebKit. The move of 100 × 300 KB measured on one Android phone and one iPhone, and it completes after being put in the background. |
| Phase 2 to main        | Two weeks on Beta. In telemetry: moves started and moves finished agree, or the gap is explained; no integrity counts; every `failed` and `skipped` looked at. All rows of 2.10 done.                                                                                                                                 |
| Emptying the v4 stores | Two releases on main after phase 2. No `app.storage.restore` in telemetry.                                                                                                                                                                                                                                            |

The waiting times are a recommendation for the owner to set (D5).

There is no way back from phase 2: once a database is at native version 10, the builds before it cannot open it.
A fault found after release is fixed by a newer build. The v4 stores and `legacyCopy.ts` are what make that safe.

## Risks that remain

- **An old tab with unsaved work, and no service worker to ask.** `noOtherTabs()` needs a service worker that
  answers. Without one, or with one older than task 1.8's fix on the single-domain Beta, the new tab issues its
  open. If a tab on a build from before phase 1 is open then, its saves hang until it is closed (F12), and what was
  not yet saved in it is lost. D3 would have closed this for phase-1 tabs only, and was answered no.
- **Storage doubles** on the device for two releases. A device too full to hold both shows the no-space message
  and can download its songs; it cannot update until space is freed.
- **An old build served from the service worker's cache while offline** shows the `newer` message and cannot
  update until it has a connection. The songs are safe.
- **Nothing here was run in Firefox or Safari.** Tasks 2.9 and 2.10 are where that is found out.
- **A deletion with `fromCopyToo` made while the start's step 5 runs** (found 2026-12-10, building 2.5). If step
  5 read the list after step 2 noted the key and before the deletion had committed, it found the details still
  holding the key, kept the v4 record and took the key off the list; if step 4 then failed, or the page closed
  before it, the copy kept the record for good (D2 not kept for that one record).
  - **Closed for this page load's deletions (2026-12-10):** what a deletion of this page load noted (keys, or the
    flag to empty a store) is left out of step 5 and left listed, untouched, until its own step 4 has settled or
    the deletion failed. Step 5 asks for it inside its own transaction, after reading the list. A deletion still
    never waits for the pass (R18). Tested with the `afterCopyNoted` and `beforeCopyPass` seams in
    `test/storageDexie.test.ts`.
  - **Left:** a deletion in flight in **another tab** while this tab's step 5 runs. It needs two tabs, one of them
    starting, and a sync removal or sign-out in the other in that moment.

## Known and left alone

- The single App for every game, and the merge of every library on its host name. See "Ready for one App for
  every game" for what this plan does and does not do about it.
- With sync on, the engine's `writeNoted` reads the whole song before and after a rename or a folder change. That is
  two reads of one song, not of the library.
- A save of a song that was deleted meanwhile writes nothing and says nothing, as today (F17). Telling the person
  is a change to the editors, not to storage.
- An old VSRG chart converted from another game keeps that game's `appName`, so it is converted again each time
  it is opened. That is how it is today.
- Converting stored songs to the current format in bulk. They stay as written, as the design says.
- Sync's own database (`sync/indexedDbMemory.ts`), kept library songs (`music/library/kept.ts`) and share notes.
- The cost of serializing a very large song, which belongs to the song model.
- Storage eviction by the browser. `AppInit` already asks for persistent storage.
