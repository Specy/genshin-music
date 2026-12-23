# The Library Receipt and the Last Editor: who published a song, and who last edited it

Status: AGREED design, 2026-12-11, second draft. The first draft was reviewed twice the same day, and the owner then ruled on what
the reviews opened. The first reviewer read this draft again, called the design sound and safe, and
asked for three gaps to be closed and four points made exact; they are closed in this text. Being
built on the branch `library-receipt` of each repository. Spans this repository (the App and `packages/song-format`) and
specy-services.

Records: this repository's **ADR 0027**, with its amendment of the same day, and
[the brainstorm](../../wizspec/brainstorms/2026-12-10-sheet-authorship-and-provenance.md) behind it.
Glossary: **Library Receipt** and **Notes Fingerprint** in specy-services' `CONTEXT.md`, **Last
Editor** in this repository's. specy-services has no decision for its half yet; its next free number
is 0051.

## Goal

A song file says who published it and who last edited it, in a way that survives exporting,
importing, Downloading and publishing, that the App and any other app can show with no network, and
that can be checked. What the Song Library knows is signed by the Song Library. What only a device
knows is written as a claim that a reader can test against the notes.

## Decisions taken

From ADR 0027 (2026-12-11):

1. **Library Receipt.** A song file carries the Song Library's statement about one version of a
   Published Song as a readable object signed by the server, in place of
   `library.downloadedFrom`: the song's ID, version and title, its author's profile ID, handle and
   display name, the song it is a Remix of with that song's author, the Library's dates for it, and
   the Notes Fingerprint.
2. **Checked with no network.** The signature holds and the notes still have that fingerprint, or
   the file reads as edited from that song, which is a claim.
3. **It counts only while its song is in the Song Library.** Once the App finds the song gone, it
   takes the author's data and the signature out of the file and keeps the song's ID and version,
   and fetches the receipt again if the song comes back.
4. **A receipt can be had for every version** of a Published Song, and what the Library keeps for
   that goes with the song.
5. **A file exported for another person carries the receipt** of the author's own Published Song. A
   clone still remembers nothing of it.
6. **Last Editor.** Unsigned. Always the profile's ID; the handle and the display name only as far
   as the person's public profile shows them. It holds the Notes Fingerprint of the notes as that
   person left them. Only the next signed-in person who changes the notes takes the place of the
   one named. One setting, on to begin with, turns it off.
7. **An edit is a change of the Notes Fingerprint.**
8. **No mark says that a song was imported.**
9. **The dates a song was created and last changed travel in the file**, for sorting and showing
   only.

Ruled on by the owner after the reviews (2026-12-11), amending the record:

10. **The Library signs a receipt when it hands one out**, naming the author as it shows them at
    that moment. It keeps each version's fingerprint and date, and no signed receipt. The first
    draft signed at each publishing and stored the result, and a stored receipt would have kept
    serving a name the Library had stopped showing: a hidden profile's, a changed handle, a removed
    author's inside a Remix.
11. **No transition copy, and no build from before to protect.** Beta has no public use. A whole
    receipt carries its song's ID and version itself, so `downloadedFrom` is never written beside
    one. It stays in the format for one thing only: the bare ID and version of a file that has no
    receipt, which is a Download from before receipts and what is left when a song is gone. (Found
    while building: the first form of this was a second shape of `receipt`, a stub. The field that
    already means exactly that is simpler for every reader, and a song stored today is already
    valid.)
12. **The Last Editor setting governs what leaves the person, not what is stored.** The App goes on
    writing the Last Editor on the device. With the setting off, a file exported for another person
    and what a Share Link serves do not name the person.
13. **The server may be changed wherever this needs it.** The work is done on a branch in each
    repository, committed in pieces, and nothing is pushed or deployed without the owner.

## How the first draft's review findings are answered

| Finding                                                                                        | Answer                                                                                                                                      |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| The setting would make a profile public                                                        | Its own procedure, `profile.setSignsEdits`.                                                                                                 |
| Stored receipts keep naming people the Library stopped naming; removal cannot sign; leaked key | Decision 10: nothing signed is stored.                                                                                                      |
| A failed second write; signing songs from before at a read                                     | Gone with decision 10: a version's row is written in the publishing's own batch, and the migration fills the rows of the songs from before. |
| A build from before loses the link                                                             | Decision 11: accepted, with no transition copy.                                                                                             |
| The fingerprint across conversions                                                             | Accepted and stated under "Notes Fingerprint". A chart's now includes the notes each Hit Object sounds.                                     |
| The Last Editor's callers                                                                      | Stamped on the song by each editor save, never inside `addSong`. See "The Last Editor and the dates".                                       |
| Which songs are Downloads; `songFor.ts`                                                        | Two places for a receipt, so today's rules keep their shape. See "Fields".                                                                  |
| Release                                                                                        | `receipt` is optional in every answer. Phase 4 needs phase 2. Production's steps are listed.                                                |
| Signed bytes for other languages; schema bounds                                                | The schema refuses what would need escaping. See "The bytes a receipt signs".                                                               |
| The Contract's copy of the schema                                                              | Restated, and pinned by a test in specy-services, which has both.                                                                           |
| `kept.ts` keeps a version's answer for good                                                    | It keeps the bytes only. A receipt is always taken fresh.                                                                                   |
| `songContentKey` and imports                                                                   | The matcher's key leaves the three new fields out.                                                                                          |
| The setting off and Share Links                                                                | Decision 12: the server takes the person's ID out of what a Share Link serves.                                                              |

## What exists today

- **The field.** `library` is a strict object with `downloadedFrom {id, version}` and
  `publishedAs {id}`, refused when empty (`packages/song-format/src/schema.ts:139-158`), on all three
  kinds of song. The App's rules for it are in `src/lib/core/Songs/songLibrary.ts`, and its readers
  are lenient: a malformed part is dropped and the song kept.
- **The format refuses what it does not know.** Every level is a `z.strictObject`, and an unknown
  key is the refusal `unknown-field`. A song's `version` must equal `CURRENT_VERSIONS` exactly. No
  date, author or editor field exists anywhere in it.
- **Who depends on the package.** The App by `workspace:*`. specy-services by a commit of this
  repository (`services/music/package.json`, `packages/servers/package.json`), and it reads every
  Synced Song and every published file with `readSong`.
- **The fingerprint has three copies that do not agree.** The server's
  (`services/music/src/features/library/rules.ts:147-167`) sorts by number and returns `notes-v1:`
  followed by the SHA-256 of the list in base64url. The App's two (`src/lib/music/standIn.ts:366`,
  `src/lib/music/library/unedited.svelte.ts:48`) sort as text and return the list itself.
- **A published file carries nothing of the Library.** `publishedCopyOf` deletes `library`, the
  server refuses a file that still has it (`remembersLibraryRefusal`, `FILE_REMEMBERS_LIBRARY`), and
  R2 holds exactly the bytes the App sent.
- **A Download** reads `public.songs.file({id, version, pass})`, which answers `{id, version, file}`
  and is kept at the edge for 600 seconds, keeps the bytes on the device (`kept.ts`), and sets
  `library` itself (`download.ts:136-137`). Asked for the composed form, it converts a recorded
  song on the way (`composedOf`).
- **A publishing** answers `Published = {song: OwnPublishedSong, author: {id, handle}}`, and the App
  writes `libraryAfterPublishing` through `songService.setSongLibrary`.
- **Only the current version exists on the server.** `published_song` holds one `fileKey`, one
  `fingerprint` and one `version`. Publishing again with the text alone raises no version.
- **A song that is not shown cannot be told from one that is removed.** `songs.get` and
  `songs.file` answer `PUBLISHED_SONG_NOT_FOUND`, and `songs.versions` leaves the song out. A hidden
  profile's songs stay shown, under its generated handle and with no name (`AUTHOR_HANDLE`,
  `AUTHOR_NAME`, `reading/queries.ts:57-66`).
- **Removal deletes rows.** A take-down and the removal of an Account delete the `published_song`
  rows; the tables that hang from a song already go with it (`onDelete: 'cascade'`).
- **A profile's update makes it public**, whatever it changes (`ProfileChange`).
- **The service signs nothing with a key pair.** Everything it seals derives from `SEALING_SECRET`.
- **A Share Link serves the Synced Song's stored bytes**, unchanged (`shares/flow.ts:185-199`).
- **There is no one function every save passes through.** `songsStore.addSong` also adds imports,
  Downloads, Share Link songs, clones and conversions.

## The format (`@specy/song-format`)

### Notes Fingerprint

`notesFingerprint(song: SongFile): Promise<string>` moves into the package as the server has it
today: each note of `timedNotes(song)` as its start in whole milliseconds from the first note, its
length, and its key counted from the octave of the lowest note; each such note once; ordered by
start, then key, then length; joined with `;`; hashed with SHA-256; written as `notes-v1:` and the
hash in base64url with no padding. The hash is computed with `crypto.subtle`. The server's copy and
both of the App's are deleted in favour of it.

For a recorded and a composed song the value is exactly the server's of today: a note is written
`start:length:key`. For a chart (`vsrg`) a note is a Hit Object, written
`start:length:lane:sounds`, where `sounds` is the Note Numbers it sounds, ascending, joined with
`,`, and empty when it sounds none. A Lane and a sounded Note Number are written as they are, not
counted from an octave. Two Hit Objects that agree in start, Lane and length are ordered by that
whole text. So changing what a Hit Object sounds is an edit. No chart has a fingerprint anywhere
yet, since a chart cannot be published.

The value is a public contract from the first receipt handed out. A change to how notes are timed
needs a new tag (`notes-v2:`), with `notes-v1:` kept for the receipts that carry it.

What it does not promise: a conversion between kinds or between games can move a note by a
millisecond or onto a grid, and the converted song then has another fingerprint. That is taken as
true: a converted Download reads as edited from its song, and so does an "Edit a copy".

### Fields

```ts
// all three kinds of song
library?: {
  /** The Library Receipt of the Published Song and version this file was taken from. */
  receipt?: LibraryReceipt;
  /** That song and version alone, for a file with no receipt of it. Never beside `receipt`. */
  downloadedFrom?: { id: PublishedSongId; version: number };
  /** The Published Song this song was published as, to publish it again, and its receipt. */
  publishedAs?: { id: PublishedSongId; receipt?: LibraryReceipt };
};
editedBy?: LastEditor;
createdAt?: number; // whole milliseconds since 1970, as the device had them
updatedAt?: number;

type LibraryReceipt = {
  song: { id: PublishedSongId; version: number; title: string };
  author: ReceiptAuthor;
  remixOf: { id: PublishedSongId; title: string; author: ReceiptAuthor } | null;
  publishedAt: number; // when the song was first published
  updatedAt: number; // when this version was published
  signedAt: number; // when this receipt was handed out
  notes: string; // the Notes Fingerprint of this version
  key: string; // the ID of the key that signed it
  signature: string;
};
type ReceiptAuthor = { id: ProfileId; handle: string; name: string | null };

type LastEditor = { id: ProfileId; handle?: string; name?: string; notes: string };
```

- Every object is strict. `library` is refused when it holds none of its parts, and as
  `inconsistent` when it holds both `receipt` and `downloadedFrom`.
- `publishedAs.receipt.song.id` equals `publishedAs.id`, or the file is refused as `inconsistent`.
- Text: a `title` and a name of 1 to 255 characters, more than the Contract allows either, with no
  character below U+0020, no U+007F and no lone surrogate. The server leaves such a character out
  of a text it puts in a receipt. `handle` and `ProfileId` by the Contract's
  patterns. These are restated from the Contract, as `PUBLISHED_SONG_ID_PATTERN` is today.
- Numbers: whole, from 0 to the largest safe integer; a version from 1.
- `notes`: `notes-v1:` and 43 base64url characters. `key`: 1 to 32 of `a-z`, `0-9` and `-`.
  `signature`: 86 base64url characters.
- `author.name` is null for an author with no name to show. A handle always exists: a first
  publishing makes the profile public and gives it one.

**Two places for a receipt.** They mirror today's two parts, so the App's rules keep their shape:
`receipt` stands where `downloadedFrom` stood, and `publishedAs` gains the receipt of what was
published. A Download holds `receipt`, or `downloadedFrom` while it has none. The author's own song holds `publishedAs` with its receipt.
An edited Download of B published as a new song C holds B's receipt and `publishedAs` C with C's
receipt, which names B as its original. A file exported for another person holds one: see "Copies".
A reader that wants the receipt of the song a file is takes `publishedAs.receipt` when there is
one, and `receipt` otherwise.

### The bytes a receipt signs

```ts
'specy-library-receipt-v1\n' +
  JSON.stringify([
    song.id,
    song.version,
    song.title,
    author.id,
    author.handle,
    author.name,
    remixOf === null
      ? null
      : [remixOf.id, remixOf.title, remixOf.author.id, remixOf.author.handle, remixOf.author.name],
    publishedAt,
    updatedAt,
    signedAt,
    notes,
    key,
  ]);
```

encoded as UTF-8. Every field of a receipt but `signature` is in the list. For a reader not written
in JavaScript: one JSON array with no white space; a number in decimal digits with no sign, point
or exponent; `null`; text between double quotes with `"` written `\"` and `\` written `\\`, and
every other character as it is, in UTF-8, with no Unicode normalisation. The schema refuses the
characters that would need any other escape. The package exports
`libraryReceiptBytes(receipt): Uint8Array`, which the server signs and every checker verifies.

**The signature** is ECDSA on the curve P-256 with SHA-256, as `crypto.subtle` returns it (the 64
bytes of r and s), in base64url with no padding. Browsers and the Worker have it in WebCrypto.

### Checking

`songReceipt(song)` gives the receipt of the song a file is, or undefined. `songSource(song)` gives
the Published Song and version a file was taken from, from its `receipt` or its `downloadedFrom`.

`checkLibraryReceipt(receipt, song, keys): Promise<ReceiptCheck>` answers one of:

| Answer          | Meaning                                                           | What a reader may say                                |
| --------------- | ----------------------------------------------------------------- | ---------------------------------------------------- |
| `unknown-key`   | No key of `keys` has the receipt's `key`.                         | That it came from a song of the Library, as a claim. |
| `unknown-notes` | The signature holds and its fingerprint has a tag unknown here.   | As for an unknown key.                               |
| `forged`        | The signature does not match the receipt's fields.                | Nothing.                                             |
| `edited`        | The signature holds and the notes have another fingerprint.       | "Edited from" the song, by its author, as a claim.   |
| `verified`      | The signature holds and the notes have the receipt's fingerprint. | "Published in the Song Library by" the author.       |

`lastEditorCheck(song): Promise<'none' | 'current' | 'changed-since'>` compares the song's
fingerprint with `editedBy.notes`: "last edited by", or "edited by, changed since".

A reader says "published by", never "made by": a receipt names whoever published.

### Keys

The package exports `LIBRARY_RECEIPT_KEYS`, a list of `{id, origin, jwk}` with the public half of
every key a Library signs or has signed with, under IDs that never repeat. `origin` is the address
of the music App Service that signs with it. A check takes the keys to trust as an argument, and
the App passes those of the service it talks to, so a key of beta's verifies nothing in production.
The stand-in signs with a pair of its own that exists only in a development build and is never in
that list; while the stand-in is the service, the App trusts that pair's public half. A new key is
added beside the old ones. A key that leaked is taken out; its receipts then read `unknown-key` and
the App fetches them again, which decision 10 makes enough.

## specy-services

### Data

- **`published_version`**, new: `song_id` (the Published Song, deleted with it), `version`,
  `fingerprint`, `published_at`; primary key `(song_id, version)`. Every path that writes a
  Published Song's file writes the version's row in the same batch: a publishing, a publishing
  again with a file, and the example songs' own path (`completeExamples`). The migration fills one
  row for the current version of every song there is, from `published_song` (`version`,
  `fingerprint`, `updated_at`); for a song whose text was changed since, that date is later than
  the version's own, which is accepted for the songs from before.
- **`music_profile.signs_edits`**, new, a boolean that defaults to true.
- One additive migration, generated with `db:generate` (decision 0022), with the fill added to it.

### Signing

- The service gets its first key pair. The private half is a new required secret,
  `RECEIPT_SIGNING_KEY` (a JWK), parsed in `config.ts` beside `SEALING_SECRET`, with a plain value
  `RECEIPT_KEY_ID` naming it. Beta and production each have their own. A script makes a pair and
  prints the private JWK for the secret and the public JWK for `LIBRARY_RECEIPT_KEYS`; the public
  half is in the package before the server signs with the private one.
- Building a receipt is a rule: from the song's row, the version's row, the author and the original
  as the public reads show them (`AUTHOR_HANDLE`, `AUTHOR_NAME`), the time and the key's ID.
  `remixOf` is filled only while the original is shown. Signing is the flow's.
- A receipt is signed for a shown song and a version that has a row, and for nothing else.

### Where a receipt is handed out

- **`library.publish` and `library.publishAgain`** answer it with the song.
- **`public.songs.file`** answers `{id, version, file, receipt}`, kept at the edge as today.
- **`public.songs.receipts`**, new: from 1 to 20 `{id, version}` pairs, answered with the receipts
  of those that are shown and have a row, and nothing for the rest. No Reader Pass: a receipt says
  what the song's page says. It follows `public.songs.versions` in every layer, and is kept at the
  edge as that is.
- `receipt` is optional in each answer's schema, so that an App and a kept answer from before the
  deploy still agree.

### The rest

- `remembersLibraryRefusal` also refuses a file that carries `editedBy`: the Library's own files
  name nobody the Library did not sign for.
- **`profile.setSignsEdits({signsEdits})`**, new. It changes that one value and never makes the
  profile public.
- **`OwnProfile`** gains `signsEdits`, and `shownAs`: `{handle, name}` as a public answer names the
  person now, or null while the profile is not public.
- **A Share Link's file.** When the sharer's `signs_edits` is false, the server unpacks the stored
  bytes, reads them as plain JSON (not with `readSong`: a stored song may be older than the
  format), and when the song's `editedBy.id` is the sharer's profile ID it serves the song packed
  again with no `editedBy`. In every other case the bytes are served as stored. The edge keeps a
  Share Link's file for 600 seconds, so turning the setting off reaches a link within that.
- Removal needs no step: the version rows go with the song.

### Contract (`@specy/specy-client/music`)

`LibraryReceipt` is restated there, since the client cannot depend on the format package. A test in
specy-services, which has both, pins the two schemas together.

### Release

1. **The package**, from this repository: the fields, the fingerprint, the signed bytes, the checks,
   and the beta key's public half.
2. **specy-services**: raise the pinned commit in `services/music/package.json` and
   `packages/servers/package.json`, the migration, the secret, the code. The owner sets the secret
   and deploys. A beta of `@specy/specy-client` is published.
3. **The App**: raise its pin of `@specy/specy-client`, raise `UPLOAD_FORM`, and start writing the
   fields.

The server goes first because it refuses a field its package does not know. What the live App
writes today stays valid in the new format, so nothing is refused between the server's step and the
App's. Production repeats the three steps with its own key, and the App's third step waits for
production's second.

## App

### Reading and writing the fields

`songLibrary.ts` keeps its rules, with a receipt where an ID and version stood:

| Rule                                                                     | What the song remembers                                                                                                                      |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| A Download                                                               | `receipt`: the one it was handed. `downloadedFrom` when none came.                                                                           |
| A Download of one's own Published Song                                   | That, and `publishedAs` with the same receipt.                                                                                               |
| After publishing, or publishing again                                    | `publishedAs` with the receipt in the answer. `receipt` as today's `downloadedFrom`: kept, unless it is the same song and the file was sent. |
| A copy (a clone, a conversion, "keep both", an editor's song kept apart) | As today: `receipt`, and nothing of `publishedAs`; nothing at all for a copy of one's own Download.                                          |
| An export for another person, and a song added from a Share Link         | One receipt, in `receipt`: `publishedAs`'s when there is one, else its own. No `publishedAs`.                                                |
| A backup                                                                 | Everything, as today.                                                                                                                        |

- `downloadedFrom` is written only where there is no receipt: a Download that was handed none, and
  a song whose Published Song is gone.
- The three song classes read and write `editedBy`, `createdAt` and `updatedAt`, dropping a
  malformed one as `library` is dropped.
- A song is a Download when it has a `receipt` or a `downloadedFrom`, as it is today when it has
  `downloadedFrom`. `songFor.ts` reads the song and version from either, and its steps and tests
  stand.

### Download

`kept.ts` keeps the bytes only. A Download takes its receipt from the answer of
`public.songs.file`; when the bytes came from the kept copy, it asks `public.songs.receipts` for
that ID and version. With no answer it writes `downloadedFrom`, which is replaced by a receipt
later.

### Publish

- `publishedCopyOf` deletes `editedBy` as well as `library`. The dates stay.
- `rememberPublished` takes the receipt from the answer. A publishing that is told the song is
  already the person's own remembers `publishedAs` with no receipt, and the refresh below fills it.
- The credit of a first publishing is `receipt.song.id`, where it is `downloadedFrom.id` today.

### Telling an unedited Download

`unedited.svelte.ts` answers from the receipt: a song with a `receipt`, no `publishedAs`, and notes
whose fingerprint is the receipt's. It reads no file and makes no call. The signature plays no part
here: the answer only decides what a menu offers, and a receipt this build cannot check yet still
says what the Song Library answered. A Download with no receipt is told as before, from the file of
its version kept on the device.

### Refreshing receipts

Where the Songs panel asks `public.songs.versions` today, it asks about every Published Song a
listed song names, in `receipt` or in `publishedAs`. On an answer that came:

- **Gone**, each receipt by the song it names. A `receipt` whose song the answer leaves out is
  replaced by `downloadedFrom` with its ID and version. A receipt inside `publishedAs` whose song the answer leaves out is removed. A
  song that holds both keeps the one whose song is still shown. An answer that did not come changes
  nothing.
- **To fetch**, with `public.songs.receipts`: a `downloadedFrom` whose song is shown; a `publishedAs` with no
  receipt, for the version shown; a receipt handed out more than 30 days ago; a receipt whose
  `key` is not among the trusted ones, once it is a day old, so that a build that does not know the
  service's key yet does not ask at every listing.
- **Where a receipt goes.** Only into the song that asked for it, and into the place it was asked
  for: in place of what says where the song was taken from, or inside `publishedAs`. A receipt
  inside `publishedAs` is only ever replaced by one of the same version: the song's notes are that
  version's, and a later version's receipt is of other notes.
- **Whether it is written.** Always when it says something else than the one there (every field
  but `signedAt` and the signature), or there is none. One that says the same is written only when
  that ends the reason it was asked for: the one held was kept its 30 days and the new one was not,
  or this build trusts the new one's key and not the old one's. Otherwise the song is left as it
  is: writing it would change the song, and send it to the person's other devices, each day while
  a build does not know the service's key, and at each listing on a device whose clock runs ahead.
- **Not asked again at once.** A version that was asked about and is still wanted after an answer
  (the library keeps nothing of it, or what came back was not written) is not asked about again
  for an hour, on that page.

The write goes through `songService.setSongLibrary` under `syncHooks.remembering`, as a publishing's
does, and asks the person nothing: a song changed on another device, which waits for them to pick
a version, is left as it is until they have.

### The Last Editor and the dates

One rule, in one module with no state: given the fingerprint of the song as it was last saved, the
song about to be saved, who is signed in, and the time.

- **The notes changed** when the two fingerprints differ, or when there is nothing before: a new
  song in a Composer, a recording, a MIDI, audio or video import, a generated chart.
- When the notes changed, `updatedAt` becomes the time, for everyone.
- When the notes changed and a person is signed in, `editedBy` becomes their ID, their `shownAs`
  handle and name when they have them, and the new fingerprint. The setting plays no part here.
- When the notes changed and nobody is signed in, `editedBy` is left as it is, and then reads
  "changed since".
- `createdAt` is set to the time when a song with nothing before is first saved. A song that has
  none keeps none.
- A clone keeps all three fields and what was before. A conversion (to the other kind, to the other
  game) makes a new song object: whoever converts copies the three fields onto it, and gives it the
  source's fingerprint as what was before, so the rule decides at its first save.
- Nothing else touches these fields: a rename, a folder move, a change of instrument, a Download, an
  import of a song file, a song arriving by sync.

The rule is applied to the serialized song each save an editor makes is about to write, and the
song object is told the same, so that the open song and the stored one agree. It is not applied to
the song object before it is serialized: reading the notes takes a moment, and a save through sync
can wait its turn, so an edit made meanwhile would be written under a fingerprint taken before it.
A song object read from a stored song compares against the song it was read from, whatever becomes
of the stored song while it is open. A song object made again over a stored
one (a chart generated again) takes the stored song's three fields first, and none of them if it
ends up a song of its own. The saves: a Composer's save and autosave (with sync on and off),
the song an editor keeps when its own is gone (`editorGone.ts`, `SyncEngine.keepApart`), a
recording, an import through the MIDI importer, a generated chart (a new one through `addSong`, one
made again through `replaceSong`), a clone and a conversion. It is never applied inside `songsStore.addSong`, which Downloads and imports share. The
fingerprint as last saved is kept on the song object, not serialized, and worked out at the first
save after opening from the song as it was opened.

`accountStore` keeps `signsEdits` and `shownAs` as last read, on the device, for when it is offline.

Each such save reads the song with the format's schema and hashes its notes. The format package is
loaded on its own, the first time a save needs it, so it stays out of an editor's first load.

### The setting

The account page shows one switch, on by default, kept on the Account through
`profile.setSignsEdits`. Off:

- A file exported for another person carries no `editedBy` that names a person who turned it off on
  this device. The App keeps the profile IDs that did, so that this holds after signing out.
- The server does the same for what a Share Link serves.
- A backup, a song in the Account, and the songs on the device are left as they are.

### Imports

The matcher that tells whether an imported song is already on the device compares the song without
`editedBy`, `createdAt` and `updatedAt`, as it compares it without `library`. Sync compares them:
they are part of what a song is.

### The stand-in

The stand-in keeps each version's fingerprint, signs with a pair made when it starts, answers
`receipts`, `setSignsEdits`, `signsEdits` and `shownAs`, and uses the package's fingerprint. Its
key is in no production build.

## Other apps

An app that only shows a song needs no code from here: the receipt's `author` and `song`, and
`editedBy`, are plain fields. To say "published in the Song Library", it checks the receipt as above
with `@specy/song-format`, or by the two rules this document states: the bytes a receipt signs, and
the Notes Fingerprint. An app that changes a song's notes may leave every one of these fields as it
found them: the receipt then reads as edited and the Last Editor as changed since, which is true.

## Not in this change

- The interface beyond the one switch: the filters and marks of the Songs panel, the card of an
  imported file, and how songs with none of this are shown.
- The privacy text about names that stay in files after an Account is removed.
- The decision record for the server's half, in specy-services.
- An address where the Library publishes its keys for apps that do not use the package.
- Sorting the Songs panel by the dates.
- Anything against copying beyond what exists.

## Phases

1. **The package**: the fingerprint with its pinned values, the fields, the signed bytes, the checks.
   The App's two copies of the fingerprint go.
2. **The server**: the table and its fill, the key, the receipt's rule and its three answers,
   `receipts`, the setting's procedure, `OwnProfile`, the Share Link's file.
3. **The App reads and writes the receipt**: the rules, Download, publish, the unedited check, the
   refresh, export. Needs phase 2.
4. **The Last Editor and the dates**: the rule, its callers, the switch, the export. Needs phase 2.

## Tests

- **Package.** The fingerprint of the existing fixtures equals the value the server computes today,
  pinned as text. One golden receipt, with its public key, its signed bytes and its signature,
  pinned as text and checked in both repositories, with a title that holds `"`, `\` and text beyond
  ASCII. Each answer of the two checks. The schema: a receipt, `downloadedFrom` alone, both together, a receipt with a field
  missing, a control character in a title, `publishedAs` whose receipt names another song.
- **Server, rules.** A receipt built from rows: a hidden profile, an original shown and not shown,
  an older version. The Contract's schema and the package's accept the same receipts.
- **Server, workers.** A publishing answers a receipt that checks against a test key. Publishing
  again adds a version row and keeps the one before. `songs.file` carries a receipt.
  `receipts` answers only shown songs and versions that have a row. A take-down removes the rows.
  An example song has a row. A
  hidden profile's receipt has the generated handle and no name. `setSignsEdits` leaves a profile
  private. A Share Link's file with the setting off.
- **App.** The rules of `songLibrary.ts`, row by row of the table. A Download and a publishing
  against the stand-in. The unedited check with no call. The refresh: gone and back, a `downloadedFrom` replaced,
  an unknown key, an old receipt. The Last Editor rule: every line of its list, signed in and out.
  An export with the setting off, signed in and after signing out. The matcher's key. The drift test
  for the restated patterns.
