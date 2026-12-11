# Cutting the storage branch back

A plan, written 2026-12-11, for the branch `storage-dexie` (phase 2 of
`2026-12-09-local-song-storage-implementation.md`). Nothing in it is built. It names what to remove, what to put in
its place, what stays, and the decisions that are the owner's.

## Why

Two reviewers were asked one open question, apart from each other and with nothing else told: is this work
over-engineered? Both said yes (Opus "partly", Neon "significantly"), both found the core sound, and both named the
same three parts:

1. the five steps that take a deleted song out of the v4 copy;
2. damaged songs, handled through all of sync and the pages;
3. the flow around the songs the move skips.

Their reason is the same for all three. Each part defends against a state the App cannot produce, or one nobody has
seen, and three rounds of review then found faults in those defences and added more. Meanwhile the one failure a
browser does produce was caught by none of them. The next section measures it.

## What was measured first

`scripts/bench/unreadableValue.mjs`, Chromium (headless shell, build 1243). Firefox and WebKit are not measured.
The script writes large values, closes the browser, deletes the file of one value, and opens the profile again.

| #   | Fact                                                                                                                                                                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F22 | **Chromium keeps a value that stays large after its compression in a file of its own.** Six values of 400 KB that do not compress gave six files; six that compress well gave none. The songs of the browser tests (2.9) are in such files, 180 to 305 KB each. |
| F23 | **With that file gone, every read of the value fails:** `get`, `getAll` and a cursor over values answer `NotReadableError: Data lost due to missing file. Affected record should be considered irrecoverable`. Dexie rejects with the same error.               |
| F24 | **Reads of keys still work** (`getAllKeys`, a key cursor, `count`, Dexie's `primaryKeys()`), and so does every other record. The record can be deleted, and a `put` over it makes it whole.                                                                     |
| F25 | **The failed read aborts its transaction, caught or not.** With the error event prevented the transaction still aborts; with Dexie, a `put` after the caught read fails and nothing of the transaction is written.                                              |
| F26 | **A cursor over values stops at the record and never reaches the ones after it.** That is how the zangodb builds list songs: on such a device they cannot list the library at all, today.                                                                       |

What follows:

- **The move stops for good at such a record.** `stepB` learns a song's key from the read of its whole record
  (`moveFromV4.ts`, `seen.key = next._id`). The read fails, no key is known, the move goes to `failed`, and "Try
  again" meets the same record. Skipping needs a song that reads and then cannot be written, which only a test's
  injected fault does.
- **Making the skip work is not one line.** While any song is skipped, every later step reads each skipped record
  again to reserve its id (`reserved`). With the skip reachable, that read fails every later step (F25), and every
  song after an unreadable one is skipped too.
- **A song whose notes cannot be read is not "damaged".** Damaged means the notes record is missing. Here it is
  there and unreadable: `get` rejects with the browser's error, the check at start (keys only) sees nothing, and a
  backup stops at that song.
- **"Restore them" cannot help such a song**: it reads the same record. If the song is in the person's account,
  the account's version is the only cure, and the hold on sync is what keeps it away.
- **These players are broken already** (F26). A move that skips the record gives them back every other song.

## What stays as it is

Both reviewers found these the right size, and nothing below touches them: Dexie with the guard against a newer
build; the wait for other tabs; the two stores, with every write of a song in one transaction; the move, one song a
transaction, taken up again where it stopped; the v4 stores kept as a copy, and its raw download; the telemetry;
the differential test, the fuzz test and the browser script.

## Cut 1: removal from the copy

**Now.** A deletion that must also leave the copy (sign-out, a deletion made on another device, "Delete all": D2)
runs four transactions: read the key, note the intent in `meta`, delete, remove from the v4 store. A pass at every
start goes through what is still noted, and what is in flight is tracked so that the pass does not race it.

**In its place.** The deletion's own transaction takes the v4 store too.

- `remove(id, { fromCopyToo })`: one `rw` transaction over `songDetails`, `songNotes` and `songs`. It reads
  `stored.fromV4`, deletes the two records, and deletes that key from `songs`. A `fromV4` that is no valid key is
  left alone, never thrown.
- Folders and themes the same, over their two stores.
- `clear({ copyToo })`: the v4 store is cleared in the same transaction.
- A deletion by hand does not pass `fromCopyToo`, as now, and leaves the copy.

**Removed.** `copyRemoval.ts`; in `dexieStorage.ts` `Core.deleting`, `#noted`, `#inFlight`, `#inFlightOf`, step 5
of the start's pass, and the seams `beforeCopyRemoval`, `afterCopyNoted`, `beforeCopyPass`; the `meta` lists
`copyToRemove` and `copyToClear`; the events `copyFailed` and `copyUnremoved` and their telemetry words; the wait
for `library.purged()` in `AccountStore`'s sign-out.

**Tests.** The removal block of `test/storageDexie.test.ts` (about 430 lines) becomes about six cases: removed
together; nothing else touched with no `fromV4`; a deletion by hand leaves the copy; `clear` with `copyToo`; a
transaction that fails leaves all three stores as they were; an invalid `fromV4` is ignored.
`test/storageCopyCallers.test.ts` stays (who passes `fromCopyToo`), without the waits. The fuzz property for the
removal stays, simpler.

**Lost.** D2's "a separate, later step". A failure of the copy's part now fails the deletion. It can only be a
failure of the database itself, which would fail the deletion anyway. In exchange there is no moment in which the
copy still holds what a sign-out removed.

**The other way (D6-b).** Neon's: the v4 record is deleted in a second transaction right after the deletion, its
failure logged and never reported. It keeps D2 to the letter, leaves a moment in which a crash keeps the record in
the copy, and needs a small set of pending work for sign-out to wait on. About 15 lines more.

## Cut 2: damaged songs

**Now.** A damaged song has rules on sixteen ways into sync (the table in `engine.ts`), heals itself from the
account in three of them, and can be healed by hand from the account or from the copy, account first.

**In its place.** The storage says what a damaged song is; sync only leaves it alone.

Storage:

- `get` rejects with `SongDamaged` when the notes record is missing, **or when its read fails with
  `NotReadableError`** (F23). That is the case that happens. `each` leaves such a song out and names it, as now, so a
  backup no longer stops at it.
- The check at start stays (keys only, cheap) with its telemetry. It cannot see an unreadable value; that is found
  when the song is opened, backed up or read by sync.
- Notes with no details are counted, and no file of them is offered: nothing can read such a file.
- `restoreDamaged` from the copy stays, for a song that is only on this device.

Sync, one rule: **a damaged song is on the device and has nothing to send.**

- It is never read as a song that is gone: nothing is deleted or forgotten for it.
- A pass sends nothing of it, fetches nothing for it, and is not woken for it.
- A version of it that a pass receives is written whole, as over a song the device lacks, which ends the damage.
- `openSong` rejects with `SongDamaged`. A move back to this device is refused while a song among those moving is
  damaged. Of a conflict, only the account's version can be taken.

Getting a damaged Synced Song back is a decision (D8). The proposal: on the Backup page, a song that is in the
account is not restored from the copy (the copy is older than the account). It is fetched again: its records are
removed from this device with no deletion recorded, and a pass is asked for. A Synced Song the device lacks comes
back from the account by a rule the engine already has (`whatToSend`, `syncedMissing`). **A test comes first**: it
must show the song comes back whole and nothing is deleted in the account.

**Removed.** In `engine.ts`: `healFromAccount`, `HealAnswer`, `healFailed`, `healDue`, `damagedAsSaved`, the split
of `checkMoveToDevice`, the fetch in `sendSong`, the keeping of a name and folder in `receive`, the wake for a heal
in `schedule`. `syncHooks.fromAccount`. In `SongsCopySection.svelte`, the account-first restore and its six
outcomes. `orphanNotes()`, `orphanNotesFile`, `downloadOrphanNotes`, their button and strings.

**Kept.** `DamagedSong` and `deviceSong()`; the one-line reads through `readStoredSong` in the pages and editors,
which say "this song is damaged" in place of a generic error (small, tested, and now said for the case that
happens).

**Tests.** `test/syncDamagedRoads.test.ts` (554 lines) and `test/syncDamaged.test.ts` (368) become one file of
about ten cases, one for each rule above. New: an unreadable notes value read as damaged (unit, with an injected
`NotReadableError`), and in a real browser (below).

**Lost.** Healing by itself in a pass; a rename made while a song was damaged surviving its heal; an exact answer
on each of the sixteen ways in.

## Cut 3: skipped songs

**Now.** A song that fails three times is skipped. Then: its id is reserved, a notice stays, sync is held, and the
Backup page asks "Restore them" or "Continue without them".

**In its place.** Skip, say so, and go on.

- `stepB` reads the next **key** first, then the record. A record that cannot be read (F23) is skipped at once;
  any other failure of a song's own still gets three tries.
- The move's record keeps `skipped` (key and position) for the count. Nothing reads those records again.
- The person is told once, the Backup page says how many, and telemetry has the count, as now.
- Sync starts as it always does. A skipped Synced Song is a song the device lacks, and comes back from the account.
  A skipped song that was only on this device stays in the copy, and is in "Download the copy" when it can be read.

**Removed.** `left` and `LeftSong`; the reserved ids; `restoreSkipped`, `leaveSkipped`, `skippedCount`,
`watchSkipped` and their listeners; `waitForSkippedSongs` and `SyncStore.holdBack`; the notice that stays in
`StorageGate` and the skipped state behind it in `StorageStore`; the two buttons and their questions in
`SongsCopySection.svelte`; `noSongWaits` in `ownDownloads.svelte.ts` (added today for the restore that goes); their
strings.

**Tests.** `test/storageSyncSkipped.test.ts` (361 lines) becomes two cases: a skipped Synced Song comes back from
the account; a skipped song of this device is absent and nothing is deleted in the account. New in
`test/storageMove.test.ts`: an unreadable record is skipped at once, and the songs after it are moved. The skipped
parts of `appStart`, `storageGate`, `storageLegacyCopy`, `storagePages` and `storageAuthorship` go.

**Lost.** Putting back in place a song whose copy failed three times for a reason that passed; the choice to
continue without it; a change not yet sent of a skipped Synced Song, which the account's version replaces.

**The other way (D7-b).** Neon's: no skip at all, any such failure stops the move. Not proposed: by F23 and F26 it
leaves the players with one unreadable song exactly where they are today, with no songs.

## Smaller, in the same pass

- The fuzz test runs 300 seeds by default, about 70 s of every full run of both games. 100 by default, and
  `STORAGE_FUZZ_SEEDS` for more before a release.
- Left alone: the interfaces of `otherTabs.ts` (they guard two measured facts), the copy of the v4 locales, the
  fields kept for later (`derived`, `game`).

## Not now

- **Dexie for raw IndexedDB** (Neon). True that about 300 lines of the guard undo what Dexie does and raw
  IndexedDB does not. But the guard is written, measured against F1 to F21 and reviewed three times, and phase 3
  means to use what Dexie tells other tabs. A rewrite of the part both reviewers found sound.
- **Storage calls that reject while storage has failed** (Neon, R17). It would shrink the start and the sign-in.
  It changes what every caller may expect. Worth its own look after these cuts, not with them.

## Order

Each cut is its own commits, so that one can be left out.

1. **Cut 3 with the key read first.** Test first: an injected `NotReadableError` on one v4 record; the move
   finishes, that record is in `skipped`, every other song is moved.
2. **Cut 1.**
3. **Cut 2.** Test first for the song that comes back from the account.
4. **A browser case, `unreadable`**, in `scripts/bench/upgradeFromV4.mjs` (Chromium): delete the file of one v4
   song before the new build opens the profile; after the move, delete the file of one song's notes. Expected: the
   move finishes without the first; the second says it is damaged, is left out of a backup and named, and comes
   back from the copy.
5. `check`, lint, both suites, 2,000 fuzz seeds a game, and the browser cases from a build of today's beta.
6. One review of the cuts alone, with the same open question.

## Decisions for the owner

| #   | Decision                                                                                                                                                              | Proposed                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| D6  | Removal from the copy: in the deletion's own transaction (a), or in one right after it that may fail quietly (b).                                                     | (a). It rewrites D2's "separate, later step"; the copy can no longer hold what a sign-out removed. |
| D7  | A song the move cannot copy: skipped and said once, with no restore and no hold on sync (a), or the move stops (b).                                                   | (a).                                                                                               |
| D8  | A damaged song that is in the account: fetched again by a button on the Backup page (a), by a pass on its own as now (b), or only when another device changes it (c). | (a), if its test holds.                                                                            |
| D9  | The words of what changes: the one-time message for skipped songs, the Backup page's line, the fetch-again button.                                                    | Drafted with the work, then shown as options (R11).                                                |

## What it should come to

Estimates, from the files named above, not measured: about 1,300 of the branch's 5,600 added lines of source go,
and about 2,000 of its 12,500 lines of tests. About fifteen strings go, which are fifteen fewer to word and to
translate eleven times.
