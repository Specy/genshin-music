# Backlog: fewer Cloudflare Worker requests

What is left to cut after the work of December 2026 (branch `ccr-f2628357-fr47e4`), in two parts:
what needs a change in the music service and its Contract (`@specy/specy-client`), and what the App
can do on its own. Each item says what it costs today and what it would save. Nothing here has been
measured against real traffic: weigh each against how often the path runs.

## Already done

- Song Library links preload only their code on hover and touch, not their data.
- A device known to be signed out skips the sign-in check (`signIn.current`) for a day, except on
  the account page and at the return of a sign-in.
- The Reader Pass is asked for only when a song's file is wanted.
- Going from song to song reads the song once; "More by" is rendered on the server.
- Public reads (songs, author pages, first pages of lists) are kept in memory for 2 minutes, and
  nothing is kept for a minute after the person's own change.
- A deletion is sent without reading the Account's changes before or after it.
- The account's pages reuse the profile and notices the tab read less than a minute before, and
  loads asked together share one read. (Keeping them in the browser between page loads was tried
  and taken out: it saved two calls per signed-in page load at the cost of a privacy note, notices
  up to 15 minutes late, and the riskiest code of the lot. Service item 2 below is the better way.)
- The account page reads the recently deleted list once per visit when it is opened soon after the
  page, and the card and the page of one's songs share a reading of the figures for a minute.

## Changes in the music service

These need a new or changed call in the Contract, then a change in the App to use it.

1. **Name the Account in every sync answer.** Sync's calls carry no Account ID, so the App asks
   `signIn.current` at every start of a signed-in device to notice another Account signed in through
   the other game's App. If `changes.read`, `songs.put` and the other sync answers named the Account
   they were answered for, the App could notice a switch from any answer and drop the check at start.
   Saves one request per page load for every signed-in person.
2. **One call for who is signed in, the profile and the notices.** A signed-in start makes three
   calls at each page load or new tab: `signIn.current`, `profile.get` and `notices.list`. One answer
   with all three (or `signIn.current` with the profile and the number of unread notices) saves two
   per signed-in page load, with nothing kept in the browser.
3. **Delete many songs in one call.** A bulk delete from the Songs Panel is one `songs.delete` per
   song. A `songs.deleteMany` taking each song's `startedFrom`, answering each song's outcome
   (deleted, `VERSION_MOVED_ON`, `SONG_NOT_FOUND`), would make it one call. The same for
   `songs.makeLocal` when several songs are moved to the device.
4. **Get many songs in one call.** Songs changed on another device are fetched one `songs.get` per
   song after a read of the changes. A call taking several IDs (or `changes.read` carrying small
   files inline) would make a catch-up after a day away one or two calls instead of dozens.
5. **Clear the edge's answers on the person's own change, or skip it for them.** Public answers are
   kept at the edge for about a minute. Nothing says publishing, a take-down, a Review or a profile
   change clears them, so the App keeps no public read for a minute after such a change
   (`PUBLIC_EDGE_MS` in `src/lib/music/publicReadCache.ts`). If the service purged the affected
   addresses, the App could keep reads again at once.
6. **Answer a Review with the song's new summary.** After `reviews.put` or `reviews.remove` the song
   page reads the song again to show the new average and count. If the answer carried the song's
   `ReviewSummary`, the re-read goes.
7. **Count a Download with the file read.** A Download from the Song Library reads the file
   (`public.songs.file`), then counts it with `library.countDownload`. A flag on the file read, or
   counting it on the server when a signed-in reader takes the file, saves one call per Download.
8. **One call to share a song.** Sharing a song in the account takes about four calls (sending the
   song first if it waits, `shares.create`, and the reads that follow). One call that sends what is
   needed and answers the link would do.
9. **The library home in one read.** The server render of `/library` reads the main list and the
   "newest" list: two requests to the music service per view. One call answering both halves it.
10. **Fewer preflights.** Every kind of call from the browser to `nightchime-api.specy.app` is preceded
    by a CORS preflight, which is a request too. The service already answers them with a max age of
    2 hours, Chrome's cap (ADR 0025); Safari keeps them for much less. Ways to cut the rest: send
    reads as simple requests (`GET` with no custom headers), or serve the API from the App's own
    origin (for example `/api` on the App, passed to the music Worker through the `MUSIC` service
    binding), which needs no preflight at all. Check how Cloudflare bills a request passed through a
    service binding first.
11. **Recently deleted count in the changes answer.** The account page reads `deletedSongs.list` to
    show "Recently deleted (n)". If `changes.read` (or the Allowance it already answers) carried the
    number, the list would be read only when opened.

## Changes in the App alone

1. **Do not send a song that did not change.** Saving a song that is the same as the version in the
   account still sends it. Compare a hash of the file with the last one sent, and skip the
   `songs.put`.
2. **Only one tab reads when the browser comes back online.** Each open tab nudges its engine on the
   `online` event, so every tab reads the Account's changes, even during an outage when each read
   fails. Let the tab that takes the sync lock read, and the others hear it over the tabs channel;
   back off after a failed read.
3. **Keep a shared song's file on the device.** A song opened by its Share Link is read again each
   time the page opens. Keep its file for the tab (sessionStorage) or the device, by its version.
4. **Wait before reading for a library filter.** Each tap on a filter chip of the Song Library is
   its own `public.songs.list`. Wait a moment after the last tap before reading, or read once the
   filters panel closes.
5. **Analytics sent once when a tab closes.** The usage events may be flushed both when the page is
   hidden and on `pagehide`. Check whether the second flush sends a request with nothing in it, and
   skip it when nothing waits.
6. **Other tabs re-read one's own songs' views only when shown.** Publishing in one tab makes every
   other tab read the person's figures again at once. Let a tab that is hidden read them when it is
   shown again.
7. **Sends started by hiding the page.** Hiding the page sends what waits at once, whatever the
   5-minute gap (ADR 0025). It keeps edits safe when a tab is closed, at the cost of a send each
   time the person switches away. Consider sending on hide only when the last send is more than a
   minute old, or only on `pagehide`.

## Tests

- **Page tests with the public read cache.** The page tests (`test/musicHarness.svelte.ts`) run
  without the 2-minute public read cache the App wraps its service in. The cache copies the
  service's functions when it wraps them, and many tests replace or spy on the stand-in's functions
  after the harness starts, so wrapping in the harness would stop their spies being called. Have
  those tests spy on `music.service` (the wrapped service), then wrap in the harness.

## To check

- **How Cloudflare bills each kind of request.** The work above assumed that static files and
  calls between Workers over a service binding are not billed as requests, and that CORS preflights
  are. The documentation could not be read while it was done; check it before item 10 of the
  service changes.
