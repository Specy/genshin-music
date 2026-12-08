# Share links: send anyone a song, opened by the App

Status: AGREED design, 2026-12-07 (grilled through twelve questions, then four open ones). Nothing
open. Nothing built. Spans this repository and specy-services.

Records: specy-services decision **0047** (a Share Link opens the Synced Song as it is now and needs
no Reader Pass; notes on 0037 and 0038), this repository's **ADR 0023** (a Library song is shared by
its Library page, and any other song by its Share Link). Glossary: **Share Link** in specy-services'
`CONTEXT.md`.

## Goal

From a song's "⋯" menu, **Share** gives a link. Whoever opens it, with or without an account, can
play the song and add it to their songs. A song from the Song Library is shared as its Library entry,
with no account and no upload; any other song is shared from the person's account, so a song only on
this device is moved there first, and a person signed out is asked to sign in.

## Decisions taken (2026-12-07)

| Question                      | Decision                                                                                                                                                                                                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What a link shows             | **The song as it is now** (live). The server stores one row per link, no copy of the file. An edit reaches readers as a new version.                                                                                                                                       |
| What ends a link              | **For good**, its row removed: Stop sharing, the song deleted, moved to "only on this device", the Account closed, or moderation. Sharing again makes a new address. Copies never carry a link.                                                                            |
| One link per song             | Yes. Share again answers the same link.                                                                                                                                                                                                                                    |
| Reader Pass / Listening Limit | **Neither** on reads through a Share Link. Only the cap on calls. The Allowance caps how many songs one Account can share.                                                                                                                                                 |
| Who is named                  | The sharer's **public handle**, linking to their author page, only once their profile is public; otherwise nobody. Never the Platform display name.                                                                                                                        |
| Address                       | A Share Link is `/shared/<linkId>/<slug>`. A Library song is shared by its **Library page's own address with `?from=share`**, from the "⋯" menu and the Library page alike, so every link counts for the Library page in search.                                           |
| Slug                          | The song's title, as on Library pages; a missing or outdated slug redirects to the current one.                                                                                                                                                                            |
| Search engines                | A Share Link's page **may be indexed, for now** (reversing the first answer), and is in no sitemap. Previews render for chat apps and social sites.                                                                                                                        |
| Library songs                 | An **unedited Download** is shared as its Published Song, **whatever version** the person has; the page shows the current one. A taken-down song's address stops working, accepted. `from=share` feeds usage figures now and leaves room for a behaviour of its own later. |
| Account full                  | Stop and say why (the move's own "full" text), with a way to the account songs page. Nothing moves.                                                                                                                                                                        |
| After signing in from Share   | **Carry on**: back on the page, ask "Move 'X' to your account and share it?"                                                                                                                                                                                               |
| Where an added song goes      | **Always only on this device**, from a Share Link and for **every Library Download** wherever it is pressed; the person's last choice is left as it was.                                                                                                                   |
| Opening a link again          | A **note kept on this device** (link, version added, song ID), never in the song file: offers "Open my copy" or "Add the new version".                                                                                                                                     |
| Reports                       | A Share Link can be reported; the owner's script ends it. **No Notice** to the sharer at first.                                                                                                                                                                            |
| Charts                        | **Not shareable at first.** Charts come to the Library later, which will settle how a chart travels with its song.                                                                                                                                                         |

## Open questions

1. ~~Text Check on a shared title.~~ **Settled 2026-12-07**: checked when the link is read, see
   [The shown title](#the-shown-title) and decision 0047.
2. ~~The Library page's own Share button.~~ **Settled**: it hands out the Library page's address
   with `?from=share`, as the "⋯" menu does for an unedited Download (ADR 0023).
3. ~~The Library page's Download.~~ **Settled**: every Library Download goes only on this device and
   leaves the last choice as it was.
4. ~~A link that no longer works.~~ **Settled**: answered 410 Gone, with a page that offers to
   search the Song Library for the words of the address's slug, and a link to the Library.

Deferred: a `share-link-ended` Notice; sharing charts; sharing one's own Published Song unedited
since publishing as its Library entry.

## What exists today

- `songActions.ts` `shareSong(address)` copies a Library page's address (Library and author pages).
- `unedited.svelte.ts` `uneditedDownload(id)`: whether a song is an unedited Download (true,
  false, or undefined while unknown).
- `PlaceMenuRow.svelte`, `places.ts` `moveToAccount`/`keepOnDevice`, `moveSongs.svelte.ts`,
  `allowanceFullText`/`noRoomText`; `songGuard.ts` `guarded()` for songs changed on another device.
- `signInReturn.ts` + `AccountStore.takeMarkedReturn`: an action waiting out a sign-in.
- `report.svelte.ts`: the report dialog; specy-services `features/reports` (song | profile).
- `seo.ts` `NOINDEX_PATHS`, `musicPagesBuilt.ts` matchers for `/account` and
  `/library`, `addresses.ts` slugs.
- specy-services: Synced Song files one R2 object each; `changes.read` feed (`song-synced` …);
  public lane with `KEEP_SECONDS` and no purge.

## specy-services

### Data

`share_link` table: `id` (random, 128 bits, base64url, 22 characters), `account_id`, `song_id`
(unique: one link per song), `created_at`, and the shown title's state: `title_version`,
`title_hash`, `title_verdict` (`passed` | `refused`), `shown_title`, and a count of new-title
checks in the current hour. Migration as SQL applied by wrangler [0022].

### Contract (`@specy/specy-client/music`)

Signed in:

- `shares.create({ songId }) → { id, songId }`. Idempotent: answers the existing link.
  Errors: `SIGNED_OUT`, `ACCOUNT_REFUSED`, `SONG_NOT_FOUND` (not a Synced Song of this Account),
  `RATE_LIMITED`.
- `shares.end({ songId }) → { ended: boolean }`.
- `changes.read` gains `song-shared { id, link }` and `song-unshared { id }`; a device starting again
  from the start learns the links the same way it learns its songs.

Public lane, no credentials, plain GET:

- `public.shares.get({ id }) → { id, game, title: string | null, version, author: { id, handle } |
  null }`, the title as [The shown title](#the-shown-title) says. Kept `KEEP_SECONDS.song` (60 s).
  `SHARE_LINK_NOT_FOUND`, not kept.
- `public.shares.file({ id, version }) → file`. Only the current version exists (one object per
  Synced Song); any other is `SHARE_LINK_NOT_FOUND`, not kept. Kept `KEEP_SECONDS.file` (600 s).
  No Reader Pass, not counted.

### The shown title

Checked by Clef [0043] when the link is read, never when the song syncs (decision 0047):

1. `shares.get` reads the row and the Synced Song's current version. When the version is not
   `title_version`, it reads the file from R2 and takes the title out with `@specy/song-format`, as
   publishing does: one R2 read per new version someone opens.
2. When the title's hash is `title_hash`, the stored verdict answers. Otherwise
   `askAbout(ctx.textCheck, [{ field: 'title', kind: 'title', text }])`, as a Published Song's title:
   - passed: store it, answer the title;
   - refused: store it, answer `null`, and `keepNotes` under the sharer's Account, so the owner's
     text-check admin lists it;
   - check down: store nothing, answer `null`; the 60 s edge keep asks again a minute later.
3. A link asks at most a few new titles an hour (the row's counter); past that, `null` until the
   hour ends, so renaming cannot spend Workers AI's shared 300 requests a minute.
4. The canonical slug is built from the answered title; `null` has none.

Two first reads of one new title may both ask: harmless, not locked. The texts inside the file are
not checked: only whoever adds the song sees them.

### Endings

Remove the row in the same step as: `shares.end`; deleting the song (`songs.delete`); its move back
to a device; Account removal; the owner ending a reported link. Each emits `song-unshared`. A song
brought back from deleted songs comes back with no link.

### Reports

`ReportInput` gains `{ about: 'share-link', id: ShareLinkId, reason: SongReportReason (without
'not-made-from-original'), note? }`. `features/reports`: the third subject in rules, queries (join
`share_link`) and admin; the admin's action on one ends the link. No restore, no Notice yet.

### Release

Beta first (`beta` branch), then a client beta, pinned by the App, as usual.

The service and the Apps are deployed together, with no switch holding Share Links back (the
owner's answer, 2026-12-08). An App build pinned to a client before Share Links checks every
`changes.read` page against its own schema, so it reads a page holding `song-shared` or
`song-unshared` as no answer and stops syncing that Account until it updates; that window, on Beta,
is accepted.

## App

### Shared state

- `contract.ts`/`service.ts`: the new calls and errors; both stand-ins (`music/standIn.ts`,
  `sync/standIn.ts`) implement them, so the App and its browser tests run without the service.
- Sync engine: applies `song-shared`/`song-unshared` into `syncStore.state` (`links: Map<songId,
  linkId>`).
- `addresses.ts` gains `shareLinkAddress(id, title)` and `sharedSongAddress(id, title)` (the
  Library page's address with `?from=share`), on its own slug. `shareSong()` on the Library page
  hands out the second.

### Share, from the song's "⋯"

A **Share** row in `PlayerSongRow`, `ComposerSongRow` and `OwnSongMenu` (not the VSRG rows, not a
chart in `OwnSongMenu`). It opens a **Share dialog** that always shows the address with a **Copy**
button, never copying on its own: after network calls, Safari no longer lets a page write to the
clipboard.

| The song                                                                | What Share does                                                                                                                                                                                             |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a chart                                                                 | no row                                                                                                                                                                                                      |
| changed on another device                                               | `guarded()` first, as the place row does                                                                                                                                                                    |
| an unedited Download (`uneditedDownload` true; awaited while undefined) | `/library/song/<downloadedFrom.id>/<slug>?from=share` at once. No account, no call.                                                                                                                         |
| in the account                                                          | send what the engine holds back for it, then `shares.create`, then the address. The dialog also offers **Stop sharing**.                                                                                    |
| only on this device, signed in                                          | ask "Move 'X' to your account and share it?"; `moveToAccount`; on `ALLOWANCE_FULL` say the move's full text with a way to the account songs page, and stop; else as above.                                  |
| signed out                                                              | "Sign in to share this song" with Sign in / Create account. The sign-in is marked (`newSignInMark`), the song ID kept with the mark; on its return, the move question above. A song gone meanwhile says so. |

Also: a song that has a link shows "Stop sharing" in its "⋯" menu. **Keep only on this device** and
**Delete**, from a row, the Selection, or the account songs page, warn first when a song has a link:
"Its share link will stop working." Words follow the App's rules: "in your account", "only on this
device", no middle dots, no em dashes; the icon from `~icons/fa6-solid/share-nodes`.

### The page a Share Link opens

`src/routes/[shared=shared]/[id]/[[slug]]`, behind the music switch like `/library` (a `shared`
matcher in `musicPagesBuilt.ts`). The Library page reads `from=share` for telemetry only, for now;
its canonical address is its path alone (RootMetadata), so the query never makes a second address
in search.

The share page renders on the server: title and preview tags (`og:title`, description with the
game and instruments). It is indexable for now and in no sitemap. The page joins the rotate-warning
whitelist so it works in portrait.

The page and its preview show only the title `shares.get` answers, "A shared song" for `null`, never
the name inside the file, which is unchecked; "Add to my songs" keeps the song's real name. The page
shows the title, game, instruments, Complexity and Keyboard Fit (worked out on the device
from the file, as for a Download), the sharer's handle when there is one, and:

- **Play**: `playUnsavedInPlayer`, nothing kept.
- **Add to my songs**: always a song only on this device, made with the copy rules
  (`serializedCopy`: `publishedAs` dropped, no folder).
- **Report**: `report.svelte.ts` with the new kind.

Every Library Download (`downloadAndSay` and the rows' Downloads) also goes only on this device,
and no longer reads or writes the person's last choice.

A note kept on this device (IndexedDB, `shareNotes: linkId → { songId, version }`) makes a second
visit offer **Open my copy**, and **Add the new version** when the link's version is newer. A note
whose song is gone is dropped.

A link that no longer works answers **410 Gone** (search engines drop it sooner than a 404), with a
page: "This link no longer works", **Search the Song Library for "<slug words>"** when the address
has a slug, and a link to the Library.

### Telemetry (ADR 0022, `library` domain)

`library.share.created` (detail: `link` | `library`, from the "⋯" menu), `library.share.ended`,
`library.share.opened` (detail: `link` | `library` | `gone`; `library` is sent by the Library page when it reads `from=share`), `library.share.played`,
`library.share.added`. The existing `library.song.shared` stays for the Library page's own button.

## Phases

- **A. specy-services**: table and migration, `features/shares` (create, end, get, file), changes
  kinds, endings wired into delete, move to device and Account removal, report kind and admin
  ending, tests at the three levels [0025], client beta.
- **B. App plumbing**: contract types, service, stand-ins, sync engine links, share addresses with
  unit tests.
- **C. Share**: the row, the dialog and its five cases, the marked sign-in, Stop sharing, the
  warnings on Keep only on this device and Delete.
- **D. The page**: the route, server rendering, portrait, Play, Add, device note, Report, the 410
  page; `from=share` on the Library page; Library Downloads only on this device.
- **E. Finish**: telemetry, locales, browser tests for share → open → add, signed in and out.

## Tests

- Unit: both share addresses and their slugs; the
  Share case table as a pure function of (song, place, session, unedited).
- specy-services: idempotent create; each ending removes the row and emits `song-unshared`; file
  read of an old version not found and not kept; a report on a link and the admin ending it.
- Browser (stand-in): share a song in the account, open the address signed out, Play, Add (it lands
  only on this device), open again (Open my copy); share an unedited Download (the Library page's address with `from=share`); a Library Download lands only on this device; share signed out
  through the marked sign-in; an ended link's page answers 410 and offers the Library search.
