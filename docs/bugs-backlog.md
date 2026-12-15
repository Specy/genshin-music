# Backlog: bugs

Bugs found and understood but set aside. Each item says what the person sees, why it happens, and the
ways to fix it that were weighed.

## The Composer waits forever when the account start stalls

**Seen** (2026-12-12, one phone, the Beta app): the Settings account row stayed on "Loading…"; tapping a
song or its Edit button in the Composer closed the menu and loaded nothing, and the Composer could not
be left for the menu. Closing and reopening the app did not help; some time later it worked again by
itself. Not reproduced in headless Chromium (desktop and phone sizes, signed out, the demo signed in,
songs on the device and in the account).

**Why.** The editor waits, with no time limit, until sync has read who is signed in on this device
(`until(sessionKnown)` in `src/lib/music/editorSession.svelte.ts`, used by `open`, `settle` and
`#saveNow`); `sessionKnown` is `!music.on || music.failed || music.sessionRead`. `music.sessionRead`
turns true once the SyncEngine's first `refreshState()` in `start()` has read the sync database. A
start that throws sets `music.failed` and the song opens from the device; a start that neither ends nor
fails leaves every open and save waiting, and leaving the Composer saves first, so it waits too.
What stalled on that device was not known then ("The likely cause" below). It is the engine's first `refreshState()`: the account row
is drawn only once the service is open, so the start's dynamic imports had ended, and a signed-out
device stuck later in the start shows "Loading…" too but opens songs. That read opens the sync
database and reads its device, account, songs and folders records, and nothing else.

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

**It says so itself now.** A start that has not read the memory after 10 s, and again after 75 s,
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
any other cause. The editor's wait is as it was.

**To watch.** The `SyncStart` reports once this build is out: if they go on from builds that have it,
the cause is another one. On a phone where it happens, `chrome://indexeddb-internals` lists the
transactions of `<Game>_sync` that are Running or Blocked, with the tab each belongs to; closing the
site's tabs in Chrome should free the app at once.

**Why a plain time limit is not enough.** The wait is there so that no save goes round sync. Ending it
by marking the start failed stops sync listening, so a save afterwards writes the song without sync
noting the edit; when sync later runs, a song whose Account version moved on elsewhere is taken from
the Account while its record says nothing changed here (`fetchedEffect`, `src/lib/sync/rules.ts`), so
that edit is written over and never sent. A limit of a few seconds would also fire on starts that are
only slow. The existing "failed" state has the same gap; it is rare only because starts seldom throw.

**Ways to fix it**, best first:

1. After a time limit, open the song from the device and show "Try again" in the account row, and save
   a song as a copy kept on this device while the start has not read the session (as the editor does
   with a version it cannot confirm, `unknownVersion`): nothing is written over, at the cost of a
   possible duplicate. With no session read, every stored song is treated as possibly in the account,
   so a song only on this device is copied too.
2. Time limit, then open and save as normal: simplest, but an edit can be lost as above.
3. Only say it: after the limit, show "Try again" in place of "Loading…", and leave the Composer
   waiting. Safe, but it does not unblock the person.

The build of 2026-12-15 above meets the stall's likely cause; the wait itself is still to be ended by
one of these.

**A larger change, weighed 2026-12-14 and put off.** Take sync out of the App's writes of songs: the
mark of a song's version stored with the song, an open and a save each one transaction on the songs'
database, and sync finding what changed by comparing marks, so that no editor waits on sync and a
save made while sync is not running is found later. It removes this wait and the lost edit described
above, and rewrites most of how the engine notes edits. To decide before sync reaches production,
the last time the stored shape can change without a migration, or sooner if the stall goes on after
the build above.
