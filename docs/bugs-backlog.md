# Backlog: bugs

Bugs found and understood but set aside. Each item says what the person sees, why it happens, and the
ways to fix it that were weighed.

## With someone signed in, the Composer waits forever when sync's database does not answer

**What is left** (2026-12-22). On a device where someone is signed in, opening and saving a song in the
Composer and the VSRG Composer, and renaming, moving or deleting one on any page, wait for as long as
sync's database (`<Game>_sync`, beside the songs' own) gives no answer at the start. Leaving the
Composer saves first, so it waits too, and an edit not saved is lost when the tab is closed. The account
row stays on "Loading…". Where nobody was signed in, this ended on 2026-12-22 (below).

**The cause is that database, not the network.** Every start reads it before anything else
(`SyncEngine.start`), and every write of a song reads and writes it too (`writeNoted`). It is made to
happen every time in headless Chromium: a second page of the same site opens the database and keeps a
`readwrite` transaction busy, then a song is opened in the Composer. Until 2026-12-22 this stopped
everyone, signed in or not, in any build with a music service. What makes a browser do it on a phone is
under "The likely cause".

**Why the wait.** The editor waits until sync has read who is signed in on this device
(`until(sessionKnown)` in `src/lib/music/editorSession.svelte.ts`), so that no save goes round sync.
`sessionKnown` is `!music.on || music.failed || music.sessionRead`, and `music.sessionRead` turns true
once the engine's first `refreshState()` has read the database.

**Built 2026-12-22, for a device where nobody was signed in:**

- The device keeps in `localStorage`, which answers whatever the database does, whether nobody was
  signed in when a tab last read who is (`signedOutMark`, `src/lib/sync/outsideMemory.ts`). A start at
  the return of a sign-in takes the mark away first. A device with no mark is treated as signed in.
- With the mark, an editor opens the device's own copy after 4 s (`OPEN_WAIT_MS`). After 10 s, when
  the slow start is said, the start gives up on the database (`SyncStore.giveUp`): it fails as a start
  that throws does, with "Try again" in the account row, and what waited for the database is written
  as with no sync, in its order (`MemoryGivenUp`, `src/lib/sync/hooks.ts`). Nothing of it is written a
  second time once the database answers.
- Once the database answers after all, the start is tried again by itself, so a phone that needed 12 s
  is without sync for a moment only.
- Each write of a song made while sync does not listen, for this reason or any other, is kept by the
  song's ID in `localStorage` (`missedWrites`), and the next start notes it before it reads or sends
  anything. An edit of a song that turns out to be in an Account, where the mark was wrong, is then sent,
  or meets another device's version as any edit does. This also closes the lost edit that a failed start
  could cause before.

**How it was seen.** 2026-12-12, one phone, the Beta app: the account row stayed on "Loading…", tapping a
song in the Composer loaded nothing, and the Composer could not be left. Closing and reopening the app
did not help; some time later it worked again by itself. The account row is drawn only once the service
is open, so the start's code had come, and the first read of the database was what stalled.

**What can hold that read** (2026-12-12; measured in desktop Chromium 153 with plain pages, not on a
phone):

- Another page of the same App stopped inside a write to the sync database: a new page's read
  waited 59 s, then answered, as the browser drops a write its page left idle for a minute. A page
  writes the device and account records in the seconds after it loads. The phone had such a page: a
  link to the App opened in Discord's in-app browser and minimised just before. Trying that again by
  hand did not stall, which says little: the page has to stop within a write of a few milliseconds.
- An open behind a version change that another connection will not close for: no answer, and no
  event, for every later open too, until that connection goes. The sync database has been version 3
  since 2026-12-02 and nothing deletes it, so not this time; a first change of version beside a
  frozen older tab would do it.
- The VSRG Player, open just before, is not part of it: it reads songs and keeps bests in
  `localStorage`, and nothing un-reads the session within one page load.

**It says so itself.** A start that has not read the memory after 10 s, and again after 75 s,
writes a line on the Error logs page and sends it as an Error Report
(`src/lib/sync/firstReadWatch.ts`): what the memory asked of the database and has no answer to
(`open`, `read device`, …, with the seconds), which of sync's locks another copy holds, and whether
the page is shown; and a second line with how long the read took once it comes. Next time, read that
page on the phone first.

**Seen again** (2026-12-14, another person's Android phone: Sky on Beta, the installed app, Chrome
158), through those reports. 10 s after the page started, the start waited on `read device`; the open
of the database had answered, and no copy of the App held either of sync's locks. At 75 s the read
still had no answer, so it was not behind a write the browser drops after a minute; the page's own
pass had queued a second read behind it and held `Sky-sync`. The person went to the Composer and
tapped songs, and none opened. A fresh start of the app 90 s later was stuck in the same way. The
songs' database answered all along: the Player loaded and played a song meanwhile.

**The likely cause** (2026-12-14, from other projects' reports of the same signs; not shown on a phone
of ours). Chrome on Android stops (freezes) a hidden tab whatever it holds, and the installed app
shares its storage, locks and channels with every Chrome tab of the site. A stopped tab still runs its
handler for each message on a BroadcastChannel. A read of IndexedDB started there gets no answer and
is never let go; the next write to that store waits behind it, and every later read behind that
write, in every copy, until the stopped tab is closed. Starting the installed app again does not
help. Until 2026-12-15 every copy of the App read the sync database, `device` first, each time another
copy said "changed" (`SyncEngine.start`). The reports:
[skysa-notes#324](https://github.com/skysa-org/skysa-notes/pull/324), measured on a Pixel;
[baobook#127](https://github.com/Yokogamma/baobook/pull/127), a start that waited 83 minutes;
[journal#1006](https://github.com/2002Bishwajeet/journal/issues/1006);
[powersync-js#1231](https://github.com/powersync-ja/powersync-js/issues/1231).
One thing does not fit: the write that waits in between would hold one of sync's locks, and none was
held at 10 s.

**Built 2026-12-15** (`src/lib/sync/tabs.ts`, `SyncStore.start`):

- A hidden page keeps what the other copies tell it, and hears it once it is shown again
  (`keptWhileHidden`): it starts no read on a message. This holds for sync's "changed" and for the
  signal that an Account's Published Songs changed.
- The channel between the copies has a new name (`<game>-tabs`, before `<game>-sync`), so that nothing
  a copy on this build says reaches a copy on an older build, which may be stopped and would start
  reads on it. A copy on an older build hears of the newer one's changes only once it is loaded again.

Not covered: a tab stopped inside a transaction it had already begun (a page still sends what waits as
it is hidden, ADR-0025); a stopped tab on an older build that another copy on an older build tells;
any other cause. Nor, signed in or not, a stall that begins after the start has read the database, or a
stopped tab that holds the lock around the writes of songs (`<Game>-sync-songs`): a save waits then, as
nothing gives up after the start. Neither has been seen.

**To watch.** The `SyncStart` reports once this build is out: if they go on from builds that have it,
the cause is another one. On a phone where it happens, `chrome://indexeddb-internals` lists the
transactions of `<Game>_sync` that are Running or Blocked, with the tab each belongs to; closing the
site's tabs in Chrome should free the app at once.

**Why not the same with someone signed in.** The editor's copy can be older than what the Account holds,
and another tab whose sync runs can take the Account's newer version over the song before the next start
notes the edit. Without a version to save from, a save cannot tell whether it goes over someone's work.

**Ways to end the wait there too**, best first:

1. After the same 10 s, open the song from the device with "Try again" in the account row, and save it as
   a copy kept on this device, as the editor does with a version it cannot confirm (`unknownVersion`).
   Nothing is written over. The editor has to remember the copy's ID and write its next saves into it
   (as `SyncEngine.keepApart` does), or each autosave makes another copy. The cost is a duplicate, said to
   the person, also of a song that is only on this device, as the App cannot tell the two apart then.
2. Give up as with nobody signed in, and leave the edit to `missedWrites`: no duplicate, and what is left
   is the short time in which another tab may write over an edit not noted yet, unseen.
3. Only say it: "Try again" in place of "Loading…", and the Composer still waits.

Before choosing, read the `SyncStart` reports of the release: they say how often it happens at all.

**A larger change, weighed 2026-12-14 and put off.** Take sync out of the App's writes of songs: the
mark of a song's version stored with the song, an open and a save each one transaction on the songs'
database, and sync finding what changed by comparing marks, so that no editor waits on sync and a
save made while sync is not running is found later. It removes this wait, and rewrites most of how the
engine notes edits. Not for the first release with sync, now that nobody signed out waits. Made later, it
needs a new database of sync beside the old one, read again from the Account, with the edits not sent yet
carried over.
