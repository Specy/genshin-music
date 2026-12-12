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
What stalls on that device is not known. It is the engine's first `refreshState()`: the account row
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

Whichever is chosen, finding and fixing the stall itself comes first once it can be seen.
