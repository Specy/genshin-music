# Cutting the storage branch back

A plan, written 2026-12-11, for the branch `storage-dexie` (phase 2 of
`2026-12-09-local-song-storage-implementation.md`). It names what to remove, what to put in its place, what stays,
and the decisions that are the owner's. The owner chose D6 (a), D7 (a) and D8 (a) the same day, and the three cuts
were built: the last section, "What was built", says how, what a review of them found, and what is left.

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

## What was built (2026-12-11)

In the plan's order, each cut its own commits on `storage-dexie`. Cuts 3 and 1 by hand, cut 2 and the browser case
by Opus subagents working from written briefs, each in a worktree of its own.

| Commit     | What                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| `edc8a1ea` | Cut 3: the key is read first, an unreadable record is skipped at once, the flow around skipping is gone |
| `edfefcf3` | Cut 1: a deletion takes the v4 store in its own transaction; `copyRemoval.ts` is gone                   |
| `e6bd9b94` | Cut 2, storage: unreadable notes are a damaged song; the download of orphan notes is gone               |
| `64575e68` | Cut 2, sync: one rule for a damaged song; the healing is gone                                           |
| `cbff8b6b` | Cut 2, the Backup page: a damaged song in the account is fetched again, never restored from the copy    |
| `9f29ca51` | D8's mechanism changed: fetch first, remove nothing (below)                                             |
| `49314a4e` | From the review: a move back is sent only once the device holds the song whole                          |
| `0687f508` | From the review: songs found unreadable are remembered on the device                                    |
| `33902a1a` | From the review: unreadable records are counted                                                         |
| `ec6b2e71` | From the browser run: the Backup page lists at once a song a read made there finds damaged              |
| `2bc3bc69` | The browser case `unreadable`                                                                           |

### Where it differs from the plan

- **D8's mechanism.** The plan removed the damaged song from the device and let a pass fetch it. Its test held,
  and showed two faults: a pass that got no answer left the song off the device and out of every list, and when the
  account no longer held the song, the details a restore from the copy needs were already gone. `fetchAgain` now
  asks the account first and writes only a version it received; whatever goes wrong, the song is on the device as
  it was. A song never leaves the device before its replacement is in hand.
- **A song found unreadable is remembered** in `meta` (`unreadableSongs`, one record of ids), so that the Backup
  page lists it after a reload. The plan kept such ids for the page load only; then the toast sent the person to a
  page that listed nothing.
- **Unreadable records are counted**: `app.storage.song.unreadable`, once per song per page load, and
  `app.storage.move.skipped` says how many of the skipped songs were unreadable. Without the numbers nobody could
  say later whether this handling earns its place.
- **A move back waits for the song.** See the review, F1.
- **The fuzz test keeps 300 seeds by default.** The plan proposed 100; not done.

### What a review of the cuts found

Neon's quota was used up (it resets in about 70 hours), so the review of the cuts alone was an Opus subagent's, with
the same open brief: did the cuts break anything, and is what is left still too much. Its answer: no fault in the
code the cuts changed; what remains is "somewhat" more than the problem needs, "no longer significantly".

- **F1, the one that mattered.** A Synced Song the update skipped, with a move back to this device on its way,
  was taken out of the account while no device held it: `whatToSend` answered `make-local` without asking whether
  the device has the song. The hole is older than the cuts (it was there after "Continue without them", and on
  beta for a library wiped under sync's memory), but cut 3 took away the question that came before it. Now a move
  back is sent only once this device holds the song whole; missing or damaged, the account's version is fetched
  first, and the move goes after it. Tested before the fix: it failed by sending `makeLocal`.
- **F2, F3.** With that rule, a damaged song can be moved back (the pass fetches it first), so the refusal said in
  the words of "the songs changed" is gone, and `fetchAgain` no longer answers "not now" for good in those cases.
- **F4, F7.** Fixed as "Where it differs" says.
- **F6, left.** With no id reserved, a later v4 song that shares its id with a skipped one keeps that id, and
  sync's record under it is then of another song. For an unreadable record the id could not be read anyway.

### What Codex's review found (2026-12-11)

A third reviewer, Codex (Astra 6.3, at its highest effort), read the cuts with the same open brief, after the
record above was written. Its verdict: hold the merge for a few fixes; the cuts are right, and some protections
they removed mattered. Nine findings. Two Opus subagents, one for sync and one for storage, reproduced each with a
test that failed first, and fixed eight.

| #   | What it found                                                                                                                 | What was done                                                                                                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A later v4 song takes the id of a skipped one, and sync's record under that id is then of another song                        | Fixed where the skipped record was read: its id is kept in the move's record and no later song takes it (`923f3158`). **Open where the record is unreadable: its id cannot be known.** |
| 2   | A skipped song that came back from the account has no `fromV4`, so its v4 record stays in the copy after a sign-out           | A removal that must leave the copy too also deletes the v4 records of skipped songs with that id (`78deb113`)                                                                          |
| 3   | A file in the account that this build cannot read was taken for "the account has no song", and an older copy was sent over it | Only the account's "not found" says so; an unreadable file waits. The same fault in an edit sent after the version moved on is fixed too (`06e402cc`)                                  |
| 4   | A folder was taken off the account while a damaged song's move out of it could not be sent, and devices then disagreed        | No folder is found emptied while a Synced Song is missing or damaged here (`7a4a18d6`)                                                                                                 |
| 5   | A record at version 0 that holds the account's version beside it was forgotten when the device lacked the song                | Forgotten only when nothing is held; otherwise fetched (`3aac3fc4`)                                                                                                                    |
| 6   | A download of the copy that left songs out said only "downloaded"                                                             | It says how many songs could not be read and are not in the file (`d5271556`)                                                                                                          |
| 7   | Fetching again took the shared locks while storage had failed, and another tab's save waited                                  | The hook answers "not now" at once unless storage is ready (`15c54243`). This narrows the window; storage calls that wait while storage has failed (R17) are the fault itself          |
| 8   | The Backup page's damaged list was stale between tabs                                                                         | The summary reads the kept ids again each time and checks each (`9cff844d`)                                                                                                            |
| 9   | A skipped song's moment was pruned from the record of signed-out edits                                                        | Pruned only on a device whose move skipped nothing (`33130147`)                                                                                                                        |

Also from its second answer: the storage store's state that nothing read is gone (`c32a4d75`). Not done: one
account fetch with one set of answers for recovery and for moves, and fewer forms for what is known of damage. The
summary is now fresh, but the record in `meta`, the keeper in memory and the page's own watch all stay, because a
test pins that a later page load lists the kept songs without reading any notes.

**The part of finding 1 that is open.** A Synced Song A whose v4 record cannot be read, and a second v4 song B
under the same id: the move skips A, cannot know its id, and B keeps it. Sync's record under that id is A's, the
device holds B, and an edit of B, or a move back on its way, then acts on the account's A. It needs two v4 songs
sharing an id, the first of them unreadable, and that song synced. Nothing cheap closes it: the id of an unreadable
record cannot be read. What could: on a device whose move skipped an unreadable song, fetch the account's version
of every Synced Song moved after it, once, and let the usual rule take it or ask. That is a rule of its own in
sync, for a case nobody has seen. The owner's to decide.

### Results

On `c32a4d75`, after the fixes of both reviews:

- `check` 0 errors, lint clean.
- Suites: Genshin 6,772 tests, Sky 6,768.
- Fuzz: 2,000 seeds a game, all pass. Since cut 3, half of the seeds with a song that always fails make it
  unreadable, and the removal property checks the copy as the last deletion answers.
- Browsers, from a build of today's beta (`d5fec9c9`): every case of `scripts/bench/upgradeFromV4.mjs` passes for
  both games, 170 checks a game in Chromium and 80 in Firefox. The case `unreadable` (Chromium, 39 checks) deletes
  the file of one v4 song from a real profile: the update finishes without it in about 3 s for 106 songs, never
  shows the failed notice, says it once, and the copy's download holds every other song and says that one song is
  not in the file. Then it deletes the file of one song's notes: the song is said to be damaged, a backup leaves it
  out, the Backup page lists it at once and after a reload, and "Restore them" brings it back equal to its v4
  record.

Before Codex's review, on `2bc3bc69`: Genshin 6,755 tests, Sky 6,751, the song format package 338, the same fuzz
run, and the browser cases at 168 checks a game in Chromium and 80 in Firefox.

Size, against the branch before the cuts (`022f2377`): source 1,171 lines added and 1,572 removed, tests 1,946
added and 1,882 removed. Against beta the branch now adds 5,244 lines of source (5,630 before the cuts) and 12,534
of tests (12,470 before). The plan estimated about 1,300 lines of source gone. The cuts alone removed about 900
net; the fixes of the two reviews put about 500 back, and the tests are as many as before. What the cuts bought
is less a smaller branch than a different one: it handles the failure a browser really has, and what it kept of
the old protections is narrow and each has a test that failed without it.

### Words for the owner (D9)

English only, drafts. The eleven translations lack 36 to 46 strings each (49 to 76 before the cuts).

| Key                                       | English                                                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `storage:skipped_text` (one)              | {{number}} song could not be read and was left out. If it is in your account, it comes back from there.       |
| `storage:skipped_text` (many)             | {{number}} songs could not be read and were left out. Those in your account come back from there.             |
| `backup:copy_skipped` (one)               | The update could not move {{number}} song. If it can still be read, it is in this copy.                       |
| `backup:copy_skipped` (many)              | The update could not move {{number}} songs. Those that can still be read are in this copy.                    |
| `backup:copy_fetched_again`               | {{song_name}} was fetched again from your account                                                             |
| `backup:copy_not_fetched`                 | {{song_name}} is in your account and could not be fetched now. Try again when the App can reach your account. |
| `storage:unreadable_left_out_text` (one)  | {{number}} song could not be read and is not in the file.                                                     |
| `storage:unreadable_left_out_text` (many) | {{number}} songs could not be read and are not in the file.                                                   |
| `storage:unreadable_only_text` (one)      | {{number}} song could not be read, and there was nothing else to download.                                    |
| `storage:unreadable_only_text` (many)     | {{number}} songs could not be read, and there was nothing else to download.                                   |

Gone: `copy_skipped_title`, `leave_skipped`, `leave_skipped_question`, `skipped_left`, `skipped_not_left`,
`copy_left`, `skipped_notice_title`, `skipped_notice_text`, `open_backup`, `copy_restored_account`,
`copy_needs_connection`, `copy_orphan_notes`, `download_orphan_notes`, `orphan_notes_title`, `notes_downloaded`,
`notes_not_downloaded`.

### Known and left

- **The open part of finding 1 of Codex's review** (above).
- **A song in the account in a form this build cannot read** is answered "could not be fetched now. Try again when
  the App can reach your account", which is not what happened. It wants words of its own.
- **Storage calls wait while storage has failed** (R17), also under the locks every tab shares. Finding 7's fix
  narrows one way into it. Letting such calls reject is its own piece of work.

- **Firefox and WebKit are not measured**: where they keep a large value, and what they answer when it is gone.
  `isUnreadable` knows Chromium's `NotReadableError` only. Elsewhere the move still skips such a song after three
  tries, but a read does not say "damaged" and a backup stops at the song.
- **Nothing was tried signed in, in a browser.** Fetching a damaged song from an account, and a move back of a
  song the device lacks, are tested against the stand-in of the service only.
- **A song restored from the copy after the account answered it no longer holds it** is written as an edit while
  sync's record still calls it a Synced Song. What the next pass does with it has no test.
- **The reviewer's other proposal** (question 2): one fetch of a damaged Synced Song inside a pass would be shorter
  than the Backup page's button and its answers. Not done: D8 chose the button. `restoreDamaged` could also be one
  mode in place of two. Both are the owner's to weigh.
- **`app.storage.song.unreadable` is a new Usage Event name** in the App's catalogue. Whether the Collector needs
  anything done for a new name was not checked.
- From before, unchanged: the owner's wording of every new string, the translations, WebKit, the two phones, the
  survey, and the decisions on the error page's "Delete all songs".
