# Songs leave the device in the current format; the device copy stays as stored

The app's database keeps each song in the format it was last saved in. Nothing rewrites stored songs when the format changes: `SongService.ensureMigration` only fills in an ID, type and folder, and the song classes convert an older song each time it is opened. The music App Service reads only the current format (composed v5, recorded v4, vsrg v3, as `@specy/song-format` says) and refuses anything older as `NOT_A_SONG`, reason `old-version`. Until 2026-12-08 the sync put and Publish sent the stored object as it was. On live Beta that refused every song last saved before v5. The person saw only "Couldn't save "X" to your account", and the song stayed refused until they happened to edit it.

We decided (2026-12-08, the owner's rule): **a stored song may be in any format the app reads, now and after every future change of format, and everything sent to the service goes through one conversion** (`src/lib/sync/serviceSong.ts`):

- `inCurrentFormat(stored)` reads a copy with `songService.parseSong` and writes it again with `serialize()`. An older version converts, and top-level fields an older save left behind are dropped (ZangoDB merges updates, so a v3 song saved later as v5 can still hold its old `columns` and `instruments`).
- A song the app cannot read goes **as stored**, for the service to decide: one saved by a newer app on another device, a `midi` song, a broken file. A newer device's song is never held back or changed on this device.
- **The sync put** sends `songAsSent(stored)`, which is the conversion plus the name cut to what the service takes. **Publish** builds its copy (`publishedCopyOf`) from the conversion, and so do the facts the publish page works out and the check for an unedited Download.
- **The device copy is not rewritten.** It changes only when the person saves the song or sync writes a version from the Account.
- Because of that, sync recognises its own upload by content in two forms. When the Account's version comes back, `fetchedEffect` counts it as the device's song when it equals the stored song **or the song as this device sends it**. Otherwise a put whose answer was lost, for a song kept in an older format, would come back as "changed on another device".
- A refusal is kept until the song's next edit, so songs refused before a change of what is sent would never go up by themselves. `UPLOAD_FORM` names the form of what is sent: a number for what the conversion does, and the format's current versions. When it, or the build, differs from the one a device last noted, `SyncStore` has the engine clear every `NOT_A_SONG` refusal once (`retryRefused`). It clears the refusal but leaves the edit, which questions still asked compare. **Raise the number whenever what `serviceSong.ts` does to a song changes.** A new format version retries by itself.
- Two refusals are tried again by themselves, after 15 minutes, then twice as long each time, up to a day, and at once by a new build. `INPUT_REFUSED` is one: the service could not take what was sent, or answered with an error this build does not know, which may be its own fault and mended in an hour. A refused deletion, move or folder waits the same way and does not end the pass.
- `VERSION_NOT_READ` is the other: a newer app saved the Account's version in a form this build cannot read. The song is then only fetched again, and **never sent**, so that an edit here is not written over it. The edit stays, and once a build reads the file, the person picks between the two versions. Since 2026-12-22 it also stands, marked `refused`, for a version the service would not give, with an error this build does not know: that song alone waits, and the others sync. Such a song keeps the words of a refusal tried again later, since what the Account holds is not known. A song with neither version agreed on yet is not forgotten by a deletion or a move while it waits this way: it is asked for first.

**The order of a format change:** the service must take a new format version before any App writes it. Then `old-version` from the service always means "this app is older than the account's format", and the app says so: reload the app to update it.

Every refusal now says why (`src/lib/music/refusals.ts`): out-of-date app, song saved by a newer app, unreadable, too large, account full, or the old generic words for the rest. Each one also goes on the Error logs page with the song's ID and the service's code and reason, whether or not a toast showed it. Every red toast goes on that page too. Neither sends a telemetry Error Report, because those are kept for crashes.

Considered and rejected:

- **Rewriting stored songs to the current format** (on load, or after a put). That contradicts the rule: the database is allowed to hold older formats, and a bulk rewrite of a person's songs is a risk taken for no gain, since every reader converts anyway.
- **Checking the converted song with the format package on the device before sending.** That would bring the package's schemas into the sync bundle to repeat a check the service makes anyway, and its answer carries no more than the service's reason.
- **A new refusal kind for "could not convert".** An older build's `parseRefusal` drops a record whose refusal it does not know, which would make the song look like a Local Song in that tab. A song the app cannot read is sent as stored instead, and the service's reason is what is kept. (`VERSION_NOT_READ` was added before the first production build, so no published build drops it. From then on, a new refusal needs a database of a new name: see `syncDatabaseName`.)

## Consequences

- After a successful put, a device can keep an older-format copy while the Account and other devices hold the current one. They are the same song. The copies converge the next time either side writes.
- Backups (the backup page, the folder download) still write songs as stored. Those are the person's own files, which the app converts again on import.

## Later: the same form tells an edit made around sync (2026-12-22)

The App from before accounts writes the same songs and tells sync nothing: in a tab still open on it, or on every device if the App ever goes back to it for a while. A Synced Song edited there stayed marked as up to date, so the edit was never sent, and a sign-out or a newer version from the Account removed it.

So each song's record in sync's memory holds a digest of the song last agreed on with the service (`songDigest`, `SongRecord.digest`), and the engine compares the stored song with it (`SyncEngine.noticed`) as the App starts, before it takes a version or a deletion from the Account, and before a sign-out. A song that differs has an edit of this device's own, and goes the way of any other edit: sent, or held beside the Account's version, or kept on the device.

- The digest is of the song **in the current format**, so a song kept in an older one is no edit.
- It leaves out what the build from before accounts does not know, and so drops from any song it saves: the Song Library details, the Last Editor, the two dates and the Tracks' colours (`songEditKey`). A song only opened and saved there is no edit, and the Account's copy, which still has them, is not replaced. A song that was really edited there goes up without them.
- It names the `UPLOAD_FORM` it was made in. A digest of another form, or none (a record from an earlier Beta build), cannot be compared: the song is taken as it is for the one agreed on, and watched from then on. So a new form sends nothing by itself, and an edit made around sync just before one is missed. **The number is raised for what changes the digest too.**
