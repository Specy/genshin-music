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
What stalls on that device is not known: the start's dynamic imports and its first IndexedDB read are
the candidates (the sync database's `open` has no `onblocked`, in `src/lib/sync/indexedDbMemory.ts`).
Next time it happens, the phone's console through `chrome://inspect` would say where.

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
