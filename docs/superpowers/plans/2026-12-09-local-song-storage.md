# Local song storage, rebuilt

**Date:** 2026-12-09 **Status:** plan, not started. The three OPEN decisions were answered by the user on
2026-12-09, each with the recommendation: Dexie 4, the two-tab revision check as phase 4, and the copy made before
the upgrade kept for two releases. Revised the same day with the user: a song is stored as details plus notes in
two stores (see Decisions).

> **Implementation plan:** `2026-12-09-local-song-storage-implementation.md`. Where the two differ, that file wins.
> Testing on 2026-12-09, and three reviews the same day, corrected this design. The corrections are listed
> in that file under "What changed from the design" and "What the reviews changed". The ones that overturn a
> statement below:
>
> 1. The songs are copied after the version change, one song per transaction, resumably, not inside one upgrade
>    transaction.
> 2. The v4 stores must be named in the Dexie schema for good, or Dexie deletes them; and a later version must never
>    remove a store, or an older build re-creates it and raises the version.
> 3. An old tab does **not** keep working while a new tab waits to upgrade: its saves hang. The new tab therefore
>    waits, without opening, until no other tab of the App is open.
> 4. Hazard 1 is a hang, not a shared id: with two id-less songs of the same name, today's `getSongs()` never
>    resolves.
> 5. Restoring from the v4 copy is not an import, and the integrity check only reports.
> 6. The publish page needs whole songs.
> 7. The locale cache gets a small database of its own; it is not a store of the App's database.
> 8. Each record also carries `game`, the library it came from, for the single App for every game the owner plans.

## Goal

Songs on this device are where a person's work lives. Most players never sign in, so for them this database is the
only copy. The refactor makes three things true:

1. **No change loses a song or part of one.** That covers the move to the new storage, every save, two tabs open at
   once, and an old build still running in a tab.
2. **A save costs the same whatever the size of the library.** Today one save of a 41 KB song costs about 7 ms with
   one song stored, and about 110 ms of CPU and 56 MB of allocation with 100 songs stored (measured 2026-12-10 on a
   production build with `scripts/bench/saveCost.mjs`; the 515 ms first written here was measured on 2026-12-09
   while the machine was busy, and did not come back).
3. **The storage code is small and has one job.** Callers say what they want ("write this song", "rename this song")
   and the storage layer makes each one a single, complete step.

## What is there today

The facts the plan rests on. Each was read in the code on 2026-12-09.

### The database

- `src/lib/core/Services/Database/Database.ts` opens IndexedDB database `Genshin` / `Sky` (`storageNameOf(APP_NAME)`)
  at **native version 4**, through `@insertish/zangodb@1.0.12-nomemo`. It has four stores: `songs`, `folders`,
  `themes` and `translation`.
- Each store was made by zangodb with `{ keyPath: '_id', autoIncrement: true }` and **no indexes**. The app's own
  `id` (a string from `DbInstance.generateId()`) is an ordinary field.
- Code that touches the database directly: `SongService.ts`, `FolderService.ts`, `ThemeService.ts`,
  `i18n/i18nCache.ts` (the `translation` store), and `sync/browserDevice.ts`, which reaches into
  `songService.songCollection` and `_folderService.foldersCollection`. Everything else goes through those files,
  `SongsStore` or `FoldersStore`.
- Sync's memory (`sync/indexedDbMemory.ts`), kept library songs (`music/library/kept.ts`) and share notes
  (`music/shareNotes.ts`) use their own databases through raw IndexedDB. This plan leaves them alone.

### How zangodb behaves (read in its source)

- **Every lookup reads every song.** With no index on `id`, `findOne({id})` and `update({id}, …)` open a cursor over
  the whole store (`create_next_fn.js`, `getIDBReqWithoutIndex`) and filter in JavaScript. Every song the cursor
  passes is copied into memory. zangodb would use an index if one existed (`getIDBReqWithIndex`).
- **One save reads the library three times:** `getSongById` in the Composer's `updateSong`, `getSongById` again in
  `songService.updateEditedSong`, then the `update` itself.
- **`update` merges instead of replacing.** It sets each field it is given and keeps every other stored field.
  `browserDevice.writeSong` works around this by writing `undefined` over the fields that are gone.
- **A new connection for every operation, never closed.** In the `nomemo` build, `_initGetConn` does nothing, so
  `_getConn` calls `indexedDB.open` each time.
- **No `versionchange` handler.** A tab running the current build never lets go of the database. A newer build that
  raises the version gets `blocked`, and zangodb only emits that as an event nobody listens to. The new tab's open
  would wait for as long as the old tab stays open.
- **Upgrades only add missing stores.** `onupgradeneeded` creates stores that do not exist yet. It never adds an
  index to a store that is already there, so adding `id` to the config would do nothing for existing players.
- It brings `q`, `object-hash`, `events`, and a Buffer/crypto polyfill into the bundle.

### Every song list loads every song in full

- `SongsStore.sync()` → `songService.getStorableSongs()` → `getSongs()` reads **every song whole**, then keeps four
  fields of each (`extractStorable`: id, folderId, name, type).
- `sync()` runs at startup and after almost every write: 27 call sites. So does a full `getSongs()` in each of these
  places:
  - the Song Library code (`publish.svelte.ts` twice, `download.ts` twice, `ownDownloads.svelte.ts`,
    `songActions.ts`, `PublishPage.svelte`), which only reads `id`, `name` and `library`;
  - sync's `device.songs()` (`songsCleared`, `askToDevice`, `songsToMove`, `removeFolder`), which only reads `id`,
    `folderId` and the VSRG chart's song (`chartSongOf`);
  - the import matcher, which compares content;
  - backup download, `appProtocol`'s `getAppData`, and the backup page, which do need every song in full.
- For a player with 100 songs of about 300 KB each, that is about 30 MB of JSON. It is more once read into objects,
  and it is copied into memory again on every one of those reads, only to keep a few fields of each song.

### Hazards that already exist (data-loss bugs today)

1. **Songs can share an id.** `SongService.ensureMigration` gives songs without an id one by running
   `update({ name: song.name }, song)`. **Corrected 2026-12-09:** that update carries the song's `_id`, so with two
   old songs of the **same name** it throws inside zangodb's cursor, both updates hang, and `getSongs()` never
   resolves: the library does not load at all. Separately, two songs that already share an `id` are both written by
   `update({id})`, so saving one copies it over the other, and `getSongById` returns only the first.
2. **Read, then write, in separate steps.** `renameSong`, `setSongFolder`, `setSongLibrary` and `updateEditedSong`
   read the whole song, change it, and write the whole song back, in separate transactions. Suppose a Composer save
   in the same tab or another tab lands between the read and the write. The rename then writes the **old notes**
   back over the new ones.
3. **Two tabs overwrite each other.** If the same song is open in two tabs, each save writes the whole song, and the
   last save wins without a word. With the music switch on, `editing.save` guards against this (it checks which
   version it was made from). With the switch off, which is the case for most players, nothing guards.
4. **Merging leaves stale fields behind.** Any field a newer save no longer has stays on the record, except on the
   one path (`browserDevice.writeSong`) that clears them by hand.
5. **Migrating while reading.** `getSongs()` writes to the database while it reads (`ensureMigration`). Every caller
   of a plain read can trigger a write.

## Decisions

### Settled by this plan

- **A song is stored as two records: its details and its notes.** (Decided with the user 2026-12-09.) Version 5
  makes two new stores, both keyed by the song's `id`:
  - `songDetails`: everything about the song except its notes. It is small, so it can carry as much as lists need.
  - `songNotes`: the heavy fields only.

  Neither is a copy of the other. **Each field lives in exactly one of the two, so there is nothing that can drift.**
  A whole song is the two records put back together.
  - **Which fields are notes is one short list**, `NOTE_FIELDS = ['tracks', 'columns', 'notes', 'columnTempos', 'songNotes']`. It
    names the heavy fields of every song type and every format version: composed v1 to v5, recorded v2 to v4, VSRG,
    and the old Sky format's `songNotes`. Every other field goes to `songDetails`, whatever it is.
    - So a field added to the song format later is **light by default** and lands in the details without anyone
      remembering to.
    - A new heavy field that someone forgets to list also ends up in the details. The song is still stored whole and
      correctly; only the lists get heavier. Forgetting can cost speed, never data.
  - **One module, `songRecords.ts`, splits and joins.** `split(song)` returns `{ details, notes }` and `join(details,
    notes)` returns the song. Nothing else knows the two stores exist. An ESLint `no-restricted-imports` rule allows
    Dexie and the database module only inside the storage folder.
  - **Every write writes both records in one readwrite transaction over both stores.** Every whole read reads both
    in one transaction, so a reader never gets the notes of one save and the details of another. `patch(id, change)`,
    used for rename, folder and the Song Library note, changes only the details, inside one transaction.

- **The details record has three kinds of field, kept apart:**
  1. **The song's own fields** (name, folderId, bpm, pitch, instruments, library, data, version, audioSongId and so
     on). These are part of the song. They are exported, backed up and synced exactly as today.
  2. **Storage fields**, under `details.stored`: `createdAt`, `writtenAt`, and in phase 4 `revision`. They describe
     the record, not the song. `join` leaves them out, so they never reach exports, backups or sync. They are written
     by the storage module only.
  3. **Derived fields**, under `details.derived`, stamped with `derived.version`. These are worked out from the song at
     save time and are free to grow, which is where the extra metadata goes: note count, duration, layer count and
     instruments, size in bytes, columns, a content digest for import matching, the Keyboard Fit / playable answer,
     complexity, and whatever lists want later.
     - They are a cache, never the truth. Saving a song never reads them back into the song.
     - Each comes from one pure function, `deriveDetails(song)`, run at every write in the same transaction.
     - Lists must cope with an old or missing `derived`, and show the field as unknown.
- **How details change as the project goes on: three different paths, chosen by what changes.**
  1. **A new or changed derived field: no database upgrade.** Raise `DERIVED_VERSION`. After startup, a background
     pass finds the records whose `derived.version` is older and brings them up to date one song at a time, while the
     page is idle. For each one it reads the notes, works out `derived`, and writes it only if `stored.writtenAt` is
     still what it read. If the song was saved meanwhile, the save already wrote the new `derived`. A failure leaves
     the old values, which are still only a cache.
  2. **A new store or index, or moving a field between details and notes: a database upgrade.** Raise the Dexie
     version and add an `upgrade(tx)`.
     - The upgrade runs in one transaction over both stores, so details and notes change together or not at all.
     - Upgrades are written only through one helper, `eachSong(tx, (details, notes) => ({ details, notes }))`. It
       reads one song at a time, puts it back together, hands it over, and splits and writes the result, so an
       upgrade never has to know where a field lives.
  3. **A new song format version (v5 to v6 and so on): never a database upgrade.** As today, a stored song keeps the
     format it was written in, and `deserialize` brings it up to date when it is opened. The next save writes the new
     format. Bulk upgrades never rewrite a player's notes. Only the storage shape and derived fields change in bulk.
- **Songs stored in old formats stay in their format. The version-5 upgrade does not convert them.**
  - **The database holds a mix of versions today.** Each build stored songs in its own format and none ever
    converted the stored ones. A song is converted only when someone opens it and saves it.
  - **The split doesn't need them converted.** It goes by field name, and `NOTE_FIELDS` names the heavy fields of
    every version. A v1 composed song's `columns` go to `songNotes` exactly as a v5 song's `tracks` do. `join` gives
    back the stored bytes unchanged, whatever the version.
  - **Derived fields don't need them converted either.** `deriveDetails` reads the song through
    `songService.parseSong`, which converts it in memory only, as opening it does. It then records
    `derived.formatVersion` and `derived.readable`. A song that can't be read stays stored and listed, marked "can't
    open". It is never dropped.
  - **Why not convert everything during the upgrade:**
    - Reading an old format is a conversion, not a copy. ADR-0007 moved notes to absolute Note Numbers, and the legacy
      remap can drop notes (`legacyDroppedNotes`). Nothing proves every old song comes through unchanged.
    - Today that conversion happens when the person opens the song, sees it, and chooses to save. A bulk conversion
      would apply it to every song at once, before anyone has looked. A bug would then damage every old song the
      same way, with nobody noticing.
    - It would also put the song classes and game config inside a database upgrade transaction.
    - The old readers stay anyway, because old files are still imported, so converting saves no code.
  - **Leftover fields from merged saves are kept.** zangodb's `update` merges (`$set` per field). So a song stored as
    v3 and later saved as v5 still has its v3 `columns` next to its v5 `tracks`, and no reader looks at them. The
    upgrade copies them as they are, into `songNotes`, and counts them in `derived.leftoverFields`. The next save of
    that song drops them, because `put` replaces the whole record. The upgrade itself never deletes them, so it stays
    a pure copy.
  - **If converting stored songs is ever wanted**, it is a separate, later step, decided on telemetry
    (`derived.formatVersion` counts). It would run in the background, one song at a time:
    1. Convert the song, serialize it, then read that result back.
    2. Write it only if the music is identical: the same notes at the same Note Numbers and times, the same
       durations, layers and instruments.
    3. Keep the original in an archive store.
    4. Never write a song whose music came out different. Count it in telemetry instead.
- **Tests that make these safe:**
  - **Split and join lose nothing.** For every song shape (fixtures of every type and format version, plus generated
    songs), `join(split(song))` equals `song` exactly. That includes fields present but `undefined`, which structured
    clone keeps.
  - **The split is clean.** Details never hold a note field, and notes hold only note fields.
  - **A failed write changes nothing.** A test that aborts the transaction halfway finds neither store changed.
  - **Upgrades from every past version.** Keep a fixture database for every past version: version 4 built by zangodb
    itself, then each of ours. Every test run upgrades each fixture to the current version and compares every joined
    song with the fixture's songs. This test is required before any new upgrade is merged.
  - **Derived fields refresh correctly.** A `DERIVED_VERSION` bump on a fixture refreshes every record and no song's
    own fields change.
- **Integrity check at startup, without loading notes.** Read the keys of both stores (`primaryKeys()`, keys only)
  and compare.
  - Details with no notes, or notes with no details, are **never deleted automatically**.
  - They are counted in telemetry. Details whose notes are missing appear in lists marked damaged, with "restore from
    the copy made on <date>" where the version-4 copy has the song.
  - Notes with no details get a details record named "Recovered song", made from the notes, so they show up in lists.
- **Moving from version 4: copy and split, inside the upgrade, and keep the old store.** The version-5 upgrade:
  1. reads the old `songs` store one record at a time;
  2. gives legacy songs their id (the old `ensureMigration`, done once and here);
  3. repairs duplicate ids: the record with the lowest `_id` keeps the id, each other one gets a new id, counted in
     telemetry;
  4. splits each song into `songDetails` and `songNotes` and works out `derived`;
  5. **leaves the old `songs` store untouched.**

  The upgrade is one transaction: if anything throws, everything rolls back and the database stays at version 4
  exactly as it was. The untouched old store is the copy to recover from, in the same database with nothing else to
  keep in step. It replaces the separate `<name>_before_v5` snapshot.
  - The backup page and the error page get "restore from the copy made on <date>".
  - The old store is deleted two releases later, in a release of its own (see the user's decision 3).
  - Sync knows songs by id, so how sync treats a repaired id is checked in phase 2, not assumed.
  - `folders` and `themes` move to new stores keyed by `id` in the same upgrade. `translation` is a cache and is made
    anew.

- **Lists read details only.** `getAll` on `songDetails` returns small records.
  - **Callers that move to details:** `SongsStore.sync()`; the Song Library lookups (`publish.svelte.ts`,
    `download.ts`, `ownDownloads.svelte.ts`, `songActions.ts`, `PublishPage.svelte`); and sync's `device.songs()`
    where it needs only ids, folders and charts. `DeviceLibrary` gets a `details()` beside `songs()`.
  - **The import matcher** compares `derived.digest` and reads no notes. Backup download and `getAppData` read whole
    songs one at a time (`each(song => …)`). An array of all songs is built only where the output really is one, like
    the backup file.
- **Old tabs are told to stop, not waited on forever.**
  - New connections close themselves on `versionchange` and show "The App was updated in another tab, reload".
  - A blocked upgrade shows "Close the App's other tabs to finish updating" instead of hanging.
  - An old zangodb tab cannot be made to close. **Corrected 2026-12-09:** it does not keep working while a new
    tab's open is pending. Every new connection it opens waits behind that open, so its saves hang. The new tab
    therefore asks the service worker whether other tabs are open and issues no open while they are.
- **All database access goes through one folder**, `src/lib/core/Services/Database/` (`songStorage.ts` for the
  interface, `songRecords.ts` for split, join and `deriveDetails`). `SongService`, `FolderService`, `ThemeService`,
  `i18nCache` and `browserDevice` call it, and nothing else touches the database.

### Decided by the user (2026-12-09): each went with the recommendation

1. **Dexie or raw IndexedDB for the new layer.** Recommendation: **Dexie 4**.
   - For Dexie:
     - It already does what we would otherwise write ourselves: it closes on `versionchange` by default, has a
       `blocked` event, rolls back a failed upgrade, and keeps transactions alive across `await`.
     - It works around known Safari and Chrome IndexedDB failures by reopening the database or retrying the
       transaction.
     - `storagemutated` tells other tabs about writes over BroadcastChannel, which is what other tabs need to keep
       their song lists current.
     - It can open a database another library created: a native version that is not a multiple of 10 is read as
       `verno` 0.4, and Dexie 4 adapts to the installed version rather than throwing.
     - Removing zangodb also removes `q`, `object-hash`, `events` and the Buffer/crypto polyfills. Measure the bundle
       before and after.
   - For raw IndexedDB:
     - No new dependency, and it matches `indexedDbMemory.ts` and `kept.ts`.
     - The layer is small: get, getAll, put, patch, delete, clear.
     - The cost is writing and testing the `versionchange`, `blocked` and retry handling and the cross-tab messages
       ourselves, and never awaiting anything that isn't IndexedDB inside a transaction.
   - Things to check before committing to Dexie:
     - Its version numbers: `db.version(0.5)` must give native 5. The docs say this, but test it against a database
       that zangodb really created.
     - What `&id` (a unique index) does when duplicate ids exist. The docs don't say, so the plan uses a non-unique
       index plus the repair above.
2. **Should two tabs editing the same song be caught?** Recommendation: **yes, as its own phase (phase 4).**
   - Each song gets a revision number, `details.stored.revision`, raised by every write.
   - An editor remembers the revision it opened and saves with "only if the revision is still N", checked inside the
     write's transaction.
   - On a mismatch the save does not overwrite. The person is asked to keep both: their version is saved as a copy
     and the other stays.
   - With the music switch on, `editing.save` already does this through sync. The local revision should sit under
     it, not beside it. Read `editorSync.svelte.ts` and sync's `seen` together before designing this.
3. **How long to keep the copy made before the upgrade** (now the untouched version-4 `songs` store).
   Recommendation: two releases, then delete it in a release of its
   own, and only once telemetry shows no restores.

## Phases

Each phase ships on its own and leaves the App working. Nothing on disk changes until phase 2.

### Phase 0: tests that hold today's behaviour

- A **real version-4 fixture.** In a test, create the database with zangodb itself, as players have it, including:
  - legacy songs with no id,
  - two old songs with the same name,
  - songs in folders,
  - a song with a field a later save drops,
  - themes and a translation record,
  - songs of every type and every format version that can be stored (composed v1 to v5, recorded v2 to v4, VSRG,
    the old Sky format), a song that cannot be read, and a v3 song saved again in v5 through zangodb, so that it
    carries leftover `columns`.
- **Differential tests.** Run the same random sequence of operations (add, put, rename, move to a folder, remove,
  clear) against the old service and the new layer, and require the same visible result. This is how we show the new
  layer does what the old one did, apart from the hazards above, which these tests mark as intended differences.
- **Tests for each hazard.** For each of hazards 1 to 5, a test that fails today and must pass after the refactor.
- The split and join tests: `join(split(song))` equals `song` for every fixture and for generated songs.
- Tests run under `fake-indexeddb` (`test/setup.ts`). There are 35 test files that touch the song or folder
  services, and they keep running unchanged.

### Phase 1: one storage module, same database, no change on disk

- Add `songStorage.ts` with the interface the services need: `get(id)`, `all()`, `put(song)`, `add(song)`,
  `patch(id, change)`, `remove(id)`, `clear()`, the same for folders and themes, and the translation cache.
- Its first implementation wraps zangodb, so behaviour is unchanged.
- Move `SongService`, `FolderService`, `ThemeService`, `i18nCache` and `browserDevice` onto it.
  `browserDevice.writeSong` becomes a `put`.
- Remove the Composer's extra read: `updateSong` reads the song only to find its folder and whether it exists, which
  `put` with the stored folder kept can do inside one transaction.

### Phase 2: the new layer and the version-5 upgrade

- Implement `songStorage.ts` on Dexie 4, opening the same database at native version 5. The upgrade, in one
  transaction, reading the old `songs` store one record at a time:
  1. give legacy songs their id,
  2. repair duplicate ids,
  3. split each song into `songDetails` and `songNotes` and work out `derived`,
  4. move folders and themes to their new stores, and make the translation cache anew,
  5. leave the old `songs`, `folders` and `themes` stores untouched.
- Add the integrity check, the `DERIVED_VERSION` background refresh, the `eachSong` upgrade helper, and the
  fixture-upgrade tests that every later upgrade must pass.
- Move the song lists and the Song Library lookups onto details, the import matcher onto `derived.digest`, and
  whole-song readers onto `each`.
- Handle `versionchange`, `blocked`, and a tab that was replaced, with the two messages above. Reuse the wording
  style of sync's `MemoryReplaced`.
- Add backup-page and error-page restore from the untouched version-4 stores.
- Telemetry: upgrade started, upgrade finished, records, duplicates repaired, failures with their error name. No song
  content and no names.
- **Device tests before release:** Chrome desktop, Firefox, Safari macOS, iOS Safari (installed to the home screen
  and in the browser), and Android Chrome/TWA. Upgrade each from a real version-4 profile, both with the old build
  still open in a second tab and without.

### Phase 3: other tabs see changes

- `SongsStore` and `FoldersStore` refresh when another tab writes: Dexie's `storagemutated`, or a BroadcastChannel
  message through `sync/tabs.ts` for raw IndexedDB.
- A Composer showing a song another tab changed says so. It does not reload the song under the person.

### Phase 4: two tabs editing one song

- Add the revision and the "only if still revision N" save for the Composer and the VSRG Composer, then the "keep
  both" question.

### Phase 5: cleanup and the auto save trigger

- Remove zangodb, `events`, and the `Collection`/`ZangoCollection` classes.
- Measure the bundle before and after.
- Run the save benchmark again (the 2026-12-09 method: production build, Save clicked 20 times, songs stored).
  Target: the cost of a save no longer grows with the number of songs stored.
- Then change auto save from every sixth edit to after a 2 s pause, at least every 30 s, and when the page is
  hidden. That is a separate change on top.
- Two releases later, in a release of its own: delete the old version-4 stores.

## Done means

- Every hazard test passes, and the differential tests show no difference except the intended ones.
- A player with a version-4 database who opens the new build keeps every song, folder and theme. This is checked by
  count and content against the untouched version-4 stores, on every browser in the device list.
- A save of a 41 KB song with 150 songs stored costs about what it costs with one song stored.
- With 100 songs of about 300 KB stored, opening a page with a song list, or refreshing it after a write, reads
  `songDetails` only. A test that counts reads of `songNotes` checks it.
- After every operation in the differential tests, both stores hold the same ids, and `join` of each pair equals the
  song the old service holds.
- Every past version's fixture upgrades to the current version with every song equal after `join`.
- An old tab left open during the upgrade loses nothing, and the new tab says what to do instead of hanging.

## Risks still standing

- **An old build loaded after the upgrade** (from the service worker's cache) opens with native version 4 against a
  version-5 database. The browser refuses that open, so the old build can neither read nor write. It shows no songs
  until it updates. That is safe for the data, but alarming for the player, who might think their songs are gone.
  Check what the current build shows on a failed open, and make sure the service worker update reaches people before
  or with this release.
- **Storage eviction.** `AppInit` already asks for persistent storage. Safari may still evict the data of a site
  that isn't installed after 7 days without a visit. This plan doesn't change that. The copy made before the upgrade shares the same
  fate, since it lives in the same database.
- **Serializing very large songs** (110 ms for 6,000 columns × 8 layers) is the song model's cost, not storage's.
  It is out of scope here.
