# Selecting several songs in the Songs Panel

**Date:** 2026-12-04 · **Status:** implemented 2026-12-04, uncommitted; not yet tried on a real phone or Safari, nor in the Composer and VSRG Composer in a browser · **Requested by:** Specy (grill session; glossary entries
**Songs Panel** and **Selection** in `CONTEXT.md`)

## Goal

A person can tick several of their songs in a Songs Panel and act on all of them at once: move them to a folder,
move them to their account, keep them only on this device, download them, or delete them.

What the user sees when it is done:

- Every song's "⋯" menu starts with **Select**. A folder's "⋯" menu has **Select songs**. Pressing and holding a
  song row does the same as **Select**.
- While selecting, each song row is a checkbox and the song's name, each folder header has a checkbox for its songs,
  and a strip under the search field shows the count, **Select all**, a "⋯" menu with the five actions, and a close
  button.
- A ticked song stays in the list whatever the search and the filters say. A closed folder shows how many of its
  songs are ticked.
- Nothing changes on the Sheet Visualizer, the error page, the VSRG Composer's audio-song picker, or the
  "Move songs to your account" dialog.

## Decisions this plan implements (do not relitigate while implementing)

Settled with the user:

1. The shared panel (`SongMenu.svelte`) owns the Selection. The Player, Composer, VSRG Player and VSRG Composer get
   it. Lists that only pick a song, and the Sheet Visualizer, do not.
2. The actions are a fixed five, the same on every page, owned by the panel: move to folder, move to my account,
   keep only on this device, download, delete. Edit, publish, clone, MIDI and audio export stay single-song.
3. While signed in, "Move N to my account" and "Keep N only on this device" are both always in the menu, each with
   the number of ticked songs it applies to, and disabled when that number is 0. Signed out, or with the music
   switch off, neither is shown.
4. While selecting, rows are plain tick rows drawn by the panel: name and checkbox. No play buttons, no "⋯".
   Revised by the user the same day: a tick row keeps the exact shape of a page row (same size, the
   account or device mark still first, the name where it was), with the checkbox last, where the row's "⋯" was.
   Checkboxes are drawn by the App (`inputs/TickBox.svelte`), not the browser's.
5. The strip sticks under the search field. Revised by the user the same day: it is a bar of its own, laid out
   as a row is: close button first, count, "Select all" (as tall as the other buttons), and its "⋯" last.
6. A ticked song is exempt from the search and from every filter. It is listed in its usual folder.
7. A closed folder shows the count of its ticked songs on its header. It is not forced open.
8. Each folder header has a tri-state checkbox while selecting, last in the header, over its rows' checkboxes (all, some, none of its listed songs). The folder's
   own "⋯" is hidden while selecting.
9. A finished action ends the Selection. A cancelled confirmation, or an outright failure, keeps it with its ticks.
10. The Selection survives the menu closing and menu-tab switches. It ends when the page is left.
11. Not enough room in the account: nothing moves, the message gives the two numbers (the existing
    `places:move_no_room` text), and the Selection stays.
12. Ways in: "Select" first in a song's "⋯"; "Select songs" in a folder's "⋯"; long-press on a row.

Defaults taken from existing behaviour (shown to the user, not objected to):

- Delete asks once, naming the number of songs.
- Songs changed on another device go through `pickAllFirst` (`src/lib/music/songGuard.ts`) before folder moves,
  account and device moves, and delete, as deleting a folder does. Closing one of those choices cancels the action.
- Download writes one sheet file holding every ticked song.
- "Keep only on this device" asks one question for all the songs it applies to.
- Unticking the last song does not end the Selection.
- Long-press works for touch, pen and mouse: about 500 ms, cancelled by movement or scrolling.

Out of scope: shift-click ranges, Escape to close, a Select button in the search row, per-page extra actions.

## Design

### State: `src/lib/components/songSelection.svelte.ts` (new)

- `class SongSelection`: `active` (`$state`), a `SvelteSet<string>` of ticked ids, and `start(ids)`, `toggle(id)`,
  `setMany(ids, on)`, `close()`, `has(id)`.
- `provideSongSelection(selection)` and `songSelection(): SongSelection | null`, on Svelte context, shaped like
  `src/lib/components/utility/floatingDropdown.ts`. A component outside a selectable panel gets `null` and renders
  nothing for selection. This is how `SongFolder` stays unchanged inside `MoveSongsList` and the Sheet Visualizer.
- Pure helpers in `src/lib/components/songSelection.ts` (new, no runes, unit tested):
  - `folderTick(listedIds, ticked): 'all' | 'some' | 'none'`
  - `stillTicked(ticked, existingIds)`: the ticked songs that still exist. The panel reads the Selection through
    this, as a `$derived`, so a song removed meanwhile (by sync, by another tab) drops out without an effect that
    writes state.
  - `listedWithTicked(songs, passes, ticked)`: the songs a panel lists while selecting: those that pass the search
    and filters, plus the ticked ones that do not, in the panel's own order. `exclude` (the song types a page never
    lists) is NOT bypassed.
  - `byPlace(ticked, inAccount)`: the ticked ids split into those only on this device and those in the account.

### `SongMenu.svelte`

- New prop `selectable?: boolean` (default `false`). When true it creates one `SongSelection` and provides it.
  `PlayerMenu`, `ComposerMenu`, `VsrgPlayerMenu` and the VSRG Composer's main list pass it. The Sheet Visualizer,
  the error page and the VSRG audio-song picker do not.
- `filteredSongs` uses `listedWithTicked` while the Selection is active. With a search, ticked songs that do not
  match come after the matches.
- The six `<SongComponent {...rowProps(song)} />` call sites go through one snippet: while selecting it renders
  `SelectionRow`; otherwise the page's row inside a `display: contents` wrapper carrying `data-song-id`, which is
  what long-press finds.
- `SelectionStrip` renders under the search row while selecting.
- `reveal()` (the status line's "show this song") keeps working while selecting.
- Mind the header comment of this file: keep literal script and style tag names out of comments.

### `SelectionRow.svelte` (new, beside `SongMenu.svelte`)

A `.song-row` with a native checkbox and the song's name; the whole row toggles. While signed in with the music
switch on it keeps the same fixed-width slot for `PlaceMark` that the page rows use, so names do not shift when
selection starts. `PlaceMark` may be a button of its own, so it must not be nested inside the label.

### `SelectionStrip.svelte` (new)

- `position: sticky` at the top of the panel's scrolling area, opaque background from the theme.
- Count (`aria-live="polite"`), a "Select all" button that reads "Select none" once every listed song is ticked, a
  `FloatingDropdown` with the actions, and a close button. Icons from `~icons/fa6-solid/*` and
  `~icons/fa6-regular/*`, never inline SVG.
- The menu's rows, built from `FloatingDropdownRow` as the song menus are:
  1. Folder: a `dropdown-select` with a disabled placeholder ("Move to folder"), "None", then every folder.
  2. "Move N to my account" and 3. "Keep N only on this device" (see decision 3).
  3. Download. 5. Delete.
- Every action is disabled while one is running, and all of them when nothing is ticked.

### `SongFolder.svelte`

Reads `songSelection()`. With an active Selection:

- a checkbox before the chevron, `checked` / `indeterminate` from `folderTick(data.songs…)`, which ticks or unticks
  all of `data.songs` (already the folder's listed songs). It must not toggle the folder open or closed, and the
  rest of the header must still do that;
- while collapsed and at least one of its songs is ticked, a count pill with an accessible name;
- its own `FloatingDropdown` hidden.

Outside a Selection, non-default folders get "Select songs" in their "⋯", disabled when the folder lists no song,
which starts a Selection with `data.songs` ticked.

### `SelectMenuRow.svelte` (new, beside `PlaceMenuRow.svelte`'s pattern)

`{ id }` prop. Reads `songSelection()` and `floatingDropdown()`. Renders nothing when there is no selectable panel
or no id. A press closes the menu and calls `selection.start([id])`. It is the first row in the "⋯" of
`PlayerSongRow`, `ComposerSongRow`, `VsrgPlayerSongRow` and `VsrgComposerSongRow`.

### Long-press: `src/lib/components/longPress.ts` (new)

One attachment on the panel's root, by delegation to `closest('[data-song-id]')`:

- starts on a primary `pointerdown` whose target is not inside `button, a, input, select, textarea`;
- fires after 500 ms; cancelled by `pointerup`, `pointercancel`, `pointerleave`, a scroll, or more than 10 px of
  movement;
- on firing calls `selection.start([id])` and swallows the click that the release would otherwise produce (a
  one-shot capture-phase `click` listener, dropped at the next `pointerdown`), so the release neither plays the song
  nor unticks the row that has just appeared under the finger;
- for touch, prevents the `contextmenu` the same press raises; a mouse right-click is left alone;
- CSS on rows of a selectable panel: `-webkit-touch-callout: none` and `user-select: none`, not applied to the
  rename input.

Do not use `suppressNativeTouch`: it cancels `touchstart`, which would kill scrolling. Read the memory notes
`touch-sticky-hover.md` and `blink-touch-target-adjustment.md` before writing pointer code.

### Actions: `src/lib/components/songSelectionActions.ts` (new)

Each returns `Promise<boolean>`: true when it finished (the strip then closes the Selection), false when it was
cancelled or failed outright.

- **Folder.** `pickAllFirst`, then a new `songsStore.addSongsToFolder(ids, folderId)` that writes each song's folder
  as `addSongToFolder` does (`syncHooks.written(id, () => songService.setSongFolder(id, folderId), 'details')`) and
  syncs once. Says how many moved.
- **To my account.** Only the ticked songs not in `syncStore.state.songs`. `pickAllFirst`, then
  `engine.moveToAccount(ids, { account })` and the existing many-songs message. Export `sayMovedSongs` from
  `src/lib/music/moveSongs.svelte.ts` and load that module with a dynamic `import()` when the action runs, so the
  panel costs nothing more while the switch is off. Finished only when the outcome is `moved`. Add the ids to
  `moving` (`src/lib/music/places.ts`) while it runs.
- **Keep on this device.** Only the ticked songs in `syncStore.state.songs`. `pickAllFirst`, `engine.askToDevice`,
  one `asyncConfirm` (as `keepOnDevice` in `places.ts` does, with `{ safe: true }`) naming the number of songs that
  move (`ask.songs.length`, which counts what moves together), then `engine.moveToDevice(ids, ask.question)`. Re-check
  `music.on` and `syncStore.engine === engine` after the confirm, as `keepOnDevice` does. Give `sayMovedSongs` a
  destination so it can say the device wording.
- **Download.** Every ticked song, serialized. Composed and recorded songs go through
  `serializeForDownload(songService.parseSong(serialized)).file`, as `PlayerMenu`'s single download and backup do;
  charts go as they are. Then `fileService.downloadSong(files, name)`, which strips metadata, adds a chart's audio
  song and removes duplicates. One song keeps its own file name; several are named
  `${APP_NAME}_Songs_${date}.${APP_NAME.toLowerCase()}sheet`. Sum `droppedNotes` and warn once
  (`logs:old_format_export_dropped_notes`). Not guarded by `pickAllFirst`, as single download is not.
- **Delete.** `pickAllFirst`, then a new `songsStore.removeManyAsked(songs, ask)`: `syncHooks.seen` for each, one
  confirmation with the count, then `syncHooks.removing(id, seen, () => songService.removeSong(id))` for each,
  `sayNotRemoved(name)` for each that answered `changed`, and one sync. Finished once the person confirmed.

Never branch on the game id or on the page: capability comes from context and config.

### Text

English in `src/lib/i18n/locales/en/index.ts`, then `pnpm run generate:english-locale`, then the same keys in every
other file of `static/locales/` (edit line by line; the files differ in indentation). Follow
`.claude/skills/user-facing-text/SKILL.md`. No middle dot as a separator and no em dash in any string.

Numbers are formatted with `Intl.NumberFormat(language())`. Strings that carry a count are written so that they
need no plural form, as the `places:` strings are ("Songs moved: {{number}}"), except the delete confirmation,
which uses the `+one` / `+other` forms.

| Key                                   | English                                                                                                                                                                          |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `menu:select`                         | Select                                                                                                                                                                           |
| `menu:select_songs`                   | Select songs                                                                                                                                                                     |
| `menu:selected_count`                 | {{number}} selected                                                                                                                                                              |
| `menu:select_all`                     | Select all                                                                                                                                                                       |
| `menu:select_none`                    | Select none                                                                                                                                                                      |
| `menu:selection_actions`              | Actions for the selected songs                                                                                                                                                   |
| `menu:stop_selecting`                 | Stop selecting                                                                                                                                                                   |
| `menu:select_song`                    | Select "{{song_name}}"                                                                                                                                                           |
| `menu:select_folder_songs`            | Select every song in "{{folder_name}}"                                                                                                                                           |
| `menu:folder_selected_count`          | Selected in this folder: {{number}}                                                                                                                                              |
| `menu:move_to_folder`                 | Move to folder                                                                                                                                                                   |
| `menu:songs_moved_to_folder`          | Songs moved: {{number}}                                                                                                                                                          |
| `menu:songs_downloaded`               | Songs downloaded: {{number}}                                                                                                                                                     |
| `menu:songs_deleted`                  | Songs deleted: {{number}}                                                                                                                                                        |
| `confirm:delete_songs+one` / `+other` | Are you sure you want to delete {{number}} song? / … {{number}} songs?                                                                                                           |
| `places:move_many_to_account`         | Move {{number}} to my account                                                                                                                                                    |
| `places:keep_many_on_device`          | Keep {{number}} only on this device                                                                                                                                              |
| `places:keep_many_on_device_question` | Keep these songs only on this device? Songs: {{number}}.\n\nThey leave your account. Your other devices each keep the copies they have, but changes no longer pass between them. |
| `places:kept_many_on_device`          | Songs now only on this device: {{number}}                                                                                                                                        |
| `places:waiting_device_count`         | Songs waiting to leave your account: {{number}}                                                                                                                                  |

## Tests

In `test/`, in the style of `test/composerSongRow.test.ts` (`mount`, `flushSync`, `vite-plus/test`):

- `songSelection.test.ts`: the pure helpers and the `SongSelection` class.
- `songMenuSelection.test.ts`: `SongMenu` mounted with a stub row and `selectable`:
  - starting from `SelectMenuRow` ticks that song and swaps every row for a tick row;
  - without `selectable`, no "Select" row and no checkbox anywhere;
  - a ticked song stays listed under a search it does not match;
  - a closed folder's header counts its ticked songs; the header checkbox is all, some, none;
  - "Select all" ticks every listed song, including those in closed folders;
  - the account and device rows are absent signed out, and disabled at a count of 0 signed in;
  - a finished action closes the Selection; a declined confirmation keeps it;
  - a song removed from `songs` leaves the Selection.
- `longPress.test.ts` with fake timers: fires at 500 ms, not after movement, not from a button, swallows the click.

## Verification

Run, in this order, and fix what they report in the files this plan touches:

1. `pnpm run check`
2. `pnpm run lint`
3. `vp fmt` on the touched files only (the tree holds the user's own uncommitted changes; do not reformat them)
4. `pnpm run test:genshin`, then `pnpm run test:sky` (one after the other, never together)
5. `pnpm run check:translations`
6. In a browser, on the Player and the VSRG Player, at a desktop size and a phone portrait size: start from "⋯",
   from a folder, by long-press with touch emulation; search while selecting; close and reopen the menu; move to a
   folder; download; delete; cancel a delete. See the memory note `browser-driving-this-app.md` for how this app is
   driven.
