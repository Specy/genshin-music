# An edited song goes to the Account when the person is done, or every five minutes

Until 2026-12-08 sync held an edit 10 seconds after the last save, then sent it in a pass that read the Account's changes, put the song and read again. The Composer autosaves every 6 edits, so a person composing steadily made one such pass per autosave: about 100–300 calls to the music service Worker in an hour, and about 1,000 for a fast, steady composer. Every open tab also read the changes every 5 minutes, hidden or not, and each kind of call cost a CORS preflight every 10 minutes. Every pass also sent a `timing.sync.round` event to the Collector.

The person's work never depended on that rate. Every save is written to the device first, and an edit waiting for the Account survives a reload or a crash and goes at the next start. Sending less often only makes the Account's copy lag, so we decided (the owner, 2026-12-08) to make the lag visible and let the person end it, and then to send far less.

## What sync does

- **The wait** (`src/lib/sync/rules.ts`, `whatToSend`). An edit is held `SEND_HOLD_MS` (10 seconds) from the **first** change not sent yet (`SongRecord.waitingSince`), not from the last one, so saves in a row cannot put it off forever. It is also held `SEND_GAP_MS` (5 minutes) after the song was last put (`SongRecord.sentAt`). A rename after a quiet spell still goes in 10 seconds; a song being edited goes at most every 5 minutes, however often it is saved. Both fields are optional in stored records: an older record holds from its last edit, with no gap.
- **Sending now** (`SyncEngine.sendNow`). Pressing the Composer's Save button sends its song at once, and so does an editor letting go of its song (another song opened, or the editor closed, after the save it makes on the way: `EditorSession`). Hiding the page sends everything that waits (`PageVisibility`, wired by `SyncStore` to `document.visibilityState`). With nothing waiting, `sendNow` makes no call. Nothing is sent as the page unloads: a closing tab cannot finish a read, an encode in the worker and a put, and a `keepalive` upload prepared in advance was judged too much machinery. A tab closed with an edit waiting sends it the next time the App opens on that device.
- **No read before an edit** (`readsFirst`, `sendsNeedRead`). A pass reads the Account's changes first only when asked (start, a page shown again, back online, share, sign-out, a pick, a move, a restore, the timed read) or when what it sends needs it: a new song, a deletion, a move back to the device, folder work, a catch-up under way, an Account never read here. An edit of a song the Account already holds goes alone. `songs.put` carries the version it started from and the service writes nothing when the song moved on (`VERSION_MOVED_ON`). When that happens in a pass that has not read, the pass reads then and sends the song again from what the read left. For that song this is exactly the old sequence, a read then a put, so every case ends as before: edited elsewhere (the two versions wait for a pick), deleted elsewhere (kept here as a Local Song), moved back to a device elsewhere (forgotten). A folder removed elsewhere is covered too, because removing a folder takes each song out of it as a change to the song (`FoldersStore.removeFolderAsked`). `test/syncEngine.test.ts` runs each of these both ways and requires the same end.
- **No read after an edit** (`readAfter`). The read after sending stays for anything that changes what the Account counts or holds: a new song, a deletion, a move, folder writes, a refused put. An edit the service took needs none: the next read brings the device's own put back as already seen (`songChangeEffect`, `change.version <= record.version`), and the Allowance does not change for a song already counted.
- **Reads** (`READ_EVERY_MS`, `READ_ON_RETURN_MS`, `AccountRecord.readAt`). The timed read runs every 30 minutes, only while the page is shown, timed from the last read in any tab, so tabs read as one. A page shown again, or a starting App, reads at once when the last read is more than 5 minutes old, so a device picked up after another one was used shows what the other did. Working on two devices at the same time is rare; moving from one to the other is what these reads cover.
- **A pass that calls nothing** sends no `timing.sync.round` and leaves the last answer's state (offline, limited, failures) as it was.

## What the person sees

- **Waiting is not sending.** `SyncState.sending` names the songs whose put is on its way. The mark of a song waiting is the still cloud with an arrow, as the interface study's table always said. The spinner shows only while a song is being sent, and a song the Account did not take shows a warning. One component draws them all (`PlaceGlyph.svelte`): the song rows, a folder's mark and the Save button.
- **The Composer's Save button** shows the song's mark as a badge in its corner, and says it in words as its title (the browser's own tooltip) and its accessible name: "Unsaved changes" first when there are some, then where the saved song is. It is a title and not the App's Tooltip because the rail scrolls, which clips anything drawn beside it. For an edit that waits, the words are "Waiting to sync. Press Save to sync now.", or that the device is offline, or when sync resumes after too many requests. This revises the interface study's "the Save button keeps its present meaning".
- The mark after the song's name in the Composer stays, because the rail holding Save can be hidden on a phone.

## What it costs and saves

For one tab, per hour, as `test/syncEngine.test.ts` measures it against the stand-in:

|                                 | Before          | After                                                                                |
| ------------------------------- | --------------- | ------------------------------------------------------------------------------------ |
| Composing, any pace             | about 100–1,000 | 12 puts and 2 reads, plus one call per Save press or song closed while an edit waits |
| Composer open, idle, page shown | 12 reads        | 2 reads                                                                              |
| Hidden tab, or each extra tab   | 12 reads        | none (one read on return after 5 minutes away)                                       |

specy-services raised `PREFLIGHT_MAX_AGE_SECONDS` from 600 to 7200 (Chrome's cap) at the same time, which turns about 12 preflights an hour into about 1–2. The price is that a change to the allowed headers or methods reaches a browser only once its remembered preflight runs out: allow a new header there, and deploy it, two hours before an App sends it.

## Considered and rejected

- **A longer trailing hold** (for example 60 seconds after the last save). A steady composer never pauses that long, so nothing would be sent until they stopped. The gap after the last put bounds the wait instead.
- **Keeping the read before every put.** It is half the calls of an edit, and the put's own `VERSION_MOVED_ON` already says when a read is needed.
- **Sending at unload** with a `keepalive` request: see above.
